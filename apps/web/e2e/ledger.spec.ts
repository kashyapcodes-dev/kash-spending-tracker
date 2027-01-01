import { expect, test, type Page } from "@playwright/test";
import { addCategory, addRow, signUp } from "./helpers";

async function addIncome(
  page: Page,
  budgetId: string,
  name: string,
  amount: string,
) {
  await page.goto(`/b/${budgetId}/incomes`);
  await addRow(page, 1, { name, amount });
  await page.getByRole("button", { name: "Save incomes" }).click();
  await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();
}

async function addExpense(
  page: Page,
  budgetId: string,
  name: string,
  amount: string,
  category?: string,
) {
  await page.goto(`/b/${budgetId}/expenses`);
  await addRow(page, 1, { name, amount, ...(category ? { category } : {}) });
  await page.getByRole("button", { name: "Save expenses" }).click();
  await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();
}

test("M10-E-1 create a second account, transfer between accounts: totals unchanged, balances moved", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "ledger");
  await addIncome(page, budgetId, "Pay", "1,000.00");
  await addExpense(page, budgetId, "Rent", "300.00");

  // One account: the selectors stay hidden.
  await page.goto(`/b/${budgetId}/expenses`);
  await expect(page.getByLabel("Account 1")).toHaveCount(0);

  await page.goto(`/b/${budgetId}/accounts`);
  await expect(page.getByTestId("balance-Main")).toHaveText("$700.00");
  const transfer = page.getByRole("form", {
    name: "Transfer between accounts",
  });
  await expect(transfer.getByText("Add a second account")).toBeVisible();

  const add = page.getByRole("form", { name: "Add account" });
  await add.getByLabel("New account name").fill("Savings");
  await add.getByLabel("New account kind").selectOption("savings");
  await add.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByTestId("balance-Savings")).toHaveText("$0.00");

  await transfer.getByLabel("From account").selectOption({ label: "Main" });
  await transfer.getByLabel("To account").selectOption({ label: "Savings" });
  await transfer.getByLabel("Transfer amount").fill("200.00");
  await transfer.getByLabel("Transfer name").fill("Put some away");
  await transfer.getByRole("button", { name: "Move money" }).click();
  await expect(
    page.getByText("Moved $200.00 from Main to Savings."),
  ).toBeVisible();
  await expect(page.getByTestId("balance-Main")).toHaveText("$500.00");
  await expect(page.getByTestId("balance-Savings")).toHaveText("$200.00");
  await expect(page.getByTestId("accounts-total")).toHaveText("$700.00");
  await expect(page.getByTestId("transfer-row")).toContainText(
    "Main → Savings",
  );

  // The moment the transfer stops inflating the totals: income and expenses are unchanged.
  await page.goto(`/b/${budgetId}/dashboard`);
  await expect(page.getByTestId("stat-income")).toHaveText("$1,000.00");
  await expect(page.getByTestId("stat-expenses")).toHaveText("$300.00");
  await expect(page.getByTestId("stat-net")).toHaveText("$700.00");
  await expect(page.getByTestId("stat-result")).toHaveText("Surplus");

  // With two accounts, rows can choose one.
  await page.goto(`/b/${budgetId}/expenses`);
  await expect(page.getByLabel("Account 1")).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Account" }),
  ).toBeVisible();

  await page.goto(`/b/${budgetId}/ledger`);
  await expect(page.getByTestId("ledger-in-total")).toHaveText("$1,000.00");
  await expect(page.getByTestId("ledger-out-total")).toHaveText("$300.00");
  await expect(page.getByTestId("ledger-transfers")).toContainText(
    "1 transfer",
  );
  await expect(page.getByTestId("ledger-end-Main")).toHaveText("$500.00");
  await expect(page.getByTestId("ledger-end-Savings")).toHaveText("$200.00");
  await expect(page.getByTestId("ledger-end-total")).toHaveText("$700.00");
});

test("M10-E-2 the ledger shows Surplus, then Deficit after a larger expense", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "deficit");
  await addCategory(page, budgetId, "Car");
  // An income category, chosen on an income row.
  await page.goto(`/b/${budgetId}/categories`);
  await page.getByLabel("New category name").fill("Salary");
  await page.getByLabel("New category kind").selectOption("income");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByTestId("kind-Salary")).toHaveText("Money in");
  await expect(page.getByTestId("kind-Car")).toHaveText("Money out");

  await page.goto(`/b/${budgetId}/incomes`);
  // Only income categories are offered on an income row.
  await expect(
    page.getByLabel("Category 1").locator("option", { hasText: "Car" }),
  ).toHaveCount(0);
  await addRow(page, 1, { name: "Pay", amount: "500.00", category: "Salary" });
  await page.getByRole("button", { name: "Save incomes" }).click();
  await expect(
    page.getByRole("cell", { name: "Pay", exact: true }),
  ).toBeVisible();

  await page.goto(`/b/${budgetId}/ledger`);
  await expect(page.getByTestId("ledger-result")).toContainText("Surplus");
  await expect(page.getByTestId("ledger-net")).toHaveText("$500.00");
  await expect(page.getByTestId("ledger-in")).toContainText("Salary");

  await addExpense(page, budgetId, "New tyres", "650.00", "Car");
  await page.goto(`/b/${budgetId}/ledger`);
  await expect(page.getByTestId("ledger-result")).toContainText("Deficit");
  await expect(page.getByTestId("ledger-net")).toHaveText("$150.00");
  await expect(page.getByTestId("ledger-out")).toContainText("Car");

  await page.goto(`/b/${budgetId}/dashboard`);
  await expect(page.getByTestId("stat-net")).toHaveText("-$150.00");
  await expect(page.getByTestId("stat-result")).toHaveText("Deficit");
});
