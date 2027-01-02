import { expect, test, type Page } from "@playwright/test";
import { addRow, signUp } from "./helpers";
import { fixture } from "./manual-entry.fixture";

/** The table row whose name cell starts with `name` (imported rows add a badge after it). */
const row = (page: Page, name: string) =>
  page
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: new RegExp(`^${name}`) }) });

/** Date, name, category, account, amount and actions of one income or expense row. */
const expectEntry = (
  page: Page,
  e: { name: string; category: string; account: string; shown: string },
) =>
  expect(row(page, e.name).getByRole("cell")).toHaveText([
    /^\d{4}-\d{2}-\d{2}$/,
    new RegExp(`^${e.name}`),
    e.category,
    e.account,
    e.shown,
    /Delete/,
  ]);

/** Opens Accounts and checks the balances. */
async function expectBalances(
  page: Page,
  budgetId: string,
  expected: { main: string; savings: string; total?: string },
) {
  await page.goto(`/b/${budgetId}/accounts`);
  await expect(page.getByTestId("balance-Main")).toHaveText(expected.main);
  await expect(page.getByTestId("balance-Savings")).toHaveText(
    expected.savings,
  );
  if (expected.total)
    await expect(page.getByTestId("accounts-total")).toHaveText(expected.total);
}

test("manual entry on two accounts matches hand-computed totals", async ({
  page,
}) => {
  test.setTimeout(120_000);
  // The forms, the ledger range and "this month" all take the date from the browser.
  await page.clock.setFixedTime(new Date());
  const { budgetId } = await signUp(page, "manual");
  const { edits, deletes, balances, imported } = fixture;
  const pages = [
    { path: "incomes", entries: fixture.incomes },
    { path: "expenses", entries: fixture.expenses },
  ];
  let date = "";

  await test.step("AC-1 enter accounts, categories and nine entries", async () => {
    await page.goto(`/b/${budgetId}/accounts`);
    const add = page.getByRole("form", { name: "Add account" });
    await add.getByLabel("New account name").fill("Savings");
    await add.getByLabel("New account kind").selectOption("savings");
    await add.getByRole("button", { name: "Add account" }).click();
    await expect(page.getByTestId("balance-Savings")).toHaveText("$0.00");

    await page.goto(`/b/${budgetId}/categories`);
    for (const c of fixture.categories) {
      await page.getByLabel("New category name").fill(c.name);
      await page.getByLabel("New category kind").selectOption(c.kind);
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await expect(page.getByTestId(`kind-${c.name}`)).toBeVisible();
    }

    for (const { path, entries } of pages) {
      await page.goto(`/b/${budgetId}/${path}`);
      for (const [i, e] of entries.entries()) {
        if (i > 0) await page.getByRole("button", { name: "Add row" }).click();
        await addRow(page, i + 1, e);
        await page
          .getByLabel(`Account ${i + 1}`)
          .selectOption({ label: e.account });
      }
      date = await page.getByLabel("Date 1").inputValue();
      await page.getByRole("button", { name: `Save ${path}` }).click();
      for (const e of entries) await expectEntry(page, e);
    }

    await page.goto(`/b/${budgetId}/accounts`);
    const form = page.getByRole("form", { name: "Transfer between accounts" });
    for (const t of fixture.transfers) {
      await form.getByLabel("From account").selectOption({ label: "Main" });
      await form.getByLabel("To account").selectOption({ label: "Savings" });
      await form.getByLabel("Transfer amount").fill(t.amount);
      await form.getByLabel("Transfer name").fill(t.name);
      await form.getByRole("button", { name: "Move money" }).click();
      await expect(row(page, t.name).getByRole("cell")).toHaveText([
        date,
        t.name,
        "Main → Savings",
        t.shown,
        "Delete",
      ]);
    }
    await expectBalances(page, budgetId, balances.entered);
  });

  await test.step("AC-2 edit an income and an expense", async () => {
    for (const { path, entries } of pages) {
      const edit = path === "incomes" ? edits.sideGig : edits.market;
      const before = entries.find(e => e.name === edit.name)!;
      await page.goto(`/b/${budgetId}/${path}`);
      await expectEntry(page, before);
      await page.getByRole("button", { name: `Edit ${edit.name}` }).click();
      await page.getByLabel("Amount", { exact: true }).fill(edit.amount);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expectEntry(page, { ...before, shown: edit.shown });
    }
    await expectBalances(page, budgetId, balances.edited);
  });

  await test.step("AC-3 delete an income and an expense", async () => {
    for (const { path, name, kept } of [
      { path: "incomes", name: deletes.income, kept: "Pay" },
      { path: "expenses", name: deletes.expense, kept: "Flat" },
    ]) {
      await page.goto(`/b/${budgetId}/${path}`);
      await page.getByRole("button", { name: `Delete ${name}` }).click();
      await expect(row(page, name)).toHaveCount(0);
      await expect(row(page, kept)).toBeVisible();
      await page.reload();
      await expect(row(page, kept)).toBeVisible();
      await expect(row(page, name)).toHaveCount(0);
    }
    await expectBalances(page, budgetId, balances.deleted);
  });

  await test.step("AC-4 edit a transfer through the API", async () => {
    const api = `/api/v1/budgets/${budgetId}/transactions`;
    const list = await page.request.get(`${api}?type=transfer`);
    const { items } = (await list.json()) as {
      items: { id: string; name: string }[];
    };
    const { name, amountCents, shown } = edits.putAside;
    const res = await page.request.patch(
      `${api}/${items.find(t => t.name === name)?.id}`,
      {
        data: { amountCents },
        headers: { "sec-fetch-site": "same-origin" },
      },
    );
    expect(res.status()).toBe(200);
    await expectBalances(page, budgetId, balances.transferEdited);
    await expect(row(page, name).getByRole("cell").nth(3)).toHaveText(shown);
  });

  await test.step("AC-5 delete a transfer", async () => {
    const name = deletes.transfer;
    await page.getByRole("button", { name: `Delete transfer ${name}` }).click();
    await expect(row(page, name)).toHaveCount(0);
    await expectBalances(page, budgetId, balances.transferDeleted);
    await expect(row(page, edits.putAside.name)).toBeVisible();
    await expect(row(page, name)).toHaveCount(0);
  });

  await test.step("AC-6 import a CSV into Savings", async () => {
    await page.goto(`/b/${budgetId}/import`);
    await page.getByLabel("CSV file").setInputFiles({
      name: "bank.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(fixture.csv.replaceAll("{date}", date)),
    });
    await page.getByLabel("Into account").selectOption({ label: "Savings" });
    await page.getByLabel("Date column").selectOption("Posted");
    await page.getByLabel("Name column").selectOption("Memo");
    await page.getByLabel("Amount column").selectOption("Value");
    await page.getByRole("button", { name: "Send to review" }).click();
    await expect(page.getByTestId("import-result")).toContainText(
      "3 row(s) are waiting",
    );

    await page.goto(`/b/${budgetId}/review`);
    await expect(page.getByTestId("staged-row")).toHaveCount(3);
    await expect(page.getByTestId("staged-account")).toHaveText([
      "Savings",
      "Savings",
      "Savings",
    ]);
    await expect(page.getByTestId("duplicate-note")).toHaveCount(0);
    await expect(page.getByTestId("transfer-note")).toHaveCount(0);
  });

  await test.step("AC-7 categorise and accept the imported rows", async () => {
    await page
      .getByLabel("Category for Trader Joes")
      .selectOption({ label: "Groceries" });
    await page
      .getByRole("button", { name: "Accept all without duplicates" })
      .click();
    await expect(page.getByText("Accepted 3 transaction(s).")).toBeVisible();
    for (const [path, entries] of Object.entries(imported)) {
      await page.goto(`/b/${budgetId}/${path}`);
      for (const e of entries)
        await expectEntry(page, { ...e, account: "Savings" });
    }
  });

  await test.step("AC-8 ledger category totals", async () => {
    const { moneyIn, moneyOut } = fixture.ledger;
    await page.goto(`/b/${budgetId}/ledger`);
    await expect(page.getByTestId("ledger-in").getByRole("cell")).toHaveText(
      moneyIn,
    );
    await expect(page.getByTestId("ledger-out").getByRole("cell")).toHaveText(
      moneyOut,
    );
  });

  await test.step("AC-9 ledger surplus, transfers and end balances", async () => {
    await expect(page.getByTestId("ledger-result")).toContainText("Surplus");
    await expect(page.getByTestId("ledger-net")).toHaveText(
      fixture.ledger.surplus,
    );
    await expect(page.getByTestId("ledger-transfers")).toContainText(
      fixture.ledger.transfers,
    );
    await expect(page.getByTestId("ledger-end-Main")).toHaveText(
      balances.imported.main,
    );
    await expect(page.getByTestId("ledger-end-Savings")).toHaveText(
      balances.imported.savings,
    );
    await expect(page.getByTestId("ledger-end-total")).toHaveText(
      balances.imported.total,
    );
  });

  await test.step("AC-10 default dashboard", async () => {
    const { income, expenses, expenseCount, net, categoryTotals } =
      fixture.dashboard;
    await page.goto(`/b/${budgetId}/dashboard`);
    await expect(page.getByTestId("stat-income")).toHaveText(income);
    await expect(page.getByTestId("stat-expenses")).toHaveText(expenses);
    await expect(page.getByTestId("stat-expense-count")).toHaveText(
      expenseCount,
    );
    await expect(page.getByTestId("stat-net")).toHaveText(net);
    await expect(
      page
        .getByRole("table", { name: "Category totals", exact: true })
        .getByRole("cell"),
    ).toHaveText(categoryTotals);
  });
});
