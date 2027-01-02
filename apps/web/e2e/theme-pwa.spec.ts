import { expect, test, type Page } from "@playwright/test";
import { PAGE_BACKGROUND } from "../src/lib/theme-colors";

const DARK_BACKGROUND = "#111111";
const BACKGROUND = {
  light: "rgb(255, 255, 255)",
  dark: "rgb(17, 17, 17)",
} as const;

test("AC-11: the installed app's launch screen is dark", async ({
  request,
}) => {
  const manifest = (await (
    await request.get("/manifest.webmanifest")
  ).json()) as { theme_color: string; background_color: string };
  expect(manifest.background_color).toBe(DARK_BACKGROUND);
  expect(manifest.theme_color).toBe(DARK_BACKGROUND);
});

/** The `theme-color` values that apply to the current system setting. */
const barColors = (page: Page) =>
  page
    .locator('meta[name="theme-color"]')
    .evaluateAll(metas =>
      (metas as HTMLMetaElement[])
        .filter(m => matchMedia(m.media).matches)
        .map(m => m.content),
    );

/** WCAG 2 contrast ratio between an element's text and the page background. */
const textContrast = (page: Page, selector: string) =>
  page.locator(selector).evaluate(el => {
    const luminance = (color: string) => {
      const [r, g, b] = color
        .match(/\d+/g)!
        .slice(0, 3)
        .map(v => {
          const c = Number(v) / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const [hi, lo] = [
      luminance(getComputedStyle(el).color),
      luminance(getComputedStyle(document.body).backgroundColor),
    ].sort((a, b) => b - a);
    return (hi! + 0.05) / (lo! + 0.05);
  });

for (const scheme of ["light", "dark"] as const) {
  test(`AC-10, AC-12: a never-saved page opened offline follows a ${scheme} system`, async ({
    page,
    context,
  }) => {
    // The opposite manual choice: the offline page follows the system only.
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/sign-in");
    await page
      .getByLabel("Theme", { exact: true })
      .selectOption(scheme === "dark" ? "light" : "dark");
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);

    await context.setOffline(true);
    await page.goto("/never-saved");
    await expect(
      page.getByRole("heading", { name: "You are offline" }),
    ).toBeVisible();
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      BACKGROUND[scheme],
    );
    // The bar color must not fall back to the manifest's, which is always dark.
    expect(await barColors(page)).toEqual([PAGE_BACKGROUND[scheme]]);
    for (const selector of ["h1", "p >> nth=0", "a"])
      expect(await textContrast(page, selector)).toBeGreaterThanOrEqual(4.5);
    await expect(page.locator("script")).toHaveCount(0);
  });
}
