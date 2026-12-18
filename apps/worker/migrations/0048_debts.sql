-- Debts (MR-420 to MR-425, ADR 0038): what the household owes. Additive only: one new table, no other table is touched (drizzle-kit
-- also offered a rebuild of `envelopes` from an old drift in its snapshot; that is NOT applied, as a rebuild drops the guard triggers
-- of 0001 and 0002). A debt is edited in place and NEVER deleted: paying it off sets `status` and `ended_at`. The CHECKs mirror core's
-- `debtCheck`. `recurring_id` links the recurring item that pays it; one item belongs to one debt, ever.
CREATE TABLE `debts` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`balance_cents` integer NOT NULL,
	`balance_as_of` text NOT NULL,
	`apr_bp` integer DEFAULT 0 NOT NULL,
	`minimum_cents` integer NOT NULL,
	`end_date` text,
	`promo_deadline` text,
	`deferred_interest_cents` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`ended_at` text,
	`recurring_id` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`recurring_id`) REFERENCES `recurring`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "debts_name" CHECK(length("debts"."name") BETWEEN 1 AND 60 AND "debts"."name" = trim("debts"."name")),
	CONSTRAINT "debts_kind" CHECK("debts"."kind" IN ('fixed_term', 'installment', 'revolving', 'promo_purchase', 'managed_plan', 'informal')),
	CONSTRAINT "debts_balance" CHECK(("debts"."balance_cents" IS NULL OR (typeof("debts"."balance_cents") = 'integer' AND "debts"."balance_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "debts"."balance_cents" BETWEEN 0 AND 100000000),
	CONSTRAINT "debts_balance_as_of" CHECK(("debts"."balance_as_of" IS NULL OR ("debts"."balance_as_of" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("debts"."balance_as_of") IS "debts"."balance_as_of")) AND "debts"."balance_as_of" IS NOT NULL),
	CONSTRAINT "debts_apr" CHECK(typeof("debts"."apr_bp") = 'integer' AND "debts"."apr_bp" BETWEEN 0 AND 10000 AND ("debts"."kind" <> 'informal' OR "debts"."apr_bp" = 0)),
	CONSTRAINT "debts_minimum" CHECK(("debts"."minimum_cents" IS NULL OR (typeof("debts"."minimum_cents") = 'integer' AND "debts"."minimum_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "debts"."minimum_cents" BETWEEN 0 AND 100000000 AND ("debts"."kind" = 'informal' OR "debts"."minimum_cents" > 0)),
	CONSTRAINT "debts_end_date" CHECK(("debts"."end_date" IS NULL OR ("debts"."end_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("debts"."end_date") IS "debts"."end_date")) AND ("debts"."end_date" IS NULL OR ("debts"."kind" IN ('fixed_term', 'installment', 'managed_plan') AND "debts"."end_date" <= '2100-12-31')) AND ("debts"."kind" NOT IN ('fixed_term', 'installment') OR "debts"."end_date" IS NOT NULL)),
	CONSTRAINT "debts_promo_deadline" CHECK(("debts"."promo_deadline" IS NULL OR ("debts"."promo_deadline" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("debts"."promo_deadline") IS "debts"."promo_deadline")) AND (("debts"."kind" = 'promo_purchase' AND "debts"."promo_deadline" IS NOT NULL AND "debts"."promo_deadline" <= '2100-12-31') OR ("debts"."kind" <> 'promo_purchase' AND "debts"."promo_deadline" IS NULL))),
	CONSTRAINT "debts_deferred_interest" CHECK(("debts"."deferred_interest_cents" IS NULL OR (typeof("debts"."deferred_interest_cents") = 'integer' AND "debts"."deferred_interest_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "debts"."deferred_interest_cents" BETWEEN 0 AND 100000000 AND ("debts"."kind" = 'promo_purchase' OR "debts"."deferred_interest_cents" = 0)),
	CONSTRAINT "debts_status" CHECK("debts"."status" IN ('active', 'paid_off')),
	CONSTRAINT "debts_ended_at" CHECK(("debts"."ended_at" IS NULL OR ("debts"."ended_at" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("debts"."ended_at") IS "debts"."ended_at")) AND (("debts"."status" = 'paid_off') = ("debts"."ended_at" IS NOT NULL))),
	CONSTRAINT "debts_created_at" CHECK(("debts"."created_at" IS NULL OR (substr("debts"."created_at", 11, 1) = 'T'
		AND substr("debts"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("debts"."created_at", 1, 10)) IS substr("debts"."created_at", 1, 10)
		AND substr("debts"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("debts"."created_at", 12, 8)) IS substr("debts"."created_at", 12, 8)
		AND ((length("debts"."created_at") = 20 AND substr("debts"."created_at", 20, 1) = 'Z')
			OR (length("debts"."created_at") BETWEEN 22 AND 30 AND substr("debts"."created_at", 20, 1) = '.' AND substr("debts"."created_at", -1) = 'Z'
				AND substr("debts"."created_at", 21, length("debts"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "debts"."created_at" IS NOT NULL),
	CONSTRAINT "debts_updated_at" CHECK(("debts"."updated_at" IS NULL OR (substr("debts"."updated_at", 11, 1) = 'T'
		AND substr("debts"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("debts"."updated_at", 1, 10)) IS substr("debts"."updated_at", 1, 10)
		AND substr("debts"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("debts"."updated_at", 12, 8)) IS substr("debts"."updated_at", 12, 8)
		AND ((length("debts"."updated_at") = 20 AND substr("debts"."updated_at", 20, 1) = 'Z')
			OR (length("debts"."updated_at") BETWEEN 22 AND 30 AND substr("debts"."updated_at", 20, 1) = '.' AND substr("debts"."updated_at", -1) = 'Z'
				AND substr("debts"."updated_at", 21, length("debts"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND "debts"."updated_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `debts_recurring_idx` ON `debts` (`recurring_id`);
--> statement-breakpoint
CREATE INDEX `debts_status_idx` ON `debts` (`status`);
--> statement-breakpoint
CREATE TRIGGER `debts_no_delete` BEFORE DELETE ON `debts` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `debts_no_replace` BEFORE INSERT ON `debts` WHEN EXISTS (SELECT 1 FROM `debts` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `debts_id_fixed` BEFORE UPDATE OF `id` ON `debts` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `debts_paid_off_final` BEFORE UPDATE OF `status` ON `debts` WHEN OLD.status = 'paid_off' BEGIN SELECT RAISE(ABORT, 'A debt that is paid off is final: it never goes back'); END;
