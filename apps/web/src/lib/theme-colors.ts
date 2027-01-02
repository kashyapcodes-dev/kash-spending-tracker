/**
 * Page background per theme, for places CSS variables cannot reach (browser bar, manifest,
 * offline page). Must match `--background` in `globals.css`. No DOM types: the service worker
 * can import it.
 */
export const PAGE_BACKGROUND = { light: "#ffffff", dark: "#111111" } as const;
