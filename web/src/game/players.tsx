// The host's controls for one player: mute their chat, remove them (they
// may join again under another name) or ban their phone from the game.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ClientMessage } from "../generated/ClientMessage";
import type { LobbyPlayer } from "../generated/LobbyPlayer";
import { TEAM_COLOR, TEAM_TINT, TeamMark, type BattleTag } from "../battle/teams";
import { Avatar } from "./avatars";
import { panel } from "./ui";

type Act = (msg: ClientMessage) => unknown;

const small = "inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-xl border-2 border-ink px-2.5 py-1.5 text-sm font-bold transition active:translate-y-px";

/**
 * Mute / Remove / Ban for one player. Ban asks once more. With no player the
 * buttons are shown but disabled, so the lobby's moderation bar keeps its
 * place while nobody is selected.
 */
export function PlayerActions({ player, act, onDone }: { player: LobbyPlayer | null; act: Act; onDone?: () => void }) {
  const { t } = useTranslation();
  const [confirmBan, setConfirmBan] = useState(false);
  const id = player?.id;
  // A new selection starts without the ban question.
  useEffect(() => setConfirmBan(false), [id]);
  const name = player?.nickname ?? "";
  const run = (msg: ClientMessage) => {
    void act(msg);
    setConfirmBan(false);
    onDone?.();
  };

  if (confirmBan && player) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{t("game.players.banConfirm", { name })}</span>
        <button type="button" className={`${small} bg-coral text-white`} onClick={() => run({ t: "host:ban", d: { playerId: player.id } })}>
          {t("game.players.ban")}
        </button>
        <button type="button" className={`${small} border-transparent text-ink/60 hover:bg-ink/5`} onClick={() => setConfirmBan(false)}>
          {t("game.cancel")}
        </button>
      </div>
    );
  }
  const off = !player;
  const disabled = "disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={off}
        aria-label={player ? t(player.muted ? "game.players.unmuteName" : "game.players.muteName", { name }) : undefined}
        className={`${small} bg-white hover:bg-mint ${disabled}`}
        onClick={() => player && run({ t: "host:mute", d: { playerId: player.id, muted: !player.muted } })}
      >
        <span aria-hidden>{player?.muted ? "🔊" : "🔇"}</span>
        {t(player?.muted ? "game.players.unmute" : "game.players.mute")}
      </button>
      <button
        type="button"
        disabled={off}
        aria-label={player ? t("game.kick", { name }) : undefined}
        title={t("game.players.removeHint")}
        className={`${small} bg-white hover:bg-sand ${disabled}`}
        onClick={() => player && run({ t: "host:kick", d: { playerId: player.id } })}
      >
        {t("game.players.remove")}
      </button>
      <button
        type="button"
        disabled={off}
        aria-label={player ? t("game.players.banName", { name }) : undefined}
        title={t("game.players.banHint")}
        className={`${small} bg-coral/15 text-red-800 hover:bg-coral hover:text-white ${disabled} disabled:hover:bg-coral/15 disabled:hover:text-red-800`}
        onClick={() => setConfirmBan(true)}
      >
        {t("game.players.ban")}
      </button>
    </div>
  );
}

function MutedMark() {
  const { t } = useTranslation();
  return (
    <span role="img" aria-label={t("game.players.muted")} title={t("game.players.muted")} className="text-base">
      🔇
    </span>
  );
}

/**
 * The lobby's players: one moderation bar at the top (Mute / Remove / Ban,
 * disabled until the host picks a player), then the players as chips to
 * pick from. The bar never moves or hides behind chips, however many join,
 * and the chips scroll under it when they fill the panel.
 */
export function LobbyPlayers({ players, act, battle }: { players: LobbyPlayer[]; act: Act; battle?: Record<string, BattleTag> }) {
  const { t } = useTranslation();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // A player who leaves, or is removed, is no longer selected.
  const selected = players.find((p) => p.id === selectedId) ?? null;

  useEffect(() => {
    if (!selectedId) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setSelectedId(null);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [selectedId]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div
        role="toolbar"
        aria-label={t("game.players.title")}
        className={`flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border-2 px-3 py-2 text-left transition ${selected ? "border-ink bg-sand/60" : "border-dashed border-ink/25 bg-white/60"}`}
      >
        <div className="flex min-w-0 flex-1 basis-40 items-center gap-2">
          {selected ? (
            <>
              <Avatar id={selected.avatar} size={32} />
              <span className="min-w-0 truncate text-base font-extrabold">{selected.nickname}</span>
              {selected.muted && <MutedMark />}
              <button
                type="button"
                aria-label={t("game.players.deselect")}
                title={t("game.players.deselect")}
                className="ml-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink/50 hover:bg-ink/10 hover:text-ink"
                onClick={() => setSelectedId(null)}
              >
                ✕
              </button>
            </>
          ) : (
            <span className="text-sm text-ink/60">{t("game.players.pickHint")}</span>
          )}
        </div>
        {selected && battle?.[selected.id] && (
          <button
            type="button"
            aria-pressed={battle[selected.id].owner}
            title={t("battle.leaderHint")}
            className={`rounded-full border-2 border-ink px-3 py-1 text-sm font-extrabold ${battle[selected.id].owner ? "bg-sun" : "bg-white hover:bg-mint"}`}
            onClick={() => void act({ t: "host:hero", d: { id: selected.id, owner: !battle[selected.id].owner } })}
          >
            {battle[selected.id].owner ? t("battle.leaderOn") : t("battle.leaderOff")}
          </button>
        )}
        {selected && battle?.[selected.id]?.owner && (
          <button
            type="button"
            aria-pressed={!!battle[selected.id].captain}
            title={t("battle.captainHint")}
            className={`rounded-full border-2 border-ink px-3 py-1 text-sm font-extrabold ${battle[selected.id].captain ? "bg-sun" : "bg-white hover:bg-mint"}`}
            onClick={() => void act({ t: "host:hero", d: { id: selected.id, captain: !battle[selected.id].captain } })}
          >
            ★★ {battle[selected.id].captain ? t("battle.captainOn") : t("battle.captainOff")}
          </button>
        )}
        <PlayerActions player={selected} act={act} />
      </div>
      <ul className="-mx-1 flex min-h-0 flex-1 flex-wrap content-start gap-2 overflow-y-auto px-1 pb-2 pt-1">
        {players.map((p) => {
          const on = p.id === selected?.id;
          const tag = battle?.[p.id];
          return (
            <li key={p.id} className="animate-pop">
              <button
                type="button"
                aria-pressed={on}
                aria-label={t("game.players.select", { name: p.nickname })}
                onClick={() => setSelectedId(on ? null : p.id)}
                className={`flex max-w-[16rem] items-center gap-2 rounded-full border-2 border-ink py-1 pl-1 pr-3 text-lg font-bold transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-lagoon/60 ${on ? "bg-sun shadow-[0_3px_0_var(--color-ink)]" : tag ? "" : "bg-white hover:bg-mint"}`}
                // Battle Mode: the chip takes its team's colour
                style={tag && !on ? { background: TEAM_TINT[tag.team], borderColor: TEAM_COLOR[tag.team], borderWidth: 3 } : undefined}
              >
                <TeamMark tag={tag}>
                  <Avatar id={p.avatar} size={40} />
                </TeamMark>
                <span className="min-w-0 truncate">{p.nickname}</span>
                {p.muted && <MutedMark />}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** During the game: every player, to mute, remove or ban any of them. */
export function PlayersDialog({ players, act, onClose }: { players: LobbyPlayer[]; act: Act; onClose: () => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);

  const q = query.trim().toLowerCase();
  const shown = q ? players.filter((p) => p.nickname.toLowerCase().includes(q)) : players;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-ink/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t("game.players.title")} className={`${panel} flex max-h-[85vh] w-full max-w-xl flex-col gap-3 bg-white p-5`}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-extrabold">{t("game.playerCount", { count: players.length })}</h2>
          <button type="button" className="rounded-xl px-3 py-1.5 text-sm font-bold text-ink/60 hover:bg-ink/5" onClick={onClose}>
            {t("game.players.close")}
          </button>
        </div>
        {players.length > 6 && (
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("game.players.search")}
            aria-label={t("game.players.search")}
            className="rounded-xl border-2 border-ink px-3 py-2 text-base focus:outline-none focus:ring-4 focus:ring-lagoon/50"
          />
        )}
        <ul className="flex flex-col divide-y-2 divide-ink/10 overflow-y-auto">
          {shown.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
              <span className="flex min-w-[10rem] flex-1 items-center gap-3">
                <Avatar id={p.avatar} size={36} />
                <span className="min-w-0 flex-1 truncate text-left text-lg font-bold">{p.nickname}</span>
                {p.muted && <MutedMark />}
              </span>
              <span className="ml-auto">
                <PlayerActions player={p} act={act} />
              </span>
            </li>
          ))}
          {shown.length === 0 && <li className="py-4 text-center text-ink/60">{t("game.players.none")}</li>}
        </ul>
      </div>
    </div>
  );
}
