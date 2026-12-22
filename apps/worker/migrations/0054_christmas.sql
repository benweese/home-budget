CREATE TABLE `christmas_budgets` (
	`year` integer NOT NULL,
	`buyer` text NOT NULL,
	`cents` integer NOT NULL,
	`set_by` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`year`, `buyer`),
	FOREIGN KEY (`set_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "christmas_budgets_year" CHECK("christmas_budgets"."year" BETWEEN 2020 AND 2100),
	CONSTRAINT "christmas_budgets_buyer" CHECK("christmas_budgets"."buyer" IN ('santa', 'family', 'fund', 'secret_santa')),
	CONSTRAINT "christmas_budgets_cents" CHECK(("christmas_budgets"."cents" IS NULL OR (typeof("christmas_budgets"."cents") = 'integer' AND "christmas_budgets"."cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "christmas_budgets"."cents" BETWEEN 0 AND 100000000),
	CONSTRAINT "christmas_budgets_updated_at" CHECK(("christmas_budgets"."updated_at" IS NULL OR (substr("christmas_budgets"."updated_at", 11, 1) = 'T'
		AND substr("christmas_budgets"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("christmas_budgets"."updated_at", 1, 10)) IS substr("christmas_budgets"."updated_at", 1, 10)
		AND substr("christmas_budgets"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("christmas_budgets"."updated_at", 12, 8)) IS substr("christmas_budgets"."updated_at", 12, 8)
		AND ((length("christmas_budgets"."updated_at") = 20 AND substr("christmas_budgets"."updated_at", 20, 1) = 'Z')
			OR (length("christmas_budgets"."updated_at") BETWEEN 22 AND 30 AND substr("christmas_budgets"."updated_at", 20, 1) = '.' AND substr("christmas_budgets"."updated_at", -1) = 'Z'
				AND substr("christmas_budgets"."updated_at", 21, length("christmas_budgets"."updated_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE TABLE `christmas_gifts` (
	`id` text PRIMARY KEY NOT NULL,
	`year` integer NOT NULL,
	`recipient` text NOT NULL,
	`item` text NOT NULL,
	`planned_cents` integer NOT NULL,
	`actual_cents` integer,
	`buyer` text NOT NULL,
	`purchased_on` text,
	`note` text,
	`fund_id` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`fund_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "christmas_gifts_year" CHECK("christmas_gifts"."year" BETWEEN 2020 AND 2100),
	CONSTRAINT "christmas_gifts_recipient" CHECK(length(trim("christmas_gifts"."recipient")) BETWEEN 1 AND 60),
	CONSTRAINT "christmas_gifts_item" CHECK(length(trim("christmas_gifts"."item")) BETWEEN 1 AND 120),
	CONSTRAINT "christmas_gifts_planned" CHECK(("christmas_gifts"."planned_cents" IS NULL OR (typeof("christmas_gifts"."planned_cents") = 'integer' AND "christmas_gifts"."planned_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "christmas_gifts"."planned_cents" BETWEEN 1 AND 100000000),
	CONSTRAINT "christmas_gifts_actual" CHECK(("christmas_gifts"."actual_cents" IS NULL OR (typeof("christmas_gifts"."actual_cents") = 'integer' AND "christmas_gifts"."actual_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND ("christmas_gifts"."actual_cents" IS NULL OR "christmas_gifts"."actual_cents" BETWEEN 1 AND 100000000)),
	CONSTRAINT "christmas_gifts_buyer" CHECK("christmas_gifts"."buyer" IN ('santa', 'family', 'fund', 'secret_santa')),
	CONSTRAINT "christmas_gifts_purchased_on" CHECK(("christmas_gifts"."purchased_on" IS NULL OR ("christmas_gifts"."purchased_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("christmas_gifts"."purchased_on") IS "christmas_gifts"."purchased_on"))),
	CONSTRAINT "christmas_gifts_actual_needs_purchase" CHECK("christmas_gifts"."actual_cents" IS NULL OR "christmas_gifts"."purchased_on" IS NOT NULL),
	CONSTRAINT "christmas_gifts_note" CHECK("christmas_gifts"."note" IS NULL OR length(trim("christmas_gifts"."note")) BETWEEN 1 AND 200),
	CONSTRAINT "christmas_gifts_fund_buyer" CHECK("christmas_gifts"."fund_id" IS NULL OR "christmas_gifts"."buyer" IS 'fund'),
	CONSTRAINT "christmas_gifts_created_at" CHECK(("christmas_gifts"."created_at" IS NULL OR (substr("christmas_gifts"."created_at", 11, 1) = 'T'
		AND substr("christmas_gifts"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("christmas_gifts"."created_at", 1, 10)) IS substr("christmas_gifts"."created_at", 1, 10)
		AND substr("christmas_gifts"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("christmas_gifts"."created_at", 12, 8)) IS substr("christmas_gifts"."created_at", 12, 8)
		AND ((length("christmas_gifts"."created_at") = 20 AND substr("christmas_gifts"."created_at", 20, 1) = 'Z')
			OR (length("christmas_gifts"."created_at") BETWEEN 22 AND 30 AND substr("christmas_gifts"."created_at", 20, 1) = '.' AND substr("christmas_gifts"."created_at", -1) = 'Z'
				AND substr("christmas_gifts"."created_at", 21, length("christmas_gifts"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "christmas_gifts_archived_at" CHECK(("christmas_gifts"."archived_at" IS NULL OR (substr("christmas_gifts"."archived_at", 11, 1) = 'T'
		AND substr("christmas_gifts"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("christmas_gifts"."archived_at", 1, 10)) IS substr("christmas_gifts"."archived_at", 1, 10)
		AND substr("christmas_gifts"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("christmas_gifts"."archived_at", 12, 8)) IS substr("christmas_gifts"."archived_at", 12, 8)
		AND ((length("christmas_gifts"."archived_at") = 20 AND substr("christmas_gifts"."archived_at", 20, 1) = 'Z')
			OR (length("christmas_gifts"."archived_at") BETWEEN 22 AND 30 AND substr("christmas_gifts"."archived_at", 20, 1) = '.' AND substr("christmas_gifts"."archived_at", -1) = 'Z'
				AND substr("christmas_gifts"."archived_at", 21, length("christmas_gifts"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE INDEX `christmas_gifts_year_idx` ON `christmas_gifts` (`year`,`id`);--> statement-breakpoint
CREATE TABLE `christmas_seasons` (
	`year` integer PRIMARY KEY NOT NULL,
	`closed_on` text NOT NULL,
	`closed_by` text NOT NULL,
	`closed_at` text NOT NULL,
	FOREIGN KEY (`closed_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "christmas_seasons_year" CHECK("christmas_seasons"."year" BETWEEN 2020 AND 2100),
	CONSTRAINT "christmas_seasons_closed_on" CHECK("christmas_seasons"."closed_on" IS NOT NULL AND ("christmas_seasons"."closed_on" IS NULL OR ("christmas_seasons"."closed_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("christmas_seasons"."closed_on") IS "christmas_seasons"."closed_on"))),
	CONSTRAINT "christmas_seasons_closed_at" CHECK(("christmas_seasons"."closed_at" IS NULL OR (substr("christmas_seasons"."closed_at", 11, 1) = 'T'
		AND substr("christmas_seasons"."closed_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("christmas_seasons"."closed_at", 1, 10)) IS substr("christmas_seasons"."closed_at", 1, 10)
		AND substr("christmas_seasons"."closed_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("christmas_seasons"."closed_at", 12, 8)) IS substr("christmas_seasons"."closed_at", 12, 8)
		AND ((length("christmas_seasons"."closed_at") = 20 AND substr("christmas_seasons"."closed_at", 20, 1) = 'Z')
			OR (length("christmas_seasons"."closed_at") BETWEEN 22 AND 30 AND substr("christmas_seasons"."closed_at", 20, 1) = '.' AND substr("christmas_seasons"."closed_at", -1) = 'Z'
				AND substr("christmas_seasons"."closed_at", 21, length("christmas_seasons"."closed_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
-- The guards every history table has. A gift is never deleted (a removed one is archived), never replaced, and its id, year, who added it and when never change.
CREATE TRIGGER `christmas_gifts_no_delete` BEFORE DELETE ON `christmas_gifts` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_gifts_no_replace` BEFORE INSERT ON `christmas_gifts` WHEN EXISTS (SELECT 1 FROM `christmas_gifts` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_gifts_id_fixed` BEFORE UPDATE OF `id`, `year` ON `christmas_gifts` BEGIN SELECT RAISE(ABORT, 'A gift keeps its id and its year'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_gifts_created_fixed` BEFORE UPDATE OF `created_by`, `created_at` ON `christmas_gifts` BEGIN SELECT RAISE(ABORT, 'Who added a gift and when never change'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_gifts_archived_once` BEFORE UPDATE OF `archived_at` ON `christmas_gifts` WHEN OLD.archived_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'A removed or archived gift stays archived'); END;
--> statement-breakpoint
-- A closed season is read-only in the database too: no gift is added to it or changed in it, and no budget is set.
CREATE TRIGGER `christmas_gifts_closed_insert` BEFORE INSERT ON `christmas_gifts` WHEN EXISTS (SELECT 1 FROM `christmas_seasons` WHERE year = NEW.year) BEGIN SELECT RAISE(ABORT, 'A closed season is read-only'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_gifts_closed_update` BEFORE UPDATE ON `christmas_gifts` WHEN EXISTS (SELECT 1 FROM `christmas_seasons` WHERE year = OLD.year) BEGIN SELECT RAISE(ABORT, 'A closed season is read-only'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_budgets_no_delete` BEFORE DELETE ON `christmas_budgets` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_budgets_no_replace` BEFORE INSERT ON `christmas_budgets` WHEN EXISTS (SELECT 1 FROM `christmas_budgets` WHERE year = NEW.year AND buyer = NEW.buyer) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_budgets_key_fixed` BEFORE UPDATE OF `year`, `buyer` ON `christmas_budgets` BEGIN SELECT RAISE(ABORT, 'A budget keeps its year and buyer'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_budgets_closed_insert` BEFORE INSERT ON `christmas_budgets` WHEN EXISTS (SELECT 1 FROM `christmas_seasons` WHERE year = NEW.year) BEGIN SELECT RAISE(ABORT, 'A closed season is read-only'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_budgets_closed_update` BEFORE UPDATE ON `christmas_budgets` WHEN EXISTS (SELECT 1 FROM `christmas_seasons` WHERE year = OLD.year) BEGIN SELECT RAISE(ABORT, 'A closed season is read-only'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_seasons_no_delete` BEFORE DELETE ON `christmas_seasons` BEGIN SELECT RAISE(ABORT, 'A closed season stays closed'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_seasons_no_update` BEFORE UPDATE ON `christmas_seasons` BEGIN SELECT RAISE(ABORT, 'A closed season stays closed'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_seasons_no_replace` BEFORE INSERT ON `christmas_seasons` WHEN EXISTS (SELECT 1 FROM `christmas_seasons` WHERE year = NEW.year) BEGIN SELECT RAISE(ABORT, 'A closed season stays closed'); END;
