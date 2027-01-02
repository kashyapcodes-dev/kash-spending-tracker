/**
 * The user's theme choice. With no choice, CSS follows the system setting on its own; this
 * module only applies a manual one and keeps the browser bar color in step.
 */
import { PAGE_BACKGROUND } from "./theme-colors";

/** Name of both the `localStorage` entry and the cookie that mirrors it. Absent for System. */
export const THEME_KEY = "kash-theme";

export type ThemeChoice = "system" | "light" | "dark";

export interface ThemeController {
  /** The current choice; "system" when none is stored or the stored value is unknown. */
  get(): ThemeChoice;
  /** Remember the choice (in memory if storage is blocked) and apply it. */
  set(choice: ThemeChoice): void;
  /** Bring `<html>`, the cookie and the browser bar color in line with the choice. */
  apply(): void;
}

declare global {
  interface Window {
    __kashTheme?: ThemeController;
  }
}

/**
 * Create `window.__kashTheme` and apply the stored choice. The boot script is this function's
 * source text, so it may use nothing but its arguments; that is also why coverage must not
 * instrument it. `theme.test.ts` runs the text.
 */
/* istanbul ignore next -- @preserve */
function installTheme(
  w: Window,
  key: string,
  colors: typeof PAGE_BACKGROUND,
): ThemeController {
  const dark = w.matchMedia("(prefers-color-scheme: dark)");
  // A choice that storage refused to keep.
  let held: ThemeChoice | undefined;
  let meta: HTMLMetaElement | undefined;

  const parse = (value: unknown): ThemeChoice =>
    value === "light" || value === "dark" ? value : "system";

  const get = (): ThemeChoice => {
    if (held) return held;
    try {
      return parse(w.localStorage.getItem(key));
    } catch {
      return "system";
    }
  };

  const apply = () => {
    const choice = get();
    const root = w.document.documentElement;
    if (choice === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", choice);

    // The server reads the cookie where a page cannot run this script before it is painted.
    const value =
      choice === "system"
        ? "=; Path=/; SameSite=Lax; Max-Age=0"
        : "=" + choice + "; Path=/; SameSite=Lax; Max-Age=31536000";
    try {
      w.document.cookie = key + value;
    } catch {
      // Cookies are blocked: only the first paint of such a page misses the choice.
    }

    if (!meta) {
      meta = w.document.createElement("meta");
      meta.name = "theme-color";
    }
    if (!meta.isConnected) w.document.head.appendChild(meta);
    const effective =
      choice === "system" ? (dark.matches ? "dark" : "light") : choice;
    meta.content = colors[effective];
  };

  const set = (choice: ThemeChoice) => {
    const next = parse(choice);
    try {
      if (next === "system") w.localStorage.removeItem(key);
      else w.localStorage.setItem(key, next);
      held = undefined;
    } catch {
      held = next;
    }
    apply();
  };

  dark.addEventListener("change", apply);
  apply();
  return (w.__kashTheme = { get, set, apply });
}

/** Inline script for `<head>`: applies the choice before the first frame is painted. */
export const THEME_SCRIPT = `(${installTheme.toString()})(window,${JSON.stringify(THEME_KEY)},${JSON.stringify(PAGE_BACKGROUND)})`;

/**
 * The page's controller, in the browser only. Installs it where the boot script never ran: a
 * page React builds entirely in the browser, such as a budget that is not found.
 */
export const themeController = (): ThemeController =>
  window.__kashTheme ?? installTheme(window, THEME_KEY, PAGE_BACKGROUND);
