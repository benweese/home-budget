-- Savings plans (MR-220 to MR-226, ADR 0029): a GOAL is an attribute of an envelope, and what is set aside for it is a row per amount.
-- Additive only, and the envelopes table is NOT rebuilt (a rebuild would drop its guard triggers, 0001 and 0002): seven nullable
-- columns are added in place. All null = a plain envelope, exactly as before, so nothing changes until a plan is made, and the
-- columns can be left unread without harm. A goal sits on a custom envelope; a private one on a private budget envelope (a fund
-- can't be private). `custom_cents` of a plan's envelope is what is set aside so far: the Worker keeps it equal to the opening
-- amount plus every live `plan_deposits` row, in the same batch as the row.
CREATE TABLE `plan_deposits` (
	`id` text PRIMARY KEY NOT NULL,
	`envelope_id` text NOT NULL,
	`day` text NOT NULL,
	`cents` integer NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`by_person_id` text NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`by_person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "plan_deposits_cents" CHECK(("plan_deposits"."cents" IS NULL OR (typeof("plan_deposits"."cents") = 'integer' AND "plan_deposits"."cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "plan_deposits"."cents" > 0),
	CONSTRAINT "plan_deposits_day" CHECK(("plan_deposits"."day" IS NULL OR ("plan_deposits"."day" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("plan_deposits"."day") IS "plan_deposits"."day")) AND "plan_deposits"."day" IS NOT NULL),
	CONSTRAINT "plan_deposits_created_at" CHECK(("plan_deposits"."created_at" IS NULL OR (substr("plan_deposits"."created_at", 11, 1) = 'T'
		AND substr("plan_deposits"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("plan_deposits"."created_at", 1, 10)) IS substr("plan_deposits"."created_at", 1, 10)
		AND substr("plan_deposits"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("plan_deposits"."created_at", 12, 8)) IS substr("plan_deposits"."created_at", 12, 8)
		AND ((length("plan_deposits"."created_at") = 20 AND substr("plan_deposits"."created_at", 20, 1) = 'Z')
			OR (length("plan_deposits"."created_at") BETWEEN 22 AND 30 AND substr("plan_deposits"."created_at", 20, 1) = '.' AND substr("plan_deposits"."created_at", -1) = 'Z'
				AND substr("plan_deposits"."created_at", 21, length("plan_deposits"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "plan_deposits_archived_at" CHECK(("plan_deposits"."archived_at" IS NULL OR (substr("plan_deposits"."archived_at", 11, 1) = 'T'
		AND substr("plan_deposits"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("plan_deposits"."archived_at", 1, 10)) IS substr("plan_deposits"."archived_at", 1, 10)
		AND substr("plan_deposits"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("plan_deposits"."archived_at", 12, 8)) IS substr("plan_deposits"."archived_at", 12, 8)
		AND ((length("plan_deposits"."archived_at") = 20 AND substr("plan_deposits"."archived_at", 20, 1) = 'Z')
			OR (length("plan_deposits"."archived_at") BETWEEN 22 AND 30 AND substr("plan_deposits"."archived_at", 20, 1) = '.' AND substr("plan_deposits"."archived_at", -1) = 'Z'
				AND substr("plan_deposits"."archived_at", 21, length("plan_deposits"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE INDEX `plan_deposits_envelope` ON `plan_deposits` (`envelope_id`);
--> statement-breakpoint
ALTER TABLE `envelopes` ADD `goal_target_cents` integer CONSTRAINT "envelopes_goal" CHECK(`goal_target_cents` IS NULL OR (typeof("envelopes"."goal_target_cents") = 'integer' AND `goal_target_cents` BETWEEN 1 AND 9007199254740991 AND `cadence` = 'custom' AND `built_in` = 0));
--> statement-breakpoint
ALTER TABLE `envelopes` ADD `goal_target_date` text CONSTRAINT "envelopes_goal_date" CHECK(`goal_target_date` IS NULL OR (`goal_target_cents` IS NOT NULL AND `goal_target_date` GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(`goal_target_date`) IS `goal_target_date`));
--> statement-breakpoint
ALTER TABLE `envelopes` ADD `goal_plan_cents` integer CONSTRAINT "envelopes_goal_plan" CHECK(`goal_plan_cents` IS NULL OR (`goal_target_cents` IS NOT NULL AND typeof("envelopes"."goal_plan_cents") = 'integer' AND `goal_plan_cents` BETWEEN 1 AND 9007199254740991));
--> statement-breakpoint
ALTER TABLE `envelopes` ADD `goal_period` text CONSTRAINT "envelopes_goal_period" CHECK(`goal_period` IS NULL OR (`goal_target_cents` IS NOT NULL AND `goal_period` IN ('paycheck', 'week')));
--> statement-breakpoint
ALTER TABLE `envelopes` ADD `goal_opening_cents` integer CONSTRAINT "envelopes_goal_opening" CHECK(`goal_opening_cents` IS NULL OR (`goal_target_cents` IS NOT NULL AND typeof("envelopes"."goal_opening_cents") = 'integer' AND `goal_opening_cents` BETWEEN 0 AND 9007199254740991));
--> statement-breakpoint
ALTER TABLE `envelopes` ADD `goal_note` text CONSTRAINT "envelopes_goal_note" CHECK(`goal_note` IS NULL OR `goal_target_cents` IS NOT NULL);
--> statement-breakpoint
ALTER TABLE `envelopes` ADD `goal_private` integer CONSTRAINT "envelopes_goal_private" CHECK((`goal_target_cents` IS NULL AND `goal_private` IS NULL) OR (`goal_target_cents` IS NOT NULL AND `goal_plan_cents` IS NOT NULL AND `goal_period` IS NOT NULL AND `goal_opening_cents` IS NOT NULL AND `goal_private` IN (0, 1) AND (`goal_private` = 0 OR (`kind` = 'budget' AND `private` = 1))));
--> statement-breakpoint
CREATE TRIGGER `plan_deposits_no_delete` BEFORE DELETE ON `plan_deposits` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `plan_deposits_no_replace` BEFORE INSERT ON `plan_deposits` WHEN EXISTS (SELECT 1 FROM `plan_deposits` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `plan_deposits_id_fixed` BEFORE UPDATE OF `id` ON `plan_deposits` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
