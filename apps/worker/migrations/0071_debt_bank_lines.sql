CREATE TABLE `debt_bank_lines` (
	`debt_id` text NOT NULL,
	`bank_line_id` text NOT NULL,
	`day` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`description` text NOT NULL,
	PRIMARY KEY(`debt_id`, `bank_line_id`),
	FOREIGN KEY (`debt_id`) REFERENCES `debts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "debt_bank_lines_day" CHECK(("debt_bank_lines"."day" IS NULL OR ("debt_bank_lines"."day" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("debt_bank_lines"."day") IS "debt_bank_lines"."day"))),
	CONSTRAINT "debt_bank_lines_amount" CHECK(("debt_bank_lines"."amount_cents" IS NULL OR (typeof("debt_bank_lines"."amount_cents") = 'integer' AND "debt_bank_lines"."amount_cents" BETWEEN -9007199254740991 AND 9007199254740991)))
);
--> statement-breakpoint
CREATE TABLE `debt_bank_watch` (
	`debt_id` text PRIMARY KEY NOT NULL,
	`bank_account_id` text NOT NULL,
	`since` text NOT NULL,
	`pay_since` text NOT NULL,
	`plan_id` text NOT NULL,
	`terms` text NOT NULL,
	`through` text NOT NULL,
	`alerted_due` text,
	FOREIGN KEY (`debt_id`) REFERENCES `debts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "debt_bank_watch_since" CHECK(("debt_bank_watch"."since" IS NULL OR ("debt_bank_watch"."since" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("debt_bank_watch"."since") IS "debt_bank_watch"."since"))),
	CONSTRAINT "debt_bank_watch_pay_since" CHECK(("debt_bank_watch"."pay_since" IS NULL OR ("debt_bank_watch"."pay_since" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("debt_bank_watch"."pay_since") IS "debt_bank_watch"."pay_since"))),
	CONSTRAINT "debt_bank_watch_through" CHECK(("debt_bank_watch"."through" IS NULL OR ("debt_bank_watch"."through" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("debt_bank_watch"."through") IS "debt_bank_watch"."through"))),
	CONSTRAINT "debt_bank_watch_alerted_due" CHECK("debt_bank_watch"."alerted_due" IS NULL OR ("debt_bank_watch"."alerted_due" IS NULL OR ("debt_bank_watch"."alerted_due" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("debt_bank_watch"."alerted_due") IS "debt_bank_watch"."alerted_due")))
);
