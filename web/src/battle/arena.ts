// Battle Mode: the arena is a page of its own (public/arena), shown inside the host page (an iframe on the Arena tab).
// It joins the game as the host with its own connection, so it survives reloads.

export function arenaWindowUrl(pin: string) {
  return `/arena/index.html?pin=${encodeURIComponent(pin)}`;
}


