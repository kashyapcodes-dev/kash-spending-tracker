import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";
import { CLOSED_PORT } from "./env";

test("M2-E-1 with signups closed and one existing user, the signup page shows the closed notice", async ({
  page,
  browser,
}) => {
  // Make sure at least one account exists (the open server shares this database).
  const other = await browser.newPage();
  await signUp(other, "first");
  await other.close();

  await page.goto(`http://localhost:${CLOSED_PORT}/sign-up`);
  await expect(
    page.getByText("Signups are closed on this instance."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign up" })).toHaveCount(0);

  const res = await page.request.post(
    `http://localhost:${CLOSED_PORT}/api/auth/sign-up/email`,
    {
      data: {
        name: "x",
        email: "late@example.test",
        password: "correct horse battery",
      },
    },
  );
  expect(res.status()).toBe(403);
});

test("the forgot-password page says when email is not configured", async ({
  page,
}) => {
  await page.goto("/forgot-password");
  await expect(
    page.getByText(/Email is not configured on this instance/),
  ).toBeVisible();
});
