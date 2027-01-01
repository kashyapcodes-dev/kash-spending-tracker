import { expect, test } from "@playwright/test";

test("M0-E-1 home page loads and shows Kash", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Kash" })).toBeVisible();
});

test("M0-E-2 GET /api/v1/health returns ok", async ({ request }) => {
  const res = await request.get("/api/v1/health");
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({ status: "ok", db: "ok" });
});
