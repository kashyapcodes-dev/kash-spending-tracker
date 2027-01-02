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
