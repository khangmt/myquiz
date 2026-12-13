// The phone's "My hero" button and sheet. It shows only while the host has
// the arena window open (the phone has received its state), so a quiz
// without the arena looks the same as before.

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { HeroEditor } from "./HeroEditor";
import { applyEdit, fromWire, isWire, type ArenaState, type Edit } from "./model";

export function useArenaState() {
  const [state, setState] = useState<ArenaState | null>(null);
  const take = useCallback((raw: unknown) => {
    if (isWire(raw)) setState(fromWire(raw));
  }, []);
  return [state, setState, take] as const;
}

export function ArenaPhone({
  state,
  setState,
  playerId,
  send,
  serverNow,
}: {
  state: ArenaState;
  setState: (s: ArenaState) => void;
  playerId: string;
  send: (e: Edit) => Promise<unknown>;
  serverNow: () => number;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, tick] = useState(0);
  const hero = state.heroes.find((h) => h.id === playerId);
  // Open the sheet by itself when a setup round starts.
  const openedFor = useRef(-1);
  useEffect(() => {
    if (hero && state.phase === "setup" && openedFor.current !== state.q) {
      openedFor.current = state.q;
      setOpen(true);
    }
    if (state.phase === "fight" || state.phase === "end") setOpen(false);
  }, [hero, state.phase, state.q]);
  useEffect(() => {
    if (state.phase !== "setup") return;
    const id = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(id);
  }, [state.phase]);
  if (!hero) return null;

  const left = state.phase === "setup" && state.deadline ? Math.max(0, Math.ceil((state.deadline - serverNow()) / 1000)) : null;
  const edit = (e: Edit) => {
    // Show the change at once; the host's next state confirms or undoes it.
    const copy: ArenaState = structuredClone(state);
    const err = applyEdit(copy, playerId, e);
    if (err) return setError(err);
    setError(null);
    setState(copy);
    send(e).catch(() => setError("send"));
  };
  const label =
    state.phase === "fight"
      ? t("arena.phone.fighting")
      : left !== null
        ? t("arena.phone.setupLeft", { s: left })
        : t("arena.phone.myHero");

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-36 right-3 z-30 rounded-full border-[3px] border-ink bg-sun px-4 py-2 font-extrabold shadow-[0_4px_0_var(--color-ink)]"
      >
        ⚔ {label} · {t("arena.gold", { count: hero.gold })}
      </button>
      {open && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-ink/50" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-label={t("arena.phone.myHero")}
            className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl border-[3px] border-ink bg-paper p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center gap-2">
              <b className="text-lg">⚔ {t("arena.phone.myHero")}</b>
              <span className="text-sm text-ink/70">
                {t(`arena.team${hero.team}`)} · {t(`arena.phase.${state.phase}`)}
                {left !== null && ` · ${left}s`}
              </span>
              <button type="button" className="ml-auto text-xl font-bold" aria-label={t("arena.close")} onClick={() => setOpen(false)}>
                ✕
              </button>
            </div>
            {error && <p className="mb-2 rounded-lg bg-coral/20 px-2 py-1 text-sm font-bold">{t(`arena.errors.${error}`, { defaultValue: error })}</p>}
            <HeroEditor state={state} heroId={playerId} send={edit} />
          </div>
        </div>
      )}
    </>
  );
}
