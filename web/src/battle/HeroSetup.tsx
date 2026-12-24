// Battle Mode on the phone: the hero choice in the lobby and the 20 s hero setup after each question.
// The server owns the rules; this screen only shows `battle:me` and sends `battle:act`.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { btn, panel } from "../game/ui";
import { SkillIcon, SkillMeta, effectOf, tierOf, tierText, type SkillInfo } from "./SkillIcon";

export type Catalog = {
  skills: SkillInfo[];
  races: { id: string; name: string; en: string; note: string }[];
};
type Owned = { id: string; lv: number };
type Mate = { id: string; name: string; pos: { row: number; col: number }; race: string | null };
/** The `battle:me` push (see me_view on the server). */
export type BattleMe = {
  on: boolean;
  phase?: "lobby" | "question" | "setup" | "fight" | "result";
  endsAt?: number;
  q?: number;
  round?: "pvp" | "pve" | "boss";
  /** Turbo mode: times each skill plays per cast (1 = off). */
  turbo?: number;
  /** The skill pack this game plays with (0 = the built-in skills). */
  pack?: number;
  owner?: boolean;
  reroll?: number;
  slotPrice?: number;
  slotsMax?: number;
  freePoints?: number;
  sell?: Record<string, number>;
  teams?: { id: string; n: number }[];
  stats?: { hp: number; mp: number; spow?: number; patk: number; matk: number; pres: number; mres: number; crit: number; aspd: number; range: number; move: number };
  team?: { ready: number; owners: number; mates: Mate[] };
  /** The team's captain (sets the team target and the theme's champion). */
  captain?: { id: string; name: string } | null;
  teamTarget?: string | null;
  /** The theme's champion of this team (a player id). */
  chosen?: string | null;
  /** This team theme (its captain picks it). */
  theme?: { id?: string; name?: string; desc?: string; chosen?: boolean; picked?: boolean };
  /** The three theme cards the captain drew (theme ids); null before the draw. */
  themeCards?: string[] | null;
  me?: {
    id: string;
    name: string;
    team: string;
    race: string | null;
    gold: number;
    level: number;
    points: { str: number; int: number; agi: number };
    skills: Owned[];
    bench: Owned[];
    shop: string[];
    free: number | null;
    slots: number;
    pos: { row: number; col: number };
    ready: boolean;
    target: string | null;
    got: { gold: number; levels: number; streak: number; base?: number; fight_gold?: number };
  } | null;
};
export type Act = (a: { op: string } & Record<string, unknown>) => Promise<unknown>;

const COLS = 5;
/** The square number shown on the arena's board for a board position (game.js slotNo). */
export const squareOf = (p: { row: number; col: number }) => p.row * COLS + p.col + 1;
const posOf = (n: number) => ({ row: Math.floor((n - 1) / COLS), col: (n - 1) % COLS });

const TARGETS = ["near", "far", "lowhp", "highhp", "lowpct", "support", "element", "focus", "heroes", "boss", "rand"] as const;

type ThemeList = Record<string, { name: string; desc?: string }>;
let themeList: Promise<ThemeList> | null = null;
/** The theme list the arena uses (public/arena/themes.json), fetched once. */
function useThemes() {
  const [list, setList] = useState<ThemeList | null>(null);
  useEffect(() => {
    themeList ??= fetch("/arena/themes.json").then((r) => r.json() as Promise<ThemeList>).catch(() => ({}));
    let live = true;
    void themeList.then((l) => live && setList(l));
    return () => { live = false; };
  }, []);
  return list;
}

/** The team theme: in the lobby the captain draws three cards and picks one; everyone else sees them. */
export function TeamTheme({ b, act }: { b: BattleMe; act: Act }) {
  const { t } = useTranslation();
  const list = useThemes();
  const [err, setErr] = useState<string | null>(null);
  // drawn and picked in the lobby; from the first question on everyone just sees the theme
  const lobby = b.phase === "lobby" && !b.q;
  const captain = lobby && !!b.me && b.captain?.id === b.me.id;
  const cards = lobby ? (b.themeCards ?? null) : null;
  const go = (a: { op: string } & Record<string, unknown>) => {
    setErr(null);
    act(a).catch((x: unknown) => setErr(x instanceof Error ? x.message : String(x)));
  };
  const id = b.theme?.id ?? "";
  const desc = b.theme?.desc || list?.[id]?.desc;
  return (
    <div className="flex flex-col gap-1">
      {cards ? (
        <>
          <p className="text-sm font-bold">{t("battle.phone.theme")}: {b.theme?.picked ? b.theme.name : t(captain ? "battle.phone.themePick" : "battle.phone.themeWait")}</p>
          <div role={captain ? "radiogroup" : "list"} aria-label={t("battle.phone.theme")} className="grid gap-2 sm:grid-cols-3">
            {cards.map((k) => {
              const on = !!b.theme?.picked && k === id;
              const look = `flex min-h-11 flex-col gap-1 rounded-2xl border-[3px] border-ink p-3 text-left ${on ? "bg-sun" : "bg-white"}`;
              const face = (
                <>
                  <span className="font-black">{on ? "✔ " : ""}{list?.[k]?.name ?? k}</span>
                  <span className="text-xs font-semibold text-ink/75">{list?.[k]?.desc}</span>
                </>
              );
              return captain ? (
                <button key={k} type="button" role="radio" aria-checked={on} className={`${look} shadow-[0_3px_0_var(--color-ink)]`} onClick={() => go({ op: "theme", theme: k })}>{face}</button>
              ) : (
                <div key={k} role="listitem" className={look}>{face}</div>
              );
            })}
          </div>
          {captain && <p className="text-xs text-ink/60">{t("battle.phone.themeHint")}</p>}
        </>
      ) : captain ? (
        <>
          <button type="button" className={`${btn.primary} w-full`} onClick={() => go({ op: "drawthemes" })}>🎴 {t("battle.phone.themeDraw")}</button>
          <p className="text-xs text-ink/60">{t("battle.phone.themeHint")}</p>
        </>
      ) : (
        <>
          <p className="text-sm font-bold">{t("battle.phone.theme")}: {lobby && !b.theme?.picked ? t("battle.phone.themeWait") : b.theme?.name || list?.[id]?.name || "—"}</p>
          {id && desc && <p className="text-xs font-semibold text-ink/70">{desc}</p>}
        </>
      )}
      {err && <p role="alert" className="text-xs font-bold text-coral">{err}</p>}
    </div>
  );
}

/** Lobby: pick a race (the look and name come with it). */
export function HeroPick({ b, cat, act }: { b: BattleMe; cat: Catalog | null; act: Act }) {
  const { t } = useTranslation();
  const chosen = b.me?.race ?? null;
  if (!cat || !b.me) return null;
  return (
    <div className={`${panel} w-full p-3 text-left`}>
      <label htmlFor="team" className="mb-1 block text-lg font-black">{t("battle.phone.pickTeam")}</label>
      <select
        id="team"
        className="mb-3 min-h-12 w-full rounded-xl border-[3px] border-ink bg-white px-3 text-lg font-bold"
        value={b.me.team}
        onChange={(e) => void act({ op: "team", team: e.target.value }).catch(() => {})}
      >
        {(b.teams ?? []).map((tm) => (
          <option key={tm.id} value={tm.id}>{t(`battle.phone.teamName.${tm.id}`, { defaultValue: tm.id })} · {t("battle.phone.players", { count: tm.n })}</option>
        ))}
      </select>
      <h2 className="mb-1 text-lg font-black">{t("battle.phone.pickHero")}</h2>
      <p className={`mb-2 text-sm font-bold ${b.owner ? "text-leaf-deep" : "text-ink/70"}`}>{b.owner ? t("battle.phone.leader") : t("battle.phone.notLeader")}</p>
      <label className="sr-only" htmlFor="race">{t("battle.phone.pickHero")}</label>
      <select
        id="race"
        className="min-h-12 w-full rounded-xl border-[3px] border-ink bg-white px-3 text-lg font-bold"
        value={chosen ?? ""}
        onChange={(e) => void act({ op: "pick", race: e.target.value }).catch(() => {})}
      >
        <option value="" disabled>{t("battle.phone.choose")}</option>
        {cat.races.map((r) => (
          <option key={r.id} value={r.id}>{r.en} · {r.name}</option>
        ))}
      </select>
      {chosen && <p className="mt-2 text-sm font-semibold text-ink/75">{cat.races.find((r) => r.id === chosen)?.note}</p>}
      {b.captain && (
        <div className="mt-3 border-t-2 border-ink/10 pt-2">
          {b.captain.id === b.me.id ? <p className="mb-1 font-black">★★ {t("battle.phone.youCaptain")}</p> : <p className="mb-1 text-sm font-bold text-ink/70">★★ {t("battle.phone.captainIs", { name: b.captain.name })}</p>}
          <TeamTheme b={b} act={act} />
        </div>
      )}
    </div>
  );
}

/** The 20 s setup after a question. */
export function HeroSetup({ b, cat, act, now }: { b: BattleMe; cat: Catalog | null; act: Act; now: number }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language ?? "vi";
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null); // a skill whose actions are shown
  const [peek, setPeek] = useState<number | null>(null); // a shop card shown in full
  const [tactics, setTactics] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const me = b.me;
  if (!me) return null;
  if (!b.owner) {
    return (
      <div className={`${panel} w-full p-4`}>
        <p className="text-lg font-bold">{t("battle.phone.notOwner")}</p>
        <p className="text-ink/75">{t("battle.phone.teamReady", { n: b.team?.ready ?? 0, of: b.team?.owners ?? 0 })}</p>
      </div>
    );
  }
  const sk = (id: string) => cat?.skills.find((k) => k.id === id);
  const go = (a: { op: string } & Record<string, unknown>) => {
    setErr(null);
    act(a).catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
  };
  void now;
  const fighting = b.phase === "fight";
  const ready = me.ready;
  const square = squareOf(me.pos);
  const mates = (b.team?.mates ?? []).filter((m) => m.id !== me.id);
  const cards = me.shop.map((id, i) => ({ id, i })).filter((c) => c.id);
  const owned = me.skills;

  return (
    <div className="flex w-full flex-col gap-3 text-left">
      {/* top: round, timer, gold */}
      <div className={`${panel} flex flex-col gap-2 p-3`}>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-sea px-3 py-1 text-sm font-black text-white">{t(`battle.phone.round.${b.round ?? "pvp"}`)}</span>
          {(b.turbo ?? 1) > 1 && <span className="rounded-full bg-sun px-3 py-1 text-sm font-black" title={t("battle.turboHint")}>{t("battle.turbo")} ×{b.turbo}</span>}
          <span className="ml-auto" />
          <span className="rounded-full border-2 border-ink bg-sand px-3 py-0.5 text-lg font-black tabular-nums">{t("battle.phone.gold", { n: me.gold })}</span>
        </div>
        <p className="text-sm font-bold text-ink/80">
          {fighting ? t("battle.phone.fighting") : b.phase === "setup" ? t("battle.phone.waitTeacher") : t("battle.phone.nextBattle")}
        </p>
        {!!me.got.base && (
          <p className="text-sm font-bold text-leaf-deep">
            {t("battle.phone.roundGold", { base: me.got.base, answer: me.got.gold, fight: me.got.fight_gold ?? 0 })}
          </p>
        )}
        {me.got.levels > 0 && <p className="text-sm font-bold text-leaf-deep">{t("battle.phone.earnedLevels", { count: me.got.levels })}</p>}
      </div>
      {b.captain && b.captain.id === me.id ? (
        <div className={`${panel} flex flex-col gap-2 p-3`}>
          <p className="font-black">★★ {t("battle.phone.youCaptain")}</p>
          <TeamTheme b={b} act={act} />
          <label className="flex items-center gap-2 text-sm font-bold">
            {t("battle.phone.teamTarget")}
            <select id="team-target" className="min-h-11 flex-1 rounded-xl border-2 border-ink bg-white px-2" value={b.teamTarget ?? ""} disabled={fighting}
              onChange={(e) => e.target.value && go({ op: "teamtarget", target: e.target.value })}>
              <option value="">{t("battle.phone.choose")}</option>
              {TARGETS.map((x) => <option key={x} value={x}>{t(`battle.phone.targets.${x}`)}</option>)}
            </select>
          </label>
          {b.theme?.chosen && (
            <label className="flex items-center gap-2 text-sm font-bold">
              🌟 {t("battle.phone.champion")}
              <select id="champion" className="min-h-11 flex-1 rounded-xl border-2 border-ink bg-white px-2" value={b.chosen ?? ""} disabled={fighting}
                onChange={(e) => e.target.value && go({ op: "choose", who: e.target.value })}>
                <option value="">{t("battle.phone.choose")}</option>
                {(b.team?.mates ?? []).filter((m) => m.race).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
          )}
          <p className="text-xs text-ink/60">{t("battle.phone.captainHint")}</p>
        </div>
      ) : (
        b.captain && <p className="px-1 text-sm font-bold text-ink/70">★★ {t("battle.phone.captainIs", { name: b.captain.name })}{b.theme?.name ? ` · ${t("battle.phone.theme")}: ${b.theme.name}` : ""}{b.teamTarget ? ` · ${t("battle.phone.teamTarget")}: ${t(`battle.phone.targets.${b.teamTarget}`)}` : ""}</p>
      )}
      {err && <p role="alert" className="rounded-xl border-2 border-coral bg-white px-3 py-2 text-sm font-bold text-coral">{err}</p>}

      <div className="flex flex-col gap-3 md:flex-row md:items-start">
        <div className="flex flex-col gap-3 md:flex-1">
          {/* hero */}
          <div className={`${panel} flex flex-col gap-1 p-3`}>
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate text-lg font-black">{me.name} · {t("battle.phone.level", { n: me.level })}</p>
              {b.stats && (
                <button type="button" className={`${btn.secondary} min-h-11 px-3 py-1 text-sm`} onClick={() => setStatsOpen((x) => !x)} aria-expanded={statsOpen}>
                  {t("battle.phone.stats")}
                </button>
              )}
              <button type="button" className={`${btn.secondary} min-h-11 px-3 py-1 text-sm`} onClick={() => setTactics((x) => !x)} aria-expanded={tactics}>
                {t("battle.phone.tactics")}
              </button>
            </div>
            <p className="text-sm font-semibold text-ink/70">
              {cat?.races.find((r) => r.id === me.race)?.en}
              {b.stats && ` · ${t("battle.phone.stat.hp")} ${b.stats.hp} · ${b.stats.spow != null ? `${t("battle.phone.stat.spow")} ${b.stats.spow}` : `${t("battle.phone.stat.atk")} ${Math.max(b.stats.patk, b.stats.matk)}`}`}
              {(b.freePoints ?? 0) > 0 && ` · ${t("battle.phone.points", { count: b.freePoints })}`}
            </p>
          </div>
          {statsOpen && b.stats && (
            <div className={`${panel} p-3`}>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                {([
                  ["hp", b.stats.hp], ["mp", b.stats.mp], ...(b.stats.spow != null ? [["spow", b.stats.spow] as const] : []), ["patk", b.stats.patk], ["matk", b.stats.matk],
                  ["pres", `${b.stats.pres}%`], ["mres", `${b.stats.mres}%`], ["crit", `${b.stats.crit}%`], ["aspd", b.stats.aspd],
                  ["range", b.stats.range], ["move", b.stats.move],
                ] as const).map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between gap-2 border-b border-ink/10 pb-1">
                    <dt className="font-semibold text-ink/75">{t(`battle.phone.stat.${k}`)}</dt>
                    <dd className="font-black tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-xs font-semibold text-ink/70">{t("battle.phone.statsHint")}</p>
            </div>
          )}
          {tactics && (
            <div className={`${panel} flex flex-col gap-3 p-3`}>
              {(["str", "int", "agi"] as const).map((a) => (
                <div key={a} className="flex items-center gap-2">
                  <span className="flex-1 font-bold">{t(`battle.phone.attr.${a}`)}</span>
                  <button type="button" disabled={ready || me.points[a] < 1} className={`${btn.secondary} h-11 w-11 p-0`} aria-label={t("battle.phone.less", { attr: t(`battle.phone.attr.${a}`) })} onClick={() => go({ op: "point", attr: a, d: -1 })}>−</button>
                  <span className="w-8 text-center text-lg font-black tabular-nums">{me.points[a]}</span>
                  <button type="button" disabled={ready || (b.freePoints ?? 0) < 1} className={`${btn.secondary} h-11 w-11 p-0`} aria-label={t("battle.phone.more", { attr: t(`battle.phone.attr.${a}`) })} onClick={() => go({ op: "point", attr: a, d: 1 })}>+</button>
                </div>
              ))}
              <p className="text-xs font-semibold text-ink/70">{t("battle.phone.pointsHint")}</p>
              <label className="flex items-center gap-2 font-bold">
                {t("battle.phone.target")}
                <select className="min-h-11 flex-1 rounded-xl border-2 border-ink bg-white px-2" value={me.target ?? "near"} disabled={ready} onChange={(e) => go({ op: "target", target: e.target.value })}>
                  {TARGETS.map((x) => <option key={x} value={x}>{t(`battle.phone.targets.${x}`)}</option>)}
                </select>
              </label>
            </div>
          )}

          {/* start square */}
          <div className={`${panel} flex flex-col gap-2 p-3`}>
            <label htmlFor="square" className="text-base font-black">{t("battle.phone.square")}</label>
            <div className="flex items-center gap-2">
              <select
                id="square"
                className="min-h-12 min-w-0 flex-1 rounded-xl border-[3px] border-ink bg-white px-3 text-lg font-black"
                value={square}
                disabled={ready}
                onChange={(e) => go({ op: "pos", ...posOf(Number(e.target.value)) })}
              >
                {Array.from({ length: 25 }, (_, k) => k + 1).map((n) => (
                  <option key={n} value={n}>
                    {t("battle.phone.squareN", { n })}{n <= 5 ? ` · ${t("battle.phone.front")}` : n > 20 ? ` · ${t("battle.phone.back")}` : ""}
                  </option>
                ))}
              </select>
              <span className="max-w-32 text-xs font-extrabold leading-tight text-sea">{t("battle.phone.lookUp")}</span>
            </div>
            {mates.length > 0 && (
              <p className="text-sm font-bold text-ink/80">
                {t("battle.phone.mates")} {mates.map((m) => `${m.name} ${squareOf(m.pos)}`).join(" · ")}
              </p>
            )}
            <p className="text-xs font-semibold text-ink/70">{t("battle.phone.squareHint")}</p>
          </div>

          {/* owned skills */}
          <div>
            <div className="mb-1 flex items-baseline gap-2">
              <h2 className="text-base font-black">{t("battle.phone.skills")}</h2>
              <span className="ml-auto text-xs font-bold text-ink/70">{t("battle.phone.slots", { n: owned.length, of: me.slots })}</span>
            </div>
            <div className="flex flex-wrap gap-2.5 pb-1">
              {owned.map((k) => (
                <button key={k.id} type="button" aria-expanded={open === k.id} aria-label={`${sk(k.id)?.name ?? k.id} ★${k.lv}`} onClick={() => setOpen(open === k.id ? null : k.id)}
                  className={`rounded-xl p-0.5 ${open === k.id ? "ring-[3px] ring-sea" : ""}`}>
                  <SkillIcon id={k.id} k={sk(k.id)} lv={k.lv} size={48} />
                </button>
              ))}
              {Array.from({ length: Math.max(0, me.slots - owned.length) }, (_, i) => (
                <span key={`e${i}`} aria-hidden className="m-0.5 h-12 w-12 rounded-lg border-2 border-dashed border-ink/30" />
              ))}
              {owned.length === 0 && <span className="self-center text-sm font-semibold text-ink/60">{t("battle.phone.noSkills")}</span>}
            </div>
            {open && (owned.some((k) => k.id === open) || me.bench.some((k) => k.id === open)) && (
              <div className="mt-2 flex flex-col gap-2 rounded-2xl border-2 border-ink bg-white p-2">
                <div className="flex items-center gap-2">
                  <SkillIcon id={open} k={sk(open)} size={40} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-black leading-tight">{sk(open)?.name ?? open}</p>
                    <SkillMeta k={sk(open)} />
                  </div>
                </div>
                {effectOf(sk(open), lang) && <p className="text-sm font-semibold leading-snug">{effectOf(sk(open), lang)}</p>}
                {(() => {
                  const lv = (owned.find((k) => k.id === open) ?? me.bench.find((k) => k.id === open))?.lv ?? 1;
                  const tt = tierText(sk(open), lang, lv);
                  return tt ? <p className="text-xs font-bold leading-snug text-sea">{/^T\d/.test(tt) ? tt : `T${tierOf(lv) + 1}: ${tt}`}</p> : null;
                })()}
                <div className="flex flex-wrap gap-2">
                  {owned.some((k) => k.id === open) ? (
                    <button type="button" disabled={ready} className={`${btn.secondary} min-h-11 px-3 py-1 text-sm`} onClick={() => go({ op: "bench", skill: open })}>{t("battle.phone.bench")}</button>
                  ) : (
                    <button type="button" disabled={ready} className={`${btn.secondary} min-h-11 px-3 py-1 text-sm`} onClick={() => go({ op: "unbench", skill: open })}>{t("battle.phone.use")}</button>
                  )}
                  <button type="button" disabled={ready} className={`${btn.secondary} min-h-11 px-3 py-1 text-sm`} onClick={() => { go({ op: "sell", skill: open }); setOpen(null); }}>
                    {t("battle.phone.sell", { n: b.sell?.[open] ?? 0 })}
                  </button>
                </div>
              </div>
            )}
            {me.bench.length > 0 && (
              <div className="mt-2 flex items-center gap-2">
                <span className="text-xs font-bold text-ink/70">{t("battle.phone.benched")}</span>
                {me.bench.map((k) => (
                  <button key={k.id} type="button" aria-label={`${sk(k.id)?.name ?? k.id} ★${k.lv}`} aria-expanded={open === k.id} onClick={() => setOpen(open === k.id ? null : k.id)}
                    className={`rounded-lg p-0.5 opacity-75 ${open === k.id ? "ring-[3px] ring-sea" : ""}`}>
                    <SkillIcon id={k.id} k={sk(k.id)} lv={k.lv} size={36} />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* shop */}
        <div className="flex flex-col gap-2 md:flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-black">{t("battle.phone.shop")}</h2>
            <button type="button" disabled={ready || me.gold < (b.reroll ?? 2)} className={`${btn.secondary} ml-auto min-h-11 px-3 py-1 text-sm`} onClick={() => go({ op: "reroll" })}>
              {t("battle.phone.reroll", { n: b.reroll ?? 2 })}
            </button>
            <button type="button" disabled={ready || me.slots >= (b.slotsMax ?? 8) || me.gold < (b.slotPrice ?? 3)} className={`${btn.secondary} min-h-11 px-3 py-1 text-sm`} onClick={() => go({ op: "slot" })}>
              {t("battle.phone.slot", { n: b.slotPrice ?? 3 })}
            </button>
          </div>
          {cards.length > 5 && <p className="-mt-1 text-xs font-bold text-ink/70">{t("battle.phone.shopScroll", { n: cards.length })}</p>}
          <ul className="flex max-h-[26rem] flex-col gap-2 overflow-y-auto overscroll-contain rounded-2xl pr-1" aria-label={t("battle.phone.shop")}>
            {cards.map(({ id, i }) => {
              const k = sk(id);
              const free = me.free === i;
              const price = free ? 0 : (k?.price ?? 3);
              const have = owned.find((o) => o.id === id) ?? me.bench.find((o) => o.id === id);
              return (
                <li key={`${i}-${id}`} className="flex items-center gap-2.5 rounded-2xl border-2 border-ink bg-white py-1.5 pl-2 pr-2">
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 text-left" aria-expanded={peek === i} onClick={() => setPeek(peek === i ? null : i)}>
                    <SkillIcon id={id} k={k} lv={have?.lv} size={44} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-black leading-tight">
                        {k?.name ?? id} {have && <span className="text-xs font-extrabold text-sea">{t("battle.phone.levelsUp")}</span>}
                      </span>
                      <SkillMeta k={k} />
                      {effectOf(k, lang) && <span className={`block text-xs font-semibold leading-snug text-ink/75 ${peek === i ? "" : "truncate"}`}>{effectOf(k, lang)}</span>}
                    </span>
                  </button>
                  <button type="button" disabled={ready || me.gold < price} className="min-h-11 min-w-[4.5rem] shrink-0 rounded-xl border-2 border-ink bg-sand px-2 font-black disabled:opacity-40" onClick={() => go({ op: "buy", i })}>
                    {free ? t("battle.phone.free") : t("battle.phone.buy", { n: price })}
                  </button>
                </li>
              );
            })}
            {cards.length === 0 && <li className="text-sm font-semibold text-ink/60">{t("battle.phone.shopEmpty")}</li>}
          </ul>
        </div>
      </div>

      {/* ready */}
      <div className="sticky bottom-0 -mx-1 flex flex-col gap-1 bg-paper/95 px-1 pb-2 pt-2">
        {me.gold > 0 && <p className="text-center text-xs font-extrabold text-coral">{t("battle.phone.goldLost")}</p>}
        <button type="button" className={`${ready ? btn.secondary : btn.primary} min-h-14 w-full text-xl`} onClick={() => go({ op: "ready", on: !ready })}>
          {ready ? t("battle.phone.readyOn") : t("battle.phone.ready")}
        </button>
        <p className="text-center text-xs font-bold text-ink/60">{t("battle.phone.teamReady", { n: b.team?.ready ?? 0, of: b.team?.owners ?? 0 })}</p>
      </div>
    </div>
  );
}
