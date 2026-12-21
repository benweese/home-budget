-- Debt management plans (MR-480 to MR-483, ADR 0039): one plan at most is active, and a debt may be enrolled in it. Additive: one new table
-- and one new column on `debts` (ALTER TABLE ADD, never a rebuild, so the guard triggers of 0048 stay; drizzle-kit offered a rebuild of `debts`
-- and of `envelopes` from an old drift in its snapshot, and NEITHER is applied, as a rebuild drops the guard triggers of 0001, 0002 and 0048).
-- A plan is edited in place and NEVER deleted: ending it sets `status` and `ended_at`. `recurring_id` is the one bill that pays it; a bill
-- belongs to one plan, ever (the Worker also checks it is not a debt's). `debts.plan_id` enrols a debt: only a card or a loan, and then with no
-- bill of its own (the plan's bill is the payment). The CHECKs mirror core's `debtCheck` and `debtPlanCheck`.
CREATE TABLE `debt_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`recurring_id` text,
	`status` text DEFAULT 'active' NOT NULL,
	`ended_at` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`recurring_id`) REFERENCES `recurring`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "debt_plans_name" CHECK(length("debt_plans"."name") BETWEEN 1 AND 60 AND "debt_plans"."name" = trim("debt_plans"."name")),
	CONSTRAINT "debt_plans_status" CHECK("debt_plans"."status" IN ('active', 'ended')),
	CONSTRAINT "debt_plans_ended_at" CHECK(("debt_plans"."ended_at" IS NULL OR ("debt_plans"."ended_at" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("debt_plans"."ended_at") IS "debt_plans"."ended_at")) AND (("debt_plans"."status" = 'ended') = ("debt_plans"."ended_at" IS NOT NULL))),
	CONSTRAINT "debt_plans_created_at" CHECK(("debt_plans"."created_at" IS NULL OR (substr("debt_plans"."created_at", 11, 1) = 'T'
		AND substr("debt_plans"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("debt_plans"."created_at", 1, 10)) IS substr("debt_plans"."created_at", 1, 10)
		AND substr("debt_plans"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("debt_plans"."created_at", 12, 8)) IS substr("debt_plans"."created_at", 12, 8)
		AND ((length("debt_plans"."created_at") = 20 AND substr("debt_plans"."created_at", 20, 1) = 'Z')
			OR (length("debt_plans"."created_at") BETWEEN 22 AND 30 AND substr("debt_plans"."created_at", 20, 1) = '.' AND substr("debt_plans"."created_at", -1) = 'Z'
				AND substr("debt_plans"."created_at", 21, length("debt_plans"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "debt_plans"."created_at" IS NOT NULL),
	CONSTRAINT "debt_plans_updated_at" CHECK(("debt_plans"."updated_at" IS NULL OR (substr("debt_plans"."updated_at", 11, 1) = 'T'
		AND substr("debt_plans"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("debt_plans"."updated_at", 1, 10)) IS substr("debt_plans"."updated_at", 1, 10)
		AND substr("debt_plans"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("debt_plans"."updated_at", 12, 8)) IS substr("debt_plans"."updated_at", 12, 8)
		AND ((length("debt_plans"."updated_at") = 20 AND substr("debt_plans"."updated_at", 20, 1) = 'Z')
			OR (length("debt_plans"."updated_at") BETWEEN 22 AND 30 AND substr("debt_plans"."updated_at", 20, 1) = '.' AND substr("debt_plans"."updated_at", -1) = 'Z'
				AND substr("debt_plans"."updated_at", 21, length("debt_plans"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND "debt_plans"."updated_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `debt_plans_recurring_idx` ON `debt_plans` (`recurring_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `debt_plans_one_active_idx` ON `debt_plans` (`status`) WHERE "debt_plans"."status" = 'active';--> statement-breakpoint
--> statement-breakpoint
ALTER TABLE `debts` ADD `plan_id` text REFERENCES `debt_plans`(`id`) CONSTRAINT "debts_plan" CHECK(`plan_id` IS NULL OR (`kind` IN ('revolving', 'installment') AND `recurring_id` IS NULL));--> statement-breakpoint
CREATE INDEX `debts_plan_idx` ON `debts` (`plan_id`);--> statement-breakpoint
CREATE TRIGGER `debt_plans_no_delete` BEFORE DELETE ON `debt_plans` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `debt_plans_no_replace` BEFORE INSERT ON `debt_plans` WHEN EXISTS (SELECT 1 FROM `debt_plans` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `debt_plans_id_fixed` BEFORE UPDATE OF `id` ON `debt_plans` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `debt_plans_ended_final` BEFORE UPDATE OF `status` ON `debt_plans` WHEN OLD.status = 'ended' BEGIN SELECT RAISE(ABORT, 'A plan that has ended is final: it never starts again'); END;
