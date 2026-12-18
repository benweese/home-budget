CREATE TABLE `sale_events` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`tag` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`budget_cents` integer NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "sale_events_name" CHECK(length(trim("sale_events"."name")) BETWEEN 1 AND 40),
	CONSTRAINT "sale_events_tag" CHECK(length("sale_events"."tag") BETWEEN 1 AND 30 AND "sale_events"."tag" GLOB '[a-z]*' AND "sale_events"."tag" NOT GLOB '*[^a-z-]*' AND "sale_events"."tag" NOT GLOB '*--*' AND "sale_events"."tag" NOT GLOB '*-'),
	CONSTRAINT "sale_events_dates" CHECK("sale_events"."start_date" IS NOT NULL AND ("sale_events"."start_date" IS NULL OR ("sale_events"."start_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("sale_events"."start_date") IS "sale_events"."start_date")) AND ("sale_events"."end_date" IS NULL OR ("sale_events"."end_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("sale_events"."end_date") IS "sale_events"."end_date")) AND "sale_events"."end_date" >= "sale_events"."start_date" AND julianday("sale_events"."end_date") - julianday("sale_events"."start_date") < 60),
	CONSTRAINT "sale_events_budget" CHECK(typeof("sale_events"."budget_cents") = 'integer' AND "sale_events"."budget_cents" BETWEEN 1 AND 10000000),
	CONSTRAINT "sale_events_created_at" CHECK(("sale_events"."created_at" IS NULL OR (substr("sale_events"."created_at", 11, 1) = 'T'
		AND substr("sale_events"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("sale_events"."created_at", 1, 10)) IS substr("sale_events"."created_at", 1, 10)
		AND substr("sale_events"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("sale_events"."created_at", 12, 8)) IS substr("sale_events"."created_at", 12, 8)
		AND ((length("sale_events"."created_at") = 20 AND substr("sale_events"."created_at", 20, 1) = 'Z')
			OR (length("sale_events"."created_at") BETWEEN 22 AND 30 AND substr("sale_events"."created_at", 20, 1) = '.' AND substr("sale_events"."created_at", -1) = 'Z'
				AND substr("sale_events"."created_at", 21, length("sale_events"."created_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
-- The guards every history table has: never deleted, never replaced, the id never changes. The word never changes either: notes
-- already write it as `#word`, so a new word is a new row. (The same word may be used again by a later event: the Worker checks that
-- the days don't overlap.)
CREATE TRIGGER `sale_events_no_delete` BEFORE DELETE ON `sale_events` BEGIN SELECT RAISE(ABORT, 'Rows are never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `sale_events_no_replace` BEFORE INSERT ON `sale_events` WHEN EXISTS (SELECT 1 FROM `sale_events` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `sale_events_id_fixed` BEFORE UPDATE OF `id` ON `sale_events` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `sale_events_tag_fixed` BEFORE UPDATE OF `tag` ON `sale_events` WHEN NEW.tag IS NOT OLD.tag BEGIN SELECT RAISE(ABORT, 'A sale event word never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `sale_events_created_fixed` BEFORE UPDATE OF `created_at` ON `sale_events` BEGIN SELECT RAISE(ABORT, 'The moment a row was made never changes'); END;
