import { expect, test, type Page } from "@playwright/test";
import { signUp } from "./helpers";

const now = new Date();
const pad = (n: number) => String(n).padStart(2, "0");
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

async function send<T>(
  page: Page,
  method: "post" | "patch",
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

/** AC-3: $4,500 saved for Travel and $1,200 of it charged to the card. */
async function seed(page: Page, budgetId: string) {
  const budget = `/budgets/${budgetId}`;
  const account = async (name: string, kind: string) =>
    (
      await send<{ id: string }>(page, "post", `${budget}/accounts`, {
        name,
        kind,
        openingBalanceCents: 0,
        openingDate: today,
      })
    ).id;
  const checking = await account("Checking", "checking");
  const savings = await account("Travel savings", "savings");
  const card = await account("Card", "credit");
  const { id: travel } = await send<{ id: string }>(
    page,
    "post",
    `${budget}/categories`,
    { name: "Travel", kind: "expense" },
  );
  await send(page, "patch", `${budget}/categories/${travel}`, {
    fund: { accountId: savings },
  });
  await send(page, "post", `${budget}/transactions`, {
    items: [
      {
        type: "transfer",
        name: "Save",
        amountCents: 450_000,
        date: today,
        accountId: checking,
        toAccountId: savings,
      },
      {
        type: "expense",
        name: "Trip",
        amountCents: 120_000,
        date: today,
        accountId: card,
        categoryId: travel,
      },
    ],
  });
}

const figure = (page: Page, name: string) =>
  page.getByTestId("fund-Travel").getByTestId(`fund-${name}`);
const row = (page: Page, name: string) =>
  page.getByRole("row").filter({ hasText: name });

async function figures(
  page: Page,
  budgetId: string,
  expected: { spent: string; owed: string; left: string },
) {
  await page.goto(`/b/${budgetId}/categories`);
  for (const [name, value] of Object.entries(expected))
    await expect(figure(page, name)).toHaveText(value);
}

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

test("AC-11 enter a refund on Expenses and edit it without changing its type", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "refund");
  await seed(page, budgetId);
  await page.goto(`/b/${budgetId}/expenses`);
  await page.getByLabel("Name 1").fill("Flight refund");
  await page.getByLabel("Amount 1").fill("400.00");
  await page.getByLabel("Account 1").selectOption({ label: "Card" });
  await page.getByLabel("Row 1 is a refund").check();
  await page.getByRole("button", { name: "Save expenses" }).click();
  await expect(
    page.getByText("Row 1: a refund needs a category"),
  ).toBeVisible();
  await page.getByLabel("Category 1").selectOption({ label: "Travel" });
  await page.getByRole("button", { name: "Save expenses" }).click();

  const refund = row(page, "Flight refund");
  await expect(refund).toContainText("+$400.00");
  await expect(refund.getByText("Refund", { exact: true })).toBeVisible();
  await expect(row(page, "Trip")).not.toContainText("+");

  await page.getByRole("button", { name: "Edit Flight refund" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Flight refunded");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row(page, "Flight refunded")).toContainText("+$400.00");

  await figures(page, budgetId, {
    spent: "$800.00",
    owed: "$800.00",
    left: "$3,700.00",
  });

  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`/b/${budgetId}/expenses`);
  await expect(row(page, "Flight refunded")).toBeVisible();
  await fits(page);
});

test("AC-11 accept a money-in bank row as a refund", async ({ page }) => {
  const { budgetId } = await signUp(page, "refund-review");
  await seed(page, budgetId);
  await page.goto(`/b/${budgetId}/import`);
  await page.waitForLoadState("networkidle");
  await page.getByLabel("CSV file").setInputFiles({
    name: "card.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `Date,Description,Amount\n${today},Airline credit,400.00\n${today},Snack,-3.00\n`,
    ),
  });
  await expect(page.getByTestId("csv-preview")).toContainText("Airline credit");
  // This header matches a built-in preset that skips money in.
  await page.getByLabel("Amount sign").selectOption("negative_is_expense");
  await page.getByLabel("Import income too").check();
  await page.getByLabel("Into account").selectOption({
    label: "Card",
  });
  await page.getByRole("button", { name: "Send to review" }).click();
  await expect(page.getByTestId("import-result")).toBeVisible();

  await page.goto(`/b/${budgetId}/review`);
  const picker = page.getByLabel("Category for Airline credit");
  // Money out cannot be a refund.
  await expect(
    page.getByLabel("Category for Snack").locator("optgroup"),
  ).toHaveCount(0);
  await picker
    .locator('optgroup[label="Refund of"]')
    .waitFor({ state: "attached" });
  const value = await picker
    .locator('optgroup[label="Refund of"] option', { hasText: "Travel" })
    .getAttribute("value");
  await picker.selectOption(value);
  await page.getByLabel("Select Airline credit").check();
  await page.getByRole("button", { name: "Accept selected" }).click();
  await expect(page.getByText("Accepted 1 transaction(s).")).toBeVisible();

  await page.goto(`/b/${budgetId}/expenses`);
  await expect(row(page, "Airline credit")).toContainText("+$400.00");
  await figures(page, budgetId, {
    spent: "$800.00",
    owed: "$800.00",
    left: "$3,700.00",
  });
});
