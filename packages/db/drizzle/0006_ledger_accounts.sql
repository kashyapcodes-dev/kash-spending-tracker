CREATE TYPE "public"."account_kind" AS ENUM('cash', 'checking', 'savings', 'credit');--> statement-breakpoint
CREATE TYPE "public"."category_kind" AS ENUM('income', 'expense');--> statement-breakpoint
CREATE TYPE "public"."flow_type" AS ENUM('expense', 'income');--> statement-breakpoint
-- The new value is not used as an enum literal in this migration (checks compare type::text), because
-- Postgres refuses a value added in the same transaction.
ALTER TYPE "public"."transaction_type" ADD VALUE 'transfer';--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"budget_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" "account_kind" NOT NULL,
	"opening_balance_cents" integer DEFAULT 0 NOT NULL,
	"opening_date" date NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_budget_id_id_uq" UNIQUE("budget_id","id"),
	CONSTRAINT "accounts_name_length" CHECK (char_length("accounts"."name") between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_budget_id_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "public"."budgets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_budget_lower_name_uq" ON "accounts" USING btree ("budget_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_one_default_uq" ON "accounts" USING btree ("budget_id") WHERE "accounts"."is_default";--> statement-breakpoint
ALTER TABLE "staged_transactions" ALTER COLUMN "type" SET DATA TYPE "public"."flow_type" USING "type"::text::"public"."flow_type";--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "kind" "category_kind" DEFAULT 'expense' NOT NULL;--> statement-breakpoint
ALTER TABLE "staged_transactions" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "staged_transactions" ADD COLUMN "suggested_transfer_account_id" uuid;--> statement-breakpoint
ALTER TABLE "staged_transactions" ADD COLUMN "transfer_pair_id" uuid;--> statement-breakpoint
-- HAND-WRITTEN (M10): added nullable, backfilled below, then made NOT NULL.
ALTER TABLE "transactions" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "to_account_id" uuid;--> statement-breakpoint
-- HAND-WRITTEN (M10, ADR-0015): backfill.
-- 1. One default account per budget, opened on the earliest transaction date (or the budget's creation date).
INSERT INTO "accounts" ("budget_id", "name", "kind", "opening_balance_cents", "opening_date", "is_default")
SELECT b."id", 'Main', 'checking', 0,
  coalesce(
    (SELECT min(t."date") FROM "transactions" t WHERE t."budget_id" = b."id"),
    (b."created_at" AT TIME ZONE 'UTC')::date
  ),
  true
FROM "budgets" b;--> statement-breakpoint
-- 2. One account per bank account, reusing the bank account's id so the link needs no mapping table.
-- A name that repeats in the budget (or is "Main") gets a short id suffix.
INSERT INTO "accounts" ("id", "budget_id", "name", "kind", "opening_balance_cents", "opening_date", "is_default")
SELECT ba."id", ba."budget_id",
  CASE WHEN n.rn > 1 OR lower(n.base) = 'main'
    THEN left(n.base, 88) || ' (' || left(ba."id"::text, 8) || ')'
    ELSE n.base END,
  (CASE WHEN ba."type" ILIKE 'credit%' THEN 'credit'
        WHEN ba."type" ILIKE '%saving%' THEN 'savings'
        ELSE 'checking' END)::"account_kind",
  0,
  coalesce(
    (SELECT min(t."date") FROM "transactions" t WHERE t."budget_id" = ba."budget_id" AND t."bank_account_id" = ba."id"),
    (b."created_at" AT TIME ZONE 'UTC')::date
  ),
  false
FROM "bank_accounts" ba
JOIN "budgets" b ON b."id" = ba."budget_id"
JOIN (
  SELECT x."id", x.base,
    row_number() OVER (PARTITION BY x."budget_id", lower(x.base) ORDER BY x."id") AS rn
  FROM (
    SELECT "id", "budget_id", coalesce(nullif(left(trim("name"), 100), ''), 'Bank account') AS base
    FROM "bank_accounts"
  ) x
) n ON n."id" = ba."id";--> statement-breakpoint
UPDATE "bank_accounts" SET "account_id" = "id";--> statement-breakpoint
-- 3. Every transaction gets its bank account's ledger account, else the default.
UPDATE "transactions" t SET "account_id" = coalesce(
  (SELECT ba."account_id" FROM "bank_accounts" ba WHERE ba."id" = t."bank_account_id" AND ba."budget_id" = t."budget_id"),
  (SELECT a."id" FROM "accounts" a WHERE a."budget_id" = t."budget_id" AND a."is_default")
);--> statement-breakpoint
ALTER TABLE "transactions" ALTER COLUMN "account_id" SET NOT NULL;--> statement-breakpoint
UPDATE "staged_transactions" s SET "account_id" = ba."account_id"
FROM "bank_accounts" ba WHERE ba."id" = s."bank_account_id" AND ba."budget_id" = s."budget_id";--> statement-breakpoint
-- 4. Category kinds. Names become unique per kind.
DROP INDEX "categories_budget_id_lower_name_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "categories_budget_kind_lower_name_uq" ON "categories" USING btree ("budget_id","kind",lower("name"));--> statement-breakpoint
-- Used only by income: an income category. Used by any expense, or unused: expense (the default).
UPDATE "categories" c SET "kind" = 'income'
WHERE EXISTS (SELECT 1 FROM "transactions" t WHERE t."budget_id" = c."budget_id" AND t."category_id" = c."id" AND t."type"::text = 'income')
  AND NOT EXISTS (SELECT 1 FROM "transactions" t WHERE t."budget_id" = c."budget_id" AND t."category_id" = c."id" AND t."type"::text = 'expense');--> statement-breakpoint
-- Used by both: the income rows move to an income twin with the same name, so no row loses its category.
DO $$
DECLARE r record; twin uuid;
BEGIN
  FOR r IN
    SELECT c."id", c."budget_id", c."name", c."is_active" FROM "categories" c
    WHERE c."kind" = 'expense'
      AND EXISTS (SELECT 1 FROM "transactions" t WHERE t."budget_id" = c."budget_id" AND t."category_id" = c."id" AND t."type"::text = 'income')
  LOOP
    INSERT INTO "categories" ("budget_id", "name", "kind", "is_active")
    VALUES (r."budget_id", r."name", 'income', r."is_active") RETURNING "id" INTO twin;
    UPDATE "transactions" SET "category_id" = twin
    WHERE "budget_id" = r."budget_id" AND "category_id" = r."id" AND "type"::text = 'income';
  END LOOP;
END $$;--> statement-breakpoint
-- A staged suggestion of the wrong kind is dropped (it could not be accepted).
UPDATE "staged_transactions" s SET "suggested_category_id" = NULL
FROM "categories" c
WHERE c."id" = s."suggested_category_id" AND c."budget_id" = s."budget_id" AND c."kind"::text <> s."type"::text;--> statement-breakpoint
-- HAND-WRITTEN (M10, ADR-0014): composite keys. NO ACTION on transactions (an account with rows cannot be
-- deleted, yet a budget delete still cascades; RESTRICT would fire mid-cascade); SET NULL (column) elsewhere
-- so the child keeps its budget_id.
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_budget_fk" FOREIGN KEY ("budget_id","account_id") REFERENCES "public"."accounts"("budget_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_to_account_budget_fk" FOREIGN KEY ("budget_id","to_account_id") REFERENCES "public"."accounts"("budget_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_account_budget_fk" FOREIGN KEY ("budget_id", "account_id") REFERENCES "accounts" ("budget_id", "id") ON DELETE SET NULL ("account_id");--> statement-breakpoint
ALTER TABLE "staged_transactions" ADD CONSTRAINT "staged_transactions_budget_id_id_uq" UNIQUE("budget_id","id");--> statement-breakpoint
ALTER TABLE "staged_transactions" ADD CONSTRAINT "staged_transactions_account_budget_fk" FOREIGN KEY ("budget_id", "account_id") REFERENCES "accounts" ("budget_id", "id") ON DELETE SET NULL ("account_id");--> statement-breakpoint
ALTER TABLE "staged_transactions" ADD CONSTRAINT "staged_transactions_transfer_account_budget_fk" FOREIGN KEY ("budget_id", "suggested_transfer_account_id") REFERENCES "accounts" ("budget_id", "id") ON DELETE SET NULL ("suggested_transfer_account_id");--> statement-breakpoint
ALTER TABLE "staged_transactions" ADD CONSTRAINT "staged_transactions_transfer_pair_budget_fk" FOREIGN KEY ("budget_id", "transfer_pair_id") REFERENCES "staged_transactions" ("budget_id", "id") ON DELETE SET NULL ("transfer_pair_id");--> statement-breakpoint
CREATE INDEX "transactions_budget_account_date_idx" ON "transactions" USING btree ("budget_id","account_id","date");--> statement-breakpoint
CREATE INDEX "transactions_budget_to_account_idx" ON "transactions" USING btree ("budget_id","to_account_id") WHERE "transactions"."to_account_id" is not null;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_transfer_destination" CHECK (("transactions"."type"::text = 'transfer') = ("transactions"."to_account_id" is not null));--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_transfer_distinct" CHECK ("transactions"."to_account_id" is null or "transactions"."to_account_id" <> "transactions"."account_id");--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_transfer_no_category" CHECK ("transactions"."type"::text <> 'transfer' or "transactions"."category_id" is null);--> statement-breakpoint
-- HAND-WRITTEN (M10, ADR-0014): the default privileges from 0005 cover tables created by the same role;
-- grant explicitly too, in case this migration runs as a different one.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kash_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "accounts" TO kash_app';
  ELSE
    RAISE NOTICE 'role kash_app does not exist; skipping grants (see docs/self-hosting.md)';
  END IF;
END $$;
