-- One planned date of a recurring item, changed or skipped on its own (docs/money-rules.md, MR-251 to MR-253): one append-only row per
-- press. `occurrence_date` is the schedule's own day (what an entry's scheduled_date names). The newest row for an (item, day) is in
-- force; `restore` takes a change away. The recurring row is never touched. No UPDATE, no DELETE, no REPLACE over an existing id.
CREATE TABLE `occurrence_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`request_id` text NOT NULL,
	`recurring_id` text NOT NULL,
	`occurrence_date` text NOT NULL,
	`action` text NOT NULL,
	`amount_cents` integer,
	`name` text,
	`new_date` text,
	`changed_by` text NOT NULL,
	`changed_at` text NOT NULL,
	FOREIGN KEY (`recurring_id`) REFERENCES `recurring`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`changed_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "occurrence_changes_action" CHECK("occurrence_changes"."action" IN ('skip', 'override', 'restore')),
	CONSTRAINT "occurrence_changes_occurrence_date" CHECK("occurrence_changes"."occurrence_date" IS NOT NULL AND ("occurrence_changes"."occurrence_date" IS NULL OR ("occurrence_changes"."occurrence_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("occurrence_changes"."occurrence_date") IS "occurrence_changes"."occurrence_date"))),
	CONSTRAINT "occurrence_changes_new_date" CHECK(("occurrence_changes"."new_date" IS NULL OR ("occurrence_changes"."new_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("occurrence_changes"."new_date") IS "occurrence_changes"."new_date"))),
	CONSTRAINT "occurrence_changes_amount" CHECK(("occurrence_changes"."amount_cents" IS NULL OR (typeof("occurrence_changes"."amount_cents") = 'integer' AND "occurrence_changes"."amount_cents" BETWEEN -9007199254740991 AND 9007199254740991))),
	CONSTRAINT "occurrence_changes_shape" CHECK(CASE "occurrence_changes"."action"
				WHEN 'override' THEN ("occurrence_changes"."amount_cents" IS NOT NULL OR "occurrence_changes"."name" IS NOT NULL OR "occurrence_changes"."new_date" IS NOT NULL) AND "occurrence_changes"."amount_cents" IS NOT 0
				ELSE "occurrence_changes"."amount_cents" IS NULL AND "occurrence_changes"."name" IS NULL AND "occurrence_changes"."new_date" IS NULL END),
	CONSTRAINT "occurrence_changes_name" CHECK("occurrence_changes"."name" IS NULL OR length("occurrence_changes"."name") BETWEEN 1 AND 100),
	CONSTRAINT "occurrence_changes_changed_at" CHECK(("occurrence_changes"."changed_at" IS NULL OR (substr("occurrence_changes"."changed_at", 11, 1) = 'T'
		AND substr("occurrence_changes"."changed_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("occurrence_changes"."changed_at", 1, 10)) IS substr("occurrence_changes"."changed_at", 1, 10)
		AND substr("occurrence_changes"."changed_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("occurrence_changes"."changed_at", 12, 8)) IS substr("occurrence_changes"."changed_at", 12, 8)
		AND ((length("occurrence_changes"."changed_at") = 20 AND substr("occurrence_changes"."changed_at", 20, 1) = 'Z')
			OR (length("occurrence_changes"."changed_at") BETWEEN 22 AND 30 AND substr("occurrence_changes"."changed_at", 20, 1) = '.' AND substr("occurrence_changes"."changed_at", -1) = 'Z'
				AND substr("occurrence_changes"."changed_at", 21, length("occurrence_changes"."changed_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "occurrence_changes_request" CHECK(length("occurrence_changes"."request_id") BETWEEN 8 AND 58)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `occurrence_changes_request_idx` ON `occurrence_changes` (`request_id`);--> statement-breakpoint
CREATE INDEX `occurrence_changes_occurrence_idx` ON `occurrence_changes` (`recurring_id`,`occurrence_date`,`id`);
--> statement-breakpoint
CREATE TRIGGER `occurrence_changes_no_delete` BEFORE DELETE ON `occurrence_changes` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `occurrence_changes_no_update` BEFORE UPDATE ON `occurrence_changes` BEGIN SELECT RAISE(ABORT, 'This log is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `occurrence_changes_no_replace` BEFORE INSERT ON `occurrence_changes` WHEN EXISTS (SELECT 1 FROM `occurrence_changes` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
