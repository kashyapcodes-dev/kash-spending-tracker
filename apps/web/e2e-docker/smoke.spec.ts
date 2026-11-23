import { expect, test } from "@playwright/test";

// The two phases share one account across a `docker compose down` / `up` (M2-D-3).
const email = process.env.SMOKE_EMAIL ?? "smoke@example.test";
const password = "correct horse battery";

test("M2-D-2 sign up, add an expense, see it on the dashboard", async ({
  page,
}) => {
  test.skip(process.env.SMOKE_PHASE === "after-restart");
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Smoke");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign up" }).click();
  await page.waitForURL(/\/b\/[0-9a-f-]+\/dashboard/);
  const budgetId = /\/b\/([0-9a-f-]+)\//.exec(page.url())?.[1];

  await page.goto(`/b/${budgetId}/expenses`);
  await page.getByLabel("Name 1").fill("Smoke coffee");
  await page.getByLabel("Amount 1").fill("4.20");
  await page.getByRole("button", { name: "Save expenses" }).click();
  await expect(
    page.getByRole("cell", { name: "Smoke coffee", exact: true }),
  ).toBeVisible();

  await page.goto(`/b/${budgetId}/dashboard`);
  await expect(page.getByTestId("stat-expenses")).toHaveText("$4.20");
  await expect(
    page.getByRole("cell", { name: "Smoke coffee", exact: true }),
  ).toBeVisible();
});

test("M2-D-3 after a restart the user can sign in and the expense is still there", async ({
  page,
}) => {
  test.skip(process.env.SMOKE_PHASE !== "after-restart");
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/b\/[0-9a-f-]+\/dashboard/);
  await expect(page.getByTestId("stat-expenses")).toHaveText("$4.20");
});
