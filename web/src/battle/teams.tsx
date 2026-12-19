import type { ReactNode } from "react";

/** Team colours (the same as the arena's): Lam, Hồng, Lục, Vàng. */
export const TEAM_COLOR: Record<string, string> = { A: "#3d8bd9", B: "#e0567d", C: "#3fbf6a", D: "#e8b52e" };
/** A light shade of each team colour, for backgrounds. */
export const TEAM_TINT: Record<string, string> = { A: "#d9ebff", B: "#ffdbe5", C: "#d6f5df", D: "#fff0c2" };

/** A player's place in Battle Mode, for marking their icon. */
export type BattleTag = { team: string; owner: boolean; captain?: boolean };

/** The three marks: the colour is the team, ⚔ leads a hero, 👑 is the team's captain. */
export function TeamBadge({ tag }: { tag: BattleTag }) {
  if (!tag.owner) return null;
  return (
    <span
      aria-hidden
      className={`absolute -right-2 -top-2 flex items-center justify-center rounded-full border-2 border-ink leading-none shadow-[0_2px_0_var(--color-ink)] ${tag.captain ? "h-6 w-6 bg-sun text-[13px]" : "h-5 w-5 bg-white text-[11px]"}`}
    >
      {tag.captain ? "👑" : "⚔"}
    </span>
  );
}

/** An avatar ringed in its team's colour, with ⚔ when the player leads a hero and 👑 for the captain. */
export function TeamMark({ tag, children, title }: { tag?: BattleTag | null; children: ReactNode; title?: string }) {
  if (!tag) return <>{children}</>;
  return (
    <span className="relative inline-flex shrink-0 rounded-full" style={{ boxShadow: `0 0 0 4px ${TEAM_COLOR[tag.team] ?? "#999"}` }} title={title}>
      {children}
      <TeamBadge tag={tag} />
    </span>
  );
}
