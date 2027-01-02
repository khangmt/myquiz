"""Plans the skill balance update. Reads the database, writes files, changes nothing.
Usage: PSQL='psql "$URL"' style command in env PSQL_CMD (shell string); python3 plan.py balance.json OUTDIR
Writes OUTDIR/backup.json, OUTDIR/apply.sql, OUTDIR/undo.sql and prints a report."""
import json, os, subprocess, sys, copy
bal = json.load(open(sys.argv[1])); out = sys.argv[2]; os.makedirs(out, exist_ok=True)
def q(sql):
    r = subprocess.run(os.environ['PSQL_CMD'] + ' -X -q -At -v ON_ERROR_STOP=1', shell=True, input=sql, capture_output=True, text=True)
    if r.returncode: sys.exit('psql failed: ' + r.stderr.replace(os.environ.get('DATABASE_URL') or '\0', '***'))
    return r.stdout.strip()
def lit(v):
    s = json.dumps(v, ensure_ascii=False); tag = '$balq$'; assert tag not in s
    return tag + s + tag
rev = int(q('SELECT max(rev) FROM skill_packs;'))
pub = json.loads(q("SELECT coalesce(json_agg(json_build_object('id',id,'data',data,'published_at',published_at,'published_by',published_by) ORDER BY id),'[]') FROM published_skills;"))
docs = json.loads(q("SELECT coalesce(json_agg(json_build_object('path',path,'data',data,'version',version) ORDER BY path),'[]') FROM workshop_docs WHERE path LIKE 'skills/%' OR path LIKE 'pieces/%' OR path = 'config/allies';"))
json.dump({'rev': rev, 'published_skills': pub, 'workshop_docs': docs}, open(out + '/backup.json', 'w'), ensure_ascii=False)
print('newest pack', rev, '| published', len(pub), '| workshop docs saved', len(docs))
if rev != bal['base_rev']: sys.exit('STOP: pack is not %d any more' % bal['base_rev'])
pubd = {r['id']: r['data'] for r in pub}; docd = {r['path']: r for r in docs}
for i, s in bal['skills'].items():
    for k in s['new']:
        v = s['old'].get(k)
        if pubd[i].get(k) != v: sys.exit(f'STOP: {i} {k} differs from pack 85')
num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
def sync(dr, old, new, bad, rat, at):
    """Sets the new numbers in the draft's pieces. Only where the draft is the same piece as the published one."""
    if not isinstance(dr, list) or len(dr) != len(old): bad.append(f'{at}: other pieces ({len(dr) if isinstance(dr, list) else dr} vs {len(old)})'); return
    for n, (l, o, w) in enumerate(zip(dr, old, new)):
        a = f'{at}.{n}'
        if l.get('p') != o.get('p') or l.get('d') != o.get('d'): bad.append(f'{a}: other piece'); continue
        if o.get('share') != w.get('share'):
            x = l.get('share'); y = o.get('share', 100)
            # no share in the draft: publish fills in the piece's own, so there is nothing edited to lose
            try: x in (None, '') or rat.append((a, float(y) / float(x or 1), float(x)))
            except (TypeError, ValueError): bad.append(f'{a}: share {x!r}')
            if 'share' in w: l['share'] = w['share']
            else: l.pop('share', None)  # back to the piece's own 100
        if o.get('ally') != w.get('ally'):
            if not isinstance(l.get('ally'), dict):
                l['ally'] = copy.deepcopy(w['ally'])  # a preset, baked at publish
                if not l.get('beastId'): bad.append(f'{a}: no beast in the draft')
            else:
                for k in set(o['ally']) | set(w['ally']):
                    if o['ally'].get(k) != w['ally'].get(k):
                        if l['ally'].get(k) != o['ally'].get(k): bad.append(f"{a}: beast {k} {l['ally'].get(k)!r}, published {o['ally'].get(k)!r}")
                        l['ally'][k] = w['ally'][k]
        for k in set(o) | set(w):
            if k not in ('share', 'ally', 'hit') and o.get(k) != w.get(k):
                if l.get(k, o.get(k)) != o.get(k): bad.append(f'{a}: {k} {l.get(k)!r}, published {o.get(k)!r}')
                if k in w: l[k] = w[k]
                else: l.pop(k, None)
        if o.get('hit'): sync(l.get('hit'), o['hit'], w['hit'], bad, rat, a + '.hit')
up, skipped = {}, {}
for i, s in bal['skills'].items():
    r = docd.get('skills/' + i)
    if not r or not r['data']: skipped[i] = ['no workshop copy']; continue
    d = copy.deepcopy(r['data']); notes = []
    for t in range(4):
        keep = copy.deepcopy((d.get('tiers') or [])[t]) if t < len(d.get('tiers') or []) else None
        bad, rat = [], []
        if keep is None: bad.append('level missing')
        else:
            sync(d['tiers'][t], s['old']['tiers'][t], s['new']['tiers'][t], bad, rat, f'T{t+1}')
            # one common factor = scaled at publish; anything else = edited since
            if rat:
                # shares were rounded: whole numbers from 10, one decimal below
                m = sorted(r for _, r, _ in rat)[len(rat) // 2]
                for a, f, x in rat:
                    if abs(f * x - m * x) > max(1.01 if f * x >= 10 else .11, .02 * f * x): bad.append(f'{a}: share {x:g}, published {f*x:g}')
        if bad:
            if keep is not None: d['tiers'][t] = keep
            notes += bad
    for t in range(4):
        c = d.get('cd')
        if isinstance(c, list) and len(c) == 4:
            try: same = float(c[t]) == float(s['old']['cd'][t])
            except (TypeError, ValueError): same = False
            if same: c[t] = s['new']['cd'][t]
            else: notes.append(f"cd T{t+1}: {c[t]!r}, published {s['old']['cd'][t]}")
        else: notes.append(f'cd is {c!r}'); break
    for k in ('atk', 'range'):  # the casting distance
        if k in s['new']:
            if d.get(k) in (s['old'].get(k), None, ''): d[k] = s['new'][k]
            else: notes.append(f"{k} {d.get(k)!r}, published {s['old'].get(k)!r}")
    if notes: skipped[i] = notes
    if d != r['data']: up[i] = d
print('workshop copies to change:', len(up), '| with parts left alone:', len(skipped))
for i, n in skipped.items(): print(' ', i, '; '.join(n)[:400])
lock = "SELECT pg_advisory_xact_lock(hashtext('workshop'));\n"
def guard(c, m): return f"DO $g$ BEGIN IF NOT ({c}) THEN RAISE EXCEPTION '{m}'; END IF; END $g$;\n"
pack = "INSERT INTO skill_packs (skills) SELECT jsonb_agg(data ORDER BY id)::text FROM published_skills RETURNING rev;\n"
def doc(p, v): return f"UPDATE workshop_docs SET data = {lit(v)}::jsonb, version = nextval('workshop_version'), updated_at = now() WHERE path = '{p}';\n"
f = open(out + '/apply.sql', 'w'); f.write('BEGIN;\n' + lock + guard(f'(SELECT max(rev) FROM skill_packs) = {rev}', 'a newer pack exists'))
for i in up: f.write(guard(f"(SELECT version FROM workshop_docs WHERE path = 'skills/{i}') = {docd['skills/'+i]['version']}", f'{i} was edited meanwhile'))
for i, s in bal['skills'].items(): f.write(f"UPDATE published_skills SET data = data || {lit(s['new'])}::jsonb, published_at = now() WHERE id = '{i}';\n")
f.write(pack)
for i, d in up.items(): f.write(doc('skills/' + i, d))
f.write('COMMIT;\n'); f.close()
f = open(out + '/undo.sql', 'w'); f.write('BEGIN;\n' + lock)
for i in bal['skills']: f.write(f"UPDATE published_skills SET data = {lit(pubd[i])}::jsonb WHERE id = '{i}';\n")
f.write(pack)
for i in up: f.write(doc('skills/' + i, docd['skills/' + i]['data']))
f.write('COMMIT;\n'); f.close()
print('wrote', out + '/backup.json, apply.sql, undo.sql')
