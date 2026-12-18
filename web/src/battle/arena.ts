// Battle Mode: the arena is a page of its own (public/arena), opened by the host in a second window. It joins the
// game as the host with its own connection, so it keeps working on another screen and survives reloads.

export function arenaWindowUrl(pin: string) {
  return `/arena/index.html?pin=${encodeURIComponent(pin)}`;
}

/** Opens (or brings back) the arena window for this game. */
export function openArenaWindow(pin: string) {
  window.open(arenaWindowUrl(pin), `myquiz-arena-${pin}`, "popup,width=1600,height=900");
}
