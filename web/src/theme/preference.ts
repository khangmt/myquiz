import { useSyncExternalStore } from "react";
import { asTheme, type Theme } from "../game/avatars";

// The look this browser prefers: the site's pages use it, and a host's new
// game starts in it. Kept on this device only, like the language.
const KEY = "theme";
const listeners = new Set<() => void>();
let memory: Theme | null = null;

export function themePreference(): Theme {
  try {
    return asTheme(window.localStorage.getItem(KEY));
  } catch {
    return "cute";
  }
}

/** Whether this browser has picked a look yet (otherwise the game's default stands). */
export function hasThemePreference(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

export function saveThemePreference(theme: Theme) {
  try {
    window.localStorage.setItem(KEY, theme);
  } catch {
    // Storage can be blocked; the choice then lasts until the page reloads.
    memory = theme;
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  // Another tab picking a look changes this one too.
  const onStorage = (e: StorageEvent) => e.key === KEY && l();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function useThemePreference(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore(subscribe, () => memory ?? themePreference());
  return [theme, saveThemePreference];
}
