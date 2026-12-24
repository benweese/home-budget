-- Christmas buyers become a list the admin keeps (MR-580, MR-581). The three columns that named one of four fixed buyers now point
-- at `christmas_buyers`. SQLite can't drop a CHECK, so those three tables are rebuilt: create, copy every row, drop, rename. Nothing
-- points at them, so D1's foreign keys stay on (checked when the migration commits). Dropping a table drops its triggers, so migration
-- 0060's are made again at the end, after the copy (a closed year's rows must still copy).
PRAGMA defer_foreign_keys = ON;--> statement-breakpoint
CREATE TABLE `christmas_buyers` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`tag` text,
	`sort_order` integer NOT NULL,
	`created_by` text,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "christmas_buyers_name" CHECK(length(trim("christmas_buyers"."name")) BETWEEN 1 AND 30),
	CONSTRAINT "christmas_buyers_tag" CHECK("christmas_buyers"."tag" IS NULL OR length("christmas_buyers"."tag") BETWEEN 1 AND 60),
	CONSTRAINT "christmas_buyers_sort_order" CHECK(typeof("christmas_buyers"."sort_order") = 'integer' AND "christmas_buyers"."sort_order" >= 0),
	CONSTRAINT "christmas_buyers_created_at" CHECK(("christmas_buyers"."created_at" IS NULL OR (substr("christmas_buyers"."created_at", 11, 1) = 'T'
		AND substr("christmas_buyers"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("christmas_buyers"."created_at", 1, 10)) IS substr("christmas_buyers"."created_at", 1, 10)
		AND substr("christmas_buyers"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("christmas_buyers"."created_at", 12, 8)) IS substr("christmas_buyers"."created_at", 12, 8)
		AND ((length("christmas_buyers"."created_at") = 20 AND substr("christmas_buyers"."created_at", 20, 1) = 'Z')
			OR (length("christmas_buyers"."created_at") BETWEEN 22 AND 30 AND substr("christmas_buyers"."created_at", 20, 1) = '.' AND substr("christmas_buyers"."created_at", -1) = 'Z'
				AND substr("christmas_buyers"."created_at", 21, length("christmas_buyers"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "christmas_buyers_archived_at" CHECK(("christmas_buyers"."archived_at" IS NULL OR (substr("christmas_buyers"."archived_at", 11, 1) = 'T'
		AND substr("christmas_buyers"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("christmas_buyers"."archived_at", 1, 10)) IS substr("christmas_buyers"."archived_at", 1, 10)
		AND substr("christmas_buyers"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("christmas_buyers"."archived_at", 12, 8)) IS substr("christmas_buyers"."archived_at", 12, 8)
		AND ((length("christmas_buyers"."archived_at") = 20 AND substr("christmas_buyers"."archived_at", 20, 1) = 'Z')
			OR (length("christmas_buyers"."archived_at") BETWEEN 22 AND 30 AND substr("christmas_buyers"."archived_at", 20, 1) = '.' AND substr("christmas_buyers"."archived_at", -1) = 'Z'
				AND substr("christmas_buyers"."archived_at", 21, length("christmas_buyers"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
INSERT INTO `christmas_buyers` (`id`, `name`, `sort_order`, `created_at`) VALUES
	('santa', 'Santa', 0, '2026-12-24T00:00:00.000Z'),
	('family', 'Family', 1, '2026-12-24T00:00:00.000Z'),
	('fund', 'Fund', 2, '2026-12-24T00:00:00.000Z'),
	('secret_santa', 'Secret Santa', 3, '2026-12-24T00:00:00.000Z');
--> statement-breakpoint
-- The Fund buyer's name and the buyers' tags saved as settings (MR-530, MR-531) are copied: the newest row of each, a blank one being
-- turned off. The settings rows stay as history and are no longer read.
UPDATE `christmas_buyers` SET `name` = COALESCE(NULLIF(trim((SELECT `value` FROM `settings` WHERE `key` = 'christmas_fund_name' ORDER BY `effective_from` DESC LIMIT 1)), ''), `name`) WHERE `id` = 'fund';
--> statement-breakpoint
UPDATE `christmas_buyers` SET `tag` = NULLIF((SELECT `value` FROM `settings` WHERE `key` = 'christmas_tag_' || `christmas_buyers`.`id` ORDER BY `effective_from` DESC LIMIT 1), '');
--> statement-breakpoint
CREATE TABLE `__new_christmas_budgets` (
	`year` integer NOT NULL,
	`buyer` text NOT NULL,
	`cents` integer NOT NULL,
	`set_by` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`year`, `buyer`),
	FOREIGN KEY (`buyer`) REFERENCES `christmas_buyers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`set_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "christmas_budgets_year" CHECK("__new_christmas_budgets"."year" BETWEEN 2020 AND 2100),
	CONSTRAINT "christmas_budgets_cents" CHECK(("__new_christmas_budgets"."cents" IS NULL OR (typeof("__new_christmas_budgets"."cents") = 'integer' AND "__new_christmas_budgets"."cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "__new_christmas_budgets"."cents" BETWEEN 0 AND 100000000),
	CONSTRAINT "christmas_budgets_updated_at" CHECK(("__new_christmas_budgets"."updated_at" IS NULL OR (substr("__new_christmas_budgets"."updated_at", 11, 1) = 'T'
		AND substr("__new_christmas_budgets"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("__new_christmas_budgets"."updated_at", 1, 10)) IS substr("__new_christmas_budgets"."updated_at", 1, 10)
		AND substr("__new_christmas_budgets"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("__new_christmas_budgets"."updated_at", 12, 8)) IS substr("__new_christmas_budgets"."updated_at", 12, 8)
		AND ((length("__new_christmas_budgets"."updated_at") = 20 AND substr("__new_christmas_budgets"."updated_at", 20, 1) = 'Z')
			OR (length("__new_christmas_budgets"."updated_at") BETWEEN 22 AND 30 AND substr("__new_christmas_budgets"."updated_at", 20, 1) = '.' AND substr("__new_christmas_budgets"."updated_at", -1) = 'Z'
				AND substr("__new_christmas_budgets"."updated_at", 21, length("__new_christmas_budgets"."updated_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
INSERT INTO `__new_christmas_budgets`("year", "buyer", "cents", "set_by", "updated_at") SELECT "year", "buyer", "cents", "set_by", "updated_at" FROM `christmas_budgets`;--> statement-breakpoint
DROP TABLE `christmas_budgets`;--> statement-breakpoint
ALTER TABLE `__new_christmas_budgets` RENAME TO `christmas_budgets`;--> statement-breakpoint
CREATE TABLE `__new_christmas_cards` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`delivery` text NOT NULL,
	`address` text,
	`from_buyer` text,
	`note` text,
	`sent_year` integer,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`from_buyer`) REFERENCES `christmas_buyers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "christmas_cards_name" CHECK(length(trim("__new_christmas_cards"."name")) BETWEEN 1 AND 80),
	CONSTRAINT "christmas_cards_delivery" CHECK("__new_christmas_cards"."delivery" IS NOT NULL AND "__new_christmas_cards"."delivery" IN ('email', 'shipping')),
	CONSTRAINT "christmas_cards_address" CHECK("__new_christmas_cards"."address" IS NULL OR length(trim("__new_christmas_cards"."address")) BETWEEN 1 AND 200),
	CONSTRAINT "christmas_cards_note" CHECK("__new_christmas_cards"."note" IS NULL OR length(trim("__new_christmas_cards"."note")) BETWEEN 1 AND 200),
	CONSTRAINT "christmas_cards_sent_year" CHECK("__new_christmas_cards"."sent_year" IS NULL OR "__new_christmas_cards"."sent_year" BETWEEN 2020 AND 2100),
	CONSTRAINT "christmas_cards_created_at" CHECK(("__new_christmas_cards"."created_at" IS NULL OR (substr("__new_christmas_cards"."created_at", 11, 1) = 'T'
		AND substr("__new_christmas_cards"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("__new_christmas_cards"."created_at", 1, 10)) IS substr("__new_christmas_cards"."created_at", 1, 10)
		AND substr("__new_christmas_cards"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("__new_christmas_cards"."created_at", 12, 8)) IS substr("__new_christmas_cards"."created_at", 12, 8)
		AND ((length("__new_christmas_cards"."created_at") = 20 AND substr("__new_christmas_cards"."created_at", 20, 1) = 'Z')
			OR (length("__new_christmas_cards"."created_at") BETWEEN 22 AND 30 AND substr("__new_christmas_cards"."created_at", 20, 1) = '.' AND substr("__new_christmas_cards"."created_at", -1) = 'Z'
				AND substr("__new_christmas_cards"."created_at", 21, length("__new_christmas_cards"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "christmas_cards_archived_at" CHECK(("__new_christmas_cards"."archived_at" IS NULL OR (substr("__new_christmas_cards"."archived_at", 11, 1) = 'T'
		AND substr("__new_christmas_cards"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("__new_christmas_cards"."archived_at", 1, 10)) IS substr("__new_christmas_cards"."archived_at", 1, 10)
		AND substr("__new_christmas_cards"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("__new_christmas_cards"."archived_at", 12, 8)) IS substr("__new_christmas_cards"."archived_at", 12, 8)
		AND ((length("__new_christmas_cards"."archived_at") = 20 AND substr("__new_christmas_cards"."archived_at", 20, 1) = 'Z')
			OR (length("__new_christmas_cards"."archived_at") BETWEEN 22 AND 30 AND substr("__new_christmas_cards"."archived_at", 20, 1) = '.' AND substr("__new_christmas_cards"."archived_at", -1) = 'Z'
				AND substr("__new_christmas_cards"."archived_at", 21, length("__new_christmas_cards"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
INSERT INTO `__new_christmas_cards`("id", "name", "delivery", "address", "from_buyer", "note", "sent_year", "created_by", "created_at", "archived_at") SELECT "id", "name", "delivery", "address", "from_buyer", "note", "sent_year", "created_by", "created_at", "archived_at" FROM `christmas_cards`;--> statement-breakpoint
DROP TABLE `christmas_cards`;--> statement-breakpoint
ALTER TABLE `__new_christmas_cards` RENAME TO `christmas_cards`;--> statement-breakpoint
CREATE TABLE `__new_christmas_gifts` (
	`id` text PRIMARY KEY NOT NULL,
	`year` integer NOT NULL,
	`recipient` text NOT NULL,
	`item` text NOT NULL,
	`links` text DEFAULT '[]' NOT NULL,
	`planned_cents` integer,
	`actual_cents` integer,
	`buyer` text,
	`store` text,
	`purchased_on` text,
	`wrapped` integer DEFAULT false NOT NULL,
	`sent` integer DEFAULT false NOT NULL,
	`note` text,
	`fund_id` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	`receipt_id` text,
	`receipt_line` text,
	FOREIGN KEY (`buyer`) REFERENCES `christmas_buyers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fund_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`receipt_id`) REFERENCES `receipts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "christmas_gifts_year" CHECK("__new_christmas_gifts"."year" BETWEEN 2020 AND 2100),
	CONSTRAINT "christmas_gifts_recipient" CHECK(length(trim("__new_christmas_gifts"."recipient")) BETWEEN 1 AND 60),
	CONSTRAINT "christmas_gifts_item" CHECK(length(trim("__new_christmas_gifts"."item")) BETWEEN 1 AND 120),
	CONSTRAINT "christmas_gifts_planned" CHECK(("__new_christmas_gifts"."planned_cents" IS NULL OR (typeof("__new_christmas_gifts"."planned_cents") = 'integer' AND "__new_christmas_gifts"."planned_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND ("__new_christmas_gifts"."planned_cents" IS NULL OR "__new_christmas_gifts"."planned_cents" BETWEEN 1 AND 100000000)),
	CONSTRAINT "christmas_gifts_links" CHECK(json_valid("__new_christmas_gifts"."links") AND json_type("__new_christmas_gifts"."links") = 'array' AND json_array_length("__new_christmas_gifts"."links") <= 10),
	CONSTRAINT "christmas_gifts_store" CHECK("__new_christmas_gifts"."store" IS NULL OR length(trim("__new_christmas_gifts"."store")) BETWEEN 1 AND 60),
	CONSTRAINT "christmas_gifts_ticks" CHECK(("__new_christmas_gifts"."wrapped" IS NULL OR "__new_christmas_gifts"."wrapped" IN (0, 1)) AND ("__new_christmas_gifts"."sent" IS NULL OR "__new_christmas_gifts"."sent" IN (0, 1))),
	CONSTRAINT "christmas_gifts_actual" CHECK(("__new_christmas_gifts"."actual_cents" IS NULL OR (typeof("__new_christmas_gifts"."actual_cents") = 'integer' AND "__new_christmas_gifts"."actual_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND ("__new_christmas_gifts"."actual_cents" IS NULL OR "__new_christmas_gifts"."actual_cents" BETWEEN 1 AND 100000000)),
	CONSTRAINT "christmas_gifts_purchased_on" CHECK(("__new_christmas_gifts"."purchased_on" IS NULL OR ("__new_christmas_gifts"."purchased_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("__new_christmas_gifts"."purchased_on") IS "__new_christmas_gifts"."purchased_on"))),
	CONSTRAINT "christmas_gifts_actual_needs_purchase" CHECK("__new_christmas_gifts"."actual_cents" IS NULL OR "__new_christmas_gifts"."purchased_on" IS NOT NULL),
	CONSTRAINT "christmas_gifts_note" CHECK("__new_christmas_gifts"."note" IS NULL OR length(trim("__new_christmas_gifts"."note")) BETWEEN 1 AND 200),
	CONSTRAINT "christmas_gifts_fund_buyer" CHECK("__new_christmas_gifts"."fund_id" IS NULL OR "__new_christmas_gifts"."buyer" IS 'fund'),
	CONSTRAINT "christmas_gifts_created_at" CHECK(("__new_christmas_gifts"."created_at" IS NULL OR (substr("__new_christmas_gifts"."created_at", 11, 1) = 'T'
		AND substr("__new_christmas_gifts"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("__new_christmas_gifts"."created_at", 1, 10)) IS substr("__new_christmas_gifts"."created_at", 1, 10)
		AND substr("__new_christmas_gifts"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("__new_christmas_gifts"."created_at", 12, 8)) IS substr("__new_christmas_gifts"."created_at", 12, 8)
		AND ((length("__new_christmas_gifts"."created_at") = 20 AND substr("__new_christmas_gifts"."created_at", 20, 1) = 'Z')
			OR (length("__new_christmas_gifts"."created_at") BETWEEN 22 AND 30 AND substr("__new_christmas_gifts"."created_at", 20, 1) = '.' AND substr("__new_christmas_gifts"."created_at", -1) = 'Z'
				AND substr("__new_christmas_gifts"."created_at", 21, length("__new_christmas_gifts"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "christmas_gifts_archived_at" CHECK(("__new_christmas_gifts"."archived_at" IS NULL OR (substr("__new_christmas_gifts"."archived_at", 11, 1) = 'T'
		AND substr("__new_christmas_gifts"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("__new_christmas_gifts"."archived_at", 1, 10)) IS substr("__new_christmas_gifts"."archived_at", 1, 10)
		AND substr("__new_christmas_gifts"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("__new_christmas_gifts"."archived_at", 12, 8)) IS substr("__new_christmas_gifts"."archived_at", 12, 8)
		AND ((length("__new_christmas_gifts"."archived_at") = 20 AND substr("__new_christmas_gifts"."archived_at", 20, 1) = 'Z')
			OR (length("__new_christmas_gifts"."archived_at") BETWEEN 22 AND 30 AND substr("__new_christmas_gifts"."archived_at", 20, 1) = '.' AND substr("__new_christmas_gifts"."archived_at", -1) = 'Z'
				AND substr("__new_christmas_gifts"."archived_at", 21, length("__new_christmas_gifts"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
INSERT INTO `__new_christmas_gifts`("id", "year", "recipient", "item", "links", "planned_cents", "actual_cents", "buyer", "store", "purchased_on", "wrapped", "sent", "note", "fund_id", "created_by", "created_at", "archived_at", "receipt_id", "receipt_line") SELECT "id", "year", "recipient", "item", "links", "planned_cents", "actual_cents", "buyer", "store", "purchased_on", "wrapped", "sent", "note", "fund_id", "created_by", "created_at", "archived_at", "receipt_id", "receipt_line" FROM `christmas_gifts`;--> statement-breakpoint
DROP TABLE `christmas_gifts`;--> statement-breakpoint
ALTER TABLE `__new_christmas_gifts` RENAME TO `christmas_gifts`;--> statement-breakpoint
CREATE INDEX `christmas_gifts_year_idx` ON `christmas_gifts` (`year`,`id`);
--> statement-breakpoint
-- A buyer is never deleted (a removed one is archived, and can be restored), never replaced, and its id, who added it and when never change.
CREATE TRIGGER `christmas_buyers_no_delete` BEFORE DELETE ON `christmas_buyers` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_buyers_no_replace` BEFORE INSERT ON `christmas_buyers` WHEN EXISTS (SELECT 1 FROM `christmas_buyers` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_buyers_id_fixed` BEFORE UPDATE OF `id` ON `christmas_buyers` BEGIN SELECT RAISE(ABORT, 'A buyer keeps its id'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_buyers_created_fixed` BEFORE UPDATE OF `created_by`, `created_at` ON `christmas_buyers` BEGIN SELECT RAISE(ABORT, 'Who added a buyer and when never change'); END;
--> statement-breakpoint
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
CREATE TRIGGER `christmas_cards_no_delete` BEFORE DELETE ON `christmas_cards` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_cards_no_replace` BEFORE INSERT ON `christmas_cards` WHEN EXISTS (SELECT 1 FROM `christmas_cards` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_cards_id_fixed` BEFORE UPDATE OF `id` ON `christmas_cards` BEGIN SELECT RAISE(ABORT, 'A card keeps its id'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_cards_created_fixed` BEFORE UPDATE OF `created_by`, `created_at` ON `christmas_cards` BEGIN SELECT RAISE(ABORT, 'Who added a card and when never change'); END;
--> statement-breakpoint
CREATE TRIGGER `christmas_cards_archived_once` BEFORE UPDATE OF `archived_at` ON `christmas_cards` WHEN OLD.archived_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'A removed card stays removed'); END;
