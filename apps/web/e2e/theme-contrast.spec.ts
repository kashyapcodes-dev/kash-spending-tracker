import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signUp } from "./helpers";

/**
 * axe `color-contrast` over every screen, dialog, panel, banner and widget state, in both themes.
 * axe does not judge chart marks, SVG text, focus rings or input borders: theme-css.test.ts holds
 * those token pairs to their ratios. axe does not judge placeholders either, so they must take the
 * muted text token, which is held the same way.
 */
const SCHEMES = ["light", "dark"] as const;

/** Soft, so one run reports every failing screen. */
async function scan(page: Page, screen: string) {
  const { violations } = await new AxeBuilder({ page })
    .withRules("color-contrast")
    .analyze();
  expect
    .soft(
      violations.flatMap(v =>
        v.nodes.map(n => `${n.target.join(" ")}: ${n.any[0]?.message}`),
      ),
      screen,
    )
    .toEqual([]);
  expect.soft(await offTokenPlaceholders(page), screen).toEqual([]);
}

/** Enabled controls whose placeholder does not take the muted text color. */
function offTokenPlaceholders(page: Page) {
  return page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("span"));
    probe.style.color = "var(--muted-foreground)";
    const token = getComputedStyle(probe).color;
    probe.remove();
    return [...document.querySelectorAll("[placeholder]:not(:disabled)")]
      .map(el => ({
        placeholder: el.getAttribute("placeholder"),
        color: getComputedStyle(el, "::placeholder").color,
      }))
      .filter(p => p.color !== token);
  });
}

/** Load a screen, wait for its data to arrive, then scan it. */
async function visit(page: Page, path: string, screen = path) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  await scan(page, screen);
}

const today = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const lastMonth = () => {
  const d = new Date();
  d.setDate(0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-15`;
};

async function send<T>(
  page: Page,
  method: "post" | "put" | "patch",
  path: string,
  data: unknown,
): Promise<T> {
  const res = await page.request[method](`/api/v1${path}`, {
    headers: { "sec-fetch-site": "same-origin" },
    data,
  });
  expect(res.ok(), `${method} ${path}: ${res.status()}`).toBe(true);
  return (await res.json()) as T;
}

/** Categories over and under target, and rows in this month and the last. */
async function seed(page: Page, budgetId: string) {
  const budget = `/budgets/${budgetId}`;
  const category = async (name: string, kind: "expense" | "income") =>
    (
      await send<{ id: string }>(page, "post", `${budget}/categories`, {
        name,
        kind,
      })
    ).id;
  const groceries = await category("Groceries", "expense");
  const dining = await category("Dining", "expense");
  await category("Coffee", "expense");
  const salary = await category("Salary", "income");
  for (const [id, amountCents] of [
    [groceries, 1_000],
    [dining, 10_000],
  ] as const)
    await send(page, "put", `${budget}/category-targets/${id}`, {
      amountCents,
    });

  const row = (
    type: "expense" | "income",
    name: string,
    amountCents: number,
    categoryId: string | null,
    date = today(),
  ) => ({ type, name, amountCents, categoryId, date });
  await send(page, "post", `${budget}/transactions`, {
    items: [
      row("expense", "Market", 3_000, groceries),
      row("expense", "Pizza", 500, dining),
      row("expense", "Blue Bottle", 450, null),
      row("expense", "Rent", 90_000, null),
      row("expense", "Old market", 2_000, groceries, lastMonth()),
      row("expense", "Old pizza", 1_500, dining, lastMonth()),
      row("income", "Pay", 5_000, salary),
    ],
  });
  // An overspent fund, for the fund panel and the link form.
  const { id: accountId } = await send<{ id: string }>(
    page,
    "post",
    `${budget}/accounts`,
    {
      name: "Eating out savings",
      kind: "savings",
      openingBalanceCents: 0,
      openingDate: lastMonth(),
    },
  );
  await send(page, "patch", `${budget}/categories/${dining}`, {
    fund: { accountId },
  });
  // A refund, for its label on Expenses.
  await send(page, "post", `${budget}/transactions`, {
    items: [{ ...row("expense", "Returned", 100, dining), type: "refund" }],
  });
}

const query = (groupBy: string, measure: string, extra: object = {}) => ({
  version: 1,
  source: "transactions",
  filters: { type: "expense" },
  groupBy,
  measure,
  ...extra,
});
const compared = query("category", "sum", { compare: "previous_period" });

/** One widget of every type, plus a surplus, a deficit and an empty one. */
const WIDGETS = [
  ["stat", "Surplus", query("none", "net", { filters: { type: "income" } })],
  ["stat", "Deficit", query("none", "net", { filters: {} })],
  [
    "stat",
    "Compared",
    query("none", "sum", { compare: "previous_period" }),
    { showCompare: true, showPerDay: true },
  ],
  ["pie", "Pie", query("category", "sum"), { showLegend: true }],
  ["bar", "Bar", compared, { showCompare: true, showLegend: true }],
  [
    "line",
    "Line",
    query("day", "sum", { compare: "previous_period" }),
    { showCompare: true },
  ],
  ["table", "Rows", query("none", "rows")],
  ["table", "Grouped", query("category", "sum")],
  [
    "budget-vs-actual",
    "Budget",
    { version: 1, source: "category_targets", filters: {} },
  ],
  [
    "bar",
    "Empty",
    query("category", "sum", { filters: { nameContains: "no such row" } }),
  ],
] as const;

async function addDashboard(page: Page, budgetId: string) {
  const path = `/budgets/${budgetId}/dashboards`;
  const widgets = WIDGETS.map(([type, title, q, display], i) => ({
    id: crypto.randomUUID(),
    layout: { x: (i % 2) * 6, y: Math.floor(i / 2) * 5, w: 6, h: 5 },
    spec: { version: 1, type, title, query: q, display: display ?? {} },
  }));
  // Listing first creates the classic template, so the new board can take over as default.
  await page.request.get(`/api/v1${path}`);
  const board = await send<{ id: string; updatedAt: string; doc: unknown }>(
    page,
    "post",
    path,
    {
      name: "All widgets",
      doc: {
        version: 1,
        dateRange: { preset: "this_month" },
        widgets,
      },
    },
  );
  await send(page, "put", `${path}/${board.id}`, {
    name: "All widgets",
    doc: board.doc,
    isDefault: true,
    updatedAt: board.updatedAt,
  });
}

const widget = (page: Page, title: string) =>
  page.getByTestId(`widget-${title}`);

/** Point at a chart mark so its tooltip (and hover cursor) are on screen for the scan. */
async function scanTooltip(page: Page, title: string, mark: string) {
  const box = widget(page, title);
  await box.scrollIntoViewIfNeeded();
  await box.locator(mark).first().hover({ force: true });
  await expect(box.locator(".recharts-default-tooltip")).toBeVisible();
  await scan(page, `tooltip of ${title}`);
  await page.mouse.move(0, 0);
}

async function askKash(page: Page, text: string) {
  await page.getByLabel("Message").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

for (const scheme of SCHEMES) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme, viewport: { width: 1280, height: 900 } });

    test(`AC-7: signed-out pages, not-found and the offline page (${scheme})`, async ({
      page,
      context,
    }) => {
      for (const path of [
        "/sign-in",
        "/sign-up",
        "/forgot-password",
        "/reset-password",
        "/reset-password?token=no-such-token",
        "/verify-email",
        "/invite/no-such-token",
        "/nope",
      ])
        await visit(page, path);

      await page.goto("/sign-in");
      await page.getByLabel("Email").fill("nobody@example.test");
      await page.getByLabel("Password").fill("not the password");
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
      await scan(page, "sign-in error");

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
      await scan(page, "offline page");
    });

    test(`AC-5, AC-7: signed-in screens, dialogs, panels and banners (${scheme})`, async ({
      page,
      context,
      browser,
    }) => {
      test.setTimeout(180_000);
      const { budgetId } = await signUp(page, `contrast-${scheme}`);
      const at = (section: string) => `/b/${budgetId}/${section}`;
      await seed(page, budgetId);

      for (const section of [
        "ledger",
        "expenses",
        "incomes",
        "accounts",
        "categories",
        "import",
        "review",
        "proposals",
        "compare",
        "settings",
      ])
        await visit(page, at(section), section);
      await page.goto(at("categories"));
      await expect(page.getByTestId("fund-Dining")).toContainText("Overspent");

      // The invalid-range error banners.
      await page.goto(at("ledger"));
      await page.getByLabel("From").fill("2030-01-01");
      await expect(page.locator("body")).toContainText(
        "From must not be after To.",
      );
      await scan(page, "ledger error");
      await page.goto(at("compare"));
      await page.getByLabel("Period A from").fill("2030-01-01");
      await expect(
        page.getByText("Each period must start on or before it ends"),
      ).toBeVisible();
      await scan(page, "compare error");

      // Settings with a new token, an invite link, and the invite page it opens.
      await page.goto(at("settings"));
      await page.getByLabel("Token name").fill("desktop");
      await page.getByRole("button", { name: "Create token" }).click();
      await expect(page.getByTestId("new-token")).toBeVisible();
      await page.getByLabel("Email").fill(`guest-${scheme}@example.test`);
      await page.getByRole("button", { name: "Create invite" }).click();
      const link = page.getByLabel("Invite URL");
      await expect(link).toBeVisible();
      await scan(page, "settings with token and invite");
      const url = await link.inputValue();
      const guest = await browser.newContext({ colorScheme: scheme });
      await visit(await guest.newPage(), url, "invite");
      await guest.close();

      // Import mapping, then the review queue it fills.
      await page.goto(at("import"));
      await page.getByLabel("CSV file").setInputFiles({
        name: "bank.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          `Date,Description,Amount\n${today()},Market,30.00\n${today()},Bus,7.25\n`,
        ),
      });
      await expect(page.getByTestId("csv-preview")).toContainText("Market");
      await scan(page, "import mapping");
      await page.getByRole("button", { name: "Send to review" }).click();
      await expect(page.getByTestId("import-result")).toBeVisible();
      await scan(page, "import result");
      await page.goto(at("review"));
      await expect(page.getByTestId("staged-row").first()).toBeVisible();
      await scan(page, "review queue");

      // Quick add, opened by its key, with its validation error.
      await page.goto(at("expenses"));
      await page.waitForLoadState("networkidle");
      await page.keyboard.press("n");
      const sheet = page.getByRole("dialog", { name: "Quick add expense" });
      await expect(sheet).toBeVisible();
      await sheet.getByLabel("Amount").fill("0");
      await sheet.getByLabel("Name").fill("Nothing");
      await sheet.getByRole("button", { name: "Save", exact: true }).click();
      await expect(sheet.getByRole("alert")).toBeVisible();
      await scan(page, "quick add");

      // Chat: starters, a tool line, a proposal, a widget preview with its spec.
      await page.goto(at("dashboard"));
      await page.getByRole("button", { name: "Ask Kash" }).click();
      await scan(page, "chat starters");
      await askKash(page, "Please recategorise my coffee purchases");
      await expect(page.getByTestId("proposal-card")).toBeVisible();
      await page.getByTestId("tool-line").first().click();
      await scan(page, "chat proposal");
      await askKash(page, "Make me a chart of spending");
      await expect(page.getByTestId("widget-card")).toBeVisible();
      await page.getByRole("button", { name: "Show spec" }).click();
      await scan(page, "chat widget");
      await visit(page, at("proposals"), "proposals with one pending");
      await visit(page, at("dashboard"), "nav badges");

      // Offline banners, on the page already on screen.
      await page.goto(at("expenses"));
      await page.waitForLoadState("networkidle");
      await context.setOffline(true);
      await expect(
        page.getByText(/Offline\. Showing saved data/),
      ).toBeVisible();
      await scan(page, "offline banner");
      await context.setOffline(false);

      // Update banner: a newer service worker that is waiting to take over.
      const updating = await context.newPage();
      await updating.addInitScript(() => {
        const worker = { postMessage() {} };
        Object.defineProperties(navigator.serviceWorker, {
          controller: { get: () => worker },
          register: {
            value: async () => ({ waiting: worker, addEventListener() {} }),
          },
        });
      });
      await updating.goto("/sign-in");
      await expect(updating.getByText("Update available")).toBeVisible();
      await scan(updating, "update banner");

      // Phone width: the bottom navigation and the floating quick-add button.
      await page.setViewportSize({ width: 360, height: 740 });
      await visit(page, at("dashboard"), "phone dashboard");
      await expect(
        page.getByRole("navigation", { name: "Main" }),
      ).toBeVisible();

      // A budget that is not this user's.
      await visit(
        page,
        `/b/${crypto.randomUUID()}/dashboard`,
        "budget not found",
      );
    });

    test.describe("widgets", () => {
      // So that page.route sees every request.
      test.use({ serviceWorkers: "block" });

      test(`AC-7: an inactive account and a row pending at the bank (${scheme})`, async ({
        page,
      }) => {
        const { budgetId } = await signUp(page, `dimmed-${scheme}`);
        const accounts = `/budgets/${budgetId}/accounts`;
        const { id } = await send<{ id: string }>(page, "post", accounts, {
          name: "Old card",
          kind: "credit",
          openingBalanceCents: -2_500,
          openingDate: today(),
        });
        await send(page, "patch", `${accounts}/${id}`, { isActive: false });

        await page.goto(`/b/${budgetId}/accounts`);
        await expect(
          page.getByTestId("account-row").filter({ hasText: "inactive" }),
        ).toBeVisible();
        await scan(page, "inactive account");

        // The fake bank has no pending rows, so one staged row is reported as pending.
        await page.route(/\/staged-transactions(\?|$)/, async route => {
          const res = await route.fetch();
          const body = (await res.json()) as { items: object[] };
          Object.assign(body.items[0] ?? {}, { pendingAtBank: true });
          await route.fulfill({ response: res, json: body });
        });
        await page.goto(`/b/${budgetId}/import`);
        await page.waitForLoadState("networkidle");
        await page.getByLabel("CSV file").setInputFiles({
          name: "bank.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(
            `Date,Description,Amount\n${today()},Market,30.00\n`,
          ),
        });
        await expect(page.getByTestId("csv-preview")).toContainText("Market");
        await page.getByRole("button", { name: "Send to review" }).click();
        await expect(page.getByTestId("import-result")).toBeVisible();
        await page.goto(`/b/${budgetId}/review`);
        await expect(page.getByText(/Still pending at the bank/)).toBeVisible();
        await scan(page, "row pending at the bank");
      });

      test(`AC-6, AC-7: every widget type and state, and the editor (${scheme})`, async ({
        page,
      }) => {
        test.setTimeout(180_000);
        const { budgetId } = await signUp(page, `widgets-${scheme}`);
        await seed(page, budgetId);
        await addDashboard(page, budgetId);
        const dashboard = `/b/${budgetId}/dashboard`;

        // Loading: the queries never answer.
        const queries = "**/widgets/query";
        await page.route(queries, () => {});
        await page.goto(dashboard);
        await expect(
          widget(page, "Bar").getByRole("status", { name: "Loading" }),
        ).toBeVisible();
        await scan(page, "widgets loading");

        // Error: every query fails.
        await page.unroute(queries);
        await page.route(queries, route =>
          route.fulfill({
            json: {
              results: WIDGETS.map(() => ({
                error: { message: "This widget could not be loaded" },
              })),
            },
          }),
        );
        await page.goto(dashboard);
        await expect(widget(page, "Bar").getByRole("alert")).toBeVisible();
        await scan(page, "widgets error");
        await page.unroute(queries);

        // Chart view.
        await page.goto(dashboard);
        await expect(
          widget(page, "Empty").getByText("No data in this range"),
        ).toBeVisible();
        await expect(page.locator(".recharts-legend-wrapper")).toHaveCount(3);
        // A compared chart says which series is which.
        for (const title of ["Bar", "Line"])
          await expect(
            widget(page, title).locator(".recharts-legend-item-text"),
          ).toContainText(["Previous period", "This period"]);
        await page.waitForLoadState("networkidle");
        await scan(page, "widgets as charts");
        // axe cannot judge legend text beside its swatch; it takes the body text color.
        const body = await page
          .locator("body")
          .evaluate(el => getComputedStyle(el).color);
        for (const text of await page
          .locator(".recharts-legend-item-text")
          .all())
          await expect(text).toHaveCSS("color", body);
        await scanTooltip(page, "Pie", ".recharts-pie-sector");
        await scanTooltip(page, "Bar", ".recharts-bar-rectangle");
        await scanTooltip(page, "Line", ".recharts-cartesian-grid");

        // Table view.
        for (const title of ["Pie", "Bar", "Line"])
          await widget(page, title)
            .getByRole("button", { name: "View as table" })
            .click();
        await scan(page, "widgets as tables");

        // Editing: the editor's form, invalid states and JSON tab.
        await page.getByRole("button", { name: "Edit dashboard" }).click();
        await scan(page, "dashboard editing");
        await page.getByRole("button", { name: "Edit Bar" }).click();
        const dialog = page.getByRole("dialog", { name: "Edit widget" });
        await expect(
          dialog.getByLabel("Preview").locator(".recharts-surface").first(),
        ).toBeVisible();
        await scan(page, "widget editor");
        await dialog.getByLabel("Title").fill("");
        await expect(dialog.getByRole("alert")).toBeVisible();
        await scan(page, "widget editor, invalid spec");
        await dialog.getByRole("button", { name: "Advanced" }).click();
        await dialog.getByLabel("Widget JSON").fill('{"type":"nope"}');
        await dialog
          .getByRole("button", { name: "Validate and apply" })
          .click();
        await expect(dialog.getByRole("alert").first()).toBeVisible();
        await scan(page, "widget editor, invalid JSON");
        await dialog.getByRole("button", { name: "Cancel" }).click();

        // The warning banner for a dashboard that changed elsewhere.
        await page.route("**/dashboards/*", route =>
          route.request().method() === "PUT"
            ? route.fulfill({
                status: 409,
                json: { error: { code: "conflict", message: "Changed" } },
              })
            : route.continue(),
        );
        await page.getByLabel("Date range").selectOption("custom");
        await expect(page.getByText(/changed elsewhere/)).toBeVisible();
        await scan(page, "dashboard conflict, custom range");
      });
    });
  });
}
