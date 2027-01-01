import { expect, test, type Browser } from "@playwright/test";
import { addRow, signUp, PASSWORD } from "./helpers";
import { randomUUID } from "node:crypto";

async function newUser(browser: Browser, label: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const { email, budgetId } = await signUp(page, label);
  return { context, page, email, budgetId };
}

async function invite(
  page: import("@playwright/test").Page,
  budgetId: string,
  email: string,
  role: "editor" | "viewer",
) {
  await page.goto(`/b/${budgetId}/settings`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Invite role").selectOption(role);
  await page.getByRole("button", { name: "Create invite" }).click();
  const link = page.getByLabel("Invite URL");
  await expect(link).toBeVisible();
  // No SMTP in the e2e server: the owner copies the link themselves.
  await expect(page.getByText(/No email was sent/)).toBeVisible();
  return await link.inputValue();
}

async function joinThroughLink(
  browser: Browser,
  url: string,
  label: string,
  email: string,
) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(url);
  await expect(page.getByText(/invited you to/)).toBeVisible();
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.getByLabel("Name").fill(label);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign up" }).click();
  await page.waitForURL(/\/invite\//);
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await page.waitForURL(/\/b\/[0-9a-f-]+\/dashboard/);
  return { context, page };
}

test("M4-E-1 owner invites an editor, who signs up through the link and adds an expense", async ({
  browser,
}) => {
  const owner = await newUser(browser, "owner");
  const memberEmail = `member-${randomUUID()}@example.test`;
  const url = await invite(owner.page, owner.budgetId, memberEmail, "editor");

  const member = await joinThroughLink(browser, url, "member", memberEmail);
  expect(member.page.url()).toContain(owner.budgetId);
  await expect(member.page.getByLabel("Budget")).toContainText("(editor)");

  await member.page.goto(`/b/${owner.budgetId}/expenses`);
  await addRow(member.page, 1, { name: "Shared groceries", amount: "42.00" });
  await member.page.getByRole("button", { name: "Save expenses" }).click();
  await expect(
    member.page.getByRole("cell", { name: "Shared groceries", exact: true }),
  ).toBeVisible();

  await owner.page.goto(`/b/${owner.budgetId}/dashboard`);
  await expect(
    owner.page.getByRole("cell", { name: "Shared groceries", exact: true }),
  ).toBeVisible();

  // The link is single use.
  await member.page.goto(url);
  await expect(member.page.getByText(/not valid/)).toBeVisible();
  await owner.context.close();
  await member.context.close();
});

test("M4-E-2 demoting a member to viewer removes write controls and the API refuses writes", async ({
  browser,
}) => {
  const owner = await newUser(browser, "owner");
  const memberEmail = `member-${randomUUID()}@example.test`;
  const url = await invite(owner.page, owner.budgetId, memberEmail, "editor");
  const member = await joinThroughLink(browser, url, "member", memberEmail);

  await member.page.goto(`/b/${owner.budgetId}/expenses`);
  await expect(
    member.page.getByRole("button", { name: "Save expenses" }),
  ).toBeVisible();

  await owner.page.goto(`/b/${owner.budgetId}/settings`);
  await owner.page.getByLabel("Role of member").selectOption("viewer");
  await expect(owner.page.getByLabel("Role of member")).toHaveValue("viewer");

  await member.page.reload();
  await expect(
    member.page.getByText("You have read-only access"),
  ).toBeVisible();
  await expect(
    member.page.getByRole("button", { name: "Save expenses" }),
  ).toHaveCount(0);
  await expect(
    member.page.getByRole("button", { name: "Add expense" }),
  ).toHaveCount(0);

  const res = await member.page.request.post(
    `/api/v1/budgets/${owner.budgetId}/transactions`,
    {
      data: {
        items: [
          {
            type: "expense",
            name: "Sneaky",
            amountCents: 100,
            date: "2026-11-05",
          },
        ],
      },
    },
  );
  expect(res.status()).toBe(403);
  await owner.context.close();
  await member.context.close();
});

test("M4-E-3 removing a member takes the budget away from them", async ({
  browser,
}) => {
  const owner = await newUser(browser, "owner");
  const memberEmail = `member-${randomUUID()}@example.test`;
  const url = await invite(owner.page, owner.budgetId, memberEmail, "viewer");
  const member = await joinThroughLink(browser, url, "member", memberEmail);
  await expect(member.page.getByLabel("Budget")).toContainText("(viewer)");

  await owner.page.goto(`/b/${owner.budgetId}/settings`);
  await owner.page.getByRole("button", { name: "Remove member" }).click();
  await expect(
    owner.page.getByRole("button", { name: "Remove member" }),
  ).toHaveCount(0);

  await member.page.goto("/app");
  await expect(member.page.getByLabel("Budget")).not.toContainText("(viewer)");
  const gone = await member.page.goto(`/b/${owner.budgetId}/dashboard`);
  expect(gone?.status()).toBe(404);
  await owner.context.close();
  await member.context.close();
});

test("a signed-in user with a different email is told about the mismatch", async ({
  browser,
}) => {
  const owner = await newUser(browser, "owner");
  const url = await invite(
    owner.page,
    owner.budgetId,
    `someone-${randomUUID()}@example.test`,
    "viewer",
  );
  const other = await newUser(browser, "other");
  await other.page.goto(url);
  await other.page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(other.page.getByText(/invitation is for/)).toContainText(
    "invitation is for",
  );
  await owner.context.close();
  await other.context.close();
});
