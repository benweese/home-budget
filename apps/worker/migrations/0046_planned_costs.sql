CREATE TABLE `planned_costs` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`kind` text NOT NULL,
	`planned_on` text,
	`event` text,
	`added_by` text NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`added_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "planned_costs_name" CHECK(length(trim("planned_costs"."name")) BETWEEN 1 AND 200),
	CONSTRAINT "planned_costs_amount" CHECK(("planned_costs"."amount_cents" IS NULL OR (typeof("planned_costs"."amount_cents") = 'integer' AND "planned_costs"."amount_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "planned_costs"."amount_cents" BETWEEN 1 AND 100000000),
	CONSTRAINT "planned_costs_kind" CHECK("planned_costs"."kind" IN ('need', 'want')),
	CONSTRAINT "planned_costs_day" CHECK(("planned_costs"."planned_on" IS NULL OR ("planned_costs"."planned_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("planned_costs"."planned_on") IS "planned_costs"."planned_on"))),
	CONSTRAINT "planned_costs_event" CHECK("planned_costs"."event" IS NULL OR length(trim("planned_costs"."event")) BETWEEN 1 AND 120),
	CONSTRAINT "planned_costs_when" CHECK("planned_costs"."planned_on" IS NOT NULL OR "planned_costs"."event" IS NOT NULL),
	CONSTRAINT "planned_costs_created_at" CHECK(("planned_costs"."created_at" IS NULL OR (substr("planned_costs"."created_at", 11, 1) = 'T'
		AND substr("planned_costs"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("planned_costs"."created_at", 1, 10)) IS substr("planned_costs"."created_at", 1, 10)
		AND substr("planned_costs"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("planned_costs"."created_at", 12, 8)) IS substr("planned_costs"."created_at", 12, 8)
		AND ((length("planned_costs"."created_at") = 20 AND substr("planned_costs"."created_at", 20, 1) = 'Z')
			OR (length("planned_costs"."created_at") BETWEEN 22 AND 30 AND substr("planned_costs"."created_at", 20, 1) = '.' AND substr("planned_costs"."created_at", -1) = 'Z'
				AND substr("planned_costs"."created_at", 21, length("planned_costs"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "planned_costs_archived_at" CHECK(("planned_costs"."archived_at" IS NULL OR (substr("planned_costs"."archived_at", 11, 1) = 'T'
		AND substr("planned_costs"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("planned_costs"."archived_at", 1, 10)) IS substr("planned_costs"."archived_at", 1, 10)
		AND substr("planned_costs"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("planned_costs"."archived_at", 12, 8)) IS substr("planned_costs"."archived_at", 12, 8)
		AND ((length("planned_costs"."archived_at") = 20 AND substr("planned_costs"."archived_at", 20, 1) = 'Z')
			OR (length("planned_costs"."archived_at") BETWEEN 22 AND 30 AND substr("planned_costs"."archived_at", 20, 1) = '.' AND substr("planned_costs"."archived_at", -1) = 'Z'
				AND substr("planned_costs"."archived_at", 21, length("planned_costs"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
-- The guards every history table has: never deleted (a removed planned cost is archived), never replaced, the id and who added it never change.
CREATE TRIGGER `planned_costs_no_delete` BEFORE DELETE ON `planned_costs` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `planned_costs_no_replace` BEFORE INSERT ON `planned_costs` WHEN EXISTS (SELECT 1 FROM `planned_costs` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `planned_costs_id_fixed` BEFORE UPDATE OF `id` ON `planned_costs` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `planned_costs_added_by_fixed` BEFORE UPDATE OF `added_by`, `created_at` ON `planned_costs` BEGIN SELECT RAISE(ABORT, 'Who added a planned cost and when never change'); END;
--> statement-breakpoint
CREATE TRIGGER `planned_costs_archived_once` BEFORE UPDATE OF `archived_at` ON `planned_costs` WHEN OLD.archived_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'A removed planned cost stays removed'); END;
