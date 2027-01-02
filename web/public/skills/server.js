// What the skill workshop needs from the myquiz server: who is signed in, the saved documents and publishing.
// Saved documents look like a small database to workshop.js: db.doc(path) and db.collection(path) with
// get/set/update/delete/onSnapshot. Changes made by someone else arrive with a short poll.
const WS_SERVER = (() => {
  const POLL_MS = 5000;
  let me = null;

  // the address people see and share is /skills
  if (location.pathname !== '/skills') history.replaceState(null, '', '/skills' + location.hash);

  /** Asks the API; `json` is the body. Errors carry `code`, `status` and a message to show. */
  async function api(method, path, json, retried, signal) {
    const headers = { Accept: 'application/json' };
    if (json !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && me) headers['X-CSRF-Token'] = me.csrfToken;
    let res;
    try { res = await fetch('/api/v1' + path, { method, headers, credentials: 'same-origin', signal, body: json === undefined ? undefined : JSON.stringify(json) }); }
    catch { throw Object.assign(new Error('no connection to the server'), { code: 'OFFLINE', status: 0 }); }
    if (res.status === 204) return null;
    const body = await res.json().catch(() => null);
    if (res.ok) return body;
    const code = (body && body.error && body.error.code) || 'INTERNAL';
    // signed in again in another tab: the token of this page is old
    if (code.startsWith('CSRF') && !retried) { me = await api('GET', '/me'); return api(method, path, json, true, signal); }
    const text = res.status === 401 ? 'you are signed out. Sign in to myquiz in another tab, then try again'
      : res.status === 413 ? 'it is too large' : (body && body.error && body.error.message) || code;
    throw Object.assign(new Error(text), { code, status: res.status });
  }

  /** Shows only this text; nothing after it runs. */
  function stop(text) {
    const main = document.createElement('main'); main.className = 'wrap'; main.style.padding = '60px 16px';
    const p = document.createElement('p'); p.textContent = text;
    const a = document.createElement('a'); a.href = '/'; a.textContent = '← myquiz';
    main.append(p, a); document.body.replaceChildren(main);
    return new Promise(() => {});
  }

  const ready = (async () => {
    try { me = await api('GET', '/me'); }
    catch (e) {
      if (e.status === 401) { location.replace('/login?next=' + encodeURIComponent('/skills')); return new Promise(() => {}); }
      throw e;
    }
    if (me.role !== 'admin') return stop('Only an admin can open the skill workshop.');
    return me;
  })();
  // the workshop itself starts once we know who is there
  ready.then(() => { const s = document.createElement('script'); s.src = '/skills/workshop.js'; document.body.append(s); },
    e => { if (document.getElementById('dbst2')) document.getElementById('dbst2').textContent = 'The workshop could not start: ' + e.message + '. Reload the page to try again.'; });

  // ---------- documents ----------
  const docs = new Map(), subs = new Set();
  let since = 0, opened = null, queue = Promise.resolve();
  // the server may order the fields of a document differently: compare without the order
  const canon = v => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v;
  const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
  const copy = v => JSON.parse(JSON.stringify(v));
  const parentOf = path => path.slice(0, path.lastIndexOf('/')), idOf = path => path.slice(path.lastIndexOf('/') + 1);
  /** Requests run one after another, so a poll never brings back what a save has just replaced. */
  const inTurn = f => { const p = queue.then(f); queue = p.catch(() => {}); return p; };

  const docSnap = path => { const v = docs.get(path); return { id: idOf(path), ref: { id: idOf(path) }, exists: v !== undefined, data: () => v === undefined ? undefined : copy(v) }; };
  const colSnap = path => ({ docs: [...docs.keys()].filter(p => parentOf(p) === path).sort().map(docSnap), metadata: { fromCache: false } });
  function apply(changes) {
    const touched = new Set();
    for (const { path, data } of changes) {
      if (data === null ? !docs.has(path) : docs.has(path) && same(docs.get(path), data)) continue;
      if (data === null) docs.delete(path); else docs.set(path, data);
      touched.add(path); touched.add(parentOf(path));
    }
    for (const s of [...subs]) if (touched.has(s.path)) s.tell();
  }
  const poll = () => inTurn(async () => { const r = await api('GET', '/workshop/docs?since=' + since); since = r.version; apply(r.docs); });
  function open() {
    if (!opened) {
      opened = ready.then(poll);
      opened.then(() => setInterval(() => { if (!document.hidden) poll().catch(() => {}); }, POLL_MS), () => { opened = null; });
    }
    return opened;
  }
  function subscribe(path, snap, cb, err) {
    const s = { path, tell: () => { try { cb(snap(path)); } catch (e) { console.error(e); } } };
    let live = true;
    open().then(() => { if (live) { subs.add(s); s.tell(); } }, e => err && err(e));
    return () => { live = false; subs.delete(s); };
  }
  const url = path => '/workshop/docs/' + path.split('/').map(encodeURIComponent).join('/');
  const write = (method, path, val, after) => { const sent = val === undefined ? undefined : copy(val); return inTurn(async () => { await api(method, url(path), sent); apply([{ path, data: after(sent) }]); }); };
  const db = {
    doc: path => ({
      get: () => open().then(() => docSnap(path)),
      onSnapshot: (cb, err) => subscribe(path, docSnap, cb, err),
      set: val => write('PUT', path, val, v => v),
      update: val => write('PATCH', path, val, v => ({ ...docs.get(path), ...v })),
      delete: () => write('DELETE', path, undefined, () => null),
    }),
    collection: path => ({ get: () => open().then(() => colSnap(path)), onSnapshot: (cb, err) => subscribe(path, colSnap, cb, err) }),
  };

  const skill = id => '/workshop/skills/' + encodeURIComponent(id);
  return {
    db: () => open().then(() => db),
    /** Every saved document of a backup file: the arena's rooms are left out. */
    backup: async () => { await poll(); return { format: 'myquiz-skill-workshop', at: new Date().toISOString(), docs: Object.fromEntries([...docs].filter(([p]) => !p.startsWith('rooms/')).sort(([a], [b]) => a < b ? -1 : 1)) }; },
    restore: async list => { await inTurn(() => api('POST', '/workshop/import', { docs: list })); await poll(); },
    published: () => ready.then(() => api('GET', '/workshop/published')),
    /** `signal` stops the test fights on the server too. */
    check: (id, body, signal) => api('POST', skill(id) + '/check', body, false, signal),
    /** Balancing also changes the saved skill, so the documents are read again. */
    publish: async (id, body) => { const r = await inTurn(() => api('POST', skill(id) + '/publish', body)); await poll().catch(() => {}); return r; },
    unpublish: id => api('DELETE', skill(id) + '/publish'),
  };
})();
