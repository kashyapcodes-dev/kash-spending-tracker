import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { PASSWORD, addCategory, signUp } from "./helpers";

const year = new Date().getFullYear();

async function post<T>(page: Page, path: string, data: unknown): Promise<T> {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { "sec-fetch-site": "same-origin" },
    data,
  });
  expect(res.ok(), `post ${path}: ${res.status()}`).toBe(true);
  return (await res.json()) as T;
}

/** $4,500 moved into Travel savings last year and $5,000 of trips charged to the card this year. */
async function seed(page: Page, budgetId: string) {
  const budget = `/budgets/${budgetId}`;
  const account = async (name: string, kind: string) =>
    (
      await post<{ id: string }>(page, `${budget}/accounts`, {
        name,
        kind,
        openingBalanceCents: 0,
        openingDate: `${year - 1}-01-01`,
      })
    ).id;
  const checking = await account("Checking", "checking");
  const savings = await account("Travel savings", "savings");
  const card = await account("Card", "credit");
  const { id: travel } = await post<{ id: string }>(
    page,
    `${budget}/categories`,
    { name: "Travel", kind: "expense" },
  );
  const res = await page.request.put(
    `/api/v1${budget}/category-targets/${travel}`,
    {
      headers: { "sec-fetch-site": "same-origin" },
      data: { amountCents: 75_000 },
    },
  );
  expect(res.ok()).toBe(true);
  await post(page, `${budget}/transactions`, {
    items: [
      {
        type: "transfer",
        name: "Save",
        amountCents: 450_000,
        date: `${year - 1}-06-01`,
        accountId: checking,
        toAccountId: savings,
      },
      {
        type: "expense",
        name: "Trip",
        amountCents: 500_000,
        date: `${year}-01-01`,
        accountId: card,
        categoryId: travel,
      },
    ],
  });
}

const fund = (page: Page) => page.getByTestId("fund-Travel");
const figure = (page: Page, name: string) =>
  fund(page).getByTestId(`fund-${name}`);

/** No part of the page is wider than the screen. */
async function fits(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

test("AC-1, AC-10, AC-16 link a category to its fund and read its figures", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "funds");
  await seed(page, budgetId);
  await page.goto(`/b/${budgetId}/categories`);
  const panel = page.getByRole("region", { name: "Savings funds" });
  const link = page.getByRole("form", { name: "Travel fund account" });
  await expect(link).toBeVisible();
  await expect(panel).toHaveCount(0);

  // Only accounts that can pay for a category are offered; the start date follows the account.
  const select = link.getByLabel("Travel pays from");
  await expect(select.locator("option", { hasText: "Card" })).toHaveCount(0);
  await select.selectOption({ label: "Travel savings" });
  const start = link.getByLabel("Travel fund start date");
  await expect(start).toHaveValue(`${year - 1}-01-01`);
  await start.fill(`${year - 1}-02-01`);
  await link.getByRole("button", { name: "Link Travel fund" }).click();
  await expect(
    link.getByRole("button", { name: "Unlink Travel fund" }),
  ).toBeVisible();
  await page.reload();
  await expect(start).toHaveValue(`${year - 1}-02-01`);

  // This year, by default.
  await expect(figure(page, "planned")).toHaveText("$9,000.00");
  await expect(figure(page, "set-aside")).toHaveText("$0.00");
  await expect(figure(page, "spent")).toHaveText("$5,000.00");
  await expect(figure(page, "left")).toHaveText("-$500.00");
  await expect(figure(page, "owed")).toHaveText("$5,000.00");
  await expect(fund(page)).toContainText("Overspent");

  const period = panel.getByLabel("Fund period");
  await expect(period.locator("option")).toHaveText([
    String(year),
    String(year - 1),
    "All time",
  ]);
  await period.selectOption(String(year - 1));
  await expect(figure(page, "set-aside")).toHaveText("$4,500.00");
  await expect(figure(page, "left")).toHaveText("$4,500.00");
  await expect(fund(page)).not.toContainText("Overspent");
  await period.selectOption({ label: "All time" });
  await expect(figure(page, "spent")).toHaveText("$5,000.00");
  await expect(figure(page, "planned")).toHaveCount(0);

  // A refusal from the server is shown beside the category.
  await addCategory(page, budgetId, "Hotels");
  const second = page.getByRole("form", { name: "Hotels fund account" });
  await second
    .getByLabel("Hotels pays from")
    .selectOption({ label: "Travel savings" });
  await second.getByRole("button", { name: "Link Hotels fund" }).click();
  await expect(second.getByRole("alert")).toContainText(/already/i);

  await page.setViewportSize({ width: 360, height: 740 });
  await expect(link).toBeVisible();
  await fits(page);
  await page.goto(`/b/${budgetId}/dashboard`);
  await expect(figure(page, "left")).toHaveText("-$500.00");
  await fits(page);

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/b/${budgetId}/categories`);
  await link.getByRole("button", { name: "Unlink Travel fund" }).click();
  await expect(panel).toHaveCount(0);
});

test("AC-16 a viewer reads the fund link and cannot change it", async ({
  page,
  browser,
}) => {
  const { budgetId } = await signUp(page, "fund-owner");
  await seed(page, budgetId);
  await page.goto(`/b/${budgetId}/categories`);
  const link = page.getByRole("form", { name: "Travel fund account" });
  await link
    .getByLabel("Travel pays from")
    .selectOption({ label: "Travel savings" });
  await link.getByRole("button", { name: "Link Travel fund" }).click();
  await expect(fund(page)).toBeVisible();

  await page.goto(`/b/${budgetId}/settings`);
  const email = `fund-viewer-${randomUUID()}@example.test`;
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Invite role").selectOption("viewer");
  await page.getByRole("button", { name: "Create invite" }).click();
  const url = await page.getByLabel("Invite URL").inputValue();

  const context = await browser.newContext();
  const viewer = await context.newPage();
  await viewer.goto(url);
  await viewer.getByRole("link", { name: "Create an account" }).click();
  await viewer.getByLabel("Name").fill("viewer");
  await viewer.getByLabel("Email").fill(email);
  await viewer.getByLabel(/^Password/).fill(PASSWORD);
  await viewer.getByRole("button", { name: "Sign up" }).click();
  await viewer.getByRole("button", { name: "Accept invitation" }).click();
  await viewer.waitForURL(/\/b\/[0-9a-f-]+\/dashboard/);
  await expect(fund(viewer)).toBeVisible();

  await viewer.goto(`/b/${budgetId}/categories`);
  await expect(viewer.getByTestId("fund-link-Travel")).toContainText(
    `Travel savings, from ${year - 1}-01-01`,
  );
  await expect(
    viewer.getByRole("form", { name: "Travel fund account" }),
  ).toHaveCount(0);
  await context.close();
});

// The spec's "End-to-end verification". Rows are dated last year, so the whole year is in the past.
const past = year - 1;
const on = (day: string) => `${past}-${day}`;

/** Checking, Travel savings and a card, all empty, and Travel with a $750 monthly target. */
async function emptyFund(page: Page, budgetId: string) {
  const budget = `/budgets/${budgetId}`;
  const account = async (name: string, kind: string) =>
    (
      await post<{ id: string }>(page, `${budget}/accounts`, {
        name,
        kind,
        openingBalanceCents: 0,
        openingDate: on("01-01"),
      })
    ).id;
  const checking = await account("Checking", "checking");
  const savings = await account("Travel savings", "savings");
  const card = await account("Card", "credit");
  const { id: travel } = await post<{ id: string }>(
    page,
    `${budget}/categories`,
    { name: "Travel", kind: "expense" },
  );
  const res = await page.request.put(
    `/api/v1${budget}/category-targets/${travel}`,
    {
      headers: { "sec-fetch-site": "same-origin" },
      data: { amountCents: 75_000 },
    },
  );
  expect(res.ok()).toBe(true);
  return { checking, savings, card, travel };
}

async function linkFromJanuary(page: Page, budgetId: string) {
  await page.goto(`/b/${budgetId}/categories`);
  const link = page.getByRole("form", { name: "Travel fund account" });
  await link
    .getByLabel("Travel pays from")
    .selectOption({ label: "Travel savings" });
  await expect(link.getByLabel("Travel fund start date")).toHaveValue(
    on("01-01"),
  );
  await link.getByRole("button", { name: "Link Travel fund" }).click();
  await expect(fund(page)).toBeVisible();
}

const transfer = (
  date: string,
  amountCents: number,
  accountId: string,
  toAccountId: string,
) => ({
  type: "transfer",
  name: "Move",
  amountCents,
  date,
  accountId,
  toAccountId,
});

async function enter(page: Page, budgetId: string, items: unknown[]) {
  await post(page, `/budgets/${budgetId}/transactions`, { items });
}

type Ids = Awaited<ReturnType<typeof emptyFund>>;

/** AC-2: $750 from Checking to Travel savings on the 1st of January to June. */
const saveMonthly = (page: Page, budgetId: string, ids: Ids) =>
  enter(
    page,
    budgetId,
    ["01", "02", "03", "04", "05", "06"].map(m =>
      transfer(on(`${m}-01`), 75_000, ids.checking, ids.savings),
    ),
  );

/** AC-3: an $800 hotel and a $400 flight on the card on June 10. */
const takeTrip = (page: Page, budgetId: string, ids: Ids) =>
  enter(
    page,
    budgetId,
    [
      { name: "Hotel", amountCents: 80_000 },
      { name: "Flight", amountCents: 40_000 },
    ].map(row => ({
      ...row,
      type: "expense",
      date: on("06-10"),
      accountId: ids.card,
      categoryId: ids.travel,
    })),
  );

async function get<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`);
  expect(res.ok(), `get ${path}: ${res.status()}`).toBe(true);
  return (await res.json()) as T;
}

interface Figures {
  setAside: number;
  spent: number;
  owed: number;
  balance: number;
  available: number;
}

/** The fund for the year, as the reports API returns it and as the Categories page shows it. */
async function reads(
  page: Page,
  budgetId: string,
  cents: Figures,
  shown: { setAside: string; spent: string; owed: string; left: string },
) {
  const { funds } = await get<{ funds: Record<string, unknown>[] }>(
    page,
    `/budgets/${budgetId}/reports/funds?year=${past}`,
  );
  expect(funds).toHaveLength(1);
  expect(funds[0]).toMatchObject({
    plannedCents: 900_000,
    setAsideCents: cents.setAside,
    spentCents: cents.spent,
    owedBackCents: cents.owed,
    balanceCents: cents.balance,
    availableCents: cents.available,
  });
  await page.goto(`/b/${budgetId}/categories`);
  await page.getByLabel("Fund period").selectOption(String(past));
  await expect(figure(page, "planned")).toHaveText("$9,000.00");
  await expect(figure(page, "set-aside")).toHaveText(shown.setAside);
  await expect(figure(page, "spent")).toHaveText(shown.spent);
  await expect(figure(page, "owed")).toHaveText(shown.owed);
  await expect(figure(page, "left")).toHaveText(shown.left);
}

/** Spending and income of one month of the past year. */
async function month(page: Page, budgetId: string, m: string, last: number) {
  const { totals } = await get<{
    totals: { expenseCents: number; incomeCents: number };
  }>(
    page,
    `/budgets/${budgetId}/reports/summary?from=${on(`${m}-01`)}&to=${on(`${m}-${last}`)}`,
  );
  return {
    expenseCents: totals.expenseCents,
    incomeCents: totals.incomeCents,
  };
}
const june = (page: Page, budgetId: string) => month(page, budgetId, "06", 30);

test("AC-2 to AC-5, AC-12, AC-15 a year of a travel fund, step by step", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "fund-e2e");
  const ids = await emptyFund(page, budgetId);
  await linkFromJanuary(page, budgetId);

  // AC-2: $750 saved each month is not spending.
  await saveMonthly(page, budgetId, ids);
  await reads(
    page,
    budgetId,
    {
      setAside: 450_000,
      spent: 0,
      owed: 0,
      balance: 450_000,
      available: 450_000,
    },
    {
      setAside: "$4,500.00",
      spent: "$0.00",
      owed: "$0.00",
      left: "$4,500.00",
    },
  );
  for (const [m, lastDay] of [
    ["01", 31],
    ["02", 28],
    ["03", 31],
    ["04", 30],
    ["05", 31],
  ] as const)
    expect(await month(page, budgetId, m, lastDay)).toEqual({
      expenseCents: 0,
      incomeCents: 0,
    });

  // AC-3: the trip goes on the card.
  await takeTrip(page, budgetId, ids);
  await reads(
    page,
    budgetId,
    {
      setAside: 450_000,
      spent: 120_000,
      owed: 120_000,
      balance: 450_000,
      available: 330_000,
    },
    {
      setAside: "$4,500.00",
      spent: "$1,200.00",
      owed: "$1,200.00",
      left: "$3,300.00",
    },
  );
  expect(await june(page, budgetId)).toEqual({
    expenseCents: 120_000,
    incomeCents: 0,
  });

  // AC-4: checking is paid back from the fund.
  await enter(page, budgetId, [
    transfer(on("06-20"), 120_000, ids.savings, ids.checking),
  ]);
  const paidBack = {
    setAside: 450_000,
    spent: 120_000,
    owed: 0,
    balance: 330_000,
    available: 330_000,
  };
  const paidBackShown = {
    setAside: "$4,500.00",
    spent: "$1,200.00",
    owed: "$0.00",
    left: "$3,300.00",
  };
  await reads(page, budgetId, paidBack, paidBackShown);

  // AC-5: checking pays the card; nothing moves.
  await enter(page, budgetId, [
    transfer(on("06-25"), 120_000, ids.checking, ids.card),
  ]);
  await reads(page, budgetId, paidBack, paidBackShown);
  expect(await june(page, budgetId)).toEqual({
    expenseCents: 120_000,
    incomeCents: 0,
  });

  // AC-15: the chosen year and all time, on the dashboard too.
  await page.getByLabel("Fund period").selectOption({ label: "All time" });
  await expect(figure(page, "set-aside")).toHaveText("$4,500.00");
  await expect(figure(page, "spent")).toHaveText("$1,200.00");
  await expect(figure(page, "left")).toHaveText("$3,300.00");
  await page.goto(`/b/${budgetId}/dashboard`);
  await page.getByLabel("Fund period").selectOption(String(past));
  await expect(figure(page, "planned")).toHaveText("$9,000.00");
  await expect(figure(page, "left")).toHaveText("$3,300.00");

  // AC-12: $400 of the flight comes back to the card, recorded on Expenses.
  await page.goto(`/b/${budgetId}/expenses`);
  await page.getByLabel("Name 1").fill("Flight refund");
  await page.getByLabel("Amount 1").fill("400.00");
  await page.getByLabel("Date 1").fill(on("06-28"));
  await page.getByLabel("Account 1").selectOption({ label: "Card" });
  await page.getByLabel("Category 1").selectOption({ label: "Travel" });
  await page.getByLabel("Row 1 is a refund").check();
  await page.getByRole("button", { name: "Save expenses" }).click();
  await expect(page.getByLabel("Name 1")).toHaveValue("");
  await reads(
    page,
    budgetId,
    { ...paidBack, spent: 80_000 },
    { ...paidBackShown, spent: "$800.00" },
  );
  expect(await june(page, budgetId)).toEqual({
    expenseCents: 80_000,
    incomeCents: 0,
  });

  // It is available again once it is moved into the fund.
  await enter(page, budgetId, [
    transfer(on("06-29"), 40_000, ids.checking, ids.savings),
  ]);
  await reads(
    page,
    budgetId,
    {
      setAside: 490_000,
      spent: 80_000,
      owed: 0,
      balance: 370_000,
      available: 370_000,
    },
    {
      setAside: "$4,900.00",
      spent: "$800.00",
      owed: "$0.00",
      left: "$3,700.00",
    },
  );
});

/** Sends one bank statement to the review queue, money in included. */
async function stage(
  page: Page,
  budgetId: string,
  account: string,
  rows: string[],
) {
  await page.goto(`/b/${budgetId}/import`);
  await page.waitForLoadState("networkidle");
  await page.getByLabel("CSV file").setInputFiles({
    name: `${account}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(["Date,Description,Amount", ...rows, ""].join("\n")),
  });
  await expect(page.getByTestId("csv-preview")).toBeVisible();
  await page.getByLabel("Amount sign").selectOption("negative_is_expense");
  await page.getByLabel("Import income too").check();
  await page.getByLabel("Into account").selectOption({ label: account });
  await page.getByRole("button", { name: "Send to review" }).click();
  await expect(page.getByTestId("import-result")).toBeVisible();
}

// The same June moves arriving from the bank. A budget of its own: rows already entered by hand
// would only be flagged as duplicates.
test("AC-20 the June moves come from three statements as two transfers", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "fund-statements");
  const ids = await emptyFund(page, budgetId);
  await linkFromJanuary(page, budgetId);
  await saveMonthly(page, budgetId, ids);
  await takeTrip(page, budgetId, ids);

  await stage(page, budgetId, "Checking", [
    `${on("06-20")},From travel savings,1200.00`,
    `${on("06-25")},Card payment,-1200.00`,
  ]);
  await stage(page, budgetId, "Travel savings", [
    `${on("06-20")},To checking,-1200.00`,
  ]);
  await stage(page, budgetId, "Card", [
    `${on("06-25")},Payment received,1200.00`,
  ]);

  await page.goto(`/b/${budgetId}/review`);
  const staged = page.getByTestId("staged-row");
  await expect(staged).toHaveCount(4);
  for (const [name, note, left] of [
    ["To checking", "Looks like a transfer to Checking.", 2],
    ["Card payment", "Looks like a transfer to Card.", 0],
  ] as const) {
    const row = staged.filter({ hasText: name });
    await expect(row.getByTestId("transfer-note")).toContainText(note);
    await row.getByRole("button", { name: "Accept as transfer" }).click();
    await expect(staged).toHaveCount(left);
  }

  await reads(
    page,
    budgetId,
    {
      setAside: 450_000,
      spent: 120_000,
      owed: 0,
      balance: 330_000,
      available: 330_000,
    },
    {
      setAside: "$4,500.00",
      spent: "$1,200.00",
      owed: "$0.00",
      left: "$3,300.00",
    },
  );
  expect(await june(page, budgetId)).toEqual({
    expenseCents: 120_000,
    incomeCents: 0,
  });
});

test.describe("a slow answer", () => {
  // The service worker would answer in place of the delayed route.
  test.use({ serviceWorkers: "block" });

  test("AC-16 for the period left behind does not replace the chosen one", async ({
    page,
  }) => {
    const { budgetId } = await signUp(page, "fund-slow");
    await emptyFund(page, budgetId);
    await linkFromJanuary(page, budgetId);
    let release = () => {};
    const held = new Promise<void>(resolve => (release = resolve));
    await page.route(
      new RegExp(`/reports/funds\\?year=${past}$`),
      async route => {
        await held;
        await route.continue();
      },
    );
    await page.goto(`/b/${budgetId}/categories`);
    const period = page.getByLabel("Fund period");
    await period.selectOption(String(past));
    await period.selectOption({ label: "All time" });
    await expect(figure(page, "set-aside")).toHaveText("$0.00");

    const late = page.waitForResponse(r =>
      r.url().endsWith(`funds?year=${past}`),
    );
    release();
    await (await late).finished();
    // Give the page the chance to mishandle the late answer.
    await page.waitForTimeout(500);
    await expect(figure(page, "set-aside")).toHaveText("$0.00");
    await expect(page.getByText("Loading funds…")).toHaveCount(0);
  });
});
