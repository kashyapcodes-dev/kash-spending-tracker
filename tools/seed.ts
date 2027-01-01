/**
 * Development seed: two users, two budgets, categories and ~200 transactions over six months.
 * Refuses to run in production. Usage: DATABASE_URL=... pnpm db:seed
 */
import { createAuth, createServices } from "@kash/core";
import { createDb } from "@kash/db";
import { runMigrations } from "@kash/db/migrate";

type NewTransaction = Parameters<
  ReturnType<typeof createServices>["transactions"]["createMany"]
>[2][number];

if (process.env.NODE_ENV === "production")
  throw new Error("Refusing to seed in production");
const url =
  process.env.DATABASE_URL ?? "postgres://kash:kash@localhost:54329/kash";

async function main() {
  await runMigrations(url);
  const handle = createDb(url);
  const auth = createAuth({
    db: handle.db,
    secret: "dev-seed-secret-dev-seed-secret-1234",
    baseURL: "http://localhost:3000",
    sendResetPassword: () => undefined,
  });
  const services = createServices(handle.db);

  const PASSWORD = "password1234";
  async function user(name: string, email: string) {
    try {
      const r = await auth.api.signUpEmail({
        body: { name, email, password: PASSWORD },
      });
      return r.user.id;
    } catch {
      const r = await auth.api.signInEmail({
        body: { email, password: PASSWORD },
      });
      return r.user.id;
    }
  }

  // Deterministic pseudo-random so the seed is repeatable.
  let seed = 42;
  const rand = () =>
    (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)] as T;

  const alexId = await user("Alex Example", "alex@example.test");
  const samId = await user("Sam Example", "sam@example.test");
  const alex = { userId: alexId };
  const sam = { userId: samId };

  const names: Record<string, string[]> = {
    Groceries: ["Trader Joes", "Whole Foods", "Safeway"],
    Dining: ["Blue Bottle", "Taqueria", "Noodle House"],
    Transport: ["Shell", "Metro Card", "Uber"],
    Utilities: ["Electric Co", "Water Dept", "Internet"],
    Fun: ["Cinema", "Bookshop", "Concert"],
  };

  async function fill(
    actor: { userId: string },
    budgetId: string,
    count: number,
  ) {
    const ids = new Map<string, string>();
    for (const name of Object.keys(names))
      ids.set(
        name,
        (
          await services.categories.create(actor, budgetId, {
            name,
            kind: "expense",
          })
        ).id,
      );
    // M10: an income category and a savings account, so the ledger has money in by source,
    // a transfer each month, and two balances.
    const salary = await services.categories.create(actor, budgetId, {
      name: "Salary",
      kind: "income",
    });
    const savings = await services.accounts.create(actor, budgetId, {
      name: "Savings",
      kind: "savings",
      openingBalanceCents: 250_000,
      openingDate: "2000-01-01",
    });
    const today = new Date();
    const items: NewTransaction[] = Array.from({ length: count }, () => {
      const cat = pick(Object.keys(names));
      const back = Math.floor(rand() * 180);
      const d = new Date(
        Date.UTC(
          today.getUTCFullYear(),
          today.getUTCMonth(),
          today.getUTCDate() - back,
        ),
      );
      return {
        type: "expense" as const,
        name: pick(names[cat] ?? ["Thing"]),
        amountCents: 300 + Math.floor(rand() * 9000),
        date: d.toISOString().slice(0, 10),
        categoryId: ids.get(cat) ?? null,
      };
    });
    for (let m = 0; m < 6; m++) {
      const d = new Date(
        Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - m, 1),
      );
      items.push({
        type: "income",
        name: "Salary",
        amountCents: 400000,
        date: d.toISOString().slice(0, 10),
        categoryId: salary.id,
      });
      items.push({
        type: "transfer",
        name: "Monthly saving",
        amountCents: 50_000,
        date: d.toISOString().slice(0, 10),
        toAccountId: savings.id,
      });
    }
    await services.transactions.createMany(actor, budgetId, items);
  }

  const [alexBudget] = await services.budgets.list(alex);
  const [samBudget] = await services.budgets.list(sam);
  if (!alexBudget || !samBudget)
    throw new Error("signup did not create budgets");
  if ((await services.categories.list(alex, alexBudget.id, {})).length === 0) {
    await fill(alex, alexBudget.id, 150);
    await fill(sam, samBudget.id, 50);
  }
  // M4: Sam is an editor on Alex's budget, joined through the real invite flow.
  if ((await services.members.list(alex, alexBudget.id)).length < 2) {
    const invite = await services.invites.create(alex, alexBudget.id, {
      email: "sam@example.test",
      role: "editor",
    });
    await services.invites.accept(sam, invite.inviteUrl.split("/").pop() ?? "");
  }
  console.log(
    `Seeded. Sign in as alex@example.test or sam@example.test with password "${PASSWORD}".`,
  );
  await handle.close();
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
