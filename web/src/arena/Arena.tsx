// The host's arena page (/host/:pin/arena), opened in its own window from
// the host screen so the quiz screen stays as it is. It joins the game as a
// second host screen, gives gold from each question's results, lets players
// set up their heroes from their phones, then runs and shows the battle.

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { GameSnapshot } from "../generated/GameSnapshot";
import type { LobbyPlayer } from "../generated/LobbyPlayer";
import type { ServerPush } from "../generated/ServerPush";
import { AckError, GameSocket } from "../game/socket";
import { CLASSES, MOB_LAYOUT, MOBS, SKILLS, simulate, teamHpLoss, upgradeCost, type FightResult, type PerUnit } from "./engine";
import { applyEdit, modeFor, newHero, newState, reward, toWire, TEAM_HP, type ArenaState, type Edit, type Hero, type Monsters } from "./model";
import { cellAt, drawBoard, drawUnit, FightPlayer, idleFrame, layout, type DrawUnit, type Geo } from "./draw";
import { ElChip, HeroEditor } from "./HeroEditor";

const storeKey = (pin: string) => `myquiz.arena.${pin}`;
function loadState(pin: string): ArenaState {
  try {
    const raw = window.localStorage.getItem(storeKey(pin));
    if (raw) return { ...newState(), ...(JSON.parse(raw) as ArenaState) };
  } catch {
    // Private mode or bad data: start over.
  }
  return newState();
}

/** Spends a hero's gold on its lowest skills, for a player who set nothing up. */
function botSpend(s: ArenaState, h: Hero) {
  for (let guard = 0; guard < 30; guard++) {
    const sk = h.skills.filter((x) => x.lv < 10).sort((a, b) => a.lv - b.lv || h.skills.indexOf(a) - h.skills.indexOf(b))[0];
    if (!sk || h.gold < upgradeCost(sk.lv)) break;
    applyEdit(s, h.id, { upgrade: sk.id });
  }
}

const dark = "rounded-lg border border-white/20 bg-white/10 px-2 py-1 text-sm text-white";
const goBtn = "rounded-xl bg-sun px-4 py-2 font-extrabold text-ink disabled:opacity-40";

export function Arena() {
  const { pin = "" } = useParams();
  const { t } = useTranslation();
  const S = useRef<ArenaState>(loadState(pin));
  const [, render] = useReducer((n: number) => n + 1, 0);
  const [players, setPlayers] = useState<LobbyPlayer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const socket = useRef<GameSocket | null>(null);
  const fight = useRef<{ player: FightPlayer; t0: number; result: FightResult } | null>(null);
  const lastResult = useRef<(FightResult & { loss: number; loser: "A" | "B" | null }) | null>(null);
  const active = useRef(new Set<string>());
  const endAfterFight = useRef(false);

  // ---- sending the state to phones ----
  const sendTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const broadcast = useCallback(() => {
    const s = socket.current;
    if (!s) return;
    s.request({ t: "host:arena", d: { state: toWire(S.current) } }).catch(() => {});
  }, []);
  const changed = useCallback(() => {
    try {
      window.localStorage.setItem(storeKey(pin), JSON.stringify(S.current));
    } catch {
      // Not kept across a reload.
    }
    clearTimeout(sendTimer.current);
    sendTimer.current = setTimeout(broadcast, 250);
    render();
  }, [pin, broadcast]);

  const syncRoster = useCallback(
    (list: LobbyPlayer[]) => {
      const s = S.current;
      const ids = new Set(list.map((p) => p.id));
      let dirty = false;
      if (s.phase === "lobby") {
        const before = s.heroes.length;
        s.heroes = s.heroes.filter((h) => ids.has(h.id));
        dirty = before !== s.heroes.length;
      }
      for (const p of list) {
        const h = s.heroes.find((x) => x.id === p.id);
        if (h) continue;
        const a = s.heroes.filter((x) => x.team === "A").length;
        const b = s.heroes.filter((x) => x.team === "B").length;
        if (s.phase !== "lobby" || Math.min(a, b) >= s.settings.teamSize) continue; // the rest watch
        const team = a <= b ? "A" : "B";
        s.heroes.push(newHero(p.id, p.nickname, team, team === "A" ? a : b, s.heroes.filter((x) => x.team === team)));
        dirty = true;
      }
      if (dirty) changed();
    },
    [changed],
  );

  // ---- rounds ----
  const startFight = useCallback(() => {
    const s = S.current;
    if (s.phase !== "setup") return;
    // Players who set nothing up this round get their gold spent for them.
    if (s.settings.bots) s.heroes.filter((h) => !active.current.has(h.id)).forEach((h) => botSpend(s, h));
    const result = simulate({ mode: s.mode, arenaMs: s.settings.arenaSec * 1000, heroes: s.heroes });
    fight.current = { player: new FightPlayer(result), t0: performance.now(), result: result.result };
    s.phase = "fight";
    s.deadline = 0;
    changed();
  }, [changed]);

  const finishFight = useCallback(() => {
    const s = S.current;
    const f = fight.current;
    if (!f || s.phase !== "fight") return;
    const r = f.result;
    let loss = 0;
    let loser: "A" | "B" | null = null;
    if (r.mode === "pvp") {
      loss = teamHpLoss(r);
      loser = r.winner === "A" ? "B" : r.winner === "B" ? "A" : null;
      if (loser) s.teamHp[loser] = Math.max(0, s.teamHp[loser] - loss);
    } else if (r.winner !== "draw") {
      s.heroes.filter((h) => h.team === r.winner).forEach((h) => (h.gold += 2));
    }
    s.heroes.forEach((h) => (h.startMana = 0));
    s.history.push({ q: s.q, mode: r.mode, winner: r.winner, loss, loser });
    s.winner = r.winner;
    lastResult.current = { ...r, loss, loser };
    s.phase = endAfterFight.current || s.teamHp.A <= 0 || s.teamHp.B <= 0 ? "end" : "result";
    changed();
  }, [changed]);

  const onReveal = useCallback(
    (index: number, results: { playerId: string; correct: boolean; fast: boolean }[]) => {
      const s = S.current;
      if (s.phase === "lobby" || s.phase === "end" || !s.heroes.length) return;
      s.q = index + 1;
      for (const h of s.heroes) {
        const r = results.find((x) => x.playerId === h.id);
        h.answer = !r ? "wrong" : r.correct ? (r.fast ? "fast" : "right") : "wrong";
        const { gold, mana } = reward(h.answer);
        h.gold += gold;
        h.startMana = mana;
      }
      active.current.clear();
      s.mode = modeFor(s.q, s.total || s.q, s.settings.monsters);
      s.phase = "setup";
      s.deadline = (socket.current?.serverNow() ?? Date.now()) + s.settings.setupSec * 1000;
      changed();
    },
    [changed],
  );

  const onPush = useCallback(
    (p: ServerPush) => {
      const s = S.current;
      switch (p.t) {
        case "lobby:update":
          setPlayers(p.d.players);
          return syncRoster(p.d.players);
        case "question:start":
          s.total = p.d.total;
          if (s.phase === "setup" || s.phase === "result") {
            s.phase = "question";
            s.deadline = 0;
          } else if (s.phase === "question") return;
          return changed();
        case "question:reveal":
          return onReveal(p.d.index, p.d.playerResults ?? []);
        case "arena:edit": {
          active.current.add(p.d.playerId);
          if (!applyEdit(s, p.d.playerId, p.d.edit)) changed();
          return;
        }
        case "game:podium":
        case "game:ended":
          if (s.phase === "fight") endAfterFight.current = true;
          else if (s.phase !== "lobby") {
            s.phase = "end";
            changed();
          }
          return;
        default:
          return;
      }
    },
    [changed, onReveal, syncRoster],
  );

  useEffect(() => {
    const s = new GameSocket({
      onPush,
      onOpen: () => {
        s.request<GameSnapshot>({ t: "host:attach", d: { pin } })
          .then((snap) => {
            setError(null);
            setPlayers(snap.players);
            syncRoster(snap.players);
            if (snap.question) S.current.total = snap.question.total;
            broadcast();
          })
          .catch((e) => setError(e instanceof AckError ? e.code : "INTERNAL"));
      },
    });
    socket.current = s;
    // Phones that connect late get the state within a few seconds.
    const every = setInterval(broadcast, 4000);
    return () => {
      clearInterval(every);
      s.close();
    };
  }, [pin, onPush, syncRoster, broadcast]);

  // ---- canvas ----
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const geo = useRef<Geo>(layout(800, 600));
  const hover = useRef<{ c: number; r: number } | null>(null);
  const drag = useRef<string | null>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      // Not rAF's own timestamp: the fight clock must match the timers below.
      const now = performance.now();
      const cv = canvas.current;
      if (!cv) return;
      const rect = cv.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(rect.width * dpr) || cv.height !== Math.round(rect.height * dpr)) {
        cv.width = Math.round(rect.width * dpr);
        cv.height = Math.round(rect.height * dpr);
      }
      geo.current = layout(rect.width, rect.height);
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const s = S.current;
      const g = geo.current;
      const f = fight.current;
      if ((s.phase === "fight" || s.phase === "result" || s.phase === "end") && f) {
        drawBoard(ctx, g, false, null);
        const elapsed = s.phase === "fight" ? now - f.t0 : f.player.duration;
        f.player.draw(ctx, g, elapsed, now);
        return;
      }
      drawBoard(ctx, g, true, s.phase === "setup" || s.phase === "lobby" ? hover.current : null);
      const list: DrawUnit[] = s.heroes.map((h, i) => ({
        name: h.name, side: h.team, cls: h.cls, x: h.c, y: h.r, hp: 1, maxHp: 1, mana: h.startMana, shield: 0,
        face: h.team === "A" ? 1 : -1, alive: true, flags: "", frame: idleFrame(now, i * 1.3), fade: 1, flash: false,
      }));
      if (s.phase === "setup" || s.phase === "question")
        MOB_LAYOUT[s.mode].forEach(([m, c, r], i) => {
          if (!list.some((u) => u.x === c && u.y === r))
            list.push({ name: MOBS[m].name, side: "M", mob: m, x: c, y: r, hp: 1, maxHp: 1, mana: 0, shield: 0, face: 1, alive: true, flags: "", frame: idleFrame(now, i), fade: 1, flash: false });
        });
      list.sort((a, b) => a.x + a.y - (b.x + b.y)).forEach((u) => drawUnit(ctx, g, u));
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // The round timers run on a plain interval, not the drawing loop, so a
  // round still ends on time while the arena window is behind another one.
  useEffect(() => {
    const id = setInterval(() => {
      const s = S.current;
      const f = fight.current;
      if (s.phase === "setup" && s.deadline && (socket.current?.serverNow() ?? Date.now()) >= s.deadline) startFight();
      else if (s.phase === "fight" && f && performance.now() - f.t0 >= f.player.duration) finishFight();
    }, 200);
    return () => clearInterval(id);
  }, [startFight, finishFight]);

  const pointer = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return cellAt(geo.current, e.clientX - r.left, e.clientY - r.top);
  };

  // ---- host actions ----
  const s = S.current;
  const sendAs = (id: string) => (e: Edit) => {
    const err = applyEdit(s, id, e);
    if (err) setError(t(`arena.errors.${err}`));
    else changed();
  };
  const setSetting = <K extends keyof ArenaState["settings"]>(k: K, v: ArenaState["settings"][K]) => {
    s.settings[k] = v;
    changed();
  };
  const moveTeam = (h: Hero, team: "A" | "B" | null) => {
    s.heroes = s.heroes.filter((x) => x !== h);
    if (team) {
      const same = s.heroes.filter((x) => x.team === team);
      if (same.length >= s.settings.teamSize) return setError(t("arena.errors.teamFull"));
      const nh = newHero(h.id, h.name, team, same.length, same);
      nh.cls = h.cls;
      nh.el = h.el;
      nh.skills = h.skills;
      nh.rules = h.rules;
      s.heroes.push(nh);
    }
    changed();
  };
  const addPlayer = (p: LobbyPlayer, team: "A" | "B") => {
    const same = s.heroes.filter((x) => x.team === team);
    if (same.length >= s.settings.teamSize) return setError(t("arena.errors.teamFull"));
    s.heroes.push(newHero(p.id, p.nickname, team, same.length, same));
    changed();
  };
  const begin = () => {
    s.phase = "question";
    s.teamHp = { A: TEAM_HP, B: TEAM_HP };
    s.history = [];
    s.winner = null;
    endAfterFight.current = false;
    changed();
  };
  const reset = () => {
    const keep = s.settings;
    S.current = { ...newState(), settings: keep, heroes: s.heroes.map((h) => ({ ...newHero(h.id, h.name, h.team, 0, []), cls: h.cls, el: h.el, c: h.c, r: h.r })) };
    fight.current = null;
    changed();
  };

  const left = s.deadline ? Math.max(0, Math.ceil((s.deadline - (socket.current?.serverNow() ?? Date.now())) / 1000)) : null;
  useEffect(() => {
    if (s.phase !== "setup") return;
    const id = setInterval(render, 500);
    return () => clearInterval(id);
  }, [s.phase]);

  const bench = players.filter((p) => !s.heroes.some((h) => h.id === p.id));
  const modeName = (m: string) => t(`arena.mode.${m}`);
  const sel = selected ? s.heroes.find((h) => h.id === selected) : null;

  return (
    <div className="flex h-screen flex-col bg-[#141824] text-white">
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 bg-[#1c2131] px-4 py-2">
        <h1 className="text-lg font-extrabold">⚔ {t("arena.title")}</h1>
        <span className="rounded-full bg-white/10 px-3 py-0.5 text-sm">{t(`arena.phase.${s.phase}`)}</span>
        {s.q > 0 && (
          <span className="rounded-full bg-white/10 px-3 py-0.5 text-sm">
            {t("arena.afterQuestion", { q: s.q, total: s.total || "?" })} · {modeName(s.mode)}
          </span>
        )}
        {(["A", "B"] as const).map((team) => (
          <span key={team} className={`flex items-center gap-2 font-bold ${team === "A" ? "text-sky-300" : "text-rose-300"}`}>
            {t(`arena.team${team}`)}
            <span className="h-3 w-32 overflow-hidden rounded-full bg-white/10">
              <span className={`block h-full ${team === "A" ? "bg-sky-500" : "bg-rose-500"}`} style={{ width: `${(s.teamHp[team] / TEAM_HP) * 100}%` }} />
            </span>
            {s.teamHp[team]}
          </span>
        ))}
        <span className="ml-auto font-mono text-xl font-bold">{left !== null ? `${left}s` : ""}</span>
        <span className="text-xs text-white/60">PIN {pin}</span>
      </header>
      {error && (
        <button type="button" className="bg-coral px-4 py-1 text-left text-sm font-bold" onClick={() => setError(null)}>
          {t(`game.errors.${error}`, { defaultValue: error })} ✕
        </button>
      )}
      <main className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <canvas
            ref={canvas}
            className="h-full w-full"
            onPointerMove={(e) => (hover.current = pointer(e))}
            onPointerLeave={() => (hover.current = null)}
            onPointerDown={(e) => {
              if (s.phase !== "setup" && s.phase !== "lobby" && s.phase !== "question") return;
              const c = pointer(e);
              const h = c && s.heroes.find((x) => x.c === c.c && x.r === c.r);
              if (h) {
                drag.current = h.id;
                setSelected(h.id);
              }
            }}
            onPointerUp={(e) => {
              const c = pointer(e);
              if (drag.current && c) sendAs(drag.current)({ move: [c.c, c.r] });
              drag.current = null;
            }}
          />
        </div>
        <aside className="w-[380px] overflow-y-auto border-l border-white/10 bg-[#1a1f2d] p-3 text-sm">
          {s.phase === "lobby" && (
            <div className="flex flex-col gap-3">
              <h2 className="text-base font-extrabold">{t("arena.settings")}</h2>
              <label className="flex items-center justify-between">
                {t("arena.teamSize")}
                <select className={dark} value={s.settings.teamSize} onChange={(e) => setSetting("teamSize", Number(e.target.value))}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n} className="text-ink">
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center justify-between">
                {t("arena.setupSec")}
                <input className={`${dark} w-20`} type="number" min={5} max={90} value={s.settings.setupSec} onChange={(e) => setSetting("setupSec", Math.max(5, Math.min(90, Number(e.target.value) || 20)))} />
              </label>
              <label className="flex items-center justify-between">
                {t("arena.arenaSec")}
                <input className={`${dark} w-20`} type="number" min={10} max={60} value={s.settings.arenaSec} onChange={(e) => setSetting("arenaSec", Math.max(10, Math.min(60, Number(e.target.value) || 25)))} />
              </label>
              <label className="flex items-center justify-between gap-2">
                {t("arena.monsters")}
                <select className={dark} value={s.settings.monsters} onChange={(e) => setSetting("monsters", e.target.value as Monsters)}>
                  {(["off", "mobs", "mobsBoss"] as const).map((m) => (
                    <option key={m} value={m} className="text-ink">
                      {t(`arena.monstersOpt.${m}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={s.settings.bots} onChange={(e) => setSetting("bots", e.target.checked)} />
                {t("arena.bots")}
              </label>
              <h2 className="mt-2 text-base font-extrabold">{t("arena.teams")}</h2>
              {(["A", "B"] as const).map((team) => (
                <div key={team}>
                  <p className={`font-bold ${team === "A" ? "text-sky-300" : "text-rose-300"}`}>
                    {t(`arena.team${team}`)} ({s.heroes.filter((h) => h.team === team).length}/{s.settings.teamSize})
                  </p>
                  {s.heroes
                    .filter((h) => h.team === team)
                    .map((h) => (
                      <div key={h.id} className="flex items-center gap-2 py-0.5">
                        <span className="flex-1 truncate">{h.name}</span>
                        <span className="text-white/60">{CLASSES[h.cls].name}</span>
                        <ElChip el={h.el} />
                        <button type="button" className="text-xs underline" onClick={() => moveTeam(h, team === "A" ? "B" : "A")}>
                          ⇄
                        </button>
                        <button type="button" className="text-xs underline" onClick={() => moveTeam(h, null)}>
                          {t("arena.toBench")}
                        </button>
                      </div>
                    ))}
                </div>
              ))}
              {bench.length > 0 && (
                <div>
                  <p className="font-bold text-white/70">{t("arena.bench")}</p>
                  {bench.map((p) => (
                    <div key={p.id} className="flex items-center gap-2 py-0.5">
                      <span className="flex-1 truncate">{p.nickname}</span>
                      <button type="button" className="text-xs underline" onClick={() => addPlayer(p, "A")}>
                        + {t("arena.teamA")}
                      </button>
                      <button type="button" className="text-xs underline" onClick={() => addPlayer(p, "B")}>
                        + {t("arena.teamB")}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-xs text-white/60">{t("arena.lobbyHint")}</p>
              <button type="button" className={goBtn} disabled={!s.heroes.some((h) => h.team === "A") || !s.heroes.some((h) => h.team === "B")} onClick={begin}>
                {t("arena.begin")}
              </button>
            </div>
          )}
          {s.phase === "question" && (
            <div className="flex flex-col gap-2">
              <h2 className="text-base font-extrabold">{t("arena.waitingTitle")}</h2>
              <p className="text-white/70">{t("arena.waitingBody")}</p>
            </div>
          )}
          {s.phase === "setup" && (
            <div className="flex flex-col gap-2">
              <h2 className="text-base font-extrabold">
                {t("arena.setupTitle")} · {modeName(s.mode)}
              </h2>
              <table className="w-full text-xs">
                <thead className="text-white/60">
                  <tr>
                    <th className="text-left">{t("arena.player")}</th>
                    <th>{t("arena.answer")}</th>
                    <th>{t("arena.goldCol")}</th>
                    <th>{t("arena.phoneCol")}</th>
                  </tr>
                </thead>
                <tbody>
                  {s.heroes.map((h) => (
                    <tr key={h.id} className="border-t border-white/10">
                      <td className={h.team === "A" ? "text-sky-300" : "text-rose-300"}>{h.name}</td>
                      <td className="text-center">{h.answer === "fast" ? "✔⚡" : h.answer === "right" ? "✔" : "✘"}</td>
                      <td className="text-center">{h.gold}</td>
                      <td className="text-center">{active.current.has(h.id) ? "✓" : t("arena.botShort")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" className={goBtn} onClick={startFight}>
                {t("arena.fightNow")}
              </button>
              <p className="text-xs text-white/60">{t("arena.setupHint")}</p>
            </div>
          )}
          {s.phase === "fight" && <p className="text-white/70">{t("arena.fightBody")}</p>}
          {(s.phase === "result" || s.phase === "end") && lastResult.current && <ResultPanel r={lastResult.current} />}
          {s.phase === "result" && <p className="mt-3 text-white/70">{t("arena.resultHint")}</p>}
          {s.phase === "end" && (
            <div className="mt-3 flex flex-col gap-2">
              <h2 className="text-xl font-extrabold">
                {s.teamHp.A === s.teamHp.B ? t("arena.finalDraw") : t("arena.finalWins", { team: t(s.teamHp.A > s.teamHp.B ? "arena.teamA" : "arena.teamB") })}
              </h2>
              <p>
                {t("arena.teamA")} {s.teamHp.A} · {t("arena.teamB")} {s.teamHp.B}
              </p>
              <button type="button" className={goBtn} onClick={reset}>
                {t("arena.again")}
              </button>
            </div>
          )}
          {sel && (s.phase === "setup" || s.phase === "lobby" || s.phase === "question") && (
            <div className="mt-4 rounded-xl bg-paper p-3 text-ink">
              <p className="mb-2 text-xs text-ink/60">{t("arena.hostEdit")}</p>
              <HeroEditor state={s} heroId={sel.id} send={sendAs(sel.id)} />
            </div>
          )}
        </aside>
      </main>
      <footer className="flex gap-2 overflow-x-auto border-t border-white/10 bg-[#1c2131] px-3 py-2">
        {s.heroes.map((h) => (
          <button
            type="button"
            key={h.id}
            onClick={() => setSelected(selected === h.id ? null : h.id)}
            className={`min-w-[130px] rounded-lg border-2 bg-white/5 px-2 py-1 text-left text-xs ${selected === h.id ? "border-sun" : "border-transparent"}`}
          >
            <b className={h.team === "A" ? "text-sky-300" : "text-rose-300"}>{h.name}</b> <ElChip el={h.el} />
            <br />
            {CLASSES[h.cls].name} · <span className="text-sun">{t("arena.gold", { count: h.gold })}</span>
            <br />
            <span className="text-white/60">{h.skills.map((x) => `${SKILLS[x.id].name.split(" ")[0]} ${x.lv}`).join(" · ")}</span>
          </button>
        ))}
      </footer>
    </div>
  );
}

function ResultPanel({ r }: { r: FightResult & { loss: number; loser: "A" | "B" | null } }) {
  const { t } = useTranslation();
  const team = (x: string) => t(x === "A" ? "arena.teamA" : "arena.teamB");
  const rows: PerUnit[] = r.per.filter((p) => p.side !== "M").sort((a, b) => b.dmg - a.dmg);
  return (
    <div className="flex flex-col gap-2">
      <h2 className={`text-2xl font-extrabold ${r.winner === "A" ? "text-sky-300" : r.winner === "B" ? "text-rose-300" : ""}`}>
        {r.winner === "draw" ? t("arena.draw") : t("arena.wins", { team: team(r.winner) })}
      </h2>
      <p>
        {r.mode === "pvp"
          ? r.loser
            ? t("arena.lostHp", { team: team(r.loser), n: r.loss })
            : t("arena.noLoss")
          : t(r.winner === "draw" ? "arena.raceDraw" : "arena.raceWon", { team: r.winner === "draw" ? "" : team(r.winner) })}
      </p>
      {r.mvp && <p>{t("arena.mvp", { name: r.mvp.name })}</p>}
      <table className="w-full text-xs">
        <thead className="text-white/60">
          <tr>
            <th className="text-left">{t("arena.hero")}</th>
            <th>{t("arena.dmg")}</th>
            <th>{t("arena.heal")}</th>
            <th>KO</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} className="border-t border-white/10">
              <td className={p.side === "A" ? "text-sky-300" : "text-rose-300"}>
                {p.name} {p.alive ? "" : "✝"}
              </td>
              <td className="text-center">{p.dmg}</td>
              <td className="text-center">{p.healed || ""}</td>
              <td className="text-center">{p.kos || ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
