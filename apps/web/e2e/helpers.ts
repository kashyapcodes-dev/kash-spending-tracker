import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { MAIL_FILE } from "./env";

export const PASSWORD = "correct horse battery";

export async function signUp(page: Page, label = "e2e") {
  const email = `${label}-${randomUUID()}@example.test`;
  await page.goto("/sign-up");
  await page.getByLabel("Name").fill(label);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign up" }).click();
  await page.waitForURL(/\/b\/[0-9a-f-]+\/dashboard/);
  const budgetId = /\/b\/([0-9a-f-]+)\//.exec(page.url())?.[1] ?? "";
  return { email, budgetId };
}

export async function addCategory(page: Page, budgetId: string, name: string) {
  await page.goto(`/b/${budgetId}/categories`);
  await page.getByLabel("New category name").fill(name);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();
}

export async function addRow(
  page: Page,
  index: number,
  row: { name: string; amount: string; category?: string },
) {
  await page.getByLabel(`Name ${index}`).fill(row.name);
  await page.getByLabel(`Amount ${index}`).fill(row.amount);
  if (row.category)
    await page
      .getByLabel(`Category ${index}`)
      .selectOption({ label: row.category });
}

/** The most recent reset link the server "emailed" to `email`. */
export function lastResetLink(email: string): string | undefined {
  const lines = readFileSync(MAIL_FILE, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean);
  const mails = lines
    .map(l => JSON.parse(l) as { to: string; url: string })
    .filter(m => m.to === email);
  return mails.at(-1)?.url;
}

/** Wait until the service worker has saved this page's HTML and API reads for offline use. */
export async function waitForOfflineCache(page: Page, paths: string[]) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect
    .poll(
      () =>
        page.evaluate(async (wanted: string[]) => {
          const names = await caches.keys();
          const pages = names.find(n => n.startsWith("kash-pages-"));
          const data = names.find(n => n.startsWith("kash-data-"));
          if (!pages || !data) return false;
          const pageKeys = (await (await caches.open(pages)).keys()).map(
            r => new URL(r.url).pathname,
          );
          const dataKeys = (await (await caches.open(data)).keys()).length;
          return wanted.every(p => pageKeys.includes(p)) && dataKeys > 0;
        }, paths),
      { timeout: 20_000 },
    )
    .toBe(true);
}

/** Call the API as the signed-in user and return the body; fails the test on an error status. */
export async function send<T>(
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
