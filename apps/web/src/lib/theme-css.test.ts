import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PAGE_BACKGROUND,
  PAGE_FOREGROUND,
  PAGE_MUTED_FOREGROUND,
} from "./theme-colors";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const css = readFileSync(join(ROOT, "apps/web/src/app/globals.css"), "utf8");

/** The declarations of the rule that starts with exactly this selector. */
function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, `missing rule ${selector}`).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  return Object.fromEntries(
    [...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1]!, m[2]!]),
  );
}

const light = block("\n:root");
const darkBySystem = block(':root:not([data-theme="light"])');
const darkByChoice = block(':root[data-theme="dark"]');
const themes = { light, dark: darkByChoice };

/** WCAG 2 relative luminance of a #rrggbb color. */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function ratio(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const surfaces = ["background", "muted"];
const on = (fgs: string[], bgs: string[]) =>
  fgs.flatMap(fg => bgs.map(bg => [fg, bg] as const));

/** AA for normal text. */
const TEXT = [
  ...on(
    ["foreground", "muted-foreground", "danger", "success", "warning", "info"],
    surfaces,
  ),
  ...on(["primary-foreground"], ["primary"]),
  ...on(["danger", "foreground"], ["danger-soft"]),
  ...on(["warning", "foreground"], ["warning-soft"]),
];
/** Chart marks, focus rings and input boundaries. */
const MARKS = on(
  [
    ...Array.from({ length: 8 }, (_, i) => `chart-${i + 1}`),
    "ring",
    "input",
    "success",
    "danger",
  ],
  surfaces,
  // Focus rings also land on the update banner and the warning banner.
).concat(on(["ring"], ["primary", "warning-soft"]));

describe("theme tokens", () => {
  it("AC-5: native controls follow the theme", () => {
    expect(light["color-scheme"]).toBe("light");
    expect(darkByChoice["color-scheme"]).toBe("dark");
  });

  it("AC-3: the system and the chosen dark blocks are identical", () => {
    expect(darkBySystem).toEqual(darkByChoice);
    expect(css).toContain("@media (prefers-color-scheme: dark)");
  });

  it("AC-5: dark defines every light token, all in hex", () => {
    expect(Object.keys(darkByChoice).sort()).toEqual(Object.keys(light).sort());
    for (const tokens of Object.values(themes))
      for (const [name, value] of Object.entries(tokens))
        if (name.startsWith("--")) expect(value).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("AC-5: theme-colors.ts matches the CSS", () => {
    expect(PAGE_BACKGROUND).toEqual({
      light: light["--background"],
      dark: darkByChoice["--background"],
    });
    expect(PAGE_BACKGROUND.dark).toBe("#111111");
    expect(PAGE_FOREGROUND).toEqual({
      light: light["--foreground"],
      dark: darkByChoice["--foreground"],
    });
    expect(PAGE_MUTED_FOREGROUND).toEqual({
      light: light["--muted-foreground"],
      dark: darkByChoice["--muted-foreground"],
    });
  });

  describe.each(Object.entries(themes))("%s", (_, tokens) => {
    const check = (pairs: (readonly [string, string])[], min: number) => {
      const failures = pairs.flatMap(([fg, bg]) => {
        const r = ratio(tokens[`--${fg}`]!, tokens[`--${bg}`]!);
        return r >= min ? [] : [`${fg} on ${bg}: ${r.toFixed(2)}`];
      });
      expect(failures).toEqual([]);
    };
    it("AC-7: text is at least 4.5:1", () => check(TEXT, 4.5));
    it("AC-7: marks, rings and inputs are at least 3:1", () => check(MARKS, 3));
  });
});

const PALETTE =
  /\b(?:bg|text|border(?:-[trblxy])?|ring|fill|stroke|from|via|to|outline|divide|shadow|accent|caret|decoration)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+)(?:\/\d+)?/g;
const LITERAL =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b|\b(?:rgba?|hsla?|oklch|oklab)\(/g;
/** Places that cannot use CSS variables. */
const ALLOWED_FILES = [
  "apps/web/src/lib/theme-colors.ts",
  "apps/web/src/sw/sw.ts",
];

describe("colors in source", () => {
  it("AC-5: only tokens, apart from the allow-list", () => {
    const found = ["apps/web/src", "packages/ui/src"].flatMap(dir =>
      readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" })
        .filter(f => /\.(tsx?|css)$/.test(f) && !/\.test\.tsx?$/.test(f))
        .map(f => relative(ROOT, join(ROOT, dir, f)))
        .filter(f => !ALLOWED_FILES.includes(f))
        .flatMap(f => {
          let text = readFileSync(join(ROOT, f), "utf8");
          // Token declarations are where literals belong.
          if (f.endsWith(".css"))
            text = text.replace(/--[\w-]+:\s*#[0-9a-f]{6};/g, "");
          return [...text.matchAll(PALETTE), ...text.matchAll(LITERAL)]
            .map(m => m[0])
            .filter(m => m !== "bg-black/40") // dialog overlays
            .map(m => `${f}: ${m}`);
        }),
    );
    expect(found).toEqual([]);
  });
});
