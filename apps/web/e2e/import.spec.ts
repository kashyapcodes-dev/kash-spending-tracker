import { expect, test, type Page } from "@playwright/test";
import { CLOSED_PORT } from "./env";
import { addCategory, addRow, signUp } from "./helpers";

// Rows are dated in the current month (the browser's), because the dashboard shows "this month".
const now = new Date();
const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
const csv = (header: string) =>
  `${header}\n${month}-02,Trader Joes,-12.50\n${month}-03,Bus fare,-7.25\n`;
const upload = (page: Page, text: string, name = "bank.csv") =>
  page
    .getByLabel("CSV file")
    .setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });

test("M5-E-1 and E-2 map, preview, save preset, review, accept; same header reuses the preset", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "m5e1");
  await page.goto(`/b/${budgetId}/import`);
  const header = "Posted,Memo,Value";
  await upload(page, csv(header));
  await page.getByLabel("Date column").selectOption("Posted");
  await page.getByLabel("Name column").selectOption("Memo");
  await page.getByLabel("Amount column").selectOption("Value");
  await expect(page.getByTestId("csv-preview")).toContainText("Trader Joes");
  await expect(page.getByTestId("csv-preview")).toContainText("$12.50");
  await page.getByLabel("Preset name").fill("My bank");
  await page.getByRole("button", { name: "Save preset" }).click();
  await expect(page.getByText('Saved the preset "My bank".')).toBeVisible();
  await page.getByRole("button", { name: "Send to review" }).click();
  await expect(page.getByTestId("import-result")).toContainText(
    "2 row(s) are waiting",
  );

  await page.goto(`/b/${budgetId}/review`);
  await expect(page.getByTestId("staged-row")).toHaveCount(2);
  await page
    .getByRole("button", { name: "Accept all without duplicates" })
    .click();
  await expect(page.getByText("Accepted 2 transaction(s).")).toBeVisible();
  await page.goto(`/b/${budgetId}/dashboard`);
  await expect(page.getByTestId("stat-expenses")).toHaveText("$19.75");

  // E-2: same header, preset recognised automatically.
  await page.goto(`/b/${budgetId}/import`);
  await upload(
    page,
    `Posted,Memo,Value\n${month}-04,Cafe,-3.00\n`,
    "second.csv",
  );
  await expect(
    page.getByText('Recognised the "My bank" format.'),
  ).toBeVisible();
  await page.getByRole("button", { name: "Send to review" }).click();
  await expect(page.getByTestId("import-result")).toContainText("1 row(s)");
});

// A bank sync runs in the background, so its rows can land after Review is already on screen.
test("M5-E-3 rows staged while Review is open appear without a reload", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "m5e3live");
  await page.goto(`/b/${budgetId}/review`);
  await expect(page.getByText("Nothing to review.")).toBeVisible();

  const other = await page.context().newPage();
  await other.goto(`/b/${budgetId}/import`);
  await upload(other, csv("Date,Payee,Amt"));
  await other.getByRole("button", { name: "Send to review" }).click();
  await expect(other.getByTestId("import-result")).toContainText(
    "2 row(s) are waiting",
  );

  await expect(page.getByTestId("staged-row")).toHaveCount(2, {
    timeout: 15_000,
  });
  // The batch heading arrives with the rows.
  await expect(page.getByRole("heading", { name: /bank\.csv/ })).toBeVisible();
});

// Rows the user has not looked at must not move the ones they have, or be accepted with them.
test("M5-E-3 rows arriving on a Review page that shows rows wait to be revealed", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "m5e3held");
  const other = await page.context().newPage();
  const send = async (text: string, name: string) => {
    await other.goto(`/b/${budgetId}/import`);
    await upload(other, text, name);
    await other.getByRole("button", { name: "Send to review" }).click();
    await expect(other.getByTestId("import-result")).toContainText(
      "2 row(s) are waiting",
    );
  };
  await send(csv("Date,Payee,Amt"), "bank.csv");
  await page.goto(`/b/${budgetId}/review`);
  const rows = page.getByTestId("staged-row");
  await expect(rows).toHaveCount(2);
  const before = await rows.first().boundingBox();

  // Dated earlier than the rows on screen, so they would sort above them.
  await send(
    `Date,Payee,Amt\n${month}-01,Cafe,-3.00\n${month}-01,Bookshop,-9.00\n`,
    "later.csv",
  );
  const reveal = page.getByRole("button", { name: "Show 2 new rows" });
  await expect(reveal).toBeVisible({ timeout: 15_000 });
  await expect(rows).toHaveCount(2);
  expect(await rows.first().boundingBox()).toEqual(before);

  await reveal.click();
  await expect(rows).toHaveCount(4);
  await expect(reveal).toHaveCount(0);

  await send(
    `Date,Payee,Amt\n${month}-04,Florist,-4.00\n${month}-04,Grocer,-6.00\n`,
    "third.csv",
  );
  await expect(reveal).toBeVisible({ timeout: 15_000 });
  await page
    .getByRole("button", { name: "Accept all without duplicates" })
    .click();
  await expect(page.getByText("Accepted 4 transaction(s).")).toBeVisible();
  // With nothing left on screen, what was held back appears by itself.
  await expect(rows).toHaveCount(2);
  await expect(reveal).toHaveCount(0);
});

test("M5-E-3 fake bank: connect, sync, review, dismiss the duplicate, accept the rest", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "m5e3");
  await addCategory(page, budgetId, "Coffee");
  const today = new Date().toISOString().slice(0, 10);
  await page.goto(`/b/${budgetId}/expenses`);
  await addRow(page, 1, { name: "Fake Coffee", amount: "4.50" });
  await page.getByLabel("Date 1").fill(today);
  await page.getByRole("button", { name: "Save expenses" }).click();
  await expect(
    page.getByRole("cell", { name: "Fake Coffee", exact: true }),
  ).toBeVisible();

  await page.goto(`/b/${budgetId}/settings`);
  await page.getByRole("button", { name: "Connect with Plaid" }).click();
  await expect(page.getByTestId("bank-connection")).toBeVisible();
  await expect(page.getByLabel("Sync Checking")).toBeChecked();
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByText(/Sync queued/)).toBeVisible();

  await page.goto(`/b/${budgetId}/review`);
  await expect(page.getByTestId("staged-row").first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByTestId("duplicate-note")).toContainText(
    "Possible duplicate",
  );
  const dup = page.getByTestId("staged-row").filter({ hasText: "Fake Coffee" });
  await dup.getByLabel("Select Fake Coffee").check();
  await page.getByRole("button", { name: "Dismiss selected" }).click();
  await expect(page.getByText("Dismissed 1 row(s).")).toBeVisible();
  await page
    .getByRole("button", { name: "Accept all without duplicates" })
    .click();
  await expect(page.getByText(/Accepted 1 transaction/)).toBeVisible();
});

test("M5-E-4 without an encryption key the connections page explains instead of offering providers", async ({
  page,
}) => {
  const { budgetId } = await signUp(page, "m5e4");
  // Same database and secret; the closed server runs without APP_ENCRYPTION_KEY.
  await page.goto(`http://localhost:${CLOSED_PORT}/b/${budgetId}/settings`);
  await expect(page.getByTestId("bank-not-configured")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Connect with Plaid" }),
  ).toHaveCount(0);
});
