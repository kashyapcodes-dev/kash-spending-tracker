import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { THEME_KEY, THEME_SCRIPT, type ThemeController } from "./theme";
import { PAGE_BACKGROUND } from "./theme-colors";

interface Options {
  stored?: string;
  dark?: boolean;
  /** Which storage operations throw, as when the browser blocks storage. */
  blocked?: "all" | "writes";
  cookieBlocked?: boolean;
}

/** A window with just what the boot script touches. */
function fakeWindow(options: Options = {}) {
  const items = new Map<string, string>();
  if (options.stored !== undefined) items.set(THEME_KEY, options.stored);
  const refuse = (write: boolean) => {
    if (options.blocked === "all" || (write && options.blocked === "writes"))
      throw new Error("blocked");
  };
  const cookies: string[] = [];
  const attributes = new Map<string, string>();
  const head: { name?: string; content?: string; isConnected?: boolean }[] = [];
  const listeners: (() => void)[] = [];
  const media = {
    matches: options.dark ?? false,
    addEventListener: (_: string, listener: () => void) =>
      listeners.push(listener),
  };
  const window = {
    __kashTheme: undefined as ThemeController | undefined,
    localStorage: {
      getItem: (k: string) => (refuse(false), items.get(k) ?? null),
      setItem: (k: string, v: string) => (refuse(true), items.set(k, v)),
      removeItem: (k: string) => (refuse(true), items.delete(k)),
    },
    matchMedia: () => media,
    document: {
      documentElement: {
        setAttribute: (k: string, v: string) => attributes.set(k, v),
        removeAttribute: (k: string) => attributes.delete(k),
      },
      head: {
        appendChild: (el: (typeof head)[number]) => {
          el.isConnected = true;
          head.push(el);
        },
      },
      createElement: () => ({}) as (typeof head)[number],
      set cookie(value: string) {
        if (options.cookieBlocked) throw new Error("blocked");
        cookies.push(value);
      },
    },
  };
  runInNewContext(THEME_SCRIPT, { window });
  return {
    theme: window.__kashTheme!,
    items,
    attribute: () => attributes.get("data-theme"),
    cookie: () => cookies.at(-1),
    barColors: () => head.map(m => m.content),
    head,
    setSystem(dark: boolean) {
      media.matches = dark;
      listeners.forEach(l => l());
    },
  };
}

const EXPIRED = `${THEME_KEY}=; Path=/; SameSite=Lax; Max-Age=0`;
const saved = (choice: string) =>
  `${THEME_KEY}=${choice}; Path=/; SameSite=Lax; Max-Age=31536000`;

describe("theme boot script", () => {
  it.each([
    [false, PAGE_BACKGROUND.light],
    [true, PAGE_BACKGROUND.dark],
  ])(
    "AC-1: with no choice (system dark: %s) leaves the theme to CSS",
    (dark, color) => {
      const page = fakeWindow({ dark });
      expect(page.theme.get()).toBe("system");
      expect(page.attribute()).toBeUndefined();
      expect(page.cookie()).toBe(EXPIRED);
      expect(page.barColors()).toEqual([color]);
    },
  );

  it("AC-4: applies a stored choice and renews its cookie on load", () => {
    const page = fakeWindow({ stored: "dark" });
    expect(page.theme.get()).toBe("dark");
    expect(page.attribute()).toBe("dark");
    expect(page.cookie()).toBe(saved("dark"));
    expect(page.barColors()).toEqual([PAGE_BACKGROUND.dark]);
  });

  it("AC-4: set stores the choice; picking System removes it", () => {
    const page = fakeWindow({ dark: true });
    page.theme.set("light");
    expect(page.items.get(THEME_KEY)).toBe("light");
    expect(page.attribute()).toBe("light");
    expect(page.cookie()).toBe(saved("light"));
    expect(page.barColors()).toEqual([PAGE_BACKGROUND.light]);

    page.theme.set("system");
    expect(page.items.has(THEME_KEY)).toBe(false);
    expect(page.attribute()).toBeUndefined();
    expect(page.cookie()).toBe(EXPIRED);
    expect(page.barColors()).toEqual([PAGE_BACKGROUND.dark]);
  });

  it("AC-3, AC-10: follows a system change, unless the user chose", () => {
    const page = fakeWindow();
    page.setSystem(true);
    expect(page.barColors()).toEqual([PAGE_BACKGROUND.dark]);
    page.theme.set("light");
    page.setSystem(false);
    page.setSystem(true);
    expect(page.barColors()).toEqual([PAGE_BACKGROUND.light]);
  });

  it("AC-10: puts the bar color tag back if the head was replaced", () => {
    const page = fakeWindow();
    const [meta] = page.head.splice(0);
    meta!.isConnected = false;
    page.theme.apply();
    expect(page.head).toEqual([meta]);
    expect(meta!.name).toBe("theme-color");
  });

  it("AC-9: an unrecognised stored value means System", () => {
    const page = fakeWindow({ stored: "purple" });
    expect(page.theme.get()).toBe("system");
    expect(page.attribute()).toBeUndefined();
  });

  it.each(["all", "writes"] as const)(
    "AC-9: storage refusing %s, the choice still changes the page",
    blocked => {
      const page = fakeWindow({ blocked });
      expect(page.theme.get()).toBe("system");
      page.theme.set("dark");
      expect(page.theme.get()).toBe("dark");
      expect(page.attribute()).toBe("dark");
      page.theme.set("system");
      expect(page.theme.get()).toBe("system");
      expect(page.attribute()).toBeUndefined();
    },
  );

  it("AC-9: blocked cookies do not break the control", () => {
    const page = fakeWindow({ cookieBlocked: true });
    page.theme.set("dark");
    expect(page.attribute()).toBe("dark");
  });
});
