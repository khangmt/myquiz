import './config.js';
import { loadEngine } from './engine.js';
import { Stage, loadArt, drawFightFrame, drawStanding, loadCasterSheets, loadMap, MAPS, MS } from './stage.js';
import { RULES, ALL_TEAMS, TEAM_NAME, slotQuad, LOOK, LOOKS, lookOf, BOARD, slotNo, spotOf, roundType, ROUND_NAME, isOwner, owners } from './game.js';

const E = await loadEngine('arena.wasm');
// The skills of this game: the built-in ones, or the pack published in the skill workshop that the game started with.
let SK = {}, ICON = {}, packShown = -1; const packs = new Map([[0, Promise.resolve()]]);
function useCatalog(rev) {
  if (rev === packShown) return; packShown = rev;
  const skills = E.catalog(rev).skills; SK = Object.fromEntries(skills.map(k => [k.id, k]));
  ICON = Object.fromEntries(skills.map(k => { const im = new Image(); im.src = k.icon || `${globalThis.ARENA_ART}skill-icons/${k.id}.png`; return [k.id, im]; }));
  TXT.clear();   // tags already drawn show the old names and icons
}
// Fetches a pack once and hands it to the engine; a failed download can be tried again.
function loadPack(rev) {
  if (!packs.has(rev)) packs.set(rev, fetch(`/api/v1/battle/packs/${rev}`).then(r => { if (!r.ok) throw new Error('pack ' + rev + ': ' + r.status); return r.text(); })
    .then(t => { E.pack(rev, t); }).catch(e => { packs.delete(rev); throw e; }));
  return packs.get(rev);
}
const $ = id => document.getElementById(id);
// myquiz: the game server owns the battle. This window joins the game as its host (same login cookie), draws the
// server's state (battle:state) and replays the fights it sends (battle:fight) with the same engine, which gives the
// same fight from the same input.
const PIN = new URLSearchParams(location.search).get('pin') || '';
const S = { code: PIN, phase: 'lobby', serverPhase: 'lobby', q: 0, players: {}, wins: { A: 0, B: 0 }, deadline: 0, teams: ['A', 'B'],
  settings: { pattern: RULES.pattern, grid: true }, result: null, results: [], quiz: false, themes: {}, themeData: {}, outcome: null, on: false, chosen: {} };
S.themeData = await fetch('themes.json').then(r => r.json()).catch(() => ({ '': { name: 'Không chủ đề', battle: {}, shop: {} } }));
const PATTERNS = { std: ['pvp', 'pve', 'pvp', 'boss'], pvp: ['pvp'], pve: ['pve', 'pvp'], boss: ['pvp', 'pvp', 'boss'] };
const MAXOWN = RULES.owners;
const CLUB = { A: { bar: '#4aa3ff', name: '#bfe0ff' }, B: { bar: '#ff6a92', name: '#ffd0dc' }, C: { bar: '#4fd17a', name: '#c9f5d5' }, D: { bar: '#ffc43d', name: '#ffeab0' }, M: { bar: '#ff9a3c', name: '#ffd9a8' } };
// the game's teams (the host picks 2–4 in the lobby); with 3–4 a pvp round is one free-for-all
let TEAMS = ['A', 'B']; const SHORT = { A: 'Lam', B: 'Hồng', C: 'Lục', D: 'Vàng' };
// each team's theme is its captain's pick (on the phone); the host only shows them
const themeOf = t => (S.themes[t] && S.themes[t].id) || '';
const themeHasChosen = t => !!(S.themeData[themeOf(t)] && S.themeData[themeOf(t)].chosen);
const themeName = t => (S.themeData[themeOf(t)] || {}).name || 'Bình Thường';
// colours by real team: mobs and the boss 'M'; in a boss free-for-all the engine puts team B's units on side 'C'
const clubOf = u => CLUB[u.club] ? u.club : u.mob ? 'M' : u.team === 'C' ? 'B' : CLUB[u.team] ? u.team : 'A';
let fight = null, fight2 = null, speed = 1, MAP_THEME = new URLSearchParams(location.search).get('map') || 'glade';

// ---------- connection ----------
let ws = null, reqId = 1, clockSkew = 0, lastFightQ = 0; const acks = new Map();
function send(t, d = {}) { return new Promise(res => { if (!ws || ws.readyState !== 1) return res({ ok: false, code: 'OFFLINE' }); const id = reqId++; acks.set(id, res); ws.send(JSON.stringify({ t, id, d })); }); }
function setLink(text) { $('quizLink').textContent = text; }
function connect(wait = 500) {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = async () => { const a = await send('host:attach', { pin: PIN });
    if (!a.ok) { setLink(a.code === 'UNAUTHENTICATED' ? 'Sign in on the quiz page first' : a.code === 'FORBIDDEN' ? 'Only the host can open the arena' : 'Game not found'); return; }
    setLink('Game ' + PIN); wait = 500; const t0 = Date.now(), p = await send('time:ping', { clientSentAt: t0 }); if (p.ok) clockSkew = p.d.serverNow - (t0 + Date.now()) / 2; };
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.t === 'ack') { const r = acks.get(m.id); if (r) { acks.delete(m.id); r(m); } return; } onPush(m.t, m.d); };
  ws.onclose = () => { setLink('Reconnecting…'); for (const r of acks.values()) r({ ok: false, code: 'OFFLINE' }); acks.clear(); setTimeout(() => connect(Math.min(wait * 2, 8000)), wait); };
}
function onPush(t, d) {
  if (t === 'battle:state') onState(d);
  else if (t === 'battle:fight') onFight(d);
  else if (t === 'battle:result') { S.nextWins = d.wins || S.nextWins; if (S.phase !== 'fight') { S.wins = S.nextWins; renderHeader(); } }
  else if (t === 'game:ended') setLink('Game over');
}
function onState(d) {
  S.serverOwners = true; S.manualOwners = !!d.manualOwners; S.captains = d.captains || {}; S.on = !!d.on; if (!d.on) { S.players = {}; changed(); return; }
  if (Array.isArray(d.teams) && d.teams.join() !== TEAMS.join()) { TEAMS = d.teams.filter(t => ALL_TEAMS.includes(t)); S.teams = TEAMS; SLOTS = null; }
  S.serverPhase = d.phase; S.q = d.q || 0; S.themes = (d.theme && typeof d.theme === 'object' && !d.theme.id) ? d.theme : {}; S.nextWins = d.wins || S.nextWins; if (S.phase !== 'fight') S.wins = S.nextWins || S.wins;   // the win count changes only when the fight has played here S.chosen = d.chosen || {};
  S.settings.pattern = d.pattern || S.settings.pattern; S.settings.ffa = d.ffa; S.settings.turbo = d.turbo || 1; S.deadline = d.endsAt ? d.endsAt - clockSkew : 0; S.setupAt = d.setupAt ? d.setupAt - clockSkew : 0;
  S.players = Object.fromEntries((d.players || []).map(p => [p.id, { ...p, owner: !!p.owner, role: p.melee ? 'melee' : 'ranged', points: { str: 0, int: 0, agi: 0 }, bench: [] }]));
  // the server's phase drives the screen, except while a fight is still playing here
  if (!(S.phase === 'fight' && fight) && !(S.phase === 'result' && d.phase === 'result')) { S.phase = d.phase; if (d.phase !== 'result') { fight = null; fight2 = null; setSplit(false); } }
  if (d.pack) loadPack(d.pack).then(() => { if (!fight) useCatalog(d.pack); }, () => {});   // early, so the first fight does not wait for it
  changed();
}
let pending = false; function changed() { renderSide(); renderHeader(); }
function tellQuiz() { }
function sendSettings(extra) { send('host:battle', { on: true, pattern: S.settings.pattern, ffa: S.settings.ffa !== false, ...extra }).then(a => { if (!a.ok) alert('Not changed: ' + a.code); }); }

// ---------- flow ----------
// a fight arrives from the server: replay it here (same input, same fight), then show the server's outcome
let serverFight = null, fightLoading = 0;
async function onFight(d) {
  if (!d || !d.plans || d.q === lastFightQ && (fight || fightLoading === d.q)) return; lastFightQ = d.q; serverFight = d;
  fightLoading = d.q; const rev = Math.max(0, ...d.plans.map(pl => pl.setup.pack || 0));
  for (let k = 0; ; k++) {
    try { await loadPack(rev); break; } catch (e) {
      if (lastFightQ !== d.q) return;
      if (k === 4) { console.warn(e); setLink('Could not load the skills of this game: reload this page'); fightLoading = 0; return; }
      await new Promise(r => setTimeout(r, 500 * 2 ** k));
    }
  }
  if (lastFightQ !== d.q) return; fightLoading = 0; useCatalog(rev);
  const t0 = performance.now(); S.results = d.plans.map(pl => ({ ...E.battle(pl.setup), team: pl.team, label: pl.label, turbo: pl.setup.turbo || 1 })); const ms = performance.now() - t0;
  S.results.forEach((r, i) => { r.computeMs = ms / S.results.length; const s = (d.results || [])[i]; if (s && (s.winner !== r.winner || Math.abs(s.secs - r.secs) > 0.01)) console.warn('fight differs from the server', s, r.winner, r.secs); });
  S.phase = 'fight'; S.deadline = 0; S.fi = 0; S.outcome = null;
  if (isSplit()) playBoth(); else playFight(0);
}
function startFight() { send('host:fight').then(a => { if (!a.ok && a.code !== 'STALE') alert('Could not start the fight: ' + a.code); }); }
function settleHere() { S.outcome = serverFight && serverFight.outcome; S.phase = 'result'; S.wins = S.nextWins || S.wins; changed(); }
// mob rounds with both teams: the two fights play at the same time, side by side (each half has its own stage and camera)
// with 3–4 teams the hunts play two at a time (A and B, then C and D)
const isSplit = () => S.results.length >= 2 && S.results.every(r => r.mode === 'pve');
const newFight = (res, k, st) => ({ res, k, S: st, t: 0, last: performance.now(), ei: 0, fx: [], nums: [], act: {}, died: {}, hit: {}, done: false });
function playBoth(k = 0) {
  if (!S.results[k + 1]) { playFight(k); return; }   // an odd one out plays alone
  setSplit(true); $('stageWrap').classList.add('wait'); S.result = S.results[k]; S.fi = k + 1;   /* hide both halves until both are drawn once: no old picture in between */
  fight = newFight(S.results[k], k, ST); fight2 = newFight(S.results[k + 1], k + 1, stage2());
  const p0 = performance.now(); changed();
  Promise.all([prepareFight(fight), prepareFight(fight2)]).then(() => { requestAnimationFrame(() => requestAnimationFrame(() => $('stageWrap').classList.remove('wait'))); const ms = performance.now() - p0; S.results.forEach(r => r.prepMs = ms / 2); changed(); });
}
function playFight(k) {
  setSplit(false); fight2 = null;
  const res = S.results[k]; S.result = res; S.fi = k;
  fight = newFight(res, k, ST);
  const p0 = performance.now(); changed(); prepareFight(fight).then(() => { res.prepMs = performance.now() - p0; changed(); });
}
function finishFight(f = fight) {
  if (!f || f.done) return; f.done = true;
  if (fight2) { changed(); if (fight.done && fight2.done) { const k = fight2.k + 1; setTimeout(() => { if (S.phase !== 'fight') return; if (k < S.results.length) playBoth(k); else settleHere(); }, 1500 / speed); } return; }
  if (fight.k + 1 < S.results.length) { const k = fight.k + 1; setTimeout(() => { if (S.phase === 'fight') playFight(k); }, 1800 / speed); changed(); return; }
  settleHere();
}
setInterval(() => {
  renderTimer();
}, 250);

// ---------- side panel ----------
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let face = p => p.race ? `<img src="img/${LOOK[p.race]}.png" alt="">` : '<span style="width:22px;text-align:center">?</span>';
// hero owners: the host stars up to 5 players per team; a team of 5 or fewer owns all its heroes
const star = (p, pick) => { const own = isOwner(S, p), auto = own && !p.owner; return pick ? `<button class="mv own${own ? ' on' : ''}" data-own="${p.id}" title="${auto ? 'Owner (team has 5 or fewer players)' : own ? 'Hero owner: tap to remove' : 'Make a hero owner'}">${own ? '★' : '★'}</button>` : own ? '<span title="Hero owner">★</span>' : ''; };
function roster(move, pick = move) {
  const mem = t => Object.values(S.players).filter(p => p.team === t).sort((a, b) => isOwner(S, b) - isOwner(S, a));
  return `<div class="teams">${TEAMS.map(t => `<div class="col"><b class="${t}">${TEAM_NAME[t]}</b> <span class="muted">${mem(t).length} · ★ ${owners(S, t).length}/${MAXOWN}</span>
    ${mem(t).map(p => `<div class="pl">${star(p, pick)}${face(p)}<span>${S.captains && S.captains[p.team] === p.id ? '★★ ' : ''}${esc(p.name)}${p.bot ? ' 🤖' : ''}</span>${pick && isOwner(S, p) && !(S.captains && S.captains[p.team] === p.id) ? `<button class="mv" data-cap="${p.id}" title="Make team captain (sets the team target and the theme's champion)">★★</button>` : ''}
      ${S.phase === 'setup' ? `<span class="muted">${p.ready ? '✔' : '…'}</span>` : `<span class="muted">Lv ${p.level}</span>`}
      ${move ? `<button class="mv" data-mv="${p.id}" title="Move to the next team">⇄</button>` : ''}</div>`).join('')}</div>`).join('')}</div>`;
}
function renderSide() {
  document.body.classList.toggle('fighting', S.phase === 'fight');
  const el = $('side'); let h = '';
  if (!S.on) {
    h = `<h3>Battle Mode is off</h3><p class="muted">Turn it on in the lobby: the students' answers then power their heroes, and a team fight plays here after every question.</p>
      <div class="row"><button class="main" id="turnOn">Turn Battle Mode on</button></div>`;
  } else if (S.phase === 'lobby') {
    h = `<h3>Game ${esc(S.code)}: players join on the quiz page</h3>
      <p class="muted">Students join with the PIN as usual and pick a hero on their phone. Run the quiz from the Quiz tab; this Arena tab opens by itself when the hero setup starts.</p>
      <p class="muted"><b>Hero leaders ★</b> control the heroes; everyone else just answers the quiz, and their answers still power their team.
        ${S.manualOwners ? 'You picked the leaders: tap ★ to change (up to ' + MAXOWN + ' per team).' : 'Now automatic: the first ' + MAXOWN + ' players of each team. Tap ★ to pick the leaders yourself.'} ⇄ moves a player to the next team. Players can also pick their team on their phone.</p>
      ${roster(true)}
      ${S.manualOwners ? '<div class="row"><button class="sec" id="autoOwn">Back to automatic leaders</button></div>' : ''}
      <div class="row"><label>Rounds <select id="pat">${Object.entries({ std: 'PvP, săn quái, PvP, boss', pvp: 'Chỉ PvP', pve: 'Săn quái, PvP', boss: 'PvP, PvP, boss' }).map(([k, n]) => `<option value="${k}"${PATTERNS[k].join() === S.settings.pattern.join() ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
</div>
      <p class="muted"><b>Themes:</b> ${TEAMS.map(t => `${TEAM_NAME[t]}: ${S.themes[t] && !S.themes[t].picked && !themeOf(t) ? 'choosing…' : esc(themeName(t))}`).join(' · ')}. Each team's captain ★★ draws 3 theme cards on their phone and picks one.</p>
      <div class="row"><label>Teams <select id="nteams">${[2, 3, 4].map(n => `<option value="${n}"${n === TEAMS.length ? ' selected' : ''}>${n}</option>`).join('')}</select></label></div>
      ${TEAMS.length > 2 ? '<p class="muted">PvP rounds: all teams fight at once and the last team standing wins. Monster hunts: one fight per team. Boss rounds: every team against the boss.</p>' : ''}
      <div class="row"><label><input type="checkbox" id="ffa" ${S.settings.ffa === false ? '' : 'checked'} style="width:auto"> Boss rounds: the teams can also hit each other</label></div>
      <div class="row"><label title="Each hero and boss skill plays this many times per cast. MP and cooldown are paid once.">Turbo mode <select id="turbo">${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${n === (S.settings.turbo || 1) ? ' selected' : ''}>${n === 1 ? 'Off' : '×' + n}</option>`).join('')}</select></label></div>
      <div class="row"><label>Map <select id="map">${Object.entries(MAPS).map(([k, m]) => `<option value="${k}"${k === MAP_THEME ? ' selected' : ''}>${m.name}</option>`).join('')}</select></label></div>
      <div class="row"><button class="sec" id="turnOff">Turn Battle Mode off</button></div>
      <p class="muted">New players join the smaller team. On a team of more than ${MAXOWN}, the first ${MAXOWN} to join own the heroes; everyone's answers count.</p>`;
  } else if (S.phase === 'question') {
    h = `<h3>Q${S.q + 1}: students are answering</h3><p class="muted">When the answers are revealed on the quiz page, the hero setup starts on the phones.</p>${roster(false)}`;
  } else if (S.phase === 'setup') {
    const ps = owners(S).filter(p => p.race);
    h = `<h3>Setup: ${ps.filter(p => p.ready).length}/${ps.length} ready <span class="pill">${ROUND_NAME[roundType(S)]}</span></h3>
      <p class="muted">Players learn skills, place their hero and add attribute points on their phones, also while the next question runs. Ask them to press Ready, then press Battle start: it uses everyone's setup as it is now.</p>
      <div class="row"><button class="main" id="go">Battle start</button></div>
      <div class="teams">${TEAMS.map(t => { const m = ps.filter(p => p.team === t); return `<div class="col"><b class="${t}">${TEAM_NAME[t]}</b> <span class="muted">${m.filter(p => p.ready).length}/${m.length} ready</span></div>`; }).join('')}</div>
      <p class="muted">Heroes, skills and positions stay hidden until the fight starts. Students pick a numbered square for their hero on their phone.</p>`;
  } else if (S.phase === 'fight' || S.phase === 'result') {
    const r = S.result, mode = r.mode || 'pvp'; const heroes = S.results.slice(0, S.phase === 'fight' ? S.fi + 1 : S.results.length).flatMap(x => x.units.filter(u => !u.summon)).sort((a, b) => b.stat.dmg - a.stat.dmg);
    const what = mode === 'pve' ? (fight2 ? `${ROUND_NAME.pve}: ${TEAM_NAME[fight.res.team]} · ${TEAM_NAME[fight2.res.team]}` : `${ROUND_NAME.pve}: ${TEAM_NAME[r.team]} (${S.fi + 1}/${S.results.length})`) : ROUND_NAME[mode];
    h = `<h3>${S.phase === 'fight' ? what : 'Result'}</h3>
      <div class="row">Speed ${[1, 2, 4].map(v => `<button class="sec ${speed === v ? 'on' : ''}" data-sp="${v}">${v}×</button>`).join('')}${S.phase === 'fight' ? '<button class="sec" id="skip">Skip ⏭</button>' : ''}</div>
      ${S.phase === 'result' && S.outcome ? `<p><b class="${S.outcome.cls}">${esc(S.outcome.title)}</b> · ${esc(S.outcome.sub)}</p>
        <p class="muted">Press Next on the quiz page for the next question.</p>` : ''}
      <table><tr><th>Hero</th><th>Dmg</th><th>Heal</th><th>KO</th><th>Taken</th></tr>${heroes.map(u => `<tr><td class="${clubOf(u)}">${esc(u.name)}</td><td>${u.stat.dmg}</td><td>${u.stat.heal}</td><td>${u.stat.kills}</td><td>${u.stat.taken}</td></tr>`).join('')}</table>
      ${new URLSearchParams(location.search).has('debug') ? `<p class="muted">Engine: ${r.frames.length - 1} steps of 100 ms (${r.secs} s of fight) worked out in ${r.computeMs.toFixed(0)} ms, drawing prepared in ${(r.prepMs || 0).toFixed(0)} ms. The fight then plays back in real time.</p>` : ''}`;
  }
  el.innerHTML = h;
  const on = (id, f) => { const b = $(id); if (b) b.onclick = f; };
  on('turnOn', () => sendSettings({})); on('turnOff', () => send('host:battle', { on: false }));
  const pt = $('pat'); if (pt) pt.onchange = () => { S.settings.pattern = PATTERNS[pt.value]; sendSettings({}); };
  const ms = $('map'); if (ms) ms.onchange = async () => { const was = MAP_THEME, k = MAP_THEME = ms.value, ok = await loadMap(ART, k); if (MAP_THEME !== k) return;   // another map was picked meanwhile
    if (!ok) { MAP_THEME = was; const m = $('map'); if (m) m.value = was; return; }
    ST.setMap(k); if (ST2) ST2.setMap(k);
    if (fight) return layout();   // the picture arrived after the fight began: two stages may share the screen
    ov.width = cv.width; ov.height = cv.height; makeBoards(); };
  const nt = $('nteams'); if (nt) nt.onchange = () => sendSettings({ teams: +nt.value });
  const tb = $('turbo'); if (tb) tb.onchange = () => sendSettings({ turbo: +tb.value });
  const fa = $('ffa'); if (fa) fa.onchange = () => { S.settings.ffa = fa.checked; sendSettings({}); };
  on('go', startFight); on('skip', () => { for (const f of [fight, fight2]) if (f) f.t = f.res.frames.length * 100; });
  el.querySelectorAll('[data-sp]').forEach(b => b.onclick = () => { speed = +b.dataset.sp; renderSide(); });
  const hero = d => send('host:hero', d).then(a => { if (!a.ok) alert(a.code === 'TEAM_FULL' ? `That team already has ${MAXOWN} leaders.` : 'Not changed: ' + a.code); });
  el.querySelectorAll('[data-own]').forEach(b => b.onclick = () => { const p = S.players[b.dataset.own]; if (p) hero({ id: p.id, owner: !isOwner(S, p) }); });
  el.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => { const p = S.players[b.dataset.mv]; if (p) hero({ id: p.id, team: TEAMS[(TEAMS.indexOf(p.team) + 1) % TEAMS.length] }); });
  el.querySelectorAll('[data-cap]').forEach(b => b.onclick = () => hero({ id: b.dataset.cap, captain: true }));
  on('autoOwn', () => hero({ auto: true }));
}
function renderHeader() {
  $('phase').textContent = S.on ? { lobby: 'Lobby', question: 'Question', setup: 'Setup', fight: 'Fight!', result: 'Result' }[S.phase] : 'Battle Mode off';
  $('qinfo').textContent = (S.q ? 'Q' + S.q + ' · ' + ROUND_NAME[roundType(S)] : 'Game ' + S.code) + (S.on && S.settings.turbo > 1 ? ' · Turbo ×' + S.settings.turbo : '') + (TEAMS.some(t => themeOf(t)) ? ' · ' + TEAMS.map(t => SHORT[t] + ': ' + themeName(t)).join(', ') : '');
  const md = S.result && S.result.mode || 'pvp'; $('hpAn').textContent = md === 'pvp' ? 'Lam' : md === 'boss' ? 'Anh hùng' : TEAM_NAME[S.result.team]; $('hpBn').textContent = md === 'pvp' ? 'Hồng' : md === 'boss' ? 'Boss' : fight2 ? TEAM_NAME[fight2.res.team] : 'Quái';
  // free-for-all: a bar for every team
  const many = md === 'pvp' && TEAMS.length > 2; $('thpC').style.display = many && TEAMS.includes('C') ? '' : 'none'; $('thpD').style.display = many && TEAMS.includes('D') ? '' : 'none';
  $('wins').textContent = TEAMS.length > 2 ? 'Wins · ' + TEAMS.map(t => `${SHORT[t]} ${S.wins[t] || 0}`).join(' · ') : `Wins · Lam ${S.wins.A || 0} : ${S.wins.B || 0} Hồng`;
  const b = $('banner');
  if (S.phase === 'result' && S.outcome) { const o = S.outcome; b.hidden = false; b.className = 'banner ' + o.cls; b.innerHTML = esc(o.title) + `<small>${esc(o.sub)}</small>`; }
  else if (S.phase === 'fight' && fight && !fight2 && fight.done && fight.k + 1 < S.results.length) { b.hidden = false; b.className = 'banner'; const r = fight.res;
    b.innerHTML = `${TEAM_NAME[r.team]}: ${cleared(r) ? 'dọn sạch sau ' + r.secs + ' s' : 'chưa dọn xong'}<small>Tiếp theo: ${TEAM_NAME[S.results[fight.k + 1].team]}</small>`; }
  else if (S.phase === 'setup') { const ps = owners(S).filter(p => p.race); b.hidden = false; b.className = 'banner setup';
    // one line at the top, so the boards and their numbers stay in sight
    b.innerHTML = `⚔ Set up your heroes and press Ready! <span class="up" id="upT">${upText()}</span> <span class="rd">${ps.filter(p => p.ready).length}/${ps.length} ready</span><small>Chuẩn bị tướng rồi bấm Sẵn sàng</small>`; }
  else b.hidden = true;
  halfBanners();
}
// split screen: each half says how its team did once its fight is over
// a mob wave counts as cleared only when no mob is left standing at the end (a fight that runs out of time is not)
const cleared = r => { const L = r.frames[r.frames.length - 1]; return !r.units.some((u, i) => u.mob && L[i] && (L[i][4] & 1)); };
function halfBanners() { [fight, fight2].forEach((f, k) => { const e = $('hb' + k); if (!fight2 || !f || !f.done || S.phase !== 'fight') { e.hidden = true; return; }
  const r = f.res, won = cleared(r); e.hidden = false; e.className = 'hb ' + (won ? 'win' : 'lose');
  e.innerHTML = `${TEAM_NAME[r.team]}: ${won ? 'dọn sạch!' : 'hết giờ'}<small>${won ? 'sau ' + r.secs + ' s' : 'còn quái sống'}${(fight.done && fight2.done) ? '' : ' · đợi đội kia'}</small>`; }); }
// setup: the time counts up from the end of the question (the teacher decides when to start the battle)
const upText = () => { if (!S.setupAt) return ''; const s = Math.max(0, Math.floor((Date.now() - S.setupAt) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function renderTimer() {
  if (S.phase === 'setup') { const u = $('upT'); if (u) u.textContent = upText(); }
  let t = ''; if (S.phase === 'setup') t = S.deadline ? Math.max(0, Math.ceil((S.deadline - Date.now()) / 1000)) + 's' : upText();
  if (S.phase === 'fight' && fight) { const m = (fight.res.field || {}).march_ms || 0; t = fight.t < m ? 'Vào trận' : ((fight.t - m) / 1000).toFixed(0) + 's'; }
  $('timer').textContent = t;
}

// ---------- drawing ----------
// The stage uses the art folder (art/ = cultivation_skill_data): its maps, its 13 heroes, its beasts and every skill's own
// pieces (stage.js). Everything costly is done once: the map is painted once per size, sheets are decoded and warmed on the
// GPU before the fight plays, tinted pieces are recoloured once, text becomes bitmaps once, team HP % per frame is worked out
// when the fight arrives. A frame is then only drawImage calls.
const cv = $('cv'), ov = $('ov'), octx = ov.getContext('2d');
const ART = await loadArt();
const ST = new Stage(ART, { cv });
const params = new URLSearchParams(location.search);
if (!await loadMap(ART, MAP_THEME)) MAP_THEME = 'glade';
ST.setMap(MAP_THEME);
await loadCasterSheets(ST, LOOKS);
face = p => p.race ? `<img src="${globalThis.ARENA_ART}thumbs/${lookOf(p)}.png" alt="">` : '<span style="width:22px;text-align:center">?</span>';
const TXT = new Map();
useCatalog(0);
function txt(text, col, size, weight = 700) {
  const px = Math.max(10, Math.round(size)); const key = text + '|' + col + '|' + px + weight; let c = TXT.get(key); if (c) return c;
  if (TXT.size > 1500) TXT.clear(); const font = `${weight} ${px}px system-ui,sans-serif`; octx.font = font; const w = octx.measureText(text).width;
  c = document.createElement('canvas'); c.width = Math.ceil(w + 8); c.height = Math.ceil(px * 1.4); const g = c.getContext('2d'); g.font = font; g.textBaseline = 'middle'; g.lineWidth = 3; g.lineJoin = 'round'; g.strokeStyle = '#000c';
  g.strokeText(text, 4, c.height / 2); g.fillStyle = col; g.fillText(text, 4, c.height / 2); TXT.set(key, c); return c;
}
const blitC = (c, x, y) => octx.drawImage(c, Math.round(x - c.width / 2), Math.round(y - c.height / 2));
// a cast shows the skill's icon (battle-art/skill-icons, the workshop's pick) before its name; until the icon loads, the name alone
function castTag(k, size, times = 1) {   // times: turbo mode, how often the skill plays
  const t = txt(k.name + (times > 1 ? ' ×' + times : ''), '#ffe9a8', size), im = ICON[k.id]; if (!im || !im.complete || !im.naturalWidth) return t;
  const s = Math.round(size * 1.35), key = 'ic|' + k.id + '|' + s + '|' + t.width; let c = TXT.get(key); if (c) return c;
  c = document.createElement('canvas'); c.width = s + 2 + t.width; c.height = Math.max(s + 2, t.height); const g = c.getContext('2d'), y = Math.round((c.height - s) / 2);
  g.fillStyle = '#000c'; g.fillRect(0, y - 1, s + 2, s + 2); g.imageSmoothingEnabled = false; g.drawImage(im, 1, y, s, s);
  g.drawImage(t, s + 2, Math.round((c.height - t.height) / 2)); TXT.set(key, c); return c;
}
function layout() { ST.layout(); if (ST2 && fight2) ST2.layout(); const dpr = Math.min(devicePixelRatio || 1, 2), r = ov.getBoundingClientRect(); ov.width = Math.round(r.width * dpr); ov.height = Math.round(r.height * dpr);
  OX2 = fight2 ? Math.round((cv2.getBoundingClientRect().left - r.left) * dpr) : 0; TXT.clear(); for (const f of [fight, fight2]) if (f && f.ready) labels(f); }
let ST2 = null, OX2 = 0; const cv2 = $('cv2');
// the right half's stage: its own canvas and GPU context, the same painted map (shared, not painted twice)
function stage2() { if (!ST2) ST2 = new Stage(ART, { cv: cv2 }); ST2.P = ST.P; ST2.maps = ST.maps; ST2.theme = ST.theme; ST2.map = ST.map; ST2.layout(); layout(); return ST2; }
function setSplit(on) { const w = $('stageWrap'); if (w.classList.contains('split') === on) return; w.classList.toggle('split', on); layout(); }
new ResizeObserver(() => layout()).observe(cv); new ResizeObserver(() => layout()).observe(cv2);

// ---------- camera ----------
// Still (default): one calm view of the whole fight that never moves. Follow: the view tracks the fighters (everyone stays
// in frame). On top of either, the host zooms (buttons, + / −, mouse wheel at the pointer) and moves the view (drag);
// ⟲, 0 or a double-click goes back to the whole fight. The zoom level is kept between fights; the view is re-centred.
const CAM = { mode: localStorage.getItem('arena_cam') === 'follow' ? 'follow' : 'still', z: +localStorage.getItem('arena_camz') || 1, dx: 0, dy: 0, base: null, view: null };
const ZMIN = 0.6, ZMAX = 4, stageWrap = $('stageWrap');
function camShow() { $('camZ').textContent = Math.round(CAM.z * 100) + '%'; $('camStill').classList.toggle('on', CAM.mode === 'still'); $('camFollow').classList.toggle('on', CAM.mode === 'follow'); stageWrap.classList.toggle('grab', CAM.z !== 1 || CAM.dx || CAM.dy); }
// the base view (still, follow or the lobby board) → the shown view: zoom about the base centre, moved by the host, kept on the map
function camApply(v, SS = ST) { const P = SS.P, A = SS.aspect || 1.6; SS._cb = v; if (SS === ST) CAM.base = v; let w = Math.min(v.w / CAM.z, P.PW, P.PH * A); const h = w / A;
  const cx = v.x + v.w / 2 + CAM.dx, cy = v.y + v.w / A / 2 + CAM.dy; let x = Math.max(0, Math.min(P.PW - w, cx - w / 2)), y = Math.max(0, Math.min(P.PH - h, cy - h / 2));
  // a pan past the map edge does not pile up; only the main stage keeps that (the two halves of a split screen
  // would otherwise undo each other's correction every frame, which made the picture shake)
  if (SS === ST) { CAM.dx = x + w / 2 - (v.x + v.w / 2); CAM.dy = y + h / 2 - (v.y + v.w / A / 2); }
  const view = { x, y, w, h }; SS._cv = view; if (SS === ST) CAM.view = view; return view; }
function camZoom(z, mx, my, SS = ST) {   // mx, my: fraction (0..1) of that stage's canvas that stays put, default the middle
  const v = SS._cv, B = SS._cb, nz = Math.max(ZMIN, Math.min(ZMAX, z)); if (!v || !B) { CAM.z = nz; camShow(); return; }
  const fx = mx ?? 0.5, fy = my ?? 0.5, px = v.x + fx * v.w, py = v.y + fy * v.h, A = SS.aspect || 1.6, w = B.w / nz, h = w / A;
  CAM.z = nz; CAM.dx = (px - fx * w + w / 2) - (B.x + B.w / 2); CAM.dy = (py - fy * h + h / 2) - (B.y + B.w / A / 2);
  if (Math.abs(nz - 1) < 0.02 && Math.hypot(CAM.dx, CAM.dy) < 40) { CAM.z = 1; CAM.dx = CAM.dy = 0; }
  localStorage.setItem('arena_camz', CAM.z); camShow(); }
function camReset() { CAM.z = 1; CAM.dx = CAM.dy = 0; localStorage.setItem('arena_camz', 1); camShow(); }
function camMode(m) { CAM.mode = m; CAM.dx = CAM.dy = 0; localStorage.setItem('arena_cam', m); camShow(); }
$('camIn').onclick = () => camZoom(CAM.z * 1.25); $('camOut').onclick = () => camZoom(CAM.z / 1.25); $('camReset').onclick = camReset;
$('camStill').onclick = () => camMode('still'); $('camFollow').onclick = () => camMode('follow');
// the stage under the pointer (the right half in split screen) and the pointer as a fraction of its canvas
const under = e => (fight2 && ST2 && e.clientX >= cv2.getBoundingClientRect().left) ? ST2 : ST;
const rel = (e, SS) => { const r = SS.cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
stageWrap.addEventListener('wheel', e => { if (e.target.closest('.camBar')) return; e.preventDefault(); const SS = under(e), [mx, my] = rel(e, SS); camZoom(CAM.z * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.004), mx, my, SS); }, { passive: false });
let drag = null;
stageWrap.addEventListener('pointerdown', e => { if (e.button !== 0 || e.target.closest('.camBar')) return; drag = { x: e.clientX, y: e.clientY, dx: CAM.dx, dy: CAM.dy }; stageWrap.setPointerCapture(e.pointerId); stageWrap.classList.add('grabbing'); });
stageWrap.addEventListener('pointermove', e => { if (!drag || !CAM.view) return; const r = cv.getBoundingClientRect(), k = CAM.view.w / r.width; /* both halves move together */ CAM.dx = drag.dx - (e.clientX - drag.x) * k; CAM.dy = drag.dy - (e.clientY - drag.y) * k; camShow(); });
const endDrag = () => { drag = null; stageWrap.classList.remove('grabbing'); }; stageWrap.addEventListener('pointerup', endDrag); stageWrap.addEventListener('pointercancel', endDrag);
stageWrap.addEventListener('dblclick', e => { if (!e.target.closest('.camBar')) camReset(); });
addEventListener('keydown', e => { if (e.target.closest && e.target.closest('input,select,textarea')) return;
  if (e.key === '+' || e.key === '=') camZoom(CAM.z * 1.25); else if (e.key === '-' || e.key === '_') camZoom(CAM.z / 1.25); else if (e.key === '0') camReset();
  else if (e.key === 'f' || e.key === 'F') camMode(CAM.mode === 'follow' ? 'still' : 'follow'); });
camShow();

const PERF = window.__perf = { js: [], gap: [], last: 0, on: params.has('perf'), gpu: ST.gpu };
function frame(now) {
  requestAnimationFrame(frame);
  const j0 = performance.now();
  octx.clearRect(0, 0, ov.width, ov.height);
  if ((S.phase === 'fight' || S.phase === 'result') && fight) { if (fight.ready) drawFight(fight, now); if (fight2 && fight2.ready) drawFight(fight2, now); } else drawPreview(now);
  const js = performance.now() - j0; if (S.phase === 'fight' && fight && fight.ready) { PERF.js.push(js); if (PERF.last) PERF.gap.push(now - PERF.last); } PERF.last = now;
  if (PERF.on && PERF.js.length) { const a = PERF.js.slice(-120), g = PERF.gap.slice(-120); const avg = v => v.reduce((x, y) => x + y, 0) / (v.length || 1);
    octx.fillStyle = '#000a'; octx.fillRect(8, 8, 250, 26); octx.fillStyle = '#7f7'; octx.font = '13px ui-monospace,monospace'; octx.textAlign = 'left'; octx.textBaseline = 'alphabetic';
    octx.fillText(`${ST.gpu ? 'GPU' : '2D'} · draw ${avg(a).toFixed(1)} ms · ${(1000 / (avg(g) || 16.7)).toFixed(0)} fps`, 14, 26); }
}
function drawPreview(now) {          // lobby / setup: heroes stand where their players put them
  const ps = (S.phase === 'lobby' ? Object.values(S.players) : owners(S)).filter(p => p.race);
  // the same spots the engine uses (game.js spotOf = wasm battle_json)
  // after the lobby the positions are secret (players change them any time): the board shows only its numbers
  const list = S.phase !== 'lobby' ? [] : ps.map(p => { const o = spotOf(p.team, p.pos, TEAMS.length); return { p, look: lookOf(p), team: p.team, x: o.x, y: o.y, dim: S.phase === 'setup' && !p.ready }; });
  // frame every board: the outermost slots (the back rows, the first and last columns) of every team
  const P = ST.P, sl = slotList(), x0 = Math.min(...sl.map(s => s.x)), x1 = Math.max(...sl.map(s => s.x)), y0 = Math.min(...sl.map(s => s.y)), y1 = Math.max(...sl.map(s => s.y));
  ST.setView(camApply(ST.fit(P.px(x0 - 110, y1), P.py(y0) - 150, P.px(x1 + 110, y1), P.py(y1) + 60)));
  ST.board = BOARD; ST.slots = slotList();
  drawStanding(ST, list, now);
  for (const o of list) { const h = ART.C[o.look] ? ART.C[o.look].ht : 80, [x, y, sc] = ST.toScreen(o.x, o.y, h + 12); blitC(txt((S.captains && S.captains[o.p.team] === o.p.id ? '★★ ' : isOwner(S, o.p) ? '★ ' : '') + o.p.name + (S.phase === 'setup' && o.p.ready ? ' ✔' : ''), (CLUB[o.team] || CLUB.A).name, 14 * ST.cv.width / 1400, 600), x, y); }
}
// once per fight (labels again after a resize)
const TSZ = () => 14 * ST.cv.width / 1400;
// every slot of both boards as field spots with its number, for the board drawn on the ground during lobby / setup
let SLOTS = null; function slotList() { if (SLOTS) return SLOTS; SLOTS = []; for (const t of TEAMS) for (let r = 0; r < BOARD.rows; r++) for (let c = 0; c < BOARD.cols; c++) { const o = spotOf(t, { row: r, col: c }, TEAMS.length); SLOTS.push({ team: t, x: o.x, y: o.y, q: slotQuad(t, TEAMS.length), n: slotNo({ row: r, col: c }), dk: (r + c) % 2 }); } return SLOTS; }
function labels(f) { const R = f.res; f.names = R.units.map(u => u.summon ? null : txt((S.captains && S.captains[u.club] === u.tag ? '★★ ' : '') + (S.chosen && S.chosen[u.club] === u.tag && themeHasChosen(u.club) ? '🌟 ' : '') + u.name, u.tag === 'boss' ? '#ffd75e' : CLUB[clubOf(u)].name, TSZ() * (u.size > 1.2 ? 1.25 : 1), 600)); }
// a boss or mob whose picture is not on the server yet: one of the 11 older enemy looks, always the same one
const spareLook = u => 'E' + String([...u.look].reduce((h, c) => h * 31 + c.charCodeAt(0), 7) % 11 + 1).padStart(2, '0');
async function prepareFight(f) {
  const R = f.res; const n = Math.max(...ALL_TEAMS.map(tm => R.units.filter(u => u.team === tm && !u.summon).length)); f.crowd = n > 8;
  // free-for-all (3–4 teams): one bar per team; otherwise heroes ('A', and a boss free-for-all's 'C'…'E') against side 'B'
  const many = R.mode === 'pvp' && Object.keys(R.hp_pct || {}).length > 2, side = u => many ? u.team : u.team === 'B' ? 'B' : 'A';
  f.hp = {}; for (const tm of many ? TEAMS : ['A', 'B']) { const idx = []; let mx = 0; R.units.forEach((u, i) => { if (side(u) === tm && !u.summon) { idx.push(i); mx += u.max; } });
    f.hp[tm] = R.frames.map(fr => { let hp = 0; for (const i of idx) { const a = fr[i]; if (a && a[4] & 1) hp += R.units[i].max * a[2] / 1000; } return mx ? Math.round(hp / mx * 100) : 0; }); }
  const SS = f.S || ST; if (R.field) SS.setField(R.field.w, R.field.h);
  SS.zoom = 1.5; CAM.dx = CAM.dy = 0;   // follow mode frames everyone, never closer than ~470 px of field; each fight starts centred
  await SS.prepare(R, u => ART.C[u.look] ? u.look : u.summon ? null : u.mob ? spareLook(u) : 'C01');
  labels(f); f.shown = {};
  f.st = { t: 0, pos: [], alpha: [], act: [], face: [], state: [], stun: [], hit: f.hit, i0: 0 };
  f.ready = true; f.last = performance.now();
}
const NUM_PER_UNIT = 3;
const unitHt = u => ART.C[u.look] ? ART.C[u.look].ht : u.summon ? 60 : 76;
function drawFight(f, now) {
  const SS = f.S || ST, ox = f === fight2 ? OX2 : 0; const R = f.res; const dt = Math.max(0, Math.min(100, now - f.last)); f.last = Math.max(f.last, now);
  // once the last blow has fallen the fighters stand still, but its pieces, the fall and the numbers play to their end
  if (!f.done) f.t += dt * speed; else f.after = (f.after || 0) + dt * speed;
  const end = (R.frames.length - 1) * R.frame_ms; const t = Math.max(0, Math.min(f.t, end)), vt = t + (f.after || 0);
  const nsz = TSZ() * 1.2; const F = f.st;
  while (f.ei < R.events.length && R.events[f.ei][0] <= t) { const [et, kind, from, to, amt, what] = R.events[f.ei++];
    if (kind === 'cast' || kind === 'attack') F.act[from] = { kind, t: et };
    else if (kind === 'recast') F.act[from] = { kind: 'cast', t: et };   // turbo mode: the same skill again
    if (kind === 'cast') { const k = SK[what]; const tier = (R.units[from].skills.find(s => s.id === what) || {}).tier || 0;
      if (k && (!f.crowd || tier >= 2)) push(f, { u: from, c: castTag(k, nsz * 0.9, R.units[from].summon ? 1 : R.turbo), t0: et, name: true }); }
    else if (kind === 'dmg' && amt > 0) { F.hit[to] = et; if (!f.crowd || amt >= R.units[to].max * 0.04) push(f, { u: to, c: txt(String(amt), '#ffffff', nsz, 800), t0: et }); }
    else if (kind === 'reflect' && amt > 0 && !f.crowd) push(f, { u: to, c: txt(String(amt), '#c9a3ff', nsz, 800), t0: et });
    else if (kind === 'heal' && amt > 0 && what !== 'theme') push(f, { u: to, c: txt('+' + amt, '#6dff8a', nsz, 800), t0: et });
    else if (kind === 'leech' && amt > 0 && !f.crowd && amt >= R.units[to].max * 0.01) push(f, { u: to, c: txt('+' + amt, '#ff5a6e', nsz * 0.85, 800), t0: et });
    else if (kind === 'jump') { f.jumped = f.jumped || {}; f.jumped[from] = et; push(f, { u: from, c: txt('Nhảy hậu tuyến!', '#ffd84a', nsz), t0: et, name: true }); }
    else if (kind === 'revive') push(f, { u: to, c: txt('Hồi sinh!', '#ffb347', nsz), t0: et, name: true });
    else if (kind === 'kill') { f.died[to] = et; push(f, { u: to, c: txt('Hạ gục!', '#ff6b6b', nsz), t0: et, name: true }); } }
  const fi = Math.min(R.frames.length - 1, Math.floor(t / R.frame_ms)), k = (t - fi * R.frame_ms) / R.frame_ms;
  const A = R.frames[fi], B = R.frames[Math.min(R.frames.length - 1, fi + 1)];
  // header bars: both sides of one fight, or (split) each half's heroes
  for (const tm of fight2 ? ['A'] : Object.keys(f.hp)) { const v = f.hp[tm][fi], bar = fight2 ? (f === fight ? 'A' : 'B') : tm; if (f.shown[tm] !== v) { f.shown[tm] = v; $('hp' + bar).style.width = v + '%'; $('hp' + bar + 't').textContent = v + '%'; } }
  F.t = vt;
  for (let i = 0; i < R.units.length; i++) { const a = A[i]; if (!a) { F.pos[i] = null; continue; } const b = B[i] || a;
    const far = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) > 160; F.pos[i] = far ? (k < 0.5 ? [a[0], a[1]] : [b[0], b[1]]) : [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; const died = f.died[i];
    F.alpha[i] = a[4] & 1 ? 1 : died != null ? Math.max(0, 1 - (vt - died) / 700) : 0; F.face[i] = a[5]; F.state[i] = a[3]; F.stun[i] = a[4] & 2; }
    SS.setView(camApply(CAM.mode === 'follow' ? smoothCam(f, SS.camAt(fi, k), dt) : SS.still, SS)); const order = drawFightFrame(SS, F, R.units, now, now);
  octx.save(); if (fight2) { octx.beginPath(); octx.rect(ox, 0, SS.cv.width, ov.height); octx.clip(); } octx.translate(ox, 0);
  // bars and names on the top layer (over the foliage)
  const boxes = []; for (const i of [...order].reverse()) { const u = R.units[i], a = A[i], P = F.pos[i]; if (!(F.alpha[i] >= 1)) continue;
    const h = unitHt(u) * (u.size || 1), [x, y, sc] = SS.toScreen(P[0], P[1], h + 6);
    const bw = Math.round(44 * sc * (u.size > 1.2 ? 2 : 1)), bx = Math.round(x - bw / 2), bh = Math.max(3, Math.round(4 * sc)), by = Math.round(y);
    octx.fillStyle = '#000a'; octx.fillRect(bx - 1, by - 1, bw + 2, bh * 2); octx.fillStyle = CLUB[clubOf(u)].bar; octx.fillRect(bx, by, Math.round(bw * a[2] / 1000), bh);
    octx.fillStyle = '#5ec8ff'; octx.fillRect(bx, by + bh + 1, Math.round(bw * a[6] / 100), Math.max(1, bh >> 1));
    // names: front heroes first; a name that would cover one already placed moves up once, else it is left out this frame
    if (f.names[i]) { const c = f.names[i], w = c.width, h = c.height; let ny = by - h / 2 - 1;
      for (let k = 0; k < 2; k++) { if (!boxes.some(b => Math.abs(b[0] - x) < (b[2] + w) / 2 - 4 && Math.abs(b[1] - ny) < (b[3] + h) / 2 - 3)) { boxes.push([x, ny, w, h]); blitC(c, x, ny); break; } ny -= h - 2; } } }
  let w = 0; for (const x of f.nums) { if (vt >= x.t0 + 900) { f.per[x.u]--; continue; } f.nums[w++] = x; const P = F.pos[x.u]; if (!P || vt < x.t0) continue; const age = (vt - x.t0) / 900;
    const u = R.units[x.u], h = unitHt(u);
    const [sx_, sy_] = SS.toScreen(P[0], P[1], h + (x.name ? 30 : 18) + age * 30); octx.globalAlpha = 1 - age; blitC(x.c, sx_, sy_); } f.nums.length = w; octx.globalAlpha = 1; octx.restore();
  if (!f.done && f.t >= end) finishFight(f);
}
// follow mode: the view glides toward the fighters (about 0.4 s to catch up) instead of jumping when someone runs out of it
function smoothCam(f, v, dt) { const c = f.cam; if (!c) { f.cam = { ...v }; return f.cam; } const e = 1 - Math.exp(-dt / 400);
  c.x += (v.x - c.x) * e; c.y += (v.y - c.y) * e; c.w += (v.w - c.w) * e; c.h = v.h * c.w / (v.w || 1); return c; }
// at most a few numbers per unit at once: an old one makes room for a new one
function push(f, n) { f.per = f.per || {}; if ((f.per[n.u] || 0) >= NUM_PER_UNIT && !n.name) { const j = f.nums.findIndex(x => x.u === n.u && !x.name); if (j >= 0) { f.nums.splice(j, 1); f.per[n.u]--; } } f.nums.push(n); f.per[n.u] = (f.per[n.u] || 0) + 1; }
// the phones place their hero on the real battle map: a picture of each team's half of the field (from the painted
// map, in the same 2.5D view) with every slot's outline in picture px, sent once per map
let BOARDS = null;
function makeBoards() {
  const P = ST.P, g = ST.map && ST.map.ground; if (!g || !P) return; BOARDS = {};
  const Q = [[-37, -42], [37, -42], [37, 42], [-37, 42]];
  for (const t of TEAMS) {
    const slots = []; for (let r = 0; r < BOARD.rows; r++) for (let c = 0; c < BOARD.cols; c++) { const o = spotOf(t, { row: r, col: c });
      slots.push({ r, c, n: slotNo({ row: r, col: c }), pts: Q.map(([dx, dy]) => [P.px(o.x + dx, o.y + dy) * MS, P.py(o.y + dy) * MS]), ctr: [P.px(o.x, o.y) * MS, P.py(o.y) * MS], sc: P.sc(o.y) }); }
    const xs = slots.flatMap(s => s.pts.map(p => p[0])), ys = slots.flatMap(s => s.pts.map(p => p[1])), pad = 70 * MS;
    const x0 = Math.max(0, Math.min(...xs) - pad), y0 = Math.max(0, Math.min(...ys) - pad * 1.6), x1 = Math.min(g.width, Math.max(...xs) + pad), y1 = Math.min(g.height, Math.max(...ys) + pad * 0.6);
    const W = 720, k = W / (x1 - x0), H = Math.round((y1 - y0) * k), c = document.createElement('canvas'); c.width = W; c.height = H;
    const cx = c.getContext('2d'); cx.imageSmoothingQuality = 'high'; cx.drawImage(g, x0, y0, x1 - x0, y1 - y0, 0, 0, W, H);
    const f = (p) => [Math.round((p[0] - x0) * k), Math.round((p[1] - y0) * k)];
    BOARDS[t] = { img: c.toDataURL('image/jpeg', 0.82), w: W, h: H, enemy: t === 'A' ? 'right' : 'left',
      slots: slots.map(s => ({ r: s.r, c: s.c, n: s.n, pts: s.pts.map(f), ctr: f(s.ctr), sc: +(s.sc * k * MS).toFixed(3) })) };
  }
}
makeBoards();
layout(); changed(); requestAnimationFrame(frame);
connect();
