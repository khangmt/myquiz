// Quiz arena: a deterministic auto-battle on an 8x8 board, run by the host's
// arena page between questions. No clock and no randomness: the same setup
// always gives the same fight, so it can be replayed or checked.

export const W = 8;
export const H = 8;
export const TICK = 100;

export type El = "kim" | "moc" | "thuy" | "hoa" | "tho";
export type ClassId = "striker" | "guardian" | "healer" | "sage";
export type SkillId =
  | "pha" | "lietdiem" | "bachhoa" | "kimcang" | "hauthotran" | "thaison" | "xuanphong" | "luuthuy" | "hanbang" | "hoalong";
export type Rule = "nearest" | "farthest" | "lowestHp" | "highestDmg" | "weakToMe" | "protect" | "boss";
export type Mode = "pvp" | "mobs" | "boss";
export type Side = "A" | "B" | "M";

export const ELEMENTS: Record<El, string> = { kim: "Kim", moc: "Mộc", thuy: "Thủy", hoa: "Hỏa", tho: "Thổ" };
const KHAC: Record<El, El> = { kim: "moc", moc: "tho", tho: "thuy", thuy: "hoa", hoa: "kim" };
/** Five-element (Ngũ Hành) bonus: an element deals more to the one it overcomes. */
export const elemMult = (a: El, d: El) => (KHAC[a] === d ? 1.2 : KHAC[d] === a ? 0.85 : 1);

type ClassDef = { name: string; role: string; hp: number; atk: number; armor: number; range: number; atkMs: number; moveMs: number; manaHit: number; manaSec: number; manaTaken: number };
export const CLASSES: Record<ClassId, ClassDef> = {
  striker: { name: "Kiếm khách", role: "Assassin", hp: 640, atk: 58, armor: 20, range: 1, atkMs: 900, moveMs: 380, manaHit: 10, manaSec: 0, manaTaken: 1 },
  guardian: { name: "Hộ vệ", role: "Tank", hp: 1100, atk: 36, armor: 45, range: 1, atkMs: 1100, moveMs: 480, manaHit: 8, manaSec: 0, manaTaken: 1.6 },
  healer: { name: "Y sư", role: "Support", hp: 560, atk: 30, armor: 14, range: 3, atkMs: 1200, moveMs: 450, manaHit: 12, manaSec: 3, manaTaken: 1 },
  sage: { name: "Pháp sư", role: "Caster", hp: 520, atk: 46, armor: 12, range: 3, atkMs: 1300, moveMs: 450, manaHit: 10, manaSec: 3, manaTaken: 1 },
};

type SkillDef = { name: string; el: El; cls: ClassId; text: string; cd: number };
export const SKILLS: Record<SkillId, SkillDef> = {
  pha: { name: "Phá Thiên Kiếm", el: "kim", cls: "striker", text: "Huge strike on the target (×2.2). Lv 5+: breaks armor.", cd: 5000 },
  lietdiem: { name: "Liệt Diệm Bộ", el: "hoa", cls: "striker", text: "Leaps to the farthest enemy, hits ×1.6 and burns it.", cd: 7000 },
  bachhoa: { name: "Bách Hoa Độc Châm", el: "moc", cls: "striker", text: "Poison needles: ×1.2 hit plus poison for 5 s.", cd: 5000 },
  kimcang: { name: "Kim Cang Hộ Thể", el: "kim", cls: "guardian", text: "Shields self and allies within 2 cells.", cd: 7000 },
  hauthotran: { name: "Hậu Thổ Trận", el: "tho", cls: "guardian", text: "Taunts enemies within 2 cells; armor up.", cd: 8000 },
  thaison: { name: "Thái Sơn Áp Đỉnh", el: "tho", cls: "guardian", text: "Stomps the target area (radius 1): ×1.4 and stun.", cd: 6000 },
  xuanphong: { name: "Xuân Phong Hóa Vũ", el: "moc", cls: "healer", text: "Heals the lowest-HP ally (needs one below 75%).", cd: 3000 },
  luuthuy: { name: "Lưu Thủy Hồi Xuân", el: "thuy", cls: "healer", text: "Heals every ally within 2 cells (needs 2 hurt).", cd: 5000 },
  hanbang: { name: "Hàn Băng Chưởng", el: "thuy", cls: "sage", text: "Ice burst on the target area (radius 1): ×1.3 and freeze.", cd: 6000 },
  hoalong: { name: "Hỏa Long Quyển", el: "hoa", cls: "sage", text: "Fire dragon on the target area (radius 1): ×2.0 and burn.", cd: 6000 },
};
export const CLASS_SKILLS: Record<ClassId, SkillId[]> = {
  striker: ["pha", "lietdiem", "bachhoa"],
  guardian: ["kimcang", "hauthotran", "thaison"],
  healer: ["xuanphong", "luuthuy", "bachhoa"],
  sage: ["hanbang", "hoalong", "thaison"],
};
/** Area skills can wait for 2+ targets instead of firing at full mana. */
export const AREA_SKILLS = new Set<SkillId>(["thaison", "hanbang", "hoalong", "hauthotran", "luuthuy"]);
export const RULES: Record<Rule, string> = {
  nearest: "Nearest enemy",
  farthest: "Farthest enemy",
  lowestHp: "Lowest HP enemy",
  highestDmg: "Enemy dealing most damage",
  weakToMe: "Enemy weak to my element",
  protect: "Enemy hitting my weakest ally",
  boss: "Boss / strongest enemy",
};
export const DEFAULT_RULES: Record<ClassId, Rule[]> = { striker: ["farthest", "nearest"], guardian: ["nearest"], healer: ["nearest"], sage: ["lowestHp", "nearest"] };

export type MobId = "son_tac" | "doc_xa" | "bang_ma";
type MobDef = { name: string; el: El; hp: number; atk: number; armor: number; range: number; atkMs: number; moveMs: number; look: ClassId; tint: string; scale: number; boss?: boolean; poison?: boolean; manaHit?: number; manaTaken?: number };
export const MOBS: Record<MobId, MobDef> = {
  son_tac: { name: "Sơn Tặc", el: "tho", hp: 1500, atk: 40, armor: 30, range: 1, atkMs: 1100, moveMs: 520, look: "guardian", tint: "sepia(.7) hue-rotate(-20deg)", scale: 1 },
  doc_xa: { name: "Độc Xà", el: "moc", hp: 1050, atk: 34, armor: 10, range: 2, atkMs: 1200, moveMs: 480, look: "sage", tint: "hue-rotate(90deg) saturate(1.6)", scale: 0.9, poison: true },
  bang_ma: { name: "Băng Ma Vương", el: "thuy", hp: 7000, atk: 72, armor: 50, range: 2, atkMs: 1300, moveMs: 700, look: "guardian", tint: "hue-rotate(170deg) saturate(1.3)", scale: 1.8, boss: true, manaHit: 14, manaTaken: 0.5 },
};
export const MOB_LAYOUT: Record<Mode, [MobId, number, number][]> = {
  pvp: [],
  mobs: [["son_tac", 2, 3], ["son_tac", 5, 4], ["doc_xa", 3, 4], ["doc_xa", 4, 3]],
  boss: [["bang_ma", 3, 3]],
};

export const lvMult = (lv: number) => 1 + 0.15 * (lv - 1);
/** Gold to go from `lv` to `lv + 1`. */
export const upgradeCost = (lv: number) => (lv < 3 ? 1 : lv < 6 ? 2 : 3);

export type SkillSlot = { id: SkillId; lv: number };
export type HeroSetup = {
  id: string;
  name: string;
  team: "A" | "B";
  cls: ClassId;
  el: El;
  c: number;
  r: number;
  skills: SkillSlot[];
  rules: Rule[];
  timing: Partial<Record<SkillId, "now" | "hold2">>;
  startMana: number;
};
export type Setup = { mode: Mode; arenaMs?: number; heroes: HeroSetup[] };

type Status = { s: string; ms: number; v: number; src: string | null };
type Cell = { c: number; r: number };
type Unit = {
  id: string; name: string; kind: "hero" | "mob"; side: Side; el: El; cls?: ClassId; mob?: MobId;
  c: number; r: number; maxHp: number; hp: number; atk: number; armor: number; range: number; atkMs: number; moveMs: number;
  manaHit: number; manaSec: number; manaTaken: number; synergy: number; boss: boolean; poison: boolean;
  skills: SkillSlot[]; rules: Rule[]; timing: HeroSetup["timing"]; startMana: number;
  alive: boolean; mana: number; shield: number; target: Unit | null; atkT: number; moveT: number; lockT: number;
  mv: { from: Cell; t0: number; dur: number } | null; st: Status[]; cds: Partial<Record<SkillId, number>>;
  dmgDealt: number; dmgTaken: number; healed: number; kos: number; face: number; anim: "idle" | "attack" | "cast"; animT: number;
};

export type ArenaEvent =
  | { t: number; type: "atk"; src: string; tgt: string; ranged: boolean; fly: number; el: El }
  | { t: number; type: "cast"; src: string; skill: SkillId; lv: number; at: Cell; tgts: string[]; boss?: boolean }
  | { t: number; type: "dmg"; src: string; tgt: string; v: number; el: El; tag: string; crit: boolean }
  | { t: number; type: "heal"; src: string; tgt: string; v: number }
  | { t: number; type: "ko"; src: string; tgt: string }
  | { t: number; type: "leap"; src: string; from: Cell; to: Cell };

/** Per unit per tick: x, y, hp, mana, shield, anim, facing, alive (1/0), status letters. */
export type FrameRow = [number, number, number, number, number, string, number, number, string];
export type UnitInfo = { id: string; name: string; side: Side; kind: "hero" | "mob"; cls?: ClassId; mob?: MobId; el: El; maxHp: number; boss: boolean };
export type PerUnit = { id: string; name: string; side: Side; alive: boolean; hp: number; maxHp: number; dmg: number; taken: number; healed: number; kos: number };
export type SideStat = { alive: number; hpPct: number; dmg: number };
export type FightResult = { mode: Mode; winner: "A" | "B" | "draw"; ended: "ko" | "time"; ms: number; A: SideStat; B: SideStat; per: PerUnit[]; mvp: PerUnit | undefined; mobsCleared: boolean };
export type Fight = { units: UnitInfo[]; frames: FrameRow[][]; events: ArenaEvent[]; result: FightResult };

const cheb = (a: Cell, b: Cell) => Math.max(Math.abs(a.c - b.c), Math.abs(a.r - b.r));
const d2 = (a: Cell, b: Cell) => (a.c - b.c) ** 2 + (a.r - b.r) ** 2;
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function simulate(setup: Setup): Fight {
  const arenaMs = setup.arenaMs || 25000;
  const units: Unit[] = [];
  const occ = new Map<string, Unit>();
  const key = (c: number, r: number) => `${c},${r}`;
  const free = (c: number, r: number) => c >= 0 && r >= 0 && c < W && r < H && !occ.has(key(c, r));
  const place = (u: Unit, c: number, r: number) => {
    u.c = c;
    u.r = r;
    occ.set(key(c, r), u);
  };
  const nearestFree = (c: number, r: number): Cell => {
    for (let rad = 0; rad < 8; rad++)
      for (let dr = -rad; dr <= rad; dr++) for (let dc = -rad; dc <= rad; dc++) if (free(c + dc, r + dr)) return { c: c + dc, r: r + dr };
    return { c, r };
  };
  const base = { alive: true, shield: 0, target: null, atkT: 300, moveT: 0, lockT: 0, mv: null, st: [], cds: {}, dmgDealt: 0, dmgTaken: 0, healed: 0, kos: 0, anim: "idle" as const, animT: 0 };

  // Two heroes of one element on a team: +10% damage for them; three: +20%.
  const elemCount: Record<string, number> = {};
  for (const h of setup.heroes) elemCount[h.team + h.el] = (elemCount[h.team + h.el] || 0) + 1;
  for (const h of setup.heroes) {
    const k = CLASSES[h.cls];
    const n = elemCount[h.team + h.el];
    const u: Unit = {
      ...base, id: h.id, name: h.name, kind: "hero", side: h.team, el: h.el, cls: h.cls, c: h.c, r: h.r,
      maxHp: k.hp, hp: k.hp, atk: k.atk, armor: k.armor, range: k.range, atkMs: k.atkMs, moveMs: k.moveMs,
      manaHit: k.manaHit, manaSec: k.manaSec, manaTaken: k.manaTaken, synergy: n >= 3 ? 0.2 : n >= 2 ? 0.1 : 0, boss: false, poison: false,
      skills: h.skills.map((s) => ({ ...s })), rules: h.rules.slice(), timing: { ...h.timing }, startMana: h.startMana,
      mana: Math.min(90, h.startMana || 0), face: h.team === "A" ? 1 : -1, st: [], cds: {},
    };
    const p = free(h.c, h.r) ? { c: h.c, r: h.r } : nearestFree(h.c, h.r);
    place(u, p.c, p.r);
    units.push(u);
  }
  MOB_LAYOUT[setup.mode].forEach(([m, c, r], i) => {
    const d = MOBS[m];
    const p = nearestFree(c, r);
    const u: Unit = {
      ...base, id: "M" + i, name: d.name, kind: "mob", mob: m, side: "M", el: d.el, c: p.c, r: p.r,
      maxHp: d.hp, hp: d.hp, atk: d.atk, armor: d.armor, range: d.range, atkMs: d.atkMs, moveMs: d.moveMs,
      manaHit: d.manaHit || 0, manaSec: 0, manaTaken: d.manaTaken || 0, synergy: 0, boss: !!d.boss, poison: !!d.poison,
      skills: [], rules: ["nearest"], timing: {}, startMana: 0, mana: 0, face: 1, st: [], cds: {},
    };
    place(u, p.c, p.r);
    units.push(u);
  });

  const hostile = (a: Unit, b: Unit) => a.side !== b.side && (setup.mode === "pvp" || a.side === "M" || b.side === "M");
  const enemies = (u: Unit) => units.filter((o) => o.alive && hostile(u, o));
  const allies = (u: Unit) => units.filter((o) => o.alive && o.side === u.side);
  const has = (u: Unit, s: string) => u.st.some((x) => x.s === s);
  const stat = (u: Unit, s: string) => u.st.filter((x) => x.s === s).reduce((a, x) => a + x.v, 0);
  const addSt = (u: Unit, s: string, ms: number, v = 0, src: string | null = null) => {
    const e = u.st.find((x) => x.s === s && x.src === src);
    if (e) {
      e.ms = Math.max(e.ms, ms);
      e.v = Math.max(e.v, v);
    } else u.st.push({ s, ms, v, src });
  };

  const events: ArenaEvent[] = [];
  const frames: FrameRow[][] = [];
  const pending: { t: number; fn: () => void }[] = [];
  let t = 0;
  // Each event is stamped with the current tick.
  const ev = (e: DistributiveOmit<ArenaEvent, "t">) => events.push({ t, ...e } as ArenaEvent);

  function damage(src: Unit, tgt: Unit, raw: number, el: El, tag: string) {
    if (!tgt.alive) return 0;
    const armor = Math.max(0, tgt.armor + stat(tgt, "armorUp") - stat(tgt, "armorBreak"));
    const dmg = Math.round(raw * (100 / (100 + armor)) * elemMult(el, tgt.el) * (1 + src.synergy));
    const absorbed = Math.min(tgt.shield, dmg);
    tgt.shield -= absorbed;
    const real = dmg - absorbed;
    tgt.hp -= real;
    tgt.dmgTaken += real;
    src.dmgDealt += dmg;
    if (tgt.manaTaken) tgt.mana = Math.min(100, tgt.mana + Math.min(15, (real / tgt.maxHp) * 100 * tgt.manaTaken));
    ev({ type: "dmg", src: src.id, tgt: tgt.id, v: dmg, el, tag, crit: elemMult(el, tgt.el) > 1 });
    if (tgt.hp <= 0) {
      tgt.hp = 0;
      tgt.alive = false;
      occ.delete(key(tgt.c, tgt.r));
      src.kos++;
      ev({ type: "ko", tgt: tgt.id, src: src.id });
    }
    return dmg;
  }
  function heal(src: Unit, tgt: Unit, v: number) {
    if (!tgt.alive) return;
    const real = Math.round(Math.min(v, tgt.maxHp - tgt.hp));
    tgt.hp += real;
    src.healed += real;
    ev({ type: "heal", src: src.id, tgt: tgt.id, v: real });
  }

  function pickTarget(u: Unit): Unit | null {
    const taunt = u.st.find((x) => x.s === "taunt");
    if (taunt) {
      const tu = units.find((o) => o.id === taunt.src && o.alive);
      if (tu) return tu;
    }
    const es = enemies(u);
    if (!es.length) return null;
    const byNear = (a: Unit, b: Unit) => d2(u, a) - d2(u, b) || byId(a, b);
    for (const rule of u.rules.length ? u.rules : (["nearest"] as Rule[])) {
      let pool = es.slice();
      if (rule === "nearest") return pool.sort(byNear)[0];
      if (rule === "farthest") return pool.sort((a, b) => -byNear(a, b))[0];
      if (rule === "lowestHp") return pool.sort((a, b) => a.hp - b.hp || byNear(a, b))[0];
      if (rule === "highestDmg") return pool.sort((a, b) => b.dmgDealt - a.dmgDealt || byNear(a, b))[0];
      if (rule === "boss") return pool.sort((a, b) => Number(b.boss) - Number(a.boss) || b.maxHp - a.maxHp || byNear(a, b))[0];
      if (rule === "weakToMe") {
        pool = pool.filter((o) => KHAC[u.el] === o.el);
        if (pool.length) return pool.sort(byNear)[0];
        continue;
      }
      if (rule === "protect") {
        const al = allies(u).filter((a) => a.hp < a.maxHp).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
        if (al) {
          pool = pool.filter((o) => o.target === al);
          if (pool.length) return pool.sort(byNear)[0];
        }
        continue;
      }
    }
    return es.sort(byNear)[0];
  }

  // One cell toward the target; greedy and deterministic.
  function step(u: Unit, tgt: Unit) {
    let best: Cell | null = null;
    let bd = Infinity;
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const p = { c: u.c + dc, r: u.r + dr };
        if (!free(p.c, p.r)) continue;
        const dd = cheb(p, tgt) * 100 + d2(p, tgt);
        if (dd < bd) {
          bd = dd;
          best = p;
        }
      }
    if (!best || cheb(best, tgt) > cheb(u, tgt) || (cheb(best, tgt) === cheb(u, tgt) && d2(best, tgt) >= d2(u, tgt))) return false;
    occ.delete(key(u.c, u.r));
    const from = { c: u.c, r: u.r };
    place(u, best.c, best.r);
    u.mv = { from, t0: t, dur: u.moveMs };
    u.moveT = u.moveMs;
    return true;
  }
  const inArea = (center: Cell, r: number, list: Unit[]) => list.filter((o) => cheb(o, center) <= r);
  const later = (fn: () => void, delay = 350) => pending.push({ t: t + delay, fn });

  function tryCast(u: Unit) {
    for (const sk of u.skills) {
      const S = SKILLS[sk.id];
      if (!S || (u.cds[sk.id] || 0) > 0) continue;
      const f = lvMult(sk.lv);
      const lv = sk.lv;
      const hold = u.timing[sk.id] === "hold2";
      const es = enemies(u);
      const al = allies(u);
      let tgt = u.target && u.target.alive ? u.target : null;
      let center: Unit | null = null;
      let targets: Unit[] = [];
      let ok = false;
      const raw = (m: number) => u.atk * m * f;
      switch (sk.id) {
        case "pha":
        case "bachhoa":
          if (tgt && cheb(u, tgt) <= u.range + 1) {
            ok = true;
            center = tgt;
            targets = [tgt];
          }
          break;
        case "lietdiem": {
          const far = es.slice().sort((a, b) => d2(u, b) - d2(u, a) || byId(a, b))[0];
          if (far) {
            ok = true;
            tgt = far;
            center = far;
            targets = [far];
          }
          break;
        }
        case "thaison":
        case "hanbang":
        case "hoalong":
          if (tgt && cheb(u, tgt) <= u.range + 1) {
            targets = inArea(tgt, 1, es);
            ok = !hold || targets.length >= 2;
            center = tgt;
          }
          break;
        case "hauthotran":
          targets = inArea(u, 2, es);
          ok = targets.length >= (hold ? 2 : 1);
          center = u;
          break;
        case "kimcang":
          targets = inArea(u, 2, al);
          ok = es.some((e) => cheb(e, u) <= 3);
          center = u;
          break;
        case "xuanphong": {
          const low = al.filter((a) => a.hp / a.maxHp < 0.75).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
          if (low) {
            ok = true;
            center = low;
            targets = [low];
          }
          break;
        }
        case "luuthuy":
          targets = inArea(u, 2, al);
          ok = targets.filter((a) => a.hp / a.maxHp < 0.85).length >= (hold ? 3 : 2);
          center = u;
          break;
      }
      if (!ok || !center) continue;
      u.mana = 0;
      u.cds[sk.id] = S.cd;
      u.lockT = 500;
      u.anim = "cast";
      u.animT = 0;
      if (center !== u) u.face = center.c - center.r - (u.c - u.r) >= 0 ? 1 : -1;
      ev({ type: "cast", src: u.id, skill: sk.id, lv, at: { c: center.c, r: center.r }, tgts: targets.map((x) => x.id) });
      const T = tgt;
      switch (sk.id) {
        case "pha":
          later(() => {
            if (!T) return;
            damage(u, T, raw(2.2), S.el, sk.id);
            if (lv >= 5) addSt(T, "armorBreak", 4000, 25, u.id);
          });
          break;
        case "bachhoa":
          later(() => {
            if (!T) return;
            damage(u, T, raw(1.2), S.el, sk.id);
            addSt(T, "poison", 5000, u.atk * 0.22 * f, u.id);
          });
          break;
        case "lietdiem": {
          if (!T) break;
          let spot: Cell | null = null;
          let bd = Infinity;
          for (let dr = -1; dr <= 1; dr++)
            for (let dc = -1; dc <= 1; dc++) {
              const p = { c: T.c + dc, r: T.r + dr };
              if (free(p.c, p.r) && d2(p, u) < bd) {
                bd = d2(p, u);
                spot = p;
              }
            }
          if (spot) {
            occ.delete(key(u.c, u.r));
            const from = { c: u.c, r: u.r };
            place(u, spot.c, spot.r);
            u.mv = { from, t0: t, dur: 300 };
            ev({ type: "leap", src: u.id, from, to: spot });
          }
          u.target = T;
          later(() => {
            damage(u, T, raw(1.6), S.el, sk.id);
            addSt(T, "burn", 4000, u.atk * 0.2 * f, u.id);
          });
          break;
        }
        case "thaison":
          later(() => targets.forEach((e) => (damage(u, e, raw(1.4), S.el, sk.id), addSt(e, "stun", lv >= 3 ? 1600 : 1100))));
          break;
        case "hanbang":
          later(() =>
            targets.forEach((e) => {
              damage(u, e, raw(1.3), S.el, sk.id);
              addSt(e, "stun", lv >= 5 ? 1800 : 1300);
              addSt(e, "frozen", lv >= 5 ? 1800 : 1300);
            }),
          );
          break;
        case "hoalong":
          later(() => targets.forEach((e) => (damage(u, e, raw(2.0), S.el, sk.id), addSt(e, "burn", 3000, u.atk * 0.2 * f, u.id))));
          break;
        case "hauthotran":
          targets.forEach((e) => {
            addSt(e, "taunt", lv >= 5 ? 3500 : 2500, 0, u.id);
            e.target = u;
          });
          addSt(u, "armorUp", 4000, 20 + 3 * lv);
          break;
        case "kimcang":
          targets.forEach((a) => {
            a.shield += Math.round(110 * f);
            addSt(a, "shielded", 5000);
          });
          break;
        case "xuanphong":
          later(() => {
            heal(u, targets[0], targets[0].maxHp * 0.2 * f);
            addSt(targets[0], "regen", 3000, targets[0].maxHp * 0.02 * f);
          });
          break;
        case "luuthuy":
          later(() => targets.forEach((a) => heal(u, a, a.maxHp * 0.1 * f)));
          break;
      }
      return true;
    }
    return false;
  }

  // The boss's frost wave around itself, radius 2.
  function bossCast(u: Unit) {
    const es = enemies(u).filter((e) => cheb(e, u) <= 2);
    if (!es.length) return false;
    u.mana = 0;
    u.lockT = 700;
    u.anim = "cast";
    u.animT = 0;
    ev({ type: "cast", src: u.id, skill: "hanbang", lv: 10, at: { c: u.c, r: u.r }, tgts: es.map((x) => x.id), boss: true });
    later(() => es.forEach((e) => (damage(u, e, u.atk * 1.6, "thuy", "boss"), addSt(e, "stun", 1200), addSt(e, "frozen", 1200))), 400);
    return true;
  }

  const snap = () =>
    frames.push(
      units.map((u): FrameRow => {
        let x = u.c;
        let y = u.r;
        if (u.mv) {
          const p = Math.min(1, (t - u.mv.t0) / u.mv.dur);
          x = u.mv.from.c + (u.c - u.mv.from.c) * p;
          y = u.mv.from.r + (u.r - u.mv.from.r) * p;
        }
        const flags =
          (has(u, "stun") ? "s" : "") + (has(u, "frozen") ? "f" : "") + (has(u, "poison") ? "p" : "") + (has(u, "burn") ? "b" : "") + (has(u, "taunt") ? "t" : "") + (u.shield > 0 ? "h" : "");
        return [Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(u.hp), Math.round(u.mana), Math.round(u.shield), u.anim, u.face, u.alive ? 1 : 0, flags];
      }),
    );
  const runPending = () => {
    for (let i = pending.length - 1; i >= 0; i--)
      if (pending[i].t <= t) {
        const p = pending.splice(i, 1)[0];
        p.fn();
      }
  };

  snap();
  let ended: "ko" | null = null;
  while (t < arenaMs) {
    t += TICK;
    runPending();
    for (const u of units) {
      if (!u.alive) continue;
      for (const s of u.st) {
        if ((s.s === "poison" || s.s === "burn") && s.ms % 1000 < TICK) {
          const src = units.find((o) => o.id === s.src) || u;
          damage(src, u, s.v, s.s === "burn" ? "hoa" : "moc", s.s);
        }
        if (s.s === "regen" && s.ms % 1000 < TICK) heal(u, u, s.v);
        s.ms -= TICK;
      }
      u.st = u.st.filter((s) => s.ms > 0);
      if (!u.alive) continue;
      for (const k of Object.keys(u.cds) as SkillId[]) u.cds[k] = Math.max(0, (u.cds[k] || 0) - TICK);
      u.atkT -= TICK;
      u.moveT -= TICK;
      u.lockT -= TICK;
      u.animT += TICK;
      if (u.mv && t - u.mv.t0 >= u.mv.dur) u.mv = null;
      if (u.anim !== "idle" && u.animT >= 600) u.anim = "idle";
      u.mana = Math.min(100, u.mana + (u.manaSec * TICK) / 1000);
      if (has(u, "stun") || u.lockT > 0 || u.mv) continue;
      if (!u.target || !u.target.alive || has(u, "taunt")) u.target = pickTarget(u);
      const tgt = u.target;
      if (!tgt) continue;
      if (u.mana >= 100 && (u.kind === "hero" ? tryCast(u) : u.boss && bossCast(u))) continue;
      const dist = cheb(u, tgt);
      if (dist <= u.range) {
        if (u.atkT <= 0) {
          u.atkT = u.atkMs;
          u.anim = "attack";
          u.animT = 0;
          u.face = tgt.c - tgt.r - (u.c - u.r) >= 0 ? 1 : -1;
          const fly = u.range > 1 ? 120 * dist : 250;
          ev({ type: "atk", src: u.id, tgt: tgt.id, ranged: u.range > 1, fly, el: u.el });
          later(() => {
            damage(u, tgt, u.atk, u.el, "basic");
            if (u.poison) addSt(tgt, "poison", 3000, u.atk * 0.15, u.id);
          }, fly);
          u.mana = Math.min(100, u.mana + u.manaHit);
        }
      } else if (u.moveT <= 0 && !step(u, tgt)) {
        // Blocked: try the nearest other enemy instead, so fights keep moving.
        u.target = enemies(u).filter((e) => e !== tgt).sort((a, b) => d2(u, a) - d2(u, b))[0] || tgt;
        u.moveT = 200;
      }
    }
    snap();
    const sides = new Set(units.filter((u) => u.alive).map((u) => u.side));
    if (setup.mode === "pvp" ? !sides.has("A") || !sides.has("B") : !sides.has("M") || (!sides.has("A") && !sides.has("B"))) {
      ended = "ko";
      break;
    }
  }
  // 1.2 s more so the last hits play out.
  for (let i = 0; i < 12; i++) {
    t += TICK;
    runPending();
    for (const u of units) {
      if (u.mv && t - u.mv.t0 >= u.mv.dur) u.mv = null;
      if (u.anim !== "idle" && (u.animT += TICK) >= 600) u.anim = "idle";
    }
    snap();
  }

  const per: PerUnit[] = units.map((u) => ({ id: u.id, name: u.name, side: u.side, alive: u.alive, hp: u.hp, maxHp: u.maxHp, dmg: u.dmgDealt, taken: u.dmgTaken, healed: u.healed, kos: u.kos }));
  const sideStat = (s: Side): SideStat => {
    const us = units.filter((u) => u.side === s);
    return { alive: us.filter((u) => u.alive).length, hpPct: us.reduce((a, u) => a + u.hp / u.maxHp, 0) / Math.max(1, us.length), dmg: us.reduce((a, u) => a + u.dmgDealt, 0) };
  };
  const A = sideStat("A");
  const B = sideStat("B");
  let winner: FightResult["winner"];
  if (setup.mode === "pvp") {
    if (A.alive && !B.alive) winner = "A";
    else if (B.alive && !A.alive) winner = "B";
    else winner = Math.abs(A.hpPct - B.hpPct) < 0.005 ? "draw" : A.hpPct > B.hpPct ? "A" : "B";
  } else winner = A.dmg === B.dmg ? "draw" : A.dmg > B.dmg ? "A" : "B"; // monster rounds: a race for damage
  const mvp = per.filter((p) => p.side !== "M").sort((a, b) => b.dmg + b.healed - (a.dmg + a.healed))[0];
  return {
    units: units.map((u) => ({ id: u.id, name: u.name, side: u.side, kind: u.kind, cls: u.cls, mob: u.mob, el: u.el, maxHp: u.maxHp, boss: u.boss })),
    frames,
    events,
    result: { mode: setup.mode, winner, ended: ended || "time", ms: t, A, B, per, mvp, mobsCleared: setup.mode !== "pvp" && !units.some((u) => u.side === "M" && u.alive) },
  };
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Team HP lost by the loser of a team-vs-team round: 2, plus 2 per enemy hero still standing. */
export const teamHpLoss = (r: FightResult) => (r.mode !== "pvp" || r.winner === "draw" ? 0 : 2 + 2 * r[r.winner].alive);
