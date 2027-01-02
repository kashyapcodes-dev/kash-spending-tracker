import { expect, test, type Page } from "@playwright/test";
import { CLOSED_PORT } from "./env";
import { addCategory, addRow, send, signUp } from "./helpers";

const lastMonth = (day: number) => {
  const d = new Date();
  const y = d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
  const m = d.getMonth() === 0 ? 12 : d.getMonth();
  return `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

async function addExpenses(
  page: Page,
  budgetId: string,
  rows: { name: string; amount: string; category?: string; date?: string }[],
) {
  // One row per save: the form starts with a single row.
  for (const r of rows) {
    await page.goto(`/b/${budgetId}/expenses`);
    await addRow(page, 1, r);
    if (r.date) await page.getByLabel("Date 1").fill(r.date);
    await page.getByRole("button", { name: "Save expenses" }).click();
    await expect(
      page.getByRole("cell", { name: r.name, exact: true }),
    ).toBeVisible();
  }
}

const ask = async (page: Page, text: string) => {
  await page.getByRole("button", { name: "Ask Kash" }).click();
  await page.getByLabel("Message").fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
};

test("M7-E-1 a question is answered from real data and the tool line is shown", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "m7e1");
  await addCategory(page, budgetId, "Groceries");
  await addExpenses(page, budgetId, [
    {
      name: "Trader Joes",
      amount: "12.50",
      category: "Groceries",
      date: lastMonth(15),
    },
  ]);
  await page.goto(`/b/${budgetId}/dashboard`);
  await ask(page, "How much did I spend on groceries last month?");
  await expect(page.getByTestId("chat-assistant").last()).toContainText(
    "$12.50",
  );
  await expect(page.getByTestId("tool-line").first()).toBeVisible();
  await expect(page.locator("aside[aria-label=Assistant]")).toContainText(
    "fake",
  );
});

async function coffeeSetup(page: Page, label: string) {
  const { budgetId } = await signUp(page, label);
  await addCategory(page, budgetId, "Coffee");
  await addExpenses(page, budgetId, [
    { name: "Blue Bottle 1", amount: "4.50" },
    { name: "Blue Bottle 2", amount: "5.00" },
    { name: "Blue Bottle 3", amount: "3.75" },
  ]);
  await page.goto(`/b/${budgetId}/dashboard`);
  await ask(page, "Please recategorise my coffee purchases");
  await expect(page.getByTestId("proposal-card")).toBeVisible();
  await expect(page.getByTestId("diff-row")).toHaveCount(3);
  return budgetId;
}

test("M7-E-2 a proposal shows before and after, approval applies it and links to the rows", async ({
  page,
}) => {
  const budgetId = await coffeeSetup(page, "m7e2");
  await expect(page.getByTestId("diff-row").first()).toContainText(
    "uncategorised → Coffee",
  );
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByTestId("proposal-status")).toHaveText("approved");
  await page.getByRole("link", { name: "View transactions" }).click();
  await expect(page).toHaveURL(new RegExp(`/b/${budgetId}/expenses`));
  await expect(
    page.getByRole("cell", { name: "Coffee", exact: true }),
  ).toHaveCount(3);
});

test("M7-E-3 rejecting a proposal changes nothing", async ({ page }) => {
  const budgetId = await coffeeSetup(page, "m7e3");
  await page.getByRole("button", { name: "Reject" }).click();
  await expect(page.getByTestId("proposal-status")).toHaveText("rejected");
  await page.goto(`/b/${budgetId}/expenses`);
  await expect(
    page.getByRole("cell", { name: "Coffee", exact: true }),
  ).toHaveCount(0);
});

test("M7-E-4 a requested chart appears as a preview and is on the dashboard after adding", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "m7e4");
  await page.goto(`/b/${budgetId}/dashboard`);
  await ask(page, "Make me a chart of spending");
  await expect(page.getByTestId("widget-card")).toBeVisible();
  await page.getByRole("button", { name: "Add to dashboard" }).click();
  await expect(page.getByRole("button", { name: "Added" })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("widget-Total spending")).toBeVisible();
});

test("M7-E-5 create an access token, see it once, revoke it", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "m7e5");
  await page.goto(`/b/${budgetId}/settings`);
  await page.getByLabel("Token name").fill("desktop");
  await page.getByRole("button", { name: "Create token" }).click();
  const shown = page.getByTestId("new-token").locator("code");
  await expect(shown).toHaveText(/^kash_/);
  const token = (await shown.textContent()) ?? "";
  await page.reload();
  await expect(page.getByTestId("new-token")).toHaveCount(0);
  await expect(page.getByTestId("token-row")).toContainText("desktop");
  await expect(page.locator("body")).not.toContainText(token);
  await page.getByRole("button", { name: "Revoke desktop" }).click();
  await expect(page.getByTestId("token-row")).toHaveCount(0);
});

test("M7-E-6 with AI not configured the chat entry point is absent", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "m7e6");
  await page.goto(`http://localhost:${CLOSED_PORT}/b/${budgetId}/dashboard`);
  await expect(
    page.getByRole("link", { name: "Dashboard" }).first(),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask Kash" })).toHaveCount(0);
  await page.goto(`/b/${budgetId}/dashboard`);
  await expect(page.getByRole("button", { name: "Ask Kash" })).toBeVisible();
});

test("M7-E-7 HTML and image links in a reply are shown as text and nothing is fetched", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "m7e7");
  const hits: string[] = [];
  page.on("request", r => {
    if (r.url().includes("127.0.0.1:9")) hits.push(r.url());
  });
  await page.goto(`/b/${budgetId}/dashboard`);
  await ask(page, "send me some html");
  const reply = page.getByTestId("chat-assistant").last();
  await expect(reply).toContainText("<script>alert(1)</script>");
  await expect(reply.locator("img, script")).toHaveCount(0);
  expect(hits).toEqual([]);
});

test("AC-11 the proposal card marks refunds on create, update and delete", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "ac11-proposal");
  const budget = `/budgets/${budgetId}`;
  const { id: categoryId } = await send<{ id: string }>(
    page,
    "post",
    `${budget}/categories`,
    { name: "Travel", kind: "expense" },
  );
  const row = (type: string, name: string) => ({
    type,
    name,
    amountCents: 40_000,
    date: lastMonth(15),
    categoryId,
  });
  const { items } = await send<{ items: { id: string }[] }>(
    page,
    "post",
    `${budget}/transactions`,
    { items: [row("refund", "Hotel back"), row("refund", "Train back")] },
  );
  await send(page, "post", `${budget}/proposals`, {
    summary: "Refunds beside a purchase",
    operations: [
      { op: "transaction.create", data: row("refund", "Flight back") },
      { op: "transaction.create", data: row("expense", "Flight") },
      {
        op: "transaction.update",
        id: items[0]?.id,
        data: { amountCents: 100 },
      },
      { op: "transaction.delete", id: items[1]?.id },
    ],
  });

  await page.goto(`/b/${budgetId}/proposals`);
  const diff = (name: string) =>
    page.getByTestId("diff-row").filter({ hasText: name });
  const label = (name: string) =>
    diff(name).getByText("Refund", { exact: true });
  for (const name of ["Flight back", "Hotel back", "Train back"])
    await expect(label(name)).toBeVisible();
  await expect(diff("Flight").filter({ hasNotText: "back" })).toBeVisible();
  await expect(page.getByText("Refund", { exact: true })).toHaveCount(3);
});
