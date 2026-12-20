// Battle Mode rules for the pilot (shared by the arena page and the bots). The fight itself is the Rust engine (engine.js).
// Everything here is plain data on the host's state; players only send requests (see apply()).

export const RULES = {
  startGold: 0, startLevel: 10, maxLevel: 100,
  // round gold: at each setup gold = min(goldCap, base + income since last setup); unspent gold is lost when the fight
  // starts. base = min(baseMax, baseStart + round). Selling during setup can take gold above the cap.
  goldCap: 10, baseStart: 4, baseMax: 7, bench: 3,
  rounds: 10,                      // questions in a game; the shared skill pool holds `rounds` copies of every skill
  favX: 3,                         // Tâm Đắc theme: the favourite skill's chance per card × favX
  // levels scale with quiz length: heroes go from startLevel to about endLevel by the last round, whatever the number of
  // questions. Each round's budget = (endLevel − startLevel) ÷ rounds: half from answers (fast 100%, correct 80%, wrong 40%),
  // a quarter for the new round, a quarter from kills (the team's share of the enemies it killed). Fractions carry over.
  endLevel: 60, lvSplit: { answer: 0.5, round: 0.25, kills: 0.25 },
  reward: { fast: { gold: 3, levels: 1 }, correct: { gold: 2, levels: 0.8 }, wrong: { gold: 1, levels: 0.4 } },
  win: { gold: 3 }, draw: { gold: 1 },
  reroll: 2, skillMax: 10, sellPct: 0.6,
  cdScale: 1.5,                    // skill cooldowns × this in Battle Mode (host setting: 1×, 1.5×, 2×)
  // card shop: a player starts with 3 slots = 3 cards per shop and a cap of 3 skills; each bought slot adds one of each
  slotsStart: 3, slotsMax: 8, slotPrice: [3, 5, 7, 9, 11],
  owners: 5,                       // hero owners per team (the host picks them; small teams: everyone)
  setupS: 20, fightS: 60, rangeScale: 1.8,
  pattern: ['pvp', 'pve', 'pvp', 'boss'],   // round types in order, repeated
};
// melee or ranged by race: ranged heroes attack and cast from range × rangeScale and keep their distance; melee close in
// default role per race; every player may pick melee or ranged for their hero (p.role)
export const ATTACK = { thu: 'melee', nhan: 'melee', linh: 'ranged', tien: 'ranged', ma: 'melee', long: 'melee', phuong: 'ranged', khoi: 'melee', moc: 'ranged', huyet: 'melee' };
// a mob wave is cleared only when no mob is standing at the end
export const waveCleared = r => { const L = r.frames[r.frames.length - 1]; return !r.units.some((u, i) => u.mob && L[i] && (L[i][4] & 1)); };
export const roleOf = p => p.role === 'melee' || p.role === 'ranged' ? p.role : ATTACK[p.race || 'nhan'] || 'melee';
// normal-attack look (workshop combos): every melee hero uses the melee one; a ranged hero gets one of the element
// basics. Heroes have no element yet, so each player gets one at random, kept for the whole game.
export const MELEE_BASIC = 'C029', RANGED_BASICS = ['C019', 'C020', 'C021', 'C022', 'C023', 'C024', 'C025', 'C027', 'C028'];   // Kim, Hỏa, Lôi, Mộc, Thủy, Băng, Thổ, Phong, Độc (C026 is a copy of C025)
// each hero has an element (none in the data yet, so one is drawn per player and kept for the game). A ranged hero's
// normal attack is the basic of its element; it also counts for the 'element advantage' target choice (engine: Kim > Mộc >
// Thổ > Thủy > Hỏa > Kim; Lôi counts as Kim, Băng as Thủy, Độc and Phong as Mộc)
export const ELEMENTS = ['Kim', 'Hỏa', 'Lôi', 'Mộc', 'Thủy', 'Băng', 'Thổ', 'Phong', 'Độc'];   // same order as RANGED_BASICS
export const elOf = p => ELEMENTS.includes(p.el) ? p.el : (p.el = ELEMENTS.includes(EL_OF_BASIC[p.basicR]) ? EL_OF_BASIC[p.basicR] : ELEMENTS[Math.floor(Math.random() * ELEMENTS.length)]);
const EL_OF_BASIC = Object.fromEntries(RANGED_BASICS.map((b, i) => [b, ELEMENTS[i]]));
export const basicOf = p => roleOf(p) === 'melee' ? MELEE_BASIC : RANGED_BASICS[ELEMENTS.indexOf(elOf(p))];
// which foe a hero goes for (set on the phone; the engine holds a pick until it falls or 3 s pass)
export const TARGETS = { near: ['Gần nhất', 'the closest foe'], far: ['Xa nhất', 'the foe farthest away (often the back line)'], lowhp: ['Ít máu nhất', 'the foe with the least HP left'],
  highhp: ['Nhiều máu nhất', 'the foe with the most HP left (the tank)'], rand: ['Ngẫu nhiên', 'a random foe'], lowpct: ['% máu thấp nhất', 'the foe closest to falling, by % of max HP'],
  support: ['Hồi máu / pháp sư trước', 'foes that heal first, then ranged casters'], element: ['Khắc hệ', 'a foe whose element yours beats; avoids foes that beat you'],
  focus: ['Đánh cùng đồng đội', 'the foe most of your team is on'], boss: ['Boss / quái trước', 'boss rounds: hit the boss (mob rounds: the mobs) first'],
  heroes: ['Đội địch trước', 'boss rounds: hit the other team\'s heroes first, the boss after'] };
// damage to the boss (or mobs) by real team, from the fight's events (a beast's hits count for its owner's team)
export const mobDmg = res => { const d = { A: 0, B: 0 }; for (const e of res.events) { if (e[1] !== 'dmg' || !res.units[e[3]] || !res.units[e[3]].mob) continue;
  let u = res.units[e[2]]; if (u && u.summon && u.owner != null) u = res.units[u.owner]; if (u && !u.mob && d[u.club] != null) d[u.club] += e[4]; } return d; };
export const ROUND_NAME = { pvp: 'Đối kháng', pve: 'Săn quái', boss: 'Đánh boss' };
export const roundType = S => (S.settings.pattern || RULES.pattern)[(Math.max(1, S.q) - 1) % (S.settings.pattern || RULES.pattern).length];
// themes come from themes.json (loaded by the host page into S.themeData)
export const themeOf = S => (S.themeData && S.themeData[S.theme]) || null;
export const TEAMS = ['A', 'B'];
export const TEAM_NAME = { A: 'Đội Lam', B: 'Đội Hồng', C: 'Đội Lục', D: 'Đội Vàng' };
export const ALL_TEAMS = ['A', 'B', 'C', 'D'];
// Hero looks (art/heroes, from the workshop's race data; tools/make_heroes.py). Each race has its own looks; the sect
// looks (H01–H12) fit any race. LOOK = the default per race. The older C01–C13 art still draws if a saved player has it.
export const RACE_LOOKS = { nhan: ['H21', 'H15'], linh: ['H24', 'H20', 'H35'], thu: ['H22'], tien: ['H18'], ma: ['H14', 'H19', 'H29', 'H38'], long: ['H25', 'H36'],
  phuong: ['H17', 'H26'], khoi: ['H27'], moc: ['H32', 'H28'], huyet: ['H30', 'H33'] };
export const SECT_LOOKS = ['H01', 'H02', 'H03', 'H04', 'H05', 'H06', 'H07', 'H08', 'H09', 'H10', 'H11', 'H12'];
export const LOOK = Object.fromEntries(Object.entries(RACE_LOOKS).map(([r, l]) => [r, l[0]]));
export const OLD_LOOKS = ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C09', 'C10', 'C11', 'C12', 'C13'];
export const LOOKS = [...new Set([...Object.values(RACE_LOOKS).flat(), ...SECT_LOOKS])];
export const looksFor = race => [...(RACE_LOOKS[race] || []), ...SECT_LOOKS];   // what a player of this race may pick
export const lookOf = p => (p.look && (LOOKS.includes(p.look) || OLD_LOOKS.includes(p.look))) ? p.look : LOOK[p.race || 'nhan'];
export const ATTR = { str: 'Lực', int: 'Trí', agi: 'Mẫn' };

export function newPlayer(id, name, team) {
  return { id, name, team, race: null, gold: RULES.startGold, level: RULES.startLevel, points: { str: 0, int: 0, agi: 0 },
    skills: [], bench: [], income: 0, pos: { row: 1, col: 2 }, shop: [], free: -1, slots: RULES.slotsStart, rolls: 0, ready: false, bot: false, owner: false, carry: { gold: 0, levels: 0 },
    last: null, total: { dmg: 0, heal: 0, kills: 0, correct: 0 } };
}
// The formation board: each team has BOARD.rows × BOARD.cols numbered slots (row 0 = front, nearest the enemy).
// One hero per slot. The engine turns a slot into a field spot (wasm battle_json: x = FIELD_W/2 − (130 + row·75), y = 380 + col·85).
export const BOARD = { rows: 5, cols: 5 };
export const slotNo = pos => pos.row * BOARD.cols + pos.col + 1;
export const FIELD = { w: 1800, h: 1000 };
export const boardAngle = (team, n) => n === 3 ? { A: 210, B: 330 }[team] ?? 90 : { A: 225, B: 315, C: 135 }[team] ?? 45;
// a point on a team's board (r: out from the centre, t: across) as ground offsets from the field's centre
const boardGround = (team, n, r, t) => { const a = boardAngle(team, n) * Math.PI / 180; return [r * Math.cos(a) - t * Math.sin(a), r * Math.sin(a) + t * Math.cos(a)]; };
// the corners of a slot's square around its spot, as field offsets (2 teams: the boards stand square to the screen)
export const slotQuad = (team, n) => n > 2 ? [[-37, -55], [37, -55], [37, 55], [-37, 55]].map(([r, t]) => { const [gx, gy] = boardGround(team, n, r, t); return [gx, gy / 2]; }) : null;
export const spotOf = (team, pos, n = 2) => { const x = FIELD.w / 2 - (130 + pos.row * 75);
  // 3–4 teams (wasm board_spot): boards around the centre at the same ground distance, facing it
  if (n > 2) { const [gx, gy] = boardGround(team, n, (n === 3 ? 280 : 300) + pos.row * 75, (pos.col - 2) * 120); return { x: FIELD.w / 2 + gx, y: 550 + gy / 2 }; }
  return { x: team === 'A' ? x : FIELD.w - x, y: 380 + pos.col * 85 }; };
const ROW = { thu: 0, nhan: 0, ma: 1, tien: 1, linh: 2, long: 0, khoi: 0, phuong: 1, moc: 2, huyet: 1 };
const taken = (S, p, row, col) => Object.values(S.players).some(q => q !== p && q.team === p.team && (isOwner(S, q) || S.phase === 'lobby') && q.pos && q.pos.row === row && q.pos.col === col);
// owners hold the heroes; a team with no more members than RULES.owners has everyone as an owner
export const isOwner = (S, p) => S.serverOwners ? !!p.owner : p.owner || Object.values(S.players).filter(q => q.team === p.team).length <= RULES.owners;
export const owners = (S, team) => Object.values(S.players).filter(p => (!team || p.team === team) && isOwner(S, p));
// a new player takes the free slot nearest the middle of the row that suits their race
export function placeDefault(S, p) {
  const pref = ROW[p.race] ?? 1, cols = [2, 1, 3, 0, 4];
  for (const r of [pref, pref + 1, pref - 1, pref + 2, pref - 2, 4, 3, 0].filter(r => r >= 0 && r < BOARD.rows)) for (const c of cols) if (!taken(S, p, r, c)) { p.pos = { row: r, col: c }; return; }
  p.pos = { row: 0, col: 2 };
}
export const freePoints = p => p.level - p.points.str - p.points.int - p.points.agi;

// smaller team gets the next player
export function balanceTeam(players) {
  const n = Object.fromEntries(TEAMS.map(t => [t, 0])); for (const p of Object.values(players)) n[p.team]++;
  return TEAMS.reduce((a, b) => n[b] < n[a] ? b : a);
}
export function shuffleTeams(players, seed = Date.now()) {
  const ids = Object.keys(players); let s = seed % 2147483647 || 1;
  for (let i = ids.length - 1; i > 0; i--) { s = s * 48271 % 2147483647; const j = s % (i + 1); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  ids.forEach((id, i) => players[id].team = TEAMS[i % TEAMS.length]);
}

// answers of one question -> resources. Shared team bank without inflation: the team's reward is the AVERAGE of its
// members' answer results (no answer counts as wrong), so a team of 30 gets no more than a team of 5. Every owner gets
// that average; fractions carry over to the next question.
export const lvBudget = S => (RULES.endLevel - RULES.startLevel) / (S.settings && S.settings.rounds || RULES.rounds);
// race level speed (heroes.json races.<id>.traits.level_x): Long tộc gains 90% of the levels
export const LEVEL_X = { long: 0.9 };
function gainLv(p, x) { p.carry.levels += x * (LEVEL_X[p.race] || 1); const dl = Math.floor(p.carry.levels + 1e-9); p.carry.levels -= dl; p.level = Math.min(RULES.maxLevel, p.level + dl); return dl; }
export function giveRewards(S, results) {
  const by = Object.fromEntries(results.map(r => [r.id, r]));
  for (const t of TEAMS) { const mem = Object.values(S.players).filter(p => p.team === t); if (!mem.length) continue; let g = 0, l = 0, right = 0;
    for (const p of mem) { const r = by[p.id]; const k = r && r.correct ? (r.fast ? 'fast' : 'correct') : 'wrong'; g += RULES.reward[k].gold; l += RULES.reward[k].levels; if (r && r.correct) { right++; p.total.correct++; }
      p.last = { answer: k, gold: RULES.reward[k].gold, levels: RULES.reward[k].levels }; }
    const rx = rewardX(S), avg = { gold: g / mem.length, levels: rx * l / mem.length * RULES.lvSplit.answer * lvBudget(S), right: right / mem.length };
    S.bank = S.bank || {}; S.bank[t] = { ...avg, n: mem.length };
    // Liên Hoàn theme: a team with most answers right several rounds in a row earns streak gold above the cap
    S.streak = S.streak || {}; S.streak[t] = avg.right >= 0.5 ? (S.streak[t] || 0) + 1 : 0; const sk = shopRule(S, 'streak_max', 0), sb = sk && S.streak[t] >= 2 ? Math.min(sk, S.streak[t] - 1) : 0;
    for (const p of owners(S, t)) { const dg = earn(S, p, avg.gold); const dl = gainLv(p, avg.levels); p.bonus = (p.bonus || 0) + sb; p.got = { gold: dg + sb, levels: dl, streak: sb }; } }
}
// themes with a "chosen" part buff one hero per team; the team's owners pick it each round (it stays until changed)
// gold earned (answers, fights): the normal part counts toward the round cap; a theme's extra (Hậu Thưởng) goes above it
function earn(S, p, g) { const rx = rewardX(S); p.carry.gold += g; p.carry.bonus = (p.carry.bonus || 0) + g * (rx - 1);
  const dg = Math.floor(p.carry.gold + 1e-9), db = Math.floor(p.carry.bonus + 1e-9); p.carry.gold -= dg; p.carry.bonus -= db; p.income += dg; p.bonus = (p.bonus || 0) + db; return dg + db; }
export const rewardX = S => { const th = themeOf(S); return (th && th.reward_x) || 1; };
export const chosenOf = (S, t) => { const id = S.chosen && S.chosen[t], p = id && S.players[id]; return p && p.team === t && isOwner(S, p) ? p : null; };
export function startSetup(S, E) {
  S.chosen = S.chosen || {}; for (const t of TEAMS) if (!chosenOf(S, t)) { const o = owners(S, t).filter(p => p.race).sort((a, b) => b.level - a.level)[0]; S.chosen[t] = o ? o.id : null; }
  const cap = RULES.goldCap, base = Math.min(RULES.baseMax, RULES.baseStart + S.q), grow = shopRule(S, 'grow_random', 0);
  for (const p of owners(S)) {
    p.bench = p.bench || []; p.income = p.income || 0;
    p.roundGold = { base, income: p.income, cap, bonus: p.bonus || 0 }; p.lost = p.gold; p.gold = Math.min(cap, base + p.income) + (p.bonus || 0); p.income = 0; p.bonus = 0;
    // theme: one random skill (active or bench) gains a level, worth `grow_value` gold when sold
    if (grow) { const all = [...p.skills, ...p.bench].filter(k => k.lv < RULES.skillMax); if (all.length) { const h = [...(S.code + p.id + S.q)].reduce((x, c) => (x * 31 + c.charCodeAt(0)) >>> 0, 5), k = all[h % all.length]; k.lv++; k.val = valOf(k) + grow; p.grew = k.id; } else p.grew = null; }
    p.rolls = 0; p.ready = false; rollShop(S, E, p); if (!p.pos || taken(S, p, p.pos.row, p.pos.col)) placeDefault(S, p); }
}
// every card is rolled on its own (the same skill can show up more than once); a theme may make one card free
export function rollShop(S, E, p) {
  const th = themeOf(S); p.shop = []; const nc = Math.min(RULES.slotsMax + 2, p.slots + shopRule(S, 'extra_cards', 0)); for (let k = 0; k < nc; k++) p.shop.push(card(S, E, p, k, p.rolls));
  const free = th && th.shop && th.shop.free_cards || 0; let h = [...(S.code + p.id + S.q + p.rolls)].reduce((x, c) => (x * 31 + c.charCodeAt(0)) >>> 0, 3);
  p.free = free > 0 && p.shop.length ? h % p.shop.length : -1;
}
export const slotPrice = p => RULES.slotPrice[Math.min(RULES.slotPrice.length - 1, p.slotBuys || 0)];
// a skill's gold value (for selling): the price of every copy taken (free cards count the same) + theme levels
let PRICE = () => 3; export const setPrices = cat => { const m = Object.fromEntries(cat.skills.map(k => [k.id, k.price || 3])); PRICE = id => m[id] || 3; };
export const valOf = k => k.val != null ? k.val : PRICE(k.id) * k.lv;
export const sellValue = (S, k) => Math.max(1, Math.floor(shopRule(S, 'sell_pct', RULES.sellPct) * valOf(k)));
export const shopRule = (S, k, d) => { const th = themeOf(S); return th && th.shop && th.shop[k] != null ? th.shop[k] : d; };
// one shop card, rolled on its own. A theme with fav_chance: each card has that chance to be the player's favourite skill
// Shared pool: the game holds `rounds` copies of every skill (total = skills × rounds), shared by every player of both
// teams. Taking a card (bought or free) removes a copy; selling puts the copies back. Each card is rolled on its own,
// with a skill's chance = its copies left / all copies left, so a skill many players take becomes rare.
// Tâm Đắc theme: the player's favourite skill counts × favX in that draw (its current chance × 3).
export function initPool(S, cat) { if (S.pool) return; const n = S.settings.rounds || RULES.rounds; S.pool = Object.fromEntries(cat.skills.map(k => [k.id, n])); }
export const chanceOf = (S, p, sid) => { const fx = shopRule(S, 'fav_x', 0); let tot = 0; for (const [id, c] of Object.entries(S.pool)) tot += c * (fx && id === p.fav ? fx : 1);
  return tot ? S.pool[sid] * (fx && sid === p.fav ? fx : 1) / tot : 0; };
function card(S, E, p, k, rolls) {
  if (!S.pool) initPool(S, E.catalog());
  const fx = shopRule(S, 'fav_x', 0), ids = Object.keys(S.pool), w = ids.map(id => S.pool[id] * (fx && id === p.fav ? fx : 1)), tot = w.reduce((a, b) => a + b, 0);
  if (!tot) return '';
  const h = [...(S.code + '|' + p.id + '|' + S.q + '|' + rolls + '|' + k)].reduce((x, c) => Math.imul(x ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  let r = ((h * 2654435761) >>> 0) / 4294967296 * tot; for (let i = 0; i < ids.length; i++) { r -= w[i]; if (r < 0) return ids[i]; } return ids[ids.length - 1];
}

// a player's request during lobby / setup. Returns an error string or null.
export function apply(S, E, cat, id, a) {
  const p = S.players[id]; if (!p) return 'Not in this game';
  const price = sid => (cat.skills.find(k => k.id === sid) || {}).price || 3;
  if (!isOwner(S, p) && S.phase !== 'lobby' && ['role', 'target', 'bench', 'unbench', 'fav', 'choose', 'pick', 'look', 'pos', 'buy', 'sell', 'reroll', 'slot', 'up', 'point', 'ready'].includes(a.op)) return 'Only the 5 hero owners set up heroes';
  if (a.op === 'pick') { elOf(p); if (S.phase !== 'lobby' && S.phase !== 'setup' && p.race) return 'The hero is chosen'; if (!LOOK[a.race]) return 'Unknown hero'; p.race = a.race; if (looksFor(a.race).includes(a.look)) p.look = a.look; else if (!looksFor(a.race).includes(p.look)) p.look = LOOK[a.race]; if (a.role === 'melee' || a.role === 'ranged') p.role = a.role; if (!p.posSet) placeDefault(S, p); if (a.heroName) p.name = String(a.heroName).slice(0, 16); return null; }
  if (a.op === 'target') { if (!TARGETS[a.target]) return 'Unknown target'; if (p.ready) return 'You are ready: tap "Change" to edit'; p.target = a.target; return null; }
  if (a.op === 'role') { if (a.role !== 'melee' && a.role !== 'ranged') return 'Melee or ranged'; if (p.ready) return 'You are ready: tap "Change" to edit'; p.role = a.role; return null; }
  if (a.op === 'look') { if (!looksFor(p.race).includes(a.look)) return 'Unknown look'; p.look = a.look; return null; }
  if (a.op === 'pos') { if (p.ready) return 'You are ready: tap "Change" to edit'; const row = a.row | 0, col = a.col | 0;
    if (row < 0 || row >= BOARD.rows || col < 0 || col >= BOARD.cols) return 'No such slot'; if (taken(S, p, row, col)) return 'A teammate is in that slot';
    p.posSet = true; p.pos = { row, col }; return null; }
  if (S.phase !== 'setup') return 'Wait for the setup time';
  if (p.ready && !['ready', 'choose', 'fav'].includes(a.op)) return 'You are ready: tap "Change" to edit';
  switch (a.op) {
    case 'buy': {   // by card index: two copies of one skill are two cards
      const i = a.i | 0, sid = p.shop[i]; if (!sid) return 'That card is gone';
      setPrices(cat); p.bench = p.bench || [];
      const own = p.skills.find(s => s.id === sid) || p.bench.find(s => s.id === sid);
      if (own && own.lv >= RULES.skillMax) return 'Already level 10';
      if (!own && p.skills.length >= p.slots && p.bench.length >= RULES.bench) return `Skills (${p.slots}) and bench (${RULES.bench}) are full: sell one or buy a slot`;
      const c = i === p.free ? 0 : price(sid); if (p.gold < c) return `Needs ${c} gold`; initPool(S, cat); if (S.pool[sid] <= 0) return 'Sold out: every copy of this skill is taken';
      S.pool[sid]--;
      p.gold -= c; if (own) { own.val = valOf(own) + price(sid); own.lv++; own.taken = (own.taken ?? own.lv - 1) + 1; } else (p.skills.length < p.slots ? p.skills : p.bench).push({ id: sid, lv: 1, val: price(sid), taken: 1 });
      p.shop[i] = ''; if (i === p.free) p.free = -1; return null; }
    case 'slot': { if (p.slots >= RULES.slotsMax) return `Already ${RULES.slotsMax} slots`; const c = slotPrice(p); if (p.gold < c) return `Needs ${c} gold`;
      p.gold -= c; p.slots++; p.slotBuys = (p.slotBuys || 0) + 1; p.shop.push(card(S, E, p, p.shop.length, p.rolls + 100)); return null; }
    case 'fav': { if (a.skill && !cat.skills.some(k => k.id === a.skill)) return 'Unknown skill'; p.fav = a.skill || null; return null; }
    case 'sell': { setPrices(cat); p.bench = p.bench || []; for (const L of [p.skills, p.bench]) { const i = L.findIndex(s => s.id === a.skill); if (i >= 0) { p.gold += sellValue(S, L[i]); if (S.pool) S.pool[a.skill] += L[i].taken ?? L[i].lv; L.splice(i, 1); return null; } } return 'Not yours'; }
    case 'bench': { const i = p.skills.findIndex(s => s.id === a.skill); if (i < 0) return 'Not an active skill'; if ((p.bench || []).length >= RULES.bench) return `The bench holds ${RULES.bench}`; p.bench.push(p.skills.splice(i, 1)[0]); return null; }
    case 'unbench': { const i = (p.bench || []).findIndex(s => s.id === a.skill); if (i < 0) return 'Not on the bench'; const k = p.bench.splice(i, 1)[0];
      if (p.skills.length < p.slots) p.skills.push(k); else { const j = a.with ? p.skills.findIndex(s => s.id === a.with) : p.skills.length - 1; p.bench.splice(i, 0, p.skills[j]); p.skills[j] = k; } return null; }
    case 'reroll': if (p.gold < RULES.reroll) return `Needs ${RULES.reroll} gold`; p.gold -= RULES.reroll; p.rolls++; rollShop(S, E, p); return null;
    case 'up': { const i = p.skills.findIndex(s => s.id === a.skill); if (i > 0) [p.skills[i - 1], p.skills[i]] = [p.skills[i], p.skills[i - 1]]; return null; }
    case 'point': { if (!ATTR[a.attr]) return 'Unknown attribute'; const d = a.d < 0 ? -1 : 1;
      if (d > 0 && freePoints(p) < 1) return 'No free points'; if (d < 0 && p.points[a.attr] < 1) return 'Nothing to take back';
      p.points[a.attr] += d; return null; }
    case 'ready': p.ready = !!a.on; return null;
    case 'choose': { const q = S.players[a.who]; if (!q || q.team !== p.team || !isOwner(S, q)) return 'Pick a hero owner of your team'; S.chosen = S.chosen || {}; S.chosen[p.team] = q.id; return null; }
  }
  return 'Unknown action';
}

// unspent points go where the race is strongest, so nobody is weaker for forgetting
const PREF = { ma: ['agi', 'str', 'int'], nhan: ['str', 'int', 'agi'], thu: ['str', 'agi', 'int'], linh: ['int', 'agi', 'str'], tien: ['agi', 'int', 'str'], long: ['str', 'int', 'agi'], phuong: ['agi', 'int', 'str'], khoi: ['str', 'agi', 'int'], moc: ['int', 'agi', 'str'], huyet: ['str', 'agi', 'int'] };
export function heroSpec(p) {
  const pts = { ...p.points }; let f = freePoints(p); const pref = PREF[p.race] || PREF.nhan; let i = 0;
  while (f-- > 0) pts[pref[i++ % 2]]++;
  return { name: p.name, race: p.race || 'nhan', level: p.level, points: pts, tag: p.id, look: lookOf(p), attack: roleOf(p), basic: basicOf(p), el: elOf(p), target: TARGETS[p.target] ? p.target : 'near', club: p.team,
    skills: p.skills.map(s => ({ id: s.id, skill_level: s.lv })), pos: p.pos };
}
const MOB_LOOKS = ['E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07', 'E08', 'E09', 'E10', 'E11'];
const avgLv = hs => hs.length ? hs.reduce((x, h) => x + h.level, 0) / hs.length : 10;
// The fights of this round. pvp: one fight. pve: each team fights its own copy of the same wave, one after the other.
// boss: both teams together against one boss. Heroes are always side "A" in pve / boss, so winner "A" = cleared.
export function fightPlans(S, cat) {
  const mode = roundType(S), th = themeOf(S), base = { limit_s: S.settings.fightS, frame_ms: 100, range_scale: S.settings.rangeScale || RULES.rangeScale, cd_scale: S.settings.cdScale || RULES.cdScale, mode, ffa: S.settings.ffa === false ? 0 : 1, theme: (th && th.battle) || {} };
  const seed = [...(S.code + ':' + S.q)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const ch = (th && th.chosen) || null;
  if (ch && ch.hp_grow) for (const t of TEAMS) { const c = chosenOf(S, t); if (c && c._grownQ !== S.q) { c._grownQ = S.q; c.hpGrow = (c.hpGrow || 0) + ch.hp_grow; } }
  const allB = (th && th.all) || {}, share = th && th.battle && th.battle.share;
  const buff = (t, h) => { const c = chosenOf(S, t); h.hp_x = 1 + ((S.players[h.tag] || {}).hpGrow || 0);
    if (allB.res_add) h.res_add = allB.res_add; if (share) h.share = TEAMS.indexOf(t);
    if (!ch || !c || c.id !== h.tag) return h;
    for (const k of ['atk_x', 'heal_x', 'crit_add', 'critd_add', 'jump']) if (ch[k]) h[k] = ch[k]; h.chosen = true; return h; };
  const heroes = t => owners(S, t).filter(p => p.race).map(heroSpec).map(h => buff(t, h));
  const at = (t, h) => ({ ...h, spot: spotOf(t, h.pos), enter: t === 'A' ? 'L' : 'R' });
  if (mode === 'pvp') return [{ label: 'pvp', setup: { ...base, seed, team_a: heroes('A'), team_b: heroes('B') } }];
  const atk = cat.skills.filter(k => k.type === 'attack' && !k.melee).map(k => k.id);
  const all = [...heroes('A'), ...heroes('B')], lv = Math.round(avgLv(all));
  if (mode === 'boss') {
    let r = seed; const pick = () => atk[(r = (r * 48271) % 2147483647) % atk.length];
    const boss = { name: 'Boss', race: 'thu', level: Math.min(100, lv + 5), points: { str: 20, int: 20, agi: 5 }, tag: 'boss', look: MOB_LOOKS[seed % MOB_LOOKS.length], attack: 'ranged', basic: RANGED_BASICS[seed % RANGED_BASICS.length], el: ELEMENTS[seed % ELEMENTS.length], mob: true, club: 'M',
      hp_x: 2 + all.length * 1.0, atk_x: 1.2, size: 1.7, skills: [pick(), pick(), pick()].map(id => ({ id, skill_level: 8 })), spot: { x: FIELD.w / 2, y: 550 }, enter: '' };
    return [{ label: 'boss', setup: { ...base, seed, limit_s: S.settings.fightS + 30, team_a: [...heroes('A').map(h => at('A', h)), ...heroes('B').map(h => at('B', h))], team_b: [boss] } }];
  }
  // pve: a wave as big as the team (at least 3), a bit weaker than the heroes, on the other team's board
  const wave = (t, n) => Array.from({ length: Math.max(3, n) }, (_, i) => { const other = t === 'A' ? 'B' : 'A', pos = { row: [0, 0, 1, 1, 2][i % 5] + Math.floor(i / 5) % 3, col: [2, 0, 4, 1, 3][i % 5] };
    return { name: 'Quái ' + (i + 1), race: i % 3 === 2 ? 'linh' : 'thu', level: Math.max(1, lv - 2), points: { str: 0, int: 0, agi: 0 }, tag: 'mob' + i, look: MOB_LOOKS[(seed + i * 3) % MOB_LOOKS.length], attack: i % 3 === 2 ? 'ranged' : 'melee', el: ELEMENTS[(seed + i) % ELEMENTS.length], basic: i % 3 === 2 ? RANGED_BASICS[(seed + i) % RANGED_BASICS.length] : MELEE_BASIC,
      mob: true, club: 'M', hp_x: 0.8, atk_x: 0.6, skills: [], spot: spotOf(other, pos), enter: other === 'A' ? 'L' : 'R' }; });
  const n = Math.max(heroes('A').length, heroes('B').length);
  return ['A', 'B'].filter(t => heroes(t).length).map(t => ({ label: 'pve' + t, team: t, setup: { ...base, seed, team_a: heroes(t).map(h => at(t, h)), team_b: wave(t, n) } }));
}
// rewards after the round's fights: pvp = the winning team; pve = each team that clears its wave (+1 gold to the faster);
// boss = by each team's share of the damage to the boss, +3 gold each if it falls
export function settle(S, results) {
  const rx = rewardX(S);
  const give = (t, g) => { for (const p of owners(S, t)) earn(S, p, g); };
  // levels: the new-round share for everyone + the kill share (enemies this team killed ÷ enemies it faced)
  const B = lvBudget(S), kf = { A: 0, B: 0 };
  for (const res of results) { const mode = res.mode || 'pvp';
    for (const t of TEAMS) { if (mode === 'pve' && res.team !== t) continue; const mine = res.units.filter(u => !u.summon && u.club === t), foes = res.units.filter(u => !u.summon && u.club !== t && (mode !== 'boss' || u.mob));
      if (!mine.length || !foes.length) continue;
      if (mode === 'boss') { const bd = mobDmg(res); kf[t] = bd[t] / ((bd.A + bd.B) || 1); }
      else kf[t] = Math.min(1, mine.reduce((x, u) => x + u.stat.kills, 0) / foes.length); } }
  for (const t of TEAMS) for (const p of owners(S, t)) { const dl = gainLv(p, rx * B * (RULES.lvSplit.round + RULES.lvSplit.kills * kf[t])); p.got = { ...(p.got || {}), fightLevels: dl }; }
  for (const res of results) for (const u of res.units) { const p = S.players[u.tag]; if (!p || u.summon) continue; p.total.dmg += u.stat.dmg; p.total.heal += u.stat.heal; p.total.kills += u.stat.kills; }
  const mode = results[0] ? results[0].mode : 'pvp'; let out;
  if (mode === 'pvp') { const res = results[0], w = res.winner; if (w === 'draw') TEAMS.forEach(t => give(t, RULES.draw.gold)); else { give(w, RULES.win.gold); S.wins[w]++; }
    out = { mode, cls: w, title: w === 'draw' ? 'Hòa!' : TEAM_NAME[w] + ' thắng!', sub: res.reason === 'time' ? `Hết giờ · HP còn lại: Lam ${res.hp_pct.A}% · Hồng ${res.hp_pct.B}%` : `Hạ gục toàn đội sau ${res.secs} s`, won: { A: w === 'A', B: w === 'B' } }; }
  else if (mode === 'pve') { const cl = {}; for (const r of results) cl[r.team] = r.winner === 'A' && waveCleared(r) ? r.secs : null;   // out of time with mobs still up = not cleared
    const done = TEAMS.filter(t => cl[t] != null).sort((a, b) => cl[a] - cl[b]);
    for (const t of TEAMS) if (cl[t] != null) give(t, RULES.win.gold + (t === done[0] && done.length > 1 && cl[done[0]] < cl[done[1]] ? 1 : 0)); else give(t, RULES.draw.gold);
    out = { mode, cls: done[0] || 'draw', title: 'Săn quái', sub: TEAMS.map(t => `${TEAM_NAME[t]}: ${cl[t] != null ? 'dọn sạch sau ' + cl[t] + ' s' : 'chưa xong'}`).join(' · '), won: Object.fromEntries(TEAMS.map(t => [t, cl[t] != null])) }; }
  else { const res = results[0], d = mobDmg(res); const tot = d.A + d.B || 1, killed = waveCleared(res);   // only damage to the boss counts (hits on the other team do not)
    for (const t of TEAMS) give(t, Math.round(6 * d[t] / tot) + (killed ? 3 : 0));
    out = { mode, cls: d.A >= d.B ? 'A' : 'B', title: killed ? 'Boss bị hạ!' : 'Boss còn sống', sub: `Sát thương lên boss: Lam ${Math.round(100 * d.A / tot)}% · Hồng ${Math.round(100 * d.B / tot)}%`, won: { A: killed, B: killed } }; }
  S.outcome = out; return out;
}

// bots for testing: buy what they can, spend points, pick a spot
export function botTurn(S, E, cat, p) {
  elOf(p); if (!p.target) { const ks = Object.keys(TARGETS); p.target = ks[Math.floor(Math.random() * ks.length)]; }
  const price = sid => (cat.skills.find(k => k.id === sid) || {}).price || 3;
  if (!isOwner(S, p) || !p.race) return;
  if (p.slots < 5 && p.gold >= slotPrice(p) + 4) apply(S, E, cat, p.id, { op: 'slot' });
  const order = p.shop.map((sid, i) => ({ sid, i })).filter(c => c.sid).sort((a, b) => (p.skills.some(s => s.id === b.sid) - p.skills.some(s => s.id === a.sid)) || (price(b.sid) - price(a.sid)));
  for (const c of order) apply(S, E, cat, p.id, { op: 'buy', i: c.i });
  const pref = PREF[p.race]; while (freePoints(p) > 0) if (apply(S, E, cat, p.id, { op: 'point', attr: pref[(p.points[pref[0]] > 2 * p.points[pref[1]]) ? 1 : 0], d: 1 })) break;
  p.ready = true;
}
