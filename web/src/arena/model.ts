// Quiz arena state, the rules for players' edits, and the compact form the
// host's arena page sends to phones (one WebSocket frame, a few KB at most).

import {
  CLASSES, CLASS_SKILLS, DEFAULT_RULES, ELEMENTS, RULES, SKILLS, W, upgradeCost,
  type ClassId, type El, type HeroSetup, type Mode, type Rule, type SkillId,
} from "./engine";

export type Phase = "lobby" | "question" | "setup" | "fight" | "result" | "end";
export type Answer = "fast" | "right" | "wrong" | null;
export type Hero = HeroSetup & { gold: number; answer: Answer };
export type Monsters = "off" | "mobs" | "mobsBoss";
export type Settings = { teamSize: number; setupSec: number; arenaSec: number; monsters: Monsters; bots: boolean };
export type RoundLog = { q: number; mode: Mode; winner: "A" | "B" | "draw"; loss: number; loser: "A" | "B" | null };
export type ArenaState = {
  phase: Phase;
  /** The question the current round follows (1-based); 0 before the first. */
  q: number;
  total: number;
  mode: Mode;
  /** Server clock (ms) when the setup ends; 0 when no timer runs. */
  deadline: number;
  teamHp: { A: number; B: number };
  heroes: Hero[];
  settings: Settings;
  history: RoundLog[];
  /** The last round's winner, for phones. */
  winner: "A" | "B" | "draw" | null;
};

export const TEAM_HP = 30;
export const ownRows = (team: "A" | "B") => (team === "A" ? [4, 5, 6, 7] : [0, 1, 2, 3]);

export function newState(): ArenaState {
  return {
    phase: "lobby", q: 0, total: 0, mode: "pvp", deadline: 0, teamHp: { A: TEAM_HP, B: TEAM_HP }, heroes: [],
    settings: { teamSize: 5, setupSec: 20, arenaSec: 25, monsters: "mobsBoss", bots: true }, history: [], winner: null,
  };
}

const CLASS_ROTATION: ClassId[] = ["guardian", "striker", "healer", "sage", "sage"];
const EL_ROTATION: El[] = ["tho", "kim", "moc", "thuy", "hoa"];

/** A new hero for a player, placed on a free cell of the team's rows. */
export function newHero(id: string, name: string, team: "A" | "B", slot: number, taken: { c: number; r: number }[]): Hero {
  const cls = CLASS_ROTATION[slot % 5];
  const el = EL_ROTATION[(slot + (team === "B" ? 2 : 0)) % 5];
  const front = cls === "guardian" || cls === "striker" ? 0 : 2;
  const rows = team === "A" ? [4 + front, 5 + front, 4, 5, 6, 7] : [3 - front, 2 - front, 3, 2, 1, 0];
  const cols = [3, 4, 2, 5, 1, 6, 0, 7];
  let cell = { c: 0, r: rows[0] };
  outer: for (const r of rows)
    for (const c of cols)
      if (!taken.some((t) => t.c === c && t.r === r)) {
        cell = { c, r };
        break outer;
      }
  return {
    id, name: name.slice(0, 16), team, cls, el, ...cell, skills: CLASS_SKILLS[cls].map((s) => ({ id: s, lv: 1 })),
    rules: DEFAULT_RULES[cls].slice(), timing: {}, startMana: 0, gold: 3, answer: null,
  };
}

/** The round type after question `q` of `total`. */
export function modeFor(q: number, total: number, monsters: Monsters): Mode {
  if (monsters === "mobsBoss" && q === total) return "boss";
  if (monsters !== "off" && q % 3 === 0) return "mobs";
  return "pvp";
}

/** Gold and starting mana for an answer. */
export function reward(a: Answer): { gold: number; mana: number } {
  return a === "fast" ? { gold: 3, mana: 30 } : a === "right" ? { gold: 2, mana: 20 } : { gold: 1, mana: 0 };
}

export type Edit =
  | { move: [number, number] }
  | { upgrade: SkillId }
  | { order: [number, number] }
  | { rule: [number, string] }
  | { timing: [SkillId, "now" | "hold2"] }
  | { cls: ClassId }
  | { el: El };

/** Applies a player's (or the host's) edit to that player's hero. Returns an
 *  error key for the editor, or null when applied. Everything a phone sends
 *  goes through here, so a phone can never change another hero or spend
 *  gold it does not have. */
export function applyEdit(s: ArenaState, heroId: string, raw: unknown): string | null {
  const h = s.heroes.find((x) => x.id === heroId);
  if (!h) return "noHero";
  if (s.phase === "fight") return "fighting";
  if (!raw || typeof raw !== "object") return "invalid";
  const e = raw as Record<string, unknown>;
  const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  if ("move" in e) {
    const m = e.move;
    if (!Array.isArray(m) || !int(m[0], 0, W - 1) || !int(m[1], 0, 7)) return "invalid";
    const [c, r] = m as [number, number];
    if (!ownRows(h.team).includes(r)) return "ownRows";
    const other = s.heroes.find((x) => x !== h && x.team === h.team && x.c === c && x.r === r);
    if (other) {
      other.c = h.c;
      other.r = h.r;
    }
    h.c = c;
    h.r = r;
    return null;
  }
  if ("upgrade" in e) {
    const sk = h.skills.find((x) => x.id === e.upgrade);
    if (!sk) return "invalid";
    if (sk.lv >= 10) return "maxLevel";
    const cost = upgradeCost(sk.lv);
    if (h.gold < cost) return "noGold";
    h.gold -= cost;
    sk.lv += 1;
    return null;
  }
  if ("order" in e) {
    const o = e.order;
    if (!Array.isArray(o) || !int(o[0], 0, h.skills.length - 1) || (o[1] !== -1 && o[1] !== 1)) return "invalid";
    const i = o[0] as number;
    const j = i + (o[1] as number);
    if (j < 0 || j >= h.skills.length) return null;
    [h.skills[i], h.skills[j]] = [h.skills[j], h.skills[i]];
    return null;
  }
  if ("rule" in e) {
    const r = e.rule;
    if (!Array.isArray(r) || !int(r[0], 0, 2) || typeof r[1] !== "string" || (r[1] !== "" && !(r[1] in RULES))) return "invalid";
    const rules = h.rules.slice(0, 3);
    if (r[1]) rules[r[0] as number] = r[1] as Rule;
    else rules.splice(r[0] as number, 1);
    h.rules = rules.filter(Boolean);
    if (!h.rules.length) h.rules = ["nearest"];
    return null;
  }
  if ("timing" in e) {
    const tm = e.timing;
    if (!Array.isArray(tm) || !h.skills.some((x) => x.id === tm[0]) || (tm[1] !== "now" && tm[1] !== "hold2")) return "invalid";
    h.timing = { ...h.timing, [tm[0] as SkillId]: tm[1] };
    return null;
  }
  if ("cls" in e) {
    if (s.phase !== "lobby") return "lobbyOnly";
    if (typeof e.cls !== "string" || !(e.cls in CLASSES)) return "invalid";
    const cls = e.cls as ClassId;
    h.cls = cls;
    h.skills = CLASS_SKILLS[cls].map((id) => ({ id, lv: 1 }));
    h.rules = DEFAULT_RULES[cls].slice();
    h.timing = {};
    return null;
  }
  if ("el" in e) {
    if (s.phase !== "lobby") return "lobbyOnly";
    if (typeof e.el !== "string" || !(e.el in ELEMENTS)) return "invalid";
    h.el = e.el as El;
    return null;
  }
  return "invalid";
}

// ---------------------------------------------------------------------------
// The compact form sent to phones with `host:arena`.

type WireHero = [string, string, "A" | "B", ClassId, El, number, number, number, string, string, string, Answer];
export type WireState = { v: 1; ph: Phase; q: number; n: number; m: Mode; dl: number; hp: [number, number]; w: ArenaState["winner"]; h: WireHero[] };

export function toWire(s: ArenaState): WireState {
  return {
    v: 1, ph: s.phase, q: s.q, n: s.total, m: s.mode, dl: s.deadline, hp: [s.teamHp.A, s.teamHp.B], w: s.winner,
    h: s.heroes.map((h) => [
      h.id, h.name.slice(0, 12), h.team, h.cls, h.el, h.c, h.r, h.gold,
      h.skills.map((x) => `${x.id}${x.lv}`).join(","),
      h.rules.join(","),
      Object.entries(h.timing).filter(([, v]) => v === "hold2").map(([k]) => k).join(","),
      h.answer,
    ]),
  };
}

/** Phones only: rebuilds what they need to draw the editor. */
export function fromWire(w: WireState): ArenaState {
  const s = newState();
  s.phase = w.ph;
  s.q = w.q;
  s.total = w.n;
  s.mode = w.m;
  s.deadline = w.dl;
  s.teamHp = { A: w.hp[0], B: w.hp[1] };
  s.winner = w.w;
  s.heroes = w.h.map(([id, name, team, cls, el, c, r, gold, sk, rules, hold, answer]) => ({
    id, name, team, cls, el, c, r, gold, answer, startMana: 0,
    skills: sk.split(",").filter(Boolean).map((x) => {
      const m = /^([a-z]+)(\d+)$/.exec(x);
      return { id: (m ? m[1] : x) as SkillId, lv: m ? Number(m[2]) : 1 };
    }).filter((x) => x.id in SKILLS),
    rules: rules.split(",").filter((x): x is Rule => x in RULES),
    timing: Object.fromEntries(hold.split(",").filter(Boolean).map((k) => [k, "hold2"])),
  }));
  return s;
}

export function isWire(v: unknown): v is WireState {
  return !!v && typeof v === "object" && (v as WireState).v === 1 && Array.isArray((v as WireState).h);
}
