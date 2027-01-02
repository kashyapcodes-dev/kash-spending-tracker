/**
 * Page background per theme, for places CSS variables cannot reach (browser bar, manifest,
 * offline page). Must match `--background` in `globals.css`. No DOM types: the service worker
 * can import it.
 */
export const PAGE_BACKGROUND = { light: "#ffffff", dark: "#111111" } as const;

/** Body text per theme. Must match `--foreground` in `globals.css`. */
export const PAGE_FOREGROUND = { light: "#0a0a0a", dark: "#fafafa" } as const;

/** Secondary text per theme. Must match `--muted-foreground` in `globals.css`. */
export const PAGE_MUTED_FOREGROUND = {
  light: "#707070",
  dark: "#a3a3a3",
} as const;
