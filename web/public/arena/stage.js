import { GL2D } from './gl2d.js';
// The arena stage, drawn with the workshop's own art (art/ = a copy of cultivation_skill_data):
// maps from the scenery atlas, heroes from casters/, beasts from beasts/, skill pieces from sprites/ as pieces.json describes them.
// Everything slow happens once, before a fight plays: the map is painted into a picture once per map and size, sheets are
// decoded and pushed to the GPU, tinted pieces are recoloured once, text becomes small bitmaps, and the path of every piece
// is worked out from the engine's list. A frame then only places ready pictures: 60 Hz with room to spare.
const ART = globalThis.ARENA_ART || 'art/';   // myquiz: /battle-art/ (set by config.js)
const loadImg = src => new Promise(ok => { const i = new Image(); i.onload = () => (i.decode ? i.decode().catch(() => {}) : Promise.resolve()).then(() => ok(i)); i.onerror = () => ok(null); i.src = src; });
const getJSON = async f => (await fetch(ART + f)).json();
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
const T_ = (h, ks) => ks.map(k => h + '_' + k);
// the maps of player.html (same names, same art, same layout rules)
export const MAPS = {
  glade: { name: 'Green glade', ground: T_('tile_af705a9', [0, 1, 2, 3, 4, 5, 6, 7]), clear: T_('tile_395be9b5', [0, 1, 2, 3, 4, 5]), clearA: 0.85,
    trees: [...T_('tree_4cfc15fe', [0, 3, 6, 9]), ...T_('tree_4bf23445', [0, 4, 8]), ...T_('tree_f2519848', [0, 5]), ...T_('tree_43e58e07', [0, 6]), ...T_('tree_96d2def1', [0, 4, 8]), ...T_('tree_9323ce34', [0, 6])],
    small: [...T_('flower_53ffa26a', [0, 3, 7]), ...T_('flower_b5c5a181', [0, 3, 8]), ...T_('flower_49ad85e', [0, 1, 7]), ...T_('grass_3fa54b44', [0, 1, 5, 9]), ...T_('grass_d15ed71', [0, 1]), ...T_('grass_558851ae', [0, 1, 2])],
    rocks: T_('rock_b42cd031', [0, 3, 5, 10]), front: [...T_('grass_3fa54b44', [0, 1, 5, 9]), ...T_('grass_d15ed71', [0, 1])], tint: 'rgba(20,40,10,.10)' },
  cherry: { name: 'Cherry garden', ground: T_('tile_af705a9', [0, 1, 2, 3, 4, 5, 6, 7]), clear: T_('tile_a48f13be', [0, 1, 2, 3, 4, 5]), clearA: 0.92,
    trees: [...T_('tree_e9330f0a', [0, 4, 8]), ...T_('tree_c4ad38f6', [0, 6]), ...T_('tree_e9330f0a', [0, 8]), ...T_('tree_4bf23445', [0, 4])],
    small: [...T_('flower_2f4f5397', [0, 2, 4, 8]), ...T_('flower_49ad85e', [0, 1, 7]), ...T_('flower_7236217f', [0]), ...T_('grass_3fa54b44', [0, 1, 5])],
    rocks: T_('rock_2275a8ac', [0, 2]), lamps: T_('lamp_4700c16d', [0]), front: [...T_('flower_2f4f5397', [0, 2, 4, 8]), ...T_('grass_3fa54b44', [0, 1, 5, 9])], tint: 'rgba(60,20,40,.08)' },
  autumn: { name: 'Autumn wood', ground: T_('tile_116893e5', [4, 14]), clear: T_('tile_395be9b5', [0, 1, 2, 3, 4, 5]), clearA: 0.8,
    trees: [...T_('tree_8fc1c05a', [0, 2, 4]), ...T_('tree_4ed76dc5', [0, 3]), ...T_('tree_fad94bfd', [0, 2]), ...T_('tree_8fc1c05a', [0, 4])],
    small: [...T_('grass_d15ed71', [0, 1]), ...T_('grass_558851ae', [0, 1, 2]), ...T_('flower_53ffa26a', [0, 3, 7]), ...T_('flower_7236217f', [0])],
    rocks: T_('rock_b42cd031', [0, 3, 5, 10, 13]), front: [...T_('grass_558851ae', [0, 1, 2]), ...T_('grass_d15ed71', [0, 1])], tint: 'rgba(60,30,0,.10)' },
  pines: { name: 'Pine hills', ground: T_('tile_af705a9', [0, 1, 2, 3, 4, 5, 6, 7]), clear: T_('tile_395be9b5', [0, 1, 2, 3, 4, 5]), clearA: 0.55,
    trees: [...T_('tree_96d2def1', [0, 4, 8]), ...T_('tree_9323ce34', [0, 6]), ...T_('tree_ab18ab2f', [0, 2])],
    small: [...T_('grass_3fa54b44', [0, 1, 5, 9]), ...T_('grass_d15ed71', [0, 1]), ...T_('flower_49ad85e', [0, 1])],
    rocks: [...T_('rock_b42cd031', [0, 3, 5, 10, 13]), ...T_('rock_2275a8ac', [0, 2])], front: T_('grass_3fa54b44', [0, 1, 5, 9]), tint: 'rgba(0,20,30,.12)' },
  ink: { name: 'Thủy mặc (ink wash)', ink: true,
    trees: [...T_('tree_96d2def1', [0, 4, 8]), ...T_('tree_9323ce34', [0, 6]), ...T_('tree_ab18ab2f', [0, 2]), ...T_('tree_4bf23445', [0, 4, 8])],
    small: [...T_('grass_3fa54b44', [0, 1, 5, 9]), ...T_('grass_d15ed71', [0, 1]), ...T_('grass_558851ae', [0, 1, 2])],
    rocks: [...T_('rock_b42cd031', [0, 3, 5, 10, 13]), ...T_('rock_2275a8ac', [0, 2])], front: [...T_('grass_3fa54b44', [0, 1, 5, 9]), ...T_('grass_558851ae', [0, 1, 2])] },
  beach: { name: 'Sand beach', ground: T_('tile_395be9b5', [0, 1, 2, 3, 4, 5]), clear: null, lineY: 70,
    trees: T_('tree_c144b385', [0, 4]), small: [...T_('grass_3fa54b44', [0, 1, 9]), ...T_('grass_558851ae', [0, 1])], rocks: T_('rock_2275a8ac', [0, 2]), front: T_('grass_3fa54b44', [0, 1, 5, 9]), tint: 'rgba(40,30,0,.06)' },
  // these use the second scenery sheet (scenery/scenery2.webp), loaded when one of them is picked: see loadMap
  snow: { name: 'Snow mountain', second: true, ground: T_('w_ground_3d0ac5ab', [0, 1, 2, 3]), clear: T_('w_ground_56e3e258', [0, 1, 2, 3]), clearA: 0.55, lamps: [],
    trees: [...T_('w_tree_2ae531c8', [0, 2]), ...T_('w_tree_66c645f8', [1, 2]), ...T_('w_tree_e1ccf4b9', [0, 1]), ...T_('w_tree_2ae531c8', [0, 2])],
    small: [...T_('w_bush_617134d1', [0, 1, 3]), ...T_('w_bush_af152539', [5, 7, 14])],
    rocks: [...T_('w_rock_48e35df7', [3, 14, 15, 24])], front: [...T_('w_bush_617134d1', [0, 1, 3])], tint: 'rgba(60,90,140,.16)' },
  willow: { name: 'Jiangnan willows', second: true, ground: T_('w_ground_ef1ffcf4', [0, 1, 2, 3]), clear: T_('w_ground_af193fa8', [0, 1, 2, 3]), clearA: 0.85,
    trees: [...T_('w_tree_30de3e72', [4, 7]), ...T_('w_tree_926001f7', [5, 6]), ...T_('w_tree_efa97047', [3, 4]), ...T_('w_tree_3ac7385b', [2, 5, 7])],
    small: [...T_('w_flower_grass_60bd9b63', [6, 7, 8, 9]), ...T_('w_flower_grass_60347bc6', [0, 7, 10]), ...T_('w_flower_grass_68f1db5c', [0, 1, 2])],
    rocks: [...T_('w_rock_a00308d5', [3, 4, 8])], front: [...T_('w_flower_grass_60bd9b63', [6, 7, 8, 9]), ...T_('w_flower_grass_568a899d', [0, 1, 2, 3])], tint: 'rgba(10,40,20,.08)' },
  maple: { name: 'Maple valley', second: true, ground: T_('w_ground_2aa668e1', [0, 1, 2, 3]), clear: T_('w_ground_d8896d9c', [0, 1, 2, 3]), clearA: 0.8,
    trees: [...T_('w_tree_72a98edb', [1, 2, 4]), ...T_('w_tree_a47d1bcf', [0, 4]), ...T_('w_tree_9553d1f0', [2, 4]), ...T_('w_tree_53181790', [0, 4]), ...T_('w_tree_a1eb1c8b', [0, 2])],
    small: [...T_('w_flower_grass_568a899d', [0, 1, 2, 3]), ...T_('w_flower_grass_60347bc6', [0, 7, 10]), ...T_('w_bush_b6cdf6e2', [0, 2, 3])],
    rocks: [...T_('w_rock_f32bb0f0', [3, 4, 8])], front: [...T_('w_flower_grass_568a899d', [0, 1, 2, 3])], tint: 'rgba(70,25,0,.10)' },
  bamboo: { name: 'Bamboo forest', second: true, ground: T_('w_ground_b3f12435', [0, 1, 2, 3]), clear: T_('w_ground_af193fa8', [0, 1, 2, 3]), clearA: 0.75,
    trees: [...T_('w_tree_0196985e', [7, 22, 27, 29, 30]), ...T_('w_tree_a6a8b698', [2, 6, 30])],
    small: [...T_('w_flower_grass_568a899d', [0, 1, 2, 3]), ...T_('w_bush_b07a0d31', [0, 1, 2]), ...T_('w_flower_grass_60bd9b63', [6, 7, 8, 9])],
    rocks: [...T_('w_rock_a00308d5', [3, 4, 8])], front: [...T_('w_flower_grass_568a899d', [0, 1, 2, 3]), ...T_('w_bush_b07a0d31', [0, 1, 2])], tint: 'rgba(0,40,20,.14)' },
  desert: { name: 'Desert', second: true, ground: T_('w_ground_6e6c2838', [0, 1, 2, 3]), clear: T_('w_ground_84e1fca4', [0, 1, 2, 3]), clearA: 0.45, lamps: [],
    trees: [...T_('w_tree_a629d38f', [3, 6, 13, 14])],
    small: [...T_('w_dead_tree_f8c9c6c8', [0, 2, 3])],
    rocks: [...T_('w_rock_5882407a', [3, 4, 8])], front: [...T_('w_dead_tree_f8c9c6c8', [0, 2, 3])], tint: 'rgba(70,40,0,.08)' },
  swamp: { name: 'Poison swamp', second: true, ground: T_('w_ground_71d101f5', [0, 1, 2, 3]), clear: T_('w_ground_532103c2', [0, 1, 2, 3]), clearA: 0.7, lamps: [],
    trees: [...T_('w_dead_tree_53f4fa22', [0, 4, 6]), ...T_('w_tree_e998ad1a', [2, 3]), ...T_('w_tree_efdb6fba', [1, 3]), ...T_('w_dead_tree_a6396a73', [0, 3])],
    small: [...T_('w_tree_54750f95', [3, 4, 5]), ...T_('w_cave_wall_49f5f118', [3, 5, 7]), ...T_('w_flower_grass_60bd9b63', [6, 7, 8, 9])],
    rocks: [...T_('w_rock_f32bb0f0', [3, 4, 8])], front: [...T_('w_flower_grass_60bd9b63', [6, 7, 8, 9])], tint: 'rgba(30,60,0,.20)' },
  lava: { name: 'Lava cave', second: true, ground: T_('w_ground_926054ac', [0, 1, 2, 3]), clear: T_('w_ground_11e95ce8', [0, 1, 2, 3]), clearA: 1, lamps: [],
    trees: [...T_('w_rock_ef1cb1e6', [2, 13, 16])],
    small: [...T_('w_cave_wall_49f5f118', [3, 5, 7])],
    rocks: [...T_('w_rock_5882407a', [3, 4, 8])], front: [...T_('w_rock_5882407a', [3, 4, 8])], tint: 'rgba(30,0,0,.25)' },
  cave: { name: 'Rock cave', second: true, ground: T_('w_ground_b8240614', [0, 1, 2, 3]), clear: T_('w_ground_532103c2', [0, 1, 2, 3]), clearA: 0.7, lamps: [],
    trees: [...T_('w_rock_ef1cb1e6', [2, 13, 16])],
    small: [...T_('w_cave_wall_49f5f118', [3, 5, 7]), ...T_('w_dead_tree_f8c9c6c8', [0, 2, 3])],
    rocks: [...T_('w_rock_f32bb0f0', [3, 4, 8])], front: [...T_('w_rock_f32bb0f0', [3, 4, 8])], tint: 'rgba(0,0,20,.35)' },
};

// ---------- colour (from player.html): recolour a whole sheet once ----------
function hexHsv(hex) { const n = parseInt(String(hex).replace('#', ''), 16) || 0, r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0; if (d) { h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; if (h < 0) h += 1; } return [h, mx ? d / mx : 0, mx, [r * 255, g * 255, b * 255]]; }
function hsv2rgb(h, s, v) { const h6 = h * 6, i = Math.floor(h6) % 6, f = h6 - Math.floor(h6), p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
  return i === 0 ? [v, t, p] : i === 1 ? [q, v, p] : i === 2 ? [p, v, t] : i === 3 ? [p, q, v] : i === 4 ? [t, p, v] : [v, p, q]; }
function blackWhite(p, th, add) { const cut = Math.max(1, Math.min(99, +th || 45)) * 2.55;
  for (let i = 0, n = p.length; i < n; i += 4) { const a = p[i + 3]; if (!a) continue; const r = p[i], g = p[i + 1], b = p[i + 2], v = r > g ? (r > b ? r : b) : (g > b ? g : b), I = v * a / 255;
    const keep = add ? I >= 26 : a >= 77; p[i] = p[i + 1] = p[i + 2] = I >= cut ? 255 : 0; p[i + 3] = keep ? 255 : 0; } return true; }
function colourise(p, t, add) { if (t.m === 'bw') return blackWhite(p, t.th, add); const [Hh, St, Vt, T] = hexHsv(t.c), S = Math.max(0, Math.min(1, (t.s ?? 70) / 100)), Wk = Math.max(0, Math.min(1, (t.w ?? 60) / 100)), dark = Vt < 0.5;
  const hi = hsv2rgb(Hh, St, dark ? Math.min(1, Vt + 0.45) : 1).map(x => x * 255), SB = Math.min(1, S * 1.3), m = Math.sqrt(S), h6 = Hh * 6, hi6 = Math.floor(h6) % 6, hf = h6 - Math.floor(h6);
  const T0 = T[0], T1 = T[1], T2 = T[2], H0 = hi[0], H1 = hi[1], H2 = hi[2];
  for (let i = 0, n = p.length; i < n; i += 4) { if (!p[i + 3]) continue; const r = p[i], g = p[i + 1], b = p[i + 2], v = r > g ? (r > b ? r : b) : (g > b ? g : b); if (!v && !dark) continue;
    const vv = v / 255, mn = (r < g ? (r < b ? r : b) : (g < b ? g : b)) / 255, core = mn > 0.7 ? Math.min(1, (mn - 0.7) / 0.3) : 0;
    if (!dark) { const sat = St * SB * (1 - Wk * core), V = vv * 255, pp = V * (1 - sat), qq = V * (1 - sat * hf), tt = V * (1 - sat * (1 - hf));
      if (hi6 === 0) { p[i] = V; p[i + 1] = tt; p[i + 2] = pp; } else if (hi6 === 1) { p[i] = qq; p[i + 1] = V; p[i + 2] = pp; } else if (hi6 === 2) { p[i] = pp; p[i + 1] = V; p[i + 2] = tt; }
      else if (hi6 === 3) { p[i] = pp; p[i + 1] = qq; p[i + 2] = V; } else if (hi6 === 4) { p[i] = tt; p[i + 1] = pp; p[i + 2] = V; } else { p[i] = V; p[i + 1] = pp; p[i + 2] = qq; } }
    else { const det = 0.35 * vv * vv + Wk * core * 0.6, o0 = T0 + (H0 - T0) * det, o1 = T1 + (H1 - T1) * det, o2 = T2 + (H2 - T2) * det;
      p[i] = r + (o0 - r) * m; p[i + 1] = g + (o1 - g) * m; p[i + 2] = b + (o2 - b) * m; if (add) p[i + 3] = Math.min(255, Math.round(p[i + 3] * 1.5 * Math.min(1, vv * 2.2))); } }
  return dark; }

// the colour of a piece or a summoned ally, from the workshop's fields (the page's `tintOf`); null = its own colours
function tintOf(o) { if (!o || !(o.tint || o.tintM === 'bw')) return null; const n = (k, d) => o[k] != null && o[k] !== '' ? +o[k] : d;
  return { c: o.tint || '#ffffff', s: n('tintS', 70), w: n('tintW', 60), m: o.tintM === 'bw' ? 'bw' : '', th: n('tintT', 45) }; }

// ---------- art ----------
export async function loadArt() {
  const [pieces, casters, scen] = await Promise.all([getJSON('pieces.json'), getJSON('casters.json'), getJSON('scenery.json')]);
  const AT = {};
  // the game pack's beasts, NPCs, bosses and trees as pieces: one row per action, facing right (the workshop reads the same list)
  const pack = await fetch('/skills/pack-pieces.json').then(r => r.ok ? r.json() : []).catch(() => []); const own = new Set(pieces.map(x => x.id)); pieces.push(...pack.filter(x => !own.has(x.id)));
  for (const x of pieces) { const s = x.sheet; AT[x.id] = { n: s.frames, cols: s.columns, fw: s.frame_w, fh: s.frame_h, s: s.scale, ax: s.anchor_x, ay: s.anchor_y, ms: s.frame_ms, add: s.additive, dirs: x.directions, src: s.file, x0: s.x0 || 0, y0: s.y0 || 0, kind: x.kind };
    if (s.direction_anchor_x) Object.assign(AT[x.id], { dax: s.direction_anchor_x, day: s.direction_anchor_y });
    if (s.layout === 'beast_5_views') AT[x.id].bd = 1;
    if (s.layout === 'side_view') { AT[x.id].bd = AT[x.id].one = 1; for (const [k, q] of [['atk', s.attack], ['stand', s.stand]]) { const id = AT[x.id][k] = x.id + k[0]; AT[id] = Object.assign({}, AT[x.id], { y0: q.y0, n: q.frames, cols: q.columns, ms: q.frame_ms, hitF: q.hit_frame }); } continue; }
    if (s.attack) { const a = s.attack; AT[x.id].atk = x.id + 'a'; AT[x.id + 'a'] = { src: a.file, x0: a.x0, y0: a.y0, n: a.frames, cols: a.columns, fw: a.frame_w, fh: a.frame_h, s: a.scale, ax: a.anchor_x, ay: a.anchor_y, ms: a.frame_ms, add: false, dirs: 8, bd: 1, hitF: a.hit_frame }; }
    if (s.stand) { const a = s.stand; AT[x.id].stand = x.id + 's'; AT[x.id + 's'] = { src: a.file, x0: 0, y0: 0, n: a.frames, cols: a.columns, fw: a.frame_w, fh: a.frame_h, s: a.scale, ax: a.anchor_x, ay: a.anchor_y, ms: a.frame_ms, add: false, dirs: 8, bd: 1 }; } }
  // the pre-cut sheets (tools/make_lite.py): heroes keep only the actions used, cropped; beasts get their own small sheets
  const lite = await getJSON('lite/index.json').catch(() => null);
  const C = {}; for (const c of casters) { C[c.id] = c; if (lite && lite.casters[c.id]) { c.file = lite.casters[c.id].file; c.lite = lite.casters[c.id].acts; } }
  // enemies (mobs / bosses): pre-cut like the heroes (tools/make_enemies.py), so they are drawn the same way
  if (lite && lite.enemies) for (const e of Object.values(lite.enemies)) { const c = { id: e.id, name: e.name, ht: e.ht, file: e.file, lite: e.acts, acts: Object.fromEntries(Object.entries(e.acts).map(([k, v]) => [k, { n: v.n }])), mob: true }; casters.push(c); C[c.id] = c; }
  // hero looks from the workshop's race data (tools/make_heroes.py): one facing, 8 actions incl. walk, hurt and die
  const heroes = await getJSON('heroes/index.json').catch(() => null);
  if (heroes) for (const h of Object.values(heroes.looks)) { const c = { id: h.id, name: h.name, race: h.race, ht: h.ht, k: h.k || 1, file: h.file, lite: h.acts, acts: Object.fromEntries(Object.entries(h.acts).map(([k, v]) => [k, { n: v.n }])), hero: true }; casters.push(c); C[c.id] = c; }
  // bosses and mobs by name (the engine's foes.json): drawn like the hero looks
  const foes = await getJSON('foes/index.json').catch(() => null);
  if (foes) for (const h of Object.values(foes.looks)) { const c = { id: h.id, name: h.name, ht: h.ht, file: h.file, lite: h.acts, acts: Object.fromEntries(Object.entries(h.acts).map(([k, v]) => [k, { n: v.n }])), hero: true }; casters.push(c); C[c.id] = c; }
  if (lite) for (const [id, f] of Object.entries(lite.beasts)) if (AT[id]) Object.assign(AT[id], { src: f, x0: 0, y0: 0 });
  return { AT, C, casters, scen, scenImg: await loadImg(ART + 'scenery/scenery.webp'), imgs: new Map() };
}
// gets the art a map needs that is not there yet; false = it could not be loaded
export async function loadMap(art, theme) {
  if (!(MAPS[theme] || {}).second || art.scenImg2) return true;
  const [rects, im] = await Promise.all([getJSON('scenery/scenery2.json').catch(() => null), loadImg(ART + 'scenery/scenery2.webp?v=1')]);
  if (!rects || !im) return false;
  Object.assign(art.scen, rects); art.scenImg2 = im; return true;
}
// each sheet is kept decoded (ImageBitmap): a plain <img> may be dropped from the browser's decode cache and decoded again mid-fight
// a download that fails is tried again; if it still fails, the next fight asks for it once more (its pieces would stay invisible otherwise)
async function loadSheet(art, src) { for (const wait of [300, 900, 0]) { const im = await loadImg(ART + src); if (im) return im; if (wait) await new Promise(r => setTimeout(r, wait)); } art.imgs.delete(src); return null; }
async function sheet(art, src) { let p = art.imgs.get(src); if (!p) { p = loadSheet(art, src).then(im => im && window.createImageBitmap ? createImageBitmap(im, { premultiplyAlpha: 'premultiply' }).catch(() => im) : im); art.imgs.set(src, p); } return p; }

// ---------- the field in 2.5D ----------
// The fight runs on a flat field (FW × FH stage px). The screen shows it in perspective: a spot at depth y is drawn
// at scale sc(y) = S0 + (1 − S0)·y/FH (far = small), and rows get closer together towards the back. The map is painted
// once per theme: ground tiles on the flat field, then bent into perspective strip by strip, then trees, rocks and
// plants placed by depth and drawn at their depth's scale. A frame only cuts the camera's window out of that picture.
export const S0 = 0.55, MS = 4096 / 1800;      // far scale; map picture resolution (×): the map picture is 4096 px wide
export function makeProj(FW, FH) {
  const cx = FW / 2, a = (1 - S0) / (2 * FH);
  const sc = y => S0 + (1 - S0) * y / FH, py = y => S0 * y + a * y * y, px = (x, y) => cx + (x - cx) * sc(y);
  const iy = Y => (-S0 + Math.sqrt(S0 * S0 + 4 * a * Y)) / (2 * a);
  return { FW, FH, cx, sc, px, py, iy, PW: FW, PH: py(FH) };
}
function makeGround(art, theme, P) {
  if ((MAPS[theme] || {}).ink) return makeInk(art, MAPS[theme], P);
  const M = MAPS[theme] || MAPS.glade, SCEN = art.scen, im = art.scenImg, sheetOf = r => r.s2 ? art.scenImg2 : im; let sd = 11 + theme.length * 97;
  const rnd = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; }, pick = a => a[Math.floor(rnd() * a.length)];
  const { FW, FH } = P, EXT = Math.ceil(FW * (1 / S0 - 1) / 2) + 40, WW = FW + EXT * 2;   // flat ground wide enough for the far edge
  // 1. flat ground (world px × MS)
  const FS = 2, fg = mk(WW * FS, FH * FS), c = fg.getContext('2d'); c.scale(FS, FS);   // tiles are 128 px art: the flat ground needs no more than 1×
  const tiles = (c, list) => { for (let y = 0; y < FH; y += 128) for (let x = 0; x < WW; x += 128) { const r = SCEN[pick(list)]; if (r && im) c.drawImage(sheetOf(r), r.x, r.y, r.w, r.h, x, y, 129, 129); } };
  tiles(c, M.ground);
  const CX = EXT + FW / 2, CY = FH * 0.6, RX = FW * 0.43, RY = FH * 0.34, inClear = (x, y) => ((x - FW / 2) / RX) ** 2 + ((y - CY) / RY) ** 2;
  if (M.clear) { const k = mk(WW * FS, FH * FS), kc = k.getContext('2d'); kc.scale(FS, FS); tiles(kc, M.clear); kc.globalCompositeOperation = 'destination-in'; kc.save(); kc.translate(CX, CY); kc.scale(1, RY / RX);
    const gr = kc.createRadialGradient(0, 0, RX * 0.55, 0, 0, RX); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.75, 'rgba(0,0,0,.6)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); kc.fillStyle = gr; kc.fillRect(-RX, -RX, RX * 2, RX * 2); kc.restore();
    c.globalAlpha = M.clearA || 0.85; c.drawImage(k, 0, 0, WW, FH); c.globalAlpha = 1; }
  // worn earth: soft dark patches where fighters stand, and a few lighter dusty ones (painted on the flat ground, so they bend with it)
  for (let n = 0; n < 70; n++) { const x = EXT + FW / 2 + (rnd() - 0.5) * RX * 2.1, y = CY + (rnd() - 0.5) * RY * 2.1, r = 30 + rnd() * 90, dark = rnd() < 0.65;
    const gr = c.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, dark ? 'rgba(40,28,12,.16)' : 'rgba(225,205,160,.10)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = gr; c.fillRect(x - r, y - r, r * 2, r * 2); }
  if (M.tint) { c.fillStyle = M.tint; c.fillRect(0, 0, WW, FH); }
  // 2. bend into perspective, one strip per output row
  const g = mk(P.PW * MS, P.PH * MS), gc = g.getContext('2d'); gc.imageSmoothingQuality = 'high';
  for (let Y = 0; Y < P.PH * MS; Y += 2) { const y = P.iy(Y / MS), s = P.sc(y), x0 = P.cx - P.cx / s + EXT;
    gc.drawImage(fg, x0 * FS, Math.min(FH * FS - 1, y * FS), FW / s * FS, Math.max(0.5, 2 / MS / s * FS), 0, Y, P.PW * MS, 2); }
  // depth haze: the far ground fades into a darker, bluer distance
  // fine grain over the whole ground, so it stays crisp when the camera is close (the tiles are 128 px art)
  { const N = mk(256, 256), nc = N.getContext('2d'), id = nc.createImageData(256, 256); for (let i = 0; i < id.data.length; i += 4) { const v = 128 + (rnd() - 0.5) * 90; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 255; }
    nc.putImageData(id, 0, 0); gc.save(); gc.globalAlpha = 0.07; gc.globalCompositeOperation = 'overlay'; gc.fillStyle = gc.createPattern(N, 'repeat'); gc.fillRect(0, 0, g.width, g.height); gc.restore(); }
  const hz = gc.createLinearGradient(0, 0, 0, P.PH * MS * 0.45); hz.addColorStop(0, 'rgba(8,14,22,.55)'); hz.addColorStop(1, 'rgba(8,14,22,0)'); gc.fillStyle = hz; gc.fillRect(0, 0, g.width, g.height);
  // 3. scenery by depth (world spots → screen, scaled by depth)
  const put = (cc, name, x, y, sz = 1, flip = false, al = 1, dark = 0) => { const r = SCEN[name]; if (!r || !im) return; const k = P.sc(y) * MS * sz, X = P.px(x, y) * MS, Y = P.py(y) * MS;
    cc.save(); cc.globalAlpha = al; if (dark) cc.filter = `brightness(${1 - dark}) saturate(.85)`; cc.translate(X, Y); if (flip) cc.scale(-1, 1); cc.drawImage(sheetOf(r), r.x, r.y, r.w, r.h, -r.ax * k, -r.ay * k, r.w * k, r.h * k); cc.restore(); };
  const back = [], front = [], X0 = -EXT, X1 = FW + EXT;
  const BUSH = M.second ? [] : Object.keys(SCEN).filter(k => k.startsWith('bush_')), LAMPS = M.lamps || Object.keys(SCEN).filter(k => k.startsWith('lamp_'));
  for (let n = 0; n < 420; n++) { const x = X0 + rnd() * (X1 - X0), y = 150 + rnd() * (FH - 150); if (inClear(x, y) < 1.05) continue; back.push({ n: pick(M.small), x, y, s: 0.75 + rnd() * 0.3, f: rnd() < .5 }); }
  for (let n = 0; n < 160; n++) { const x = rnd() * FW, y = 200 + rnd() * (FH - 200); if (inClear(x, y) < 0.55) continue; back.push({ n: pick(M.small), x, y, s: 0.6 + rnd() * 0.25, f: rnd() < .5, a: 0.85 }); }
  if (M.rocks) for (let n = 0; n < 26; n++) { const x = X0 + rnd() * (X1 - X0), y = 160 + rnd() * (FH - 160); if (inClear(x, y) < 1.1) { n--; continue; } back.push({ n: pick(M.rocks), x, y, s: 0.22 + rnd() * 0.12, f: rnd() < .5 }); }
  for (let x = X0; x < X1; x += 60 + rnd() * 40) back.push({ n: pick(M.trees), x, y: 30 + (M.lineY || 0) + rnd() * 30, s: 0.75 + rnd() * 0.15, f: rnd() < .5, dark: 0.35 });
  for (let x = X0; x < X1; x += 90 + rnd() * 60) back.push({ n: pick(M.trees), x, y: 110 + (M.lineY || 0) * 0.5 + rnd() * 40, s: 0.85 + rnd() * 0.15, f: rnd() < .5, dark: 0.15 });
  for (let y = 220; y < FH + 40; y += 70 + rnd() * 50) { back.push({ n: pick(M.trees), x: -40 - rnd() * 200, y, s: 0.9 + rnd() * 0.2, f: rnd() < .5 }); back.push({ n: pick(M.trees), x: FW + 40 + rnd() * 200, y, s: 0.9 + rnd() * 0.2, f: rnd() < .5 }); }
  if (M.rocks) for (let n = 0; n < 90; n++) { const x = FW / 2 + (rnd() - 0.5) * RX * 2, y = CY + (rnd() - 0.5) * RY * 2; if (inClear(x, y) < 0.15 || inClear(x, y) > 1.15) continue; back.push({ n: pick(M.rocks), x, y, s: 0.025 + rnd() * 0.035, f: rnd() < .5, a: 0.85 }); }   // pebbles
  for (let n = 0; n < 60; n++) { const x = FW / 2 + (rnd() - 0.5) * RX * 2, y = CY + (rnd() - 0.5) * RY * 2; if (inClear(x, y) < 0.2 || inClear(x, y) > 1) continue; back.push({ n: pick(M.front || M.small), x, y, s: 0.3 + rnd() * 0.2, f: rnd() < .5, a: 0.55 }); }   // stray grass in the clearing
  if (BUSH.length) for (let n = 0; n < 30; n++) { const x = X0 + rnd() * (X1 - X0), y = 170 + rnd() * (FH - 170); if (inClear(x, y) < 1.15) { continue; } back.push({ n: pick(BUSH), x, y, s: 0.45 + rnd() * 0.3, f: rnd() < .5 }); }
  for (let x = X0; x < X1; x += 120 + rnd() * 80) back.push({ n: pick(M.trees), x, y: 175 + (M.lineY || 0) * 0.3 + rnd() * 50, s: 0.9 + rnd() * 0.15, f: rnd() < .5, dark: 0.05 });
  if (LAMPS.length) for (const [ex, ey] of [[-0.7, -0.8], [0.7, -0.8], [-0.95, 0.35], [0.95, 0.35]]) back.push({ n: pick(LAMPS), x: FW / 2 + RX * ex, y: CY + RY * ey, s: 0.65 });
  for (let x = -60; x < FW + 60; x += 34 + rnd() * 40) front.push({ n: pick(M.front), x, y: FH + 6 + rnd() * 10, s: 0.6 + rnd() * 0.25, f: rnd() < .5 });
  front.push({ n: pick(M.trees), x: -20 + rnd() * 30, y: FH + 90, s: 0.75, f: false }, { n: pick(M.trees), x: FW + 20 - rnd() * 30, y: FH + 94, s: 0.75, f: true });
  back.sort((p, q) => p.y - q.y).forEach(o => put(gc, o.n, o.x, o.y, o.s, o.f, o.a ?? 1, o.dark || 0));
  const vg = gc.createRadialGradient(g.width / 2, g.height * 0.6, g.width * 0.2, g.width / 2, g.height * 0.6, g.width * 0.62); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.4)'); gc.fillStyle = vg; gc.fillRect(0, 0, g.width, g.height);
  const f = mk(P.PW * MS, P.PH * MS), fc = f.getContext('2d'); front.sort((p, q) => p.y - q.y).forEach(o => put(fc, o.n, o.x, o.y, o.s, o.f));
  return { ground: g, front: f };
}

// ---------- Thủy mặc (ink-wash painting) map: everything painted on rice paper, no tiles ----------
// The scenery atlas is turned into ink once: dark parts become ink, light parts let the paper show through.
// Far rows fade into mist, layered mountains sit on the horizon, a red seal marks the corner.
const PAPER = [236, 228, 208], INK = [24, 24, 30];
function inkAtlas(art) { if (art.inkImg !== undefined) return art.inkImg; const im = art.scenImg; if (!im) return (art.inkImg = null);
  const c = mk(im.width, im.height), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0); const d = x.getImageData(0, 0, c.width, c.height), a = d.data;
  for (let i = 0; i < a.length; i += 4) { if (!a[i + 3]) continue; const v = (0.3 * a[i] + 0.59 * a[i + 1] + 0.11 * a[i + 2]) / 255, k = Math.min(1, Math.max(0, (1 - v) * 1.35 - 0.05) ** 0.9);
    a[i] = INK[0] + (PAPER[0] - INK[0]) * (1 - k) * 0.35; a[i + 1] = INK[1] + (PAPER[1] - INK[1]) * (1 - k) * 0.35; a[i + 2] = INK[2] + (PAPER[2] - INK[2]) * (1 - k) * 0.35; a[i + 3] = a[i + 3] * Math.min(1, 0.12 + k * 1.05); }
  x.putImageData(d, 0, 0); return (art.inkImg = c); }
function makeInk(art, M, P) {
  const SCEN = art.scen, im = inkAtlas(art); let sd = 7919;
  const rnd = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; }, pick = a => a[Math.floor(rnd() * a.length)];
  const { FW, FH } = P, W = Math.ceil(P.PW * MS), H = Math.ceil(P.PH * MS), K = MS;
  const CY = FH * 0.6, RX = FW * 0.43, RY = FH * 0.34, inClear = (x, y) => ((x - FW / 2) / RX) ** 2 + ((y - CY) / RY) ** 2;
  const ink = a => `rgba(${INK[0]},${INK[1]},${INK[2]},${a})`, paper = a => `rgba(${PAPER[0]},${PAPER[1]},${PAPER[2]},${a})`;
  const g = mk(W, H), gc = g.getContext('2d'); gc.imageSmoothingQuality = 'high';
  // 1. rice paper: warm base, fibres, soft uneven tone
  gc.fillStyle = `rgb(${PAPER})`; gc.fillRect(0, 0, W, H);
  for (let n = 0; n < 40; n++) { const x = rnd() * W, y = rnd() * H, r = 200 + rnd() * 700, gr = gc.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, rnd() < .5 ? 'rgba(200,180,140,.10)' : 'rgba(255,250,235,.18)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); gc.fillStyle = gr; gc.fillRect(x - r, y - r, r * 2, r * 2); }
  { const N = mk(512, 512), nc = N.getContext('2d'), id = nc.createImageData(512, 512); for (let i = 0; i < id.data.length; i += 4) { const v = 128 + (rnd() - 0.5) * 70; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 255; }
    nc.putImageData(id, 0, 0); nc.strokeStyle = 'rgba(120,100,70,.25)'; nc.lineWidth = 0.6; for (let n = 0; n < 260; n++) { const x = rnd() * 512, y = rnd() * 512, l = 6 + rnd() * 26, a = rnd() * 7; nc.beginPath(); nc.moveTo(x, y); nc.quadraticCurveTo(x + Math.cos(a) * l * .5 + rnd() * 4, y + Math.sin(a) * l * .5 + rnd() * 4, x + Math.cos(a) * l, y + Math.sin(a) * l); nc.stroke(); }
    gc.save(); gc.globalAlpha = 0.16; gc.globalCompositeOperation = 'overlay'; gc.fillStyle = gc.createPattern(N, 'repeat'); gc.fillRect(0, 0, W, H); gc.restore(); }
  // a ragged ridge line: smooth noise from a few sines plus small jitter
  const ridge = (amp, base, fq) => { const ph = [rnd() * 9, rnd() * 9, rnd() * 9]; return x => base - amp * (Math.abs(0.6 * Math.sin(x * fq + ph[0]) + 0.28 * Math.sin(x * fq * 2.3 + ph[1]) + 0.12 * Math.sin(x * fq * 5.1 + ph[2]))); };
  // 2. mountains on the horizon, far ones paler; each is ink at the ridge that thins into mist below
  const HZ = P.py(110) * K;
  for (const [amp, base, a, fq] of [[0.30, 0.55, 0.30, 11 / W], [0.26, 0.75, 0.45, 17 / W], [0.2, 0.95, 0.6, 26 / W]]) {
    const f = ridge(HZ * amp * 2.2, HZ * base, fq), top = HZ * (base - amp * 2.2); gc.beginPath(); gc.moveTo(0, H); for (let x = 0; x <= W; x += 6) gc.lineTo(x, f(x) + (rnd() - .5) * 2); gc.lineTo(W, H); gc.closePath();
    const gr = gc.createLinearGradient(0, top, 0, HZ * base + HZ * 0.25); gr.addColorStop(0, ink(a)); gr.addColorStop(0.45, ink(a * 0.55)); gr.addColorStop(1, ink(0)); gc.fillStyle = gr; gc.fill();
    gc.strokeStyle = ink(a * 0.9); gc.lineWidth = 2.5; gc.beginPath(); for (let x = 0; x <= W; x += 6) gc[x ? 'lineTo' : 'moveTo'](x, f(x) + (rnd() - .5) * 1.5); gc.stroke();
    const mist = gc.createLinearGradient(0, HZ * base - HZ * .05, 0, HZ * base + HZ * .2); mist.addColorStop(0, paper(0)); mist.addColorStop(.6, paper(.75)); mist.addColorStop(1, paper(0)); gc.fillStyle = mist; gc.fillRect(0, HZ * base - HZ * .05, W, HZ * .25); }
  // 3. the ground: dry-brush strokes that follow the perspective, darker toward the edges, the clearing left light
  // soft ink blots (wet wash), then short dry-brush grass flicks; denser and darker away from the clearing
  for (let i = 0; i < 160; i++) { const y = 110 + rnd() * (FH + 40 - 110), x = -120 + rnd() * (FW + 240), c = inClear(x, y); if (c < 0.8) continue;
    const X = P.px(x, y) * K, Y = P.py(y) * K, r = (40 + rnd() * 140) * P.sc(y) * K, a = 0.025 + Math.min(.05, (c - .8) * .03) * rnd();
    for (let h = 0; h < 4; h++) { const ox = (rnd() - .5) * r, oy = (rnd() - .5) * r * .35, rr = r * (0.5 + rnd() * .6), gr = gc.createRadialGradient(X + ox, Y + oy, rr * .2, X + ox, Y + oy, rr);
      gr.addColorStop(0, ink(a)); gr.addColorStop(.8, ink(a * .6)); gr.addColorStop(1, ink(0)); gc.save(); gc.translate(X + ox, Y + oy); gc.scale(1, .38); gc.translate(-X - ox, -Y - oy); gc.fillStyle = gr; gc.fillRect(X + ox - rr, Y + oy - rr, rr * 2, rr * 2); gc.restore(); } }
  gc.lineCap = 'round';
  for (let i = 0; i < 1400; i++) { const y = 130 + rnd() * (FH + 40 - 130), x = -100 + rnd() * (FW + 200), c = inClear(x, y); if (c < 0.75 && rnd() < .85) continue;
    const s = P.sc(y) * K, X = P.px(x, y) * K, Y = P.py(y) * K, n = 2 + Math.floor(rnd() * 4), a = (c < 1 ? 0.12 : 0.22) * (0.4 + rnd() * .6);
    for (let h = 0; h < n; h++) { const l = (6 + rnd() * 16) * s, ang = -Math.PI / 2 + (rnd() - .5) * 1.1, bx = X + (rnd() - .5) * 10 * s; gc.strokeStyle = ink(a); gc.lineWidth = (0.8 + rnd() * 1.4) * s;
      gc.beginPath(); gc.moveTo(bx, Y); gc.quadraticCurveTo(bx + Math.cos(ang) * l * .5 + (rnd() - .5) * 3 * s, Y + Math.sin(ang) * l * .5, bx + Math.cos(ang) * l, Y + Math.sin(ang) * l); gc.stroke(); } }
  // a few long, faint dry-brush sweeps that follow the ground
  for (let i = 0; i < 70; i++) { const y = 140 + rnd() * (FH - 140), x = -100 + rnd() * (FW + 200); if (inClear(x, y) < 0.9) continue; const s = P.sc(y) * K, X = P.px(x, y) * K, Y = P.py(y) * K, len = (80 + rnd() * 200) * s;
    for (let h = 0; h < 8; h++) { gc.strokeStyle = ink(0.03 + rnd() * .04); gc.lineWidth = (0.6 + rnd() * 2) * s; const dy = (rnd() - .5) * 9 * s, b = (rnd() - .5) * 14 * s; gc.beginPath(); gc.moveTo(X - len / 2 + rnd() * 20 * s, Y + dy); gc.quadraticCurveTo(X, Y + dy + b, X + len / 2 - rnd() * 40 * s, Y + dy + b * .4); gc.stroke(); } }
  // a broad pale wash where fighters stand, so units read clearly
  { const X = P.px(FW / 2, CY) * K, Y = P.py(CY) * K, rx = RX * P.sc(CY) * K, ry = (P.py(CY + RY) - P.py(CY - RY)) / 2 * K; gc.save(); gc.translate(X, Y); gc.scale(1, ry / rx); const gr = gc.createRadialGradient(0, 0, rx * .3, 0, 0, rx * 1.05); gr.addColorStop(0, paper(.55)); gr.addColorStop(1, paper(0)); gc.fillStyle = gr; gc.fillRect(-rx * 1.1, -rx * 1.1, rx * 2.2, rx * 2.2); gc.restore(); }
  // 4. scenery in ink, by depth; mist bands drift between the rows
  const put = (cc, name, x, y, sz = 1, flip = false, al = 1) => { const r = SCEN[name]; if (!r || !im) return; const k = P.sc(y) * K * sz, X = P.px(x, y) * K, Y = P.py(y) * K;
    cc.save(); cc.globalAlpha = al; cc.translate(X, Y); if (flip) cc.scale(-1, 1); cc.drawImage(im, r.x, r.y, r.w, r.h, -r.ax * k, -r.ay * k, r.w * k, r.h * k); cc.restore(); };
  const back = [], front = [], X0 = -Math.ceil(FW * (1 / S0 - 1) / 2) - 40, X1 = FW - X0, fade = y => Math.min(1, 0.2 + 0.8 * y / FH);
  for (let x = X0; x < X1; x += 120 + rnd() * 200) back.push({ n: pick(M.trees), x, y: 45 + rnd() * 30, s: 0.6 + rnd() * 0.2, f: rnd() < .5, a: .55 });
  back.push({ mist: 85, a: .35 });
  for (let x = X0; x < X1; x += 150 + rnd() * 160) back.push({ n: pick(M.trees), x, y: 120 + rnd() * 40, s: 0.85 + rnd() * 0.15, f: rnd() < .5 });
  back.push({ mist: 165, a: .4 });
  for (let x = X0; x < X1; x += 220 + rnd() * 200) back.push({ n: pick(M.trees), x, y: 185 + rnd() * 50, s: 0.9 + rnd() * 0.15, f: rnd() < .5 });
  for (let y = 240; y < FH + 40; y += 80 + rnd() * 60) { back.push({ n: pick(M.trees), x: -40 - rnd() * 220, y, s: 0.9 + rnd() * 0.2, f: rnd() < .5 }); back.push({ n: pick(M.trees), x: FW + 40 + rnd() * 220, y, s: 0.9 + rnd() * 0.2, f: rnd() < .5 }); }
  for (let n = 0; n < 34; n++) { const x = X0 + rnd() * (X1 - X0), y = 160 + rnd() * (FH - 160); if (inClear(x, y) < 1.1) { n--; continue; } back.push({ n: pick(M.rocks), x, y, s: 0.22 + rnd() * 0.16, f: rnd() < .5 }); }
  for (let n = 0; n < 260; n++) { const x = X0 + rnd() * (X1 - X0), y = 150 + rnd() * (FH - 150); if (inClear(x, y) < 1.05) continue; back.push({ n: pick(M.small), x, y, s: 0.7 + rnd() * 0.3, f: rnd() < .5, a: .8 }); }
  for (let n = 0; n < 70; n++) { const x = FW / 2 + (rnd() - 0.5) * RX * 2, y = CY + (rnd() - 0.5) * RY * 2; if (inClear(x, y) < 0.15 || inClear(x, y) > 1.15) continue; back.push({ n: pick(M.rocks), x, y, s: 0.025 + rnd() * 0.03, f: rnd() < .5, a: .7 }); }
  for (let n = 0; n < 40; n++) { const x = FW / 2 + (rnd() - 0.5) * RX * 2, y = CY + (rnd() - 0.5) * RY * 2; if (inClear(x, y) < 0.25 || inClear(x, y) > 1) continue; back.push({ n: pick(M.front), x, y, s: 0.3 + rnd() * 0.2, f: rnd() < .5, a: .45 }); }
  back.sort((p, q) => (p.y ?? p.mist) - (q.y ?? q.mist)).forEach(o => { if (o.mist == null) return put(gc, o.n, o.x, o.y, o.s, o.f, (o.a ?? 1) * fade(o.y));
    const Y = P.py(o.mist) * K, h = 60 * K, gr = gc.createLinearGradient(0, Y - h * 1.6, 0, Y + h * .4); gr.addColorStop(0, paper(0)); gr.addColorStop(.7, paper(o.a)); gr.addColorStop(1, paper(0)); gc.fillStyle = gr; gc.fillRect(0, Y - h * 1.6, W, h * 2); });
  // 5. paper edge: a warm darkening, and the artist's red seal with two characters (水墨 = ink and water)
  const vg = gc.createRadialGradient(W / 2, H * 0.6, W * 0.25, W / 2, H * 0.6, W * 0.66); vg.addColorStop(0, 'rgba(90,70,40,0)'); vg.addColorStop(1, 'rgba(90,70,40,.28)'); gc.fillStyle = vg; gc.fillRect(0, 0, W, H);
  { const s = 34 * K, x = W - s - 26 * K, y = 18 * K; gc.save(); gc.fillStyle = 'rgba(178,34,34,.85)'; gc.beginPath(); gc.roundRect ? gc.roundRect(x, y, s, s * 1.9, 4 * K) : gc.rect(x, y, s, s * 1.9); gc.fill();
    gc.fillStyle = `rgb(${PAPER})`; gc.font = `bold ${s * 0.72}px serif`; gc.textAlign = 'center'; gc.textBaseline = 'middle'; gc.fillText('水', x + s / 2, y + s * 0.5); gc.fillText('墨', x + s / 2, y + s * 1.38); gc.restore();
    gc.fillStyle = ink(.55); gc.font = `${18 * K}px serif`; gc.textAlign = 'right'; gc.fillText('山 水 之 間', x - 8 * K, y + s * 0.8); }
  for (let x = -60; x < FW + 60; x += 34 + rnd() * 40) front.push({ n: pick(M.front), x, y: FH + 6 + rnd() * 10, s: 0.6 + rnd() * 0.25, f: rnd() < .5 });
  front.push({ n: pick(M.trees), x: -20 + rnd() * 30, y: FH + 90, s: 0.75, f: false }, { n: pick(M.trees), x: FW + 20 - rnd() * 30, y: FH + 94, s: 0.75, f: true });
  const f = mk(W, H), fc = f.getContext('2d'); front.sort((p, q) => p.y - q.y).forEach(o => put(fc, o.n, o.x, o.y, o.s, o.f));
  return { ground: g, front: f };
}

// caster direction: octant (0 = east, clockwise on screen) -> sheet direction + mirror (player.html CDIRS)
const CDIRS = [[12, 0], [14, 0], [14, 0], [14, 1], [12, 1], [10, 1], [10, 0], [10, 0]];
const pickDir = ang => { const o = ((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8; return { d: CDIRS[o][0], m: !!CDIRS[o][1] }; };
const dirOf = (a, worldAng) => { const d = a.dirs, st = 2 * Math.PI / d; return ((Math.round((worldAng - Math.PI / 2) / st) % d) + d) % d; };
const CMS = 65;
const LOOPING = new Set(['aura', 'field', 'under', 'mark', 'orbit']);
const BEAST_LEAVE = 450;   // ms a summoned beast takes to run off
const GROUNDED = new Set(['field', 'under', 'burst']);
const POSN = { chest: [0, -25], head: [0, -82], feet: [0, 4], ground: [0, 0], right: [45, -25], left: [-45, -25], front: [45, -25], behind: [-45, -25], sky: [0, -150], point: [0, 0] };
const POS = Object.fromEntries(Object.entries(POSN).map(([k, v]) => [k, () => v[1]]));
const DEFPOS = { cast: 'chest', aura: 'chest', burst: 'ground', at: 'chest', around: 'chest', multi: 'chest', field: 'ground', under: 'feet', mark: 'head', line: 'point', chop: 'chest', dash: 'chest', chain: 'chest' };

export class Stage {
  constructor(art, layers) { this.art = art; this.cv = layers.cv; this.ctx = (!layers.no2d && !/[?&]canvas2d/.test(location.search) && GL2D.create(this.cv)) || this.cv.getContext('2d'); this.gpu = !!this.ctx.isGL; this.theme = 'glade'; this.tinted = new Map(); this.maps = {};
    this.P = makeProj(1800, 1000); this.view = { x: 0, y: 0, w: 800, h: 600 }; this.k = 1; }
  setField(FW, FH) { if (FW !== this.P.FW || FH !== this.P.FH) { this.P = makeProj(FW, FH); this.maps = {}; this.map = null; this.setMap(this.theme); } }
  setMap(theme) { this.theme = MAPS[theme] ? theme : 'glade'; this.map = this.maps[this.theme] || (this.maps[this.theme] = makeGround(this.art, this.theme, this.P)); }
  layout() { const dpr = Math.min(devicePixelRatio || 1, 2), r = this.cv.getBoundingClientRect(); this.cv.width = Math.round(r.width * dpr); this.cv.height = Math.round(r.height * dpr); this.aspect = this.cv.width / this.cv.height; if (!this.map) this.setMap(this.theme); }
  // camera window (in perspective px) that covers the canvas, fits around a box, and stays on the map
  fit(x0, y0, x1, y1, minW = 700) { const P = this.P, A = this.aspect || 1.6; let w = Math.max(minW, x1 - x0, (y1 - y0) * A); w = Math.min(w, P.PW, P.PH * A); const h = w / A;
    let x = (x0 + x1) / 2 - w / 2, y = (y0 + y1) / 2 - h / 2; x = Math.max(0, Math.min(P.PW - w, x)); y = Math.max(0, Math.min(P.PH - h, y)); return { x, y, w, h }; }
  setView(v) { this.view = v; this.k = this.cv.width / v.w; }
  // field spot (x, y) and height h above it → canvas px
  toScreen(x, y, h = 0) { const P = this.P, sc = P.sc(y); return [(P.px(x, y) - this.view.x) * this.k, (P.py(y) - h * sc - this.view.y) * this.k, sc * this.k]; }
  begin() { const g = this.ctx, v = this.view, k = this.k, m = this.map; if (g.isGL) g.reset(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    g.drawImage(m.ground, v.x * MS, v.y * MS, v.w * MS, v.h * MS, 0, 0, this.cv.width, this.cv.height); g.setTransform(k, 0, 0, k, -v.x * k, -v.y * k); return g; }
  end() { const g = this.ctx, v = this.view; g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.map.front, v.x * MS, v.y * MS, v.w * MS, v.h * MS, 0, 0, this.cv.width, this.cv.height); if (g.isGL) g.present(); }
  unitH(look) { const c = this.art.C[look]; return Math.max(60, Math.min(92, (c && c.ht) || 80)); }

  // ---- pieces ----
  pieceSrc(id, tint) { const a = this.art.AT[id]; if (!a) return null; if (tint && tint.c) { const t = this.tinted.get(id + JSON.stringify(tint)); if (t) return t; } return a.img || null; }
  // recolours a piece's sheet once (a beast's has one row per view)
  tintPiece(id, t) { const a = this.art.AT[id], key = id + JSON.stringify(t); if (!t || !a || !a.img || this.tinted.has(key)) return;
    const w = (a.bd ? a.n : a.cols) * a.fw, h = (a.one ? 1 : a.bd ? 5 : Math.ceil(a.n * (a.dax ? a.dirs : 1) / a.cols)) * a.fh, c = mk(w, h), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(a.img, a.x0, a.y0, w, h, 0, 0, w, h); try { const d = g.getImageData(0, 0, w, h); c.dark = colourise(d.data, t, a.add); g.putImageData(d, 0, 0); c._tint = true; this.tinted.set(key, c); } catch (e) { } }
  // the same for a fighter's whole sheet: its shading stays, like the workshop's `npcFrame`
  tintLook(id, t) { const im = this.cimg[id], key = 'look:' + id + JSON.stringify(t); if (!t || !im || this.tinted.has(key)) return;
    const c = mk(im.width, im.height), g = c.getContext('2d'); g.drawImage(im, 0, 0);
    g.globalCompositeOperation = t.m === 'bw' ? 'saturation' : 'color'; g.globalAlpha = t.m === 'bw' ? 1 : Math.max(0, Math.min(1, t.s / 100)); g.fillStyle = t.m === 'bw' ? '#808080' : t.c; g.fillRect(0, 0, c.width, c.height);
    g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in'; g.drawImage(im, 0, 0); this.tinted.set(key, c); }
  lookSrc(id, t) { return (t && this.tinted.get('look:' + id + JSON.stringify(t))) || (this.cimg && this.cimg[id]); }
  drawPiece(g, id, k, x, y, s, r, alpha, mid, fx, gdir, src) {
    const a = this.art.AT[id]; if (!a || !src) return; k = ((k % a.n) + a.n) % a.n; const G = a.dax ? (((gdir ?? 0) % a.dirs) + a.dirs) % a.dirs : 0; let i = a.dax ? G * a.n + k : k;
    let sx = (i % a.cols) * a.fw, sy = Math.floor(i / a.cols) * a.fh; const ax = a.dax ? a.dax[G] : a.ax, ay = a.dax ? a.day[G] : a.ay;
    if (a.bd) { const B = gdir == null ? 2 : Math.max(0, Math.min(4, gdir | 0)); if (gdir == null) fx = -(fx || 1); sx = k * a.fw; sy = B * a.fh; if (a.one) { sy = 0; fx = -fx; } }
    if (!src._tint) { sx += a.x0; sy += a.y0; }
    if (!(alpha > 0.004)) return;
    const w = a.fw / a.s * s, h = a.fh / a.s * s;
    g.globalAlpha = alpha; g.globalCompositeOperation = a.add && !src.dark ? 'lighter' : 'source-over';
    if (r || fx !== 1) { g.save(); g.translate(x, y); if (r) g.rotate(r); if (fx !== 1) g.scale(fx, 1); g.drawImage(src, sx, sy, a.fw, a.fh, mid ? -w / 2 : -ax * s, mid ? -h / 2 : -ay * s, w, h); g.restore(); }
    else g.drawImage(src, sx, sy, a.fw, a.fh, x - (mid ? w / 2 : ax * s), y - (mid ? h / 2 : ay * s), w, h);
  }

  // ---- a fight arrives: load and prepare everything it will draw ----
  async prepare(R, unitsLook) {
    const art = this.art, AT = art.AT, need = new Set();
    R.units.forEach(u => { if (u.look && AT[u.look]) { need.add(AT[u.look].src); if (AT[u.look].atk) need.add(AT[AT[u.look].atk].src); if (AT[u.look].stand) need.add(AT[AT[u.look].stand].src); } else need.add(art.C[unitsLook(u)]?.file); });
    const pieces = new Set(R.vis_layers.map(L => L.p).filter(p => AT[p])); for (const p of pieces) { need.add(AT[p].src); if (AT[p].atk) need.add(AT[AT[p].atk].src); }
    const loaded = {}; await Promise.all([...need].filter(Boolean).map(async s => loaded[s] = await sheet(art, s)));
    for (const p of pieces) { AT[p].img = loaded[AT[p].src]; if (AT[p].atk) AT[AT[p].atk].img = loaded[AT[AT[p].atk].src]; }
    R.units.forEach(u => { if (u.look && AT[u.look]) { AT[u.look].img = loaded[AT[u.look].src]; if (AT[u.look].atk) AT[AT[u.look].atk].img = loaded[AT[AT[u.look].atk].src]; if (AT[u.look].stand) AT[AT[u.look].stand].img = loaded[AT[AT[u.look].stand].src]; } });
    this.cimg = {}; for (const c of art.casters) if (loaded[c.file]) this.cimg[c.id] = loaded[c.file];
    // tinted pieces: recolour each used sheet once
    for (const L of R.vis_layers) { const t = tintOf(L); if (t && AT[L.p]) for (const id of [L.p, L.d === 'summon' && AT[L.p].atk]) this.tintPiece(id, t); }
    for (const u of R.units) { u.tc = tintOf(u.tint); if (!u.tc) continue; const a = AT[u.look];
      if (a) for (const id of [u.look, a.atk, a.stand]) this.tintPiece(id, u.tc); else this.tintLook(unitsLook(u), u.tc); }
    // every piece copy: where it goes and for how long, worked out once
    let seed = 1234567; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    R.units.forEach((u, i) => { u.h = (u.look && AT[u.look] ? 50 : this.unitH(unitsLook(u))) * (u.size || 1); u.cl = unitsLook(u); });
    // `of`: moves along with that other piece; r1, r2: where a random start or end is (sent when the piece drops others on its way)
    this.items = R.vis.map(([t, li, mv, by, fx, fy, unit, tx, ty, travel, copy, of = -1, r1, r2]) => {
      const L = R.vis_layers[li], a = AT[L.p]; if (!a || of >= 0) return null; const rnd1 = () => r1 ?? rnd(), rnd2 = () => r2 ?? rnd();
      const s = +L.s || 1, n = +L.n || 1, anim = a.n * a.ms, dy = +L.dy || 0, dx = +L.dx || 0;
      const it = { t0: t, L, a, mv, by, unit, copy, from: [fx, fy], to: [tx, ty], travel, s, alpha: L.a != null && L.a !== '' ? +L.a : 1, src: this.pieceSrc(L.p, tintOf(L)), ground: GROUNDED.has(mv), off: [dx, dy], mid: false, turn: !!+L.turn };
      if (+L.rr) { const ang = rnd() * 6.283, rr = Math.sqrt(rnd()) * +L.rr; it.off = [dx + Math.cos(ang) * rr, dy + Math.sin(ang) * rr / 2]; }
      const pos = L.pos || DEFPOS[mv] || 'chest';
      it.posY = POS[pos] || POS.chest;   // every item has one (a chain piece is drawn on the unit it hit)
      if (['fly', 'home', 'fan', 'ring', 'sky', 'overhead', 'appear', 'scatter', 'pierce', 'wall', 'chain', 'orbit'].includes(mv)) {
        it.move = true; it.dur = Math.max(120, travel || 400);
        if (mv === 'sky') { const spread = (+L.area > 1 || L.spreadR != null) ? (+L.spreadR || 110) : 0; const ang = rnd1() * 6.283, rr = Math.sqrt(rnd2()) * spread; it.end = [tx + Math.cos(ang) * rr, ty + Math.sin(ang) * rr / 2]; it.start = [it.end[0] + 60, it.end[1] - 380]; it.dur = Math.max(250, (380 / ((+L.speed || 900) / 1000))); it.endUnit = false; }
        else if (mv === 'ring' || mv === 'scatter') { const k = n > 1 ? copy / n : rnd1(); const ang = k * 6.283, r = +L.r || (mv === 'ring' ? 300 : 160); const c0 = mv === 'scatter' && L.from === 'target' ? [tx, ty - 35] : [fx, fy - 35]; it.start = c0; it.end = [c0[0] + Math.cos(ang) * r, c0[1] + Math.sin(ang) * r / 2]; it.dur = Math.max(200, r / ((+L.speed || 750) / 1000)) + (+L.hold || 0); it.hold = +L.hold || 0; }
        else if (mv === 'pierce' || mv === 'wall') { const dxx = tx - fx, dyy = (ty - fy) * 2, l = Math.hypot(dxx, dyy) || 1, range = +L.range || 600; const ux = dxx / l, uy = dyy / l / 2; it.start = [fx + ux * 30, fy - 35 + dy]; it.end = [fx + ux * range, fy - 35 + dy + uy * range]; it.dur = range / ((+L.speed || 750) / 1000); if (mv === 'wall') { const spc = +L.spc || 36, m = (copy - ((+L.n || 5) - 1) / 2) * spc; it.start[0] -= uy * m * 2; it.start[1] += ux * m / 2; it.end[0] -= uy * m * 2; it.end[1] += ux * m / 2; } }
        else if (mv === 'orbit') { it.move = false; it.orbit = { r: +L.r || 70, spin: +L.spin || 4, ph: copy / Math.max(1, n) * 6.283 }; it.dur = +L.dur || 1500; }
        else if (mv === 'chain') { it.move = false; it.dur = anim; it.at = 'unit'; }
        else { const dir = tx >= fx ? 1 : -1; it.start = [fx + 30 * dir, fy - 35 + dy]; if (mv === 'overhead') { it.start = [fx + (copy - (n - 1) / 2) * 34, fy - ((R.units[by] && R.units[by].h) || 80) - 40 + dy]; it.hold = +L.hold || 250; it.turnAlways = true; }
          if (mv === 'appear') { const ang = rnd1() * 6.283, r = +L.r || 180; it.start = [tx + Math.cos(ang) * r, ty - 35 + Math.sin(ang) * r / 2]; it.hold = +L.hold || 250; it.turnAlways = true; }
          if (+L._hold) it.hold = +L._hold;   // a second move (next) first waits where the first move ended
          it.endUnit = unit >= 0; it.end = [tx, ty - 35];
          if (mv === 'fan' && +L.even) { const l = Math.hypot(tx - fx, ty - fy) || 1, k = Math.min(30, l / 2) / l; it.start = [fx + (tx - fx) * k, fy + (ty - fy) * k - 35]; }   // its own straight ray
          else if (mv === 'fan') { const spread = (+L.spread || 30) * Math.PI / 180, k = n > 1 ? copy / (n - 1) - 0.5 : 0; it.bend = k * spread * 200; }
          if (mv === 'home') it.curve = +L.curve || 100;
          it.dur = Math.max(it.dur, (it.hold || 0) + 200);
          // the way back to the caster or the start: from where the piece ended; one that fell from the sky (2) goes back up
          if (+L._back) { it.start = [fx, fy - 35]; it.dur = travel; if (+L._back === 2) it.end = [tx + 60, ty - 380]; } }
        if (mv === 'scatter' || mv === 'appear' || mv === 'overhead' || mv === 'chain') it.turnAlways = true;
        // the ground under the piece at its start and end (its height above the ground is ground y − drawn y)
        if (it.move) { if (mv === 'sky') { it.g0 = it.g1 = it.end[1]; } else if (['fly', 'home', 'fan', 'overhead'].includes(mv)) { it.g0 = fy; it.g1 = ty; } else { it.g0 = it.start[1] + 35; it.g1 = it.end[1] + 35; } }
      } else {
        it.loop = LOOPING.has(mv) || L.life === 'dur' || (mv === 'multi' && +L.loop); it.dur = it.loop ? (+L.dur || 1500) : anim;
        it.follow = mv === 'under' || mv === 'mark' || L.att === 'follow';
        it.atCaster = ['cast', 'aura', 'burst'].includes(mv) && (!L.to || L.to === 'caster') ? true : L.to === 'caster';
        it.posY = (POS[pos] || POS.chest);
        if (mv === 'around') { const ang = copy / Math.max(1, n) * 6.283, r = +L.r || 70; it.off = [it.off[0] + Math.cos(ang) * r, it.off[1] + Math.sin(ang) * r / 2]; }
        if (mv === 'line') { const dir = tx >= fx ? 1 : -1; it.off = [it.off[0] + dir * (copy + 1) * 40, it.off[1]]; }
        if (mv === 'summon') {   // a beast that is no ally: runs to its target, bites (one attack per hit of the engine), runs off
          const atk = AT[a.atk] || a, bites = Math.max(1, L.imp != null && L.imp !== '' ? +L.imp : +L.bites || 3), every = L.every != null && L.every !== '' ? +L.every : 300;
          const ms = Math.min(atk.ms, Math.max(every, 100) / atk.n), lead = Math.min(travel, (atk.hitF ?? Math.round(atk.n * 0.55)) * ms);
          const side = (copy % 2 ? 1 : -1) * Math.ceil(copy / 2) * 30, rest = travel + (bites - 1) * every + atk.n * ms - lead;
          it.beast = { atk, bites, every, ms, lead, side, rest }; it.dur = rest + BEAST_LEAVE; }
        if (mv === 'burst' && +L.grow) it.s = s * (1 + copy * +L.grow);
      }
      return it; });
    // a piece whose target fell turned to another enemy: its first flight ends there and this one goes on from it
    R.vis.forEach((v, i) => { const it = this.items[i], p = v[14] >= 0 && this.items[v[14]]; if (!it || !p) return;
      p.cut = it.t0 - p.t0 - 0.01; it.prev = p; it.turnAlways = p.turnAlways; });
    // a companion is drawn like the piece it moves along with, beside it and with its own art (one behind the other in the list, so a companion's companion works too)
    R.vis.forEach((v, i) => { const lead = v[11] >= 0 && this.items[v[11]], L = R.vis_layers[v[1]], a = AT[L.p]; if (!lead || !a) return;
      this.items[i] = Object.assign({}, lead, { L, a, lead, s: +L.s || 1, alpha: L.a != null && L.a !== '' ? +L.a : 1, src: this.pieceSrc(L.p, tintOf(L)), loop: true, turn: !!+L.turn, turnAlways: false, side: [(lead.side ? lead.side[0] : 0) + (+L.ldx || 0), (lead.side ? lead.side[1] : 0) + (+L.ldy || 0)] }); });
    this.items = this.items.filter(Boolean); this.items.sort((p, q) => p.t0 - q.t0); this.R = R; this.setLives();
    // warm the GPU: draw every sheet once, invisibly
    const g = this.ctx; g.save(); g.globalAlpha = 0.004; for (const im of Object.values(loaded)) if (im) g.drawImage(im, 0, 0, 1, 1, 0, 0, 1, 1); for (const c of this.tinted.values()) g.drawImage(c, 0, 0, 1, 1, 0, 0, 1, 1); g.restore();
    // camera for every engine frame, worked out once: follow the living fighters, eased
    const P = this.P, cams = [], F = R.frames; let cur = null;
    // zoom (host setting, default 2×): every living fighter always stays in view; the camera frames them as tightly as it
    // can, and the zoom sets how close it may get when they bunch up (×1: never closer than 700 px of field, ×2: 350 px)
    const Z = Math.max(1, this.zoom || 1), MINW = Math.max(320, 700 / Z);
    // each unit's real drawn size (heroes, mobs, bosses, beasts, summons), at depth scale 1: half width, height above the feet
    // (plus room for its name and HP bar), and depth below the feet
    const EXT = R.units.map(u => { const z = u.size || 1, a = u.look && art.AT[u.look];
      if (a) { const w = a.fw / a.s, h = a.fh / a.s; return [Math.max(a.ax, w - a.ax, 50) * z, (Math.max(a.ay, 80) + 40) * z, Math.max(20, h - a.ay) * z]; }
      const c = art.C[u.cl] || art.C[unitsLook(u)]; let D = null; try { D = c && cell(c, 'stand', 12); } catch (e) {}
      if (D) { const q = z * (c.k || 1); return [Math.max(D.ax, D.w - D.ax, 50) * q, (D.ay + 45) * q, Math.max(20, D.h - D.ay) * q]; }
      return [90 * z, 170 * z, 40 * z]; });
    const boxes = [];
    for (let f = 0; f < F.length; f++) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      F[f].forEach((a, i) => { if (!a || !(a[4] & 1)) return; const X = P.px(a[0], a[1]), Y = P.py(a[1]), s = P.sc(a[1]), e = EXT[i]; x0 = Math.min(x0, X - e[0] * s - 20); x1 = Math.max(x1, X + e[0] * s + 20); y0 = Math.min(y0, Y - e[1] * s - 10); y1 = Math.max(y1, Y + e[2] * s + 10); });
      boxes.push(x0 > x1 ? null : [x0, y0, x1, y1]);
      if (x0 > x1) { cams.push(cur); continue; } const tv = this.fit(x0, y0, x1, y1, MINW);
      const e = cur && tv.w > cur.w ? 0.35 : 0.12; cur = cur ? { x: cur.x + (tv.x - cur.x) * e, y: cur.y + (tv.y - cur.y) * e, w: cur.w + (tv.w - cur.w) * e } : tv;
      { const A = this.aspect || 1.6, h = cur.w / A; if (x0 < cur.x || x1 > cur.x + cur.w || y0 < cur.y || y1 > cur.y + h) cur = this.fit(Math.min(x0, cur.x), Math.min(y0, cur.y), Math.max(x1, cur.x + cur.w), Math.max(y1, cur.y + h), MINW); }   // easing never leaves anyone out
      cams.push(cur); }
    this.cams = cams.map(c => c || cams.find(Boolean));
    // the still view: one window that holds every unit from the end of the opening march to the end of the fight
    // (runners still entering may be cut for a moment); it never moves, so the picture stays calm
    { const run = fi => F[fi].some(a => a && (a[4] & 1) && a[3] === 1); let f0 = 0; while (f0 < Math.min(F.length - 1, 60) && run(f0)) f0++;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let f = f0; f < boxes.length; f++) { const b = boxes[f]; if (!b) continue; x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
      this.still = x0 < x1 ? this.fit(x0, y0, x1, y1, 700) : this.cams[0]; }
    return this.items.length;
  }
  // How long each piece stays in the picture. A piece always shows its whole art: one whose flight (or set duration) is shorter
  // than its art stays where it ended until the art has played once. A piece that goes on with a second move or a way back
  // leaves at once, and its art carries on in that second flight.
  setLives() {
    const root = it => { while (it.prev) it = it.prev; return it; };
    const firsts = this.items.filter(it => root(it).L.next && root(it).L._hold == null && !it.lead && it.cut == null);
    for (const it of this.items) if (!it.lead) {
      if (it.prev) { it.age0 = it.t0 - it.prev.t0 + (it.prev.age0 || 0); continue; }
      if (it.L._hold == null) continue; let b = null, bd = 1e9;
      for (const p of firsts) { if (p.t0 > it.t0) break; const d = Math.abs(p.t0 + p.dur - it.t0); if (d < bd && p.by === it.by && p.copy === it.copy && p.L.p === it.L.p) { b = p; bd = d; } }
      if (b) { b.goesOn = true; it.age0 = it.t0 - b.t0 + (b.age0 || 0); } }
    for (const it of this.items) it.life = it.cut ?? (it.goesOn ? it.dur : Math.max(it.dur, it.a.n * it.a.ms - (it.age0 || 0)));
    for (const it of this.items) if (it.lead) { let c = it.lead; while (c.lead) c = c.lead; it.life = c.life; it.age0 = c.age0; }   // it comes and goes with the piece it follows
    this.longest = this.items.reduce((m, it) => Math.max(m, it.life), 0);
  }
  camAt(fi, k) { const a = this.cams[fi], b = this.cams[Math.min(this.cams.length - 1, fi + 1)] || a, P = this.P, A = this.aspect || 1.6;
    let w = Math.min(a.w + (b.w - a.w) * k, P.PW, P.PH * A); const h = w / A, cx = a.x + a.w / 2 + ((b.x + b.w / 2) - (a.x + a.w / 2)) * k, cy = a.y + a.w / A / 2 + ((b.y + b.w / A / 2) - (a.y + a.w / A / 2)) * k;
    return { x: Math.max(0, Math.min(P.PW - w, cx - w / 2)), y: Math.max(0, Math.min(P.PH - h, cy - h / 2)), w, h }; }
}

// ---------- one frame of a fight ----------
// f: {t (ms of fight), pos[i] = [x,y] field px now, act[i] = {kind, t}, alpha[i], face[i], state[i], stun[i], hit[i]}
export function drawFightFrame(st, f, units, frameNow, now) {
  const g = st.begin(), t = f.t;
  const live = []; for (let i = f.i0 || 0; i < st.items.length; i++) { const it = st.items[i]; if (it.t0 > t) break; if (t <= it.t0 + it.life) live.push(it); }
  while ((f.i0 || 0) < st.items.length && st.items[f.i0 || 0].t0 + st.longest < t) f.i0 = (f.i0 || 0) + 1;
  const SK_ = window.__skip || {};
  if (!SK_.fx) for (const it of live) if (it.ground) drawItem(st, g, it, t, f);
  const order = []; for (let i = 0; i < units.length; i++) if (f.pos[i]) order.push(i); order.sort((a, b) => f.pos[a][1] - f.pos[b][1]);
  if (!SK_.units) for (const i of order) drawUnit(st, g, units[i], i, f, t, now);
  if (!SK_.fx) for (const it of live) if (!it.ground) drawItem(st, g, it, t, f);
  st.end(); return order;
}
const P_ = (st, x, gy, h, s) => { const P = st.P, sc = P.sc(gy); return [P.px(x, gy), P.py(gy) - h * sc, s * sc]; };
// Where a flying piece is at time t (field px; gy = the ground under it), and the way it heads. One that turned to a new target
// starts where its last flight was at that moment, on its old heading, and bends to the new one.
function flightAt(it, t, f) {
  if (it.prev && !it.bow) { const p = it.prev, a = flightAt(p, it.t0, f), l = Math.hypot(a.dir[0], a.dir[1]) || 1;
    it.start = [a.x, a.y]; it.g0 = a.gy; it.bow = [a.dir[0] / l, a.dir[1] / l]; }
  const age = t - it.t0, hold = it.hold || 0, u = Math.max(0, Math.min(1, (age - hold) / Math.max(1, it.dur - hold)));   // u stays 1 once it has landed
  const tp = it.endUnit ? f.pos[it.unit] : null, end = tp ? [tp[0], tp[1] - 35] : it.end, g1 = tp ? tp[1] : it.g1, s0 = it.start || it.from;
  const dx = end[0] - s0[0], dy = end[1] - s0[1], gy = it.g0 + (g1 - it.g0) * u;
  if (it.bow) { const c = Math.min(Math.hypot(dx, dy) * 0.45, 160), bx = it.bow[0] * c, by = it.bow[1] * c, r = 1 - u;
    return { x: s0[0] + 2 * r * u * bx + u * u * dx, y: s0[1] + 2 * r * u * by + u * u * dy, gy, end, g1, s0, dir: [r * bx + u * (dx - bx), r * by + u * (dy - by)] }; }
  let x = s0[0] + dx * u, y = s0[1] + dy * u;
  if (it.curve) y -= Math.sin(u * Math.PI) * it.curve * 0.5;
  if (it.bend) { const l = Math.hypot(dx, dy) || 1, b = Math.sin(u * Math.PI) * it.bend; x += -dy / l * b; y += dx / l * b * 0.5; }
  return { x, y, gy, end, g1, s0, dir: [dx, dy] };
}
function drawItem(st, g, it, t, f) {
  const a = it.a, age = t - it.t0; if (age < 0 || age > it.life || !it.src) return; const L = it.L;
  let alpha = it.alpha; if (it.loop && it.life === it.dur && age > it.dur - 300) alpha *= Math.max(0, (it.dur - age) / 300);
  if (it.move) {   // u stays 1 once it has landed
    const { x: x0, y: y0, gy, end, g1, s0, dir } = flightAt(it, t, f), x = x0 + (it.side ? it.side[0] : 0), y = y0 + (it.side ? it.side[1] : 0);
    const [X, Y, S] = P_(st, x, gy, gy - y, it.s);
    const ang = Math.atan2(dir[1] * 2, dir[0]); const A0 = P_(st, s0[0], it.g0, it.g0 - s0[1], 1), A1 = it.prev ? P_(st, s0[0] + dir[0], it.g0, it.g0 - s0[1] - dir[1], 1) : P_(st, end[0], g1, g1 - end[1], 1), scrAng = Math.atan2(A1[1] - A0[1], A1[0] - A0[0]);
    const kf = Math.floor((age + (it.age0 || 0)) / a.ms);
    if (a.dax) st.drawPiece(g, L.p, kf, X, Y, S, 0, alpha, false, 1, dirOf(a, ang), it.src);
    else if (it.turn || it.turnAlways) st.drawPiece(g, L.p, kf, X, Y, S, scrAng - (+L.face || 0) * Math.PI / 180, alpha, true, 1, null, it.src);
    else st.drawPiece(g, L.p, kf, X, Y, S, 0, alpha, false, 1, null, it.src);
    return;
  }
  if (it.beast) return drawBeast(st, g, it, age, alpha, f);
  let X, Y, S; const [sx, sy] = it.side || [0, 0];
  if (it.orbit) { const c = (it.by >= 0 && f.pos[it.by]) || it.from, ang = it.orbit.ph + age / 1000 * it.orbit.spin; [X, Y, S] = P_(st, c[0] + Math.cos(ang) * it.orbit.r + sx, c[1] + Math.sin(ang) * it.orbit.r / 2, 35 - sy, it.s); }
  else { const who = it.atCaster ? it.by : it.unit; const fixed = it.atCaster ? it.from : it.to;
    let base = it.follow || !it.fixedAt ? ((who != null && who >= 0 && f.pos[who]) || fixed) : it.fixedAt; if (!it.follow && !it.fixedAt) it.fixedAt = [base[0], base[1]];
    const h = who != null && who >= 0 && st.R.units[who] ? st.R.units[who].h : 70; [X, Y, S] = P_(st, base[0] + it.off[0] + sx, base[1], -(it.posY(h) + it.off[1] + sy), it.s); }
  const kf = it.loop || it.orbit ? Math.floor(age / a.ms) : Math.min(a.n - 1, Math.floor(age / a.ms));
  const gdir = a.dax ? dirOf(a, Math.atan2((it.to[1] - it.from[1]) * 2, it.to[0] - it.from[0])) : null;
  st.drawPiece(g, L.p, kf, X, Y, S, (+L.rot || 0) * Math.PI / 180, alpha, false, 1, gdir, it.src);
}
function drawBeast(st, g, it, age, alpha, f) {
  const B = it.beast, run = it.a, L = it.L, q = it.unit, T = (q >= 0 && f.pos[q]) || it.to, fw = T[0] >= it.from[0] ? 1 : -1;
  const s0 = [it.from[0] + 34 * fw + it.off[0], it.from[1] + B.side + it.off[1]], s1 = [T[0] - 42 * fw + it.off[0], T[1] + B.side * 0.6 + it.off[1]], arrive = it.travel - B.lead;
  let x = s1[0], y = s1[1], to = T, id = L.p, src = it.src, k = 0;
  if (age < arrive) { const u = age / arrive; x = s0[0] + (s1[0] - s0[0]) * u; y = s0[1] + (s1[1] - s0[1]) * u; k = Math.floor(age / run.ms); alpha *= Math.min(1, age / 180); }
  else if (age < B.rest) { const n = Math.min(B.bites - 1, Math.floor((age - arrive) / B.every)), w = age - arrive - n * B.every;
    if (w < B.atk.n * B.ms && B.atk.img) { id = run.atk || id; src = st.pieceSrc(id, tintOf(L)) || B.atk.img; k = Math.min(B.atk.n - 1, Math.floor(w / B.ms)); } }
  else { const w = age - B.rest, u = w / BEAST_LEAVE, d = Math.hypot(s0[0] - x, s0[1] - y) || 1, go = 140 * u; to = s0; x += (s0[0] - x) / d * go; y += (s0[1] - y) / d * go; k = Math.floor(age / run.ms); alpha *= Math.max(0, 1 - u); }
  if (q >= 0 && f.alpha && f.alpha[q] != null) alpha *= f.alpha[q];   // its target fell: it goes too
  const ang = Math.atan2((to[1] - y) * 2, to[0] - x), d8 = ((Math.round((ang - Math.PI / 2) / (Math.PI / 4)) % 8) + 8) % 8, G = d8 <= 4 ? d8 : 8 - d8;
  const [X, Y, S] = P_(st, x, y, 0, it.s);
  st.drawPiece(g, id, k, X, Y, S, 0, alpha, false, d8 <= 4 ? 1 : -1, G, src);
}
const SHADOW = { A: '#3d8bd9', B: '#e0567d', M: '#3a2a22' };
function shadow(g, X, Y, s, team, al) { g.globalAlpha = 0.45 * al; g.globalCompositeOperation = 'source-over'; g.fillStyle = SHADOW[team] || SHADOW.M; g.beginPath(); g.ellipse(X, Y + 2 * s, 24 * s, 8 * s, 0, 0, 7); g.fill(); }
function drawUnit(st, g, u, i, f, t, now) {
  const p = f.pos[i]; const al = f.alpha[i]; if (!(al > 0.01)) return; const AT = st.art.AT, P = st.P, s = P.sc(p[1]) * (u.size || 1), X = P.px(p[0], p[1]), Y = P.py(p[1]);
  if (u.tag === 'boss') { const k = 1 + 0.08 * Math.sin(now / 320); g.globalCompositeOperation = 'source-over'; g.fillStyle = '#ffc83d';   // a Boss Hoàng Kim stands in a pool of gold light
    for (const [r, o] of [[46, 0.16], [36, 0.24], [27, 0.32]]) { g.globalAlpha = o * al; g.beginPath(); g.ellipse(X, Y + 2 * s, r * k * s, r * k * s * 0.36, 0, 0, 7); g.fill(); } }
  shadow(g, X, Y, s, u.club || u.team, al);
  const act = f.act[i], ang = (f.face[i] || 0) * Math.PI / 180, hit = f.hit[i] != null && t - f.hit[i] < 110, stun = f.stun[i];
  const shake = stun ? Math.sin(now / 28) * 2.5 * s : 0;
  if (u.look && AT[u.look]) {          // a beast
    const run = AT[u.look], atk = AT[run.atk] || run; const inA = act && act.kind !== 'cast' && t - act.t < atk.n * atk.ms; // standing still: the beast's idle loop (when the art has one), else the first run frame
    const idle = !inA && f.state[i] !== 1 && run.stand && AT[run.stand]; const a = inA ? atk : idle ? AT[run.stand] : run, id = inA && run.atk ? run.atk : idle ? run.stand : u.look;
    const k = inA ? Math.min(a.n - 1, Math.floor((t - act.t) / a.ms)) : idle ? Math.floor(now / a.ms) % a.n : f.state[i] === 1 ? Math.floor(now / run.ms) % run.n : 0;
    const d8 = ((Math.round((ang - Math.PI / 2) / (Math.PI / 4)) % 8) + 8) % 8, G = d8 <= 4 ? d8 : 8 - d8;
    st.drawPiece(g, id, k, X + shake, Y, s, 0, al, false, d8 <= 4 ? 1 : -1, G, st.pieceSrc(id, u.tc));
    if (hit) st.drawPiece(g, id, k, X + shake, Y, s, 0, 0.45 * al, false, d8 <= 4 ? 1 : -1, G, st.pieceSrc(id, u.tc));
    return;
  }
  const c = st.art.C[u.cl], im = st.lookSrc(u.cl, u.tc); if (!c || !im) return;
  if (c.hero) return drawHero(st, g, u, i, f, t, now, c, im, X, Y, s, al, act, ang, hit, shake);
  let name = 'stand', kf = Math.floor(now / CMS);
  if (act && t - act.t < (c.acts[act.kind === 'cast' ? 'cast' : 'strike1'].n * CMS)) { name = act.kind === 'cast' ? 'cast' : 'strike1'; kf = Math.floor((t - act.t) / CMS); }
  else if (f.state[i] === 1) name = 'run';
  if (c.mob) { if (al < 1 && c.acts.die) { name = 'die'; kf = Math.floor((1 - al) * c.acts.die.n); } else if (name === 'stand' && f.hit[i] != null && t - f.hit[i] < c.acts.hurt.n * CMS) { name = 'hurt'; kf = Math.floor((t - f.hit[i]) / CMS); } }
  const A = c.acts[name]; kf = name === 'stand' || name === 'run' ? ((kf % A.n) + A.n) % A.n : Math.min(A.n - 1, kf);
  const dd = pickDir(ang), D = cell(c, name, dd.d);
  g.globalAlpha = al; g.save(); g.translate(X + shake, Y); g.scale(dd.m ? -s : s, s);
  g.drawImage(im, kf * D.w + D.x, D.y, D.w, D.h, -D.ax, -D.ay, D.w, D.h);
  if (hit) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.45 * al; g.drawImage(im, kf * D.w + D.x, D.y, D.w, D.h, -D.ax, -D.ay, D.w, D.h); g.globalCompositeOperation = 'source-over'; }
  g.restore();
}
// A hero look from the race data: strikes take turns (attack 1, attack 2), skills play the cast pose, a slowed hero walks
// instead of running (under WALK_V field px/s, the legs slow down with it), hits play hurt, a fall plays die while it fades.
const HMS = 65, HMS_ATK = 55, WALK_V = 70, RUN_REF = 105;
function drawHero(st, g, u, i, f, t, now, c, im, X, Y, s, al, act, ang, hit, shake) {
  const m = f.mv || (f.mv = []), p = f.pos[i], o = m[i] || (m[i] = { x: p[0], y: p[1], t, v: 0, n: 0, lt: -1, k: 1, ph: 0, pt: now });
  if (t > o.t + 1) { const v = Math.hypot(p[0] - o.x, 2 * (p[1] - o.y)) / ((t - o.t) / 1000); o.v += (v - o.v) * 0.35; o.x = p[0]; o.y = p[1]; o.t = t; } else if (t < o.t) { o.x = p[0]; o.y = p[1]; o.t = t; o.v = 0; }
  let name = 'stand', kf = Math.floor(now / HMS + i * 3);
  if (act && act.t !== o.lt) { o.lt = act.t; if (act.kind !== 'cast') o.n++; }
  const atkN = act && act.kind !== 'cast' ? (o.n % 2 ? 'strike1' : 'strike2') : 'cast';
  if (act && t - act.t < c.acts[atkN].n * HMS_ATK) { name = atkN; kf = Math.floor((t - act.t) / HMS_ATK); }
  else if (f.state[i] === 1) { const walk = o.v > 5 && o.v < WALK_V; name = walk ? 'walk' : 'run';
    // legs advance with the ground covered: the run row is timed for RUN_REF px/s, walk for half of it
    const ref = walk ? RUN_REF / 2 : RUN_REF, r = Math.max(0.5, Math.min(1.6, (o.v || ref) / ref)); o.ph += (now - o.pt) / HMS * r; kf = Math.floor(o.ph); }
  if (al < 1) { name = 'die'; kf = Math.floor((1 - al) * 1.6 * c.acts.die.n); }
  else if (name === 'stand' && f.hit[i] != null && t - f.hit[i] < c.acts.hurt.n * HMS) { name = 'hurt'; kf = Math.floor((t - f.hit[i]) / HMS); }
  o.pt = now;
  const A = c.acts[name]; kf = name === 'stand' || name === 'run' || name === 'walk' ? ((kf % A.n) + A.n) % A.n : Math.min(A.n - 1, kf);
  const dd = pickDir(ang), D = cell(c, name, 12), k = s * (c.k || 1);
  g.globalAlpha = name === 'die' ? Math.min(1, al * 1.6) : al; g.save(); g.translate(X + shake, Y); g.scale(dd.m ? -k : k, k);
  g.drawImage(im, kf * D.w + D.x, D.y, D.w, D.h, -D.ax, -D.ay, D.w, D.h);
  if (hit) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.45 * al; g.drawImage(im, kf * D.w + D.x, D.y, D.w, D.h, -D.ax, -D.ay, D.w, D.h); g.globalCompositeOperation = 'source-over'; }
  g.restore();
}
// lobby / setup: heroes standing where their players put them (field spots)
// the formation boards on the ground (numbered slots), drawn once per view into a picture; each team its colour (dark, light, edge)
const BOARD_COL = { A: ['rgba(40,90,160,.30)', 'rgba(120,180,255,.16)', 'rgba(140,195,255,.55)'], B: ['rgba(160,40,80,.30)', 'rgba(255,140,175,.16)', 'rgba(255,150,180,.55)'],
  C: ['rgba(40,140,70,.30)', 'rgba(120,230,150,.16)', 'rgba(140,235,165,.55)'], D: ['rgba(170,130,20,.32)', 'rgba(255,210,90,.16)', 'rgba(255,215,110,.6)'] };
function boardPic(st) { const v = st.view, sl = st.slots || [], key = [v.x, v.y, v.w, st.cv.width, st.cv.height, sl.length, sl.length && sl[sl.length - 1].y].map(Math.round).join(); if (st._bk === key) return st._bp; st._bk = key;
  const c = st._bp || (st._bp = mk(1, 1)); c._ver = (c._ver || 0) + 1; c.width = st.cv.width; c.height = st.cv.height; const g = c.getContext('2d'); g.lineJoin = 'round';
  for (const o of st.slots || []) { const q = (o.q || [[-37, -42], [37, -42], [37, 42], [-37, 42]]).map(([dx, dy]) => st.toScreen(o.x + dx, o.y + dy)); const [cx, cy, sc] = st.toScreen(o.x, o.y);
    g.beginPath(); q.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath();
    const bc = BOARD_COL[o.team] || BOARD_COL.B; g.fillStyle = o.dk ? bc[0] : bc[1]; g.fill();
    g.lineWidth = Math.max(1, 1.5 * sc); g.strokeStyle = bc[2]; g.stroke();
    g.font = `700 ${Math.round(15 * sc)}px system-ui,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(255,255,255,.55)'; g.fillText(o.n, cx - 24 * sc, cy - 22 * sc); }
  return c; }
export function drawStanding(st, list, now) {
  const g = st.begin(), P = st.P; list.sort((a, b) => a.y - b.y);
  if (st.slots) { g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(boardPic(st), 0, 0); g.restore(); }
  for (const o of list) { const c = st.art.C[o.look], im = st.cimg && st.cimg[o.look], s = P.sc(o.y), X = P.px(o.x, o.y), Y = P.py(o.y); shadow(g, X, Y, s, o.team, 1);
    if (!c || !im) continue; const A = c.acts.stand, kf = Math.floor(now / CMS + o.x) % A.n, dd = pickDir(o.x < 900 ? 0 : Math.PI), D = cell(c, 'stand', dd.d);
    const k = s * (c.k || 1); g.globalAlpha = o.dim ? 0.6 : 1; g.save(); g.translate(X, Y); g.scale(dd.m ? -k : k, k); g.drawImage(im, kf * D.w + D.x, D.y, D.w, D.h, -D.ax, -D.ay, D.w, D.h); g.restore(); }
  st.end();
}
// where one action/direction of a hero sits on its sheet (pre-cut sheet if there is one)
function cell(c, act, d) { if (c.lite) { const A = c.lite[act], D = A.dirs[d] || A.dirs['12']; return D.x === undefined ? (D.x = 0, D) : D; }
  const A = c.acts[act], row = A.dirs[d] ?? A.dirs['12']; return { x: 0, y: row * c.fh, w: c.fw, h: c.fh, ax: c.ax, ay: c.ay }; }
export async function loadCasterSheets(st, looks) { st.cimg = st.cimg || {}; await Promise.all([...new Set(looks)].map(async id => { const c = st.art.C[id]; if (c && !st.cimg[id]) st.cimg[id] = await sheet(st.art, c.file); })); }
