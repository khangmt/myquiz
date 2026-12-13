// A player's hero setup: position on the team's rows, skill order and
// levels, area-skill timing and targeting rules. The phone and the host's
// arena page both draw it; every change goes out as an edit that the arena
// page checks with `applyEdit`.

import { useTranslation } from "react-i18next";
import { AREA_SKILLS, CLASSES, ELEMENTS, H, RULES, SKILLS, W, upgradeCost, type ClassId, type El } from "./engine";
import { ownRows, type ArenaState, type Edit } from "./model";

export const EL_COLOR: Record<El, string> = { kim: "#d9a520", moc: "#3fa865", thuy: "#3d8fd0", hoa: "#e0603a", tho: "#a37c3c" };

export function ElChip({ el }: { el: El }) {
  return (
    <span className="inline-block rounded-full px-2 py-0.5 text-xs font-bold text-white" style={{ background: EL_COLOR[el] }}>
      {ELEMENTS[el]}
    </span>
  );
}

const small = "rounded-lg border-2 border-ink/70 bg-white px-2 py-1 text-xs font-bold disabled:opacity-40";

export function HeroEditor({ state, heroId, send }: { state: ArenaState; heroId: string; send: (e: Edit) => void }) {
  const { t } = useTranslation();
  const h = state.heroes.find((x) => x.id === heroId);
  if (!h) return <p className="text-sm text-ink/70">{t("arena.noHero")}</p>;
  const locked = state.phase === "fight" || state.phase === "end";
  const lobby = state.phase === "lobby";
  const mates = state.heroes.filter((x) => x.team === h.team);
  const flip = h.team === "B"; // a player's own rows are always at the bottom
  const cells = [];
  for (let vr = 0; vr < H; vr++)
    for (let vc = 0; vc < W; vc++) {
      const r = flip ? H - 1 - vr : vr;
      const c = flip ? W - 1 - vc : vc;
      const own = ownRows(h.team).includes(r);
      const m = mates.find((x) => x.c === c && x.r === r);
      cells.push(
        <button
          key={`${c},${r}`}
          type="button"
          aria-label={t("arena.cell", { c: c + 1, r: r + 1 })}
          disabled={!own || locked}
          onClick={() => send({ move: [c, r] })}
          className={`aspect-square rounded-md text-[10px] font-bold ${
            !own ? "bg-ink/10" : m === h ? "bg-sun text-ink ring-2 ring-ink" : m ? "bg-sky-300" : "bg-sky-100 hover:bg-sky-200"
          }`}
        >
          {m ? m.name.slice(0, 2) : ""}
        </button>,
      );
    }
  return (
    <div className="flex w-full flex-col gap-3 text-left">
      <div className="flex flex-wrap items-center gap-2">
        <b>{h.name}</b>
        <span className="text-sm">
          {CLASSES[h.cls].name} · {t(`arena.role.${h.cls}`)}
        </span>
        <ElChip el={h.el} />
        <span className="ml-auto rounded-full bg-sun px-3 py-0.5 text-sm font-extrabold">{t("arena.gold", { count: h.gold })}</span>
      </div>
      {locked && <p className="text-sm font-bold text-coral">{t("arena.lockedFight")}</p>}
      {lobby && (
        <div className="flex flex-wrap gap-2 text-sm">
          <label className="flex items-center gap-1">
            {t("arena.class")}
            <select className={small} value={h.cls} onChange={(e) => send({ cls: e.target.value as ClassId })}>
              {(Object.keys(CLASSES) as ClassId[]).map((k) => (
                <option key={k} value={k}>
                  {CLASSES[k].name} · {t(`arena.role.${k}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1">
            {t("arena.element")}
            <select className={small} value={h.el} onChange={(e) => send({ el: e.target.value as El })}>
              {(Object.keys(ELEMENTS) as El[]).map((k) => (
                <option key={k} value={k}>
                  {ELEMENTS[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <section>
        <h4 className="text-sm font-extrabold">{t("arena.position")}</h4>
        <p className="text-xs text-ink/60">{t("arena.positionHint")}</p>
        <div className="mt-1 grid max-w-xs grid-cols-8 gap-1">{cells}</div>
      </section>
      <section className="flex flex-col gap-2">
        <h4 className="text-sm font-extrabold">{t("arena.skills")}</h4>
        <p className="text-xs text-ink/60">{t("arena.skillsHint")}</p>
        {h.skills.map((s, i) => {
          const S = SKILLS[s.id];
          const cost = upgradeCost(s.lv);
          return (
            <div key={s.id} className="rounded-xl border-2 border-ink/20 bg-white/80 p-2">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <b>
                  {i + 1}. {S.name}
                </b>
                <ElChip el={S.el} />
                <span className="font-bold text-amber-700">{t("arena.level", { lv: s.lv })}</span>
              </div>
              <p className="text-xs text-ink/70">{S.text}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <button type="button" className={small} aria-label={t("arena.up")} disabled={i === 0 || locked} onClick={() => send({ order: [i, -1] })}>
                  ▲
                </button>
                <button type="button" className={small} aria-label={t("arena.down")} disabled={i === h.skills.length - 1 || locked} onClick={() => send({ order: [i, 1] })}>
                  ▼
                </button>
                <button type="button" className={`${small} bg-sun`} disabled={s.lv >= 10 || h.gold < cost || locked} onClick={() => send({ upgrade: s.id })}>
                  {s.lv >= 10 ? t("arena.max") : t("arena.levelUp", { cost })}
                </button>
                {AREA_SKILLS.has(s.id) && (
                  <select className={small} disabled={locked} value={h.timing[s.id] ?? "now"} onChange={(e) => send({ timing: [s.id, e.target.value as "now" | "hold2"] })}>
                    <option value="now">{t("arena.castNow")}</option>
                    <option value="hold2">{t(s.id === "luuthuy" ? "arena.castHoldAllies" : "arena.castHold")}</option>
                  </select>
                )}
              </div>
            </div>
          );
        })}
      </section>
      <section className="flex flex-col gap-1">
        <h4 className="text-sm font-extrabold">{t("arena.targeting")}</h4>
        <p className="text-xs text-ink/60">{t("arena.targetingHint")}</p>
        {[0, 1, 2].map((i) => (
          <label key={i} className="flex items-center justify-between gap-2 text-sm">
            {t(i === 0 ? "arena.first" : "arena.else")}
            <select className={small} disabled={locked} value={h.rules[i] ?? ""} onChange={(e) => send({ rule: [i, e.target.value] })}>
              {i > 0 && <option value="">{t("arena.none")}</option>}
              {(Object.keys(RULES) as (keyof typeof RULES)[]).map((k) => (
                <option key={k} value={k}>
                  {t(`arena.rules.${k}`)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </section>
    </div>
  );
}
