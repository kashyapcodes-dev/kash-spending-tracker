CREATE TABLE "category_funds" (
	"category_id" uuid PRIMARY KEY NOT NULL,
	"budget_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	CONSTRAINT "category_funds_budget_account_uq" UNIQUE("budget_id","account_id")
);
--> statement-breakpoint
ALTER TABLE "category_funds" ADD CONSTRAINT "category_funds_category_budget_fk" FOREIGN KEY ("budget_id","category_id") REFERENCES "public"."categories"("budget_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_funds" ADD CONSTRAINT "category_funds_account_budget_fk" FOREIGN KEY ("budget_id","account_id") REFERENCES "public"."accounts"("budget_id","id") ON DELETE cascade ON UPDATE no action;