import type { ReactNode } from "react";

/** Team colours (the same as the arena's): Lam, Hồng, Lục, Vàng. */
export const TEAM_COLOR: Record<string, string> = { A: "#4aa3ff", B: "#ff6a92", C: "#4fd17a", D: "#ffc43d" };

/** A player's place in Battle Mode, for marking their icon. */
export type BattleTag = { team: string; owner: boolean; captain?: boolean };

/** An avatar ringed in its team's colour, with a ★ when the player leads a hero. */
export function TeamMark({ tag, children, title }: { tag?: BattleTag | null; children: ReactNode; title?: string }) {
  if (!tag) return <>{children}</>;
  return (
    <span className="relative inline-flex shrink-0 rounded-full" style={{ boxShadow: `0 0 0 3px ${TEAM_COLOR[tag.team] ?? "#999"}` }} title={title}>
      {children}
      {tag.owner && (
        <span aria-hidden className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-ink bg-sun text-[11px] leading-none">
          {tag.captain ? "🎖" : "★"}
        </span>
      )}
    </span>
  );
}
