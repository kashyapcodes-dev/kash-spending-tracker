import {
  expect,
  test,
  type Browser,
  type Page,
  type Response,
} from "@playwright/test";
import { PASSWORD, signUp, waitForOfflineCache } from "./helpers";
import { PORT } from "./env";

const BACKGROUND = {
  light: "rgb(255, 255, 255)",
  dark: "rgb(17, 17, 17)",
} as const;
const BAR = { light: "#ffffff", dark: "#111111" } as const;
const SCHEMES = ["light", "dark"] as const;

const control = (page: Page) => page.getByLabel("Theme", { exact: true });
const html = (page: Page) => page.locator("html");

async function expectTheme(page: Page, theme: "light" | "dark") {
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    BACKGROUND[theme],
  );
  await expect(page.locator('meta[name="theme-color"]')).toHaveCount(1);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    BAR[theme],
  );
}

/** Hold back every app script, so only what is in the HTML and CSS takes effect. */
const blockScripts = (page: Page) =>
  page.route("**/_next/static/**/*.js", route => route.abort());

async function otherBudget(browser: Browser) {
  const context = await browser.newContext({
    baseURL: `http://localhost:${PORT}`,
  });
  const { budgetId } = await signUp(await context.newPage(), "other");
  await context.close();
  return budgetId;
}

test.describe("with app scripts blocked", () => {
  for (const scheme of SCHEMES) {
    test(`AC-1: a ${scheme} system is ${scheme} on every kind of page`, async ({
      page,
      browser,
    }) => {
      const theirs = await otherBudget(browser);
      const { budgetId } = await signUp(page, "first-frame");
      await page.emulateMedia({ colorScheme: scheme });
      await blockScripts(page);

      for (const path of [
        "/sign-in",
        "/invite/no-such-token",
        "/nope",
        `/b/${budgetId}/dashboard`,
      ]) {
        await page.goto(path);
        await expectTheme(page, scheme);
      }

      const response = await page.goto(`/b/${theirs}/dashboard`);
      expect(response?.status()).toBe(404);
      await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute(
        "content",
        "light dark",
      );
    });
  }

  test("AC-4: a manual choice holds from the first painted frame", async ({
    page,
    browser,
  }) => {
    const theirs = await otherBudget(browser);
    const { budgetId } = await signUp(page, "first-choice");
    await page.emulateMedia({ colorScheme: "light" });
    await control(page).selectOption("dark");
    await blockScripts(page);

    for (const path of [`/b/${budgetId}/dashboard`, "/sign-in", "/nope"]) {
      await page.goto(path);
      await expect(html(page)).toHaveAttribute("data-theme", "dark");
      await expectTheme(page, "dark");
    }

    const response = await page.goto(`/b/${theirs}/dashboard`);
    expect(response?.status()).toBe(404);
    await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute(
      "content",
      "dark",
    );
  });
});

for (const [width, height] of [
  [360, 740],
  [1000, 720],
] as const) {
  test(`AC-2: the footer control works by keyboard and is not covered at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: "light" });
    await signUp(page, "keyboard");
    await expect(page.getByRole("button", { name: "Ask Kash" })).toBeVisible();
    await expect(control(page)).toHaveValue("system");
    await expect(control(page).locator("option")).toHaveText([
      "System",
      "Light",
      "Dark",
    ]);

    await page.getByRole("link", { name: /Source code/ }).focus();
    await page.keyboard.press("Tab");
    await expect(control(page)).toBeFocused();
    await page.keyboard.press("d");
    await expect(control(page)).toHaveValue("dark");
    await expectTheme(page, "dark");

    await page.evaluate(() =>
      window.scrollTo(0, document.documentElement.scrollHeight),
    );
    const covered = await control(page).evaluate(el => {
      const box = el.getBoundingClientRect();
      return [box.left + 2, box.left + box.width / 2, box.right - 2].some(
        x => document.elementFromPoint(x, box.top + box.height / 2) !== el,
      );
    });
    expect(covered).toBe(false);
  });
}

test("AC-3, AC-10: System follows the system setting without a reload", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/sign-in");
  await expectTheme(page, "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expectTheme(page, "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expectTheme(page, "light");
});

test("AC-4: a choice survives reload, navigation, sign-out, sign-in and offline", async ({
  page,
  context,
  browser,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  const { email, budgetId } = await signUp(page, "choice");
  await control(page).selectOption("dark");
  await expectTheme(page, "dark");

  await page.reload();
  await expect(control(page)).toHaveValue("dark");
  await expectTheme(page, "dark");
  await page
    .getByRole("navigation")
    .getByRole("link", { name: "Categories" })
    .click();
  await expect(page).toHaveURL(/\/categories$/);
  await expectTheme(page, "dark");

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(/\/sign-in/);
  await expect(control(page)).toHaveValue("dark");
  await expectTheme(page, "dark");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/dashboard/);
  await expectTheme(page, "dark");

  // Another browser is unaffected.
  const second = await browser.newContext({
    baseURL: `http://localhost:${PORT}`,
    colorScheme: "light",
  });
  const elsewhere = await second.newPage();
  await elsewhere.goto("/sign-in");
  await expect(control(elsewhere)).toHaveValue("system");
  await expectTheme(elsewhere, "light");
  await second.close();

  const expenses = `/b/${budgetId}/expenses`;
  await page.goto(expenses);
  await waitForOfflineCache(page, [expenses]);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText(/Offline\. Showing saved data/)).toBeVisible();
  await expectTheme(page, "dark");
  // A saved page follows the choice as it is now, not as it was when saved.
  await control(page).selectOption("light");
  await page.reload();
  await expect(control(page)).toHaveValue("light");
  await expectTheme(page, "light");
  await context.setOffline(false);

  await control(page).selectOption("system");
  await page.emulateMedia({ colorScheme: "dark" });
  await expectTheme(page, "dark");
  await expect(html(page)).not.toHaveAttribute("data-theme");
});

test("AC-4: a manual choice is restored on a budget's not-found page", async ({
  page,
  browser,
}) => {
  const theirs = await otherBudget(browser);
  await page.emulateMedia({ colorScheme: "light" });
  await signUp(page, "not-found");
  await control(page).selectOption("dark");

  await page.goto(`/b/${theirs}/dashboard`);
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  await expect(control(page)).toHaveValue("dark");
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  await expectTheme(page, "dark");
});

/** The response's CSP nonce, and the nonce on the boot script in its HTML. */
async function nonces(response: Response) {
  const policy = response.headers()["content-security-policy"] ?? "";
  const scripts = (await response.text()).matchAll(
    /<script nonce="([^"]*)"[^>]*>([^<]*)/g,
  );
  const boot = [...scripts].find(([, , body]) => body?.includes("__kashTheme"));
  return { policy: /'nonce-([^']+)'/.exec(policy)?.[1], script: boot?.[1] };
}

test("AC-8: no policy violations in any state, and the script carries the nonce", async ({
  page,
  browser,
}) => {
  const theirs = await otherBudget(browser);
  const violations: string[] = [];
  await page.exposeFunction("violation", (v: string) => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", e => {
      const report = window as unknown as { violation: (v: string) => void };
      report.violation(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  page.on("console", message => {
    if (message.text().includes("Content Security Policy"))
      violations.push(message.text());
  });
  const { budgetId } = await signUp(page, "csp");

  for (const path of [`/b/${budgetId}/dashboard`, `/b/${theirs}/dashboard`]) {
    await page.goto(path);
    for (const choice of ["light", "dark", "system"]) {
      await control(page).selectOption(choice);
      await expect(control(page)).toHaveValue(choice);
    }
    await page.waitForLoadState("networkidle");
  }
  const response = await page.goto("/sign-in");
  const { policy, script } = await nonces(response!);
  expect(policy).toBeTruthy();
  expect(script).toBe(policy);
  expect(violations).toEqual([]);
});

test("AC-9: blocked storage follows the system and the control still works", async ({
  page,
}) => {
  const errors: Error[] = [];
  page.on("pageerror", e => errors.push(e));
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/sign-in");
  await expect(control(page)).toHaveValue("system");
  await expectTheme(page, "dark");
  await control(page).selectOption("light");
  await expect(control(page)).toHaveValue("light");
  await expectTheme(page, "light");
  expect(errors).toEqual([]);
});

test("AC-9: an unrecognised stored value follows the system", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("kash-theme", "purple"));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/sign-in");
  await expect(control(page)).toHaveValue("system");
  await expectTheme(page, "dark");
});

test("AC-9: a refused service worker registration raises no error", async ({
  page,
}) => {
  const errors: Error[] = [];
  page.on("pageerror", e => errors.push(e));
  // What Chromium does when all site data is blocked.
  await page.addInitScript(() => {
    ServiceWorkerContainer.prototype.register = () => {
      document.documentElement.dataset.registerRefused = "true";
      return Promise.reject(
        new DOMException("denied permission", "NotSupportedError"),
      );
    };
  });
  await page.goto("/sign-in");
  await expect(html(page)).toHaveAttribute("data-register-refused", "true");
  await page.waitForLoadState("networkidle");
  expect(errors).toEqual([]);
});
