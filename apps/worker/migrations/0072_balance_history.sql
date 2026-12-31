CREATE TABLE `balance_history` (
	`kind` text NOT NULL,
	`item_id` text NOT NULL,
	`day` text NOT NULL,
	`cents` integer NOT NULL,
	`as_of` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`kind`, `item_id`, `day`),
	CONSTRAINT "balance_history_kind" CHECK("balance_history"."kind" IN ('account', 'debt', 'college')),
	CONSTRAINT "balance_history_day" CHECK(("balance_history"."day" IS NULL OR ("balance_history"."day" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("balance_history"."day") IS "balance_history"."day")) AND "balance_history"."day" IS NOT NULL),
	CONSTRAINT "balance_history_as_of" CHECK(("balance_history"."as_of" IS NULL OR ("balance_history"."as_of" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("balance_history"."as_of") IS "balance_history"."as_of")) AND "balance_history"."as_of" IS NOT NULL),
	CONSTRAINT "balance_history_cents" CHECK(("balance_history"."cents" IS NULL OR (typeof("balance_history"."cents") = 'integer' AND "balance_history"."cents" BETWEEN -9007199254740991 AND 9007199254740991))),
	CONSTRAINT "balance_history_updated_at" CHECK(("balance_history"."updated_at" IS NULL OR (substr("balance_history"."updated_at", 11, 1) = 'T'
		AND substr("balance_history"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("balance_history"."updated_at", 1, 10)) IS substr("balance_history"."updated_at", 1, 10)
		AND substr("balance_history"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("balance_history"."updated_at", 12, 8)) IS substr("balance_history"."updated_at", 12, 8)
		AND ((length("balance_history"."updated_at") = 20 AND substr("balance_history"."updated_at", 20, 1) = 'Z')
			OR (length("balance_history"."updated_at") BETWEEN 22 AND 30 AND substr("balance_history"."updated_at", 20, 1) = '.' AND substr("balance_history"."updated_at", -1) = 'Z'
				AND substr("balance_history"."updated_at", 21, length("balance_history"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND "balance_history"."updated_at" IS NOT NULL)
);
--> statement-breakpoint
-- What something held on a day is history: never deleted or replaced, and a later tick that day only rewrites the figure (MR-642).
CREATE TRIGGER `balance_history_no_delete` BEFORE DELETE ON `balance_history` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `balance_history_no_replace` BEFORE INSERT ON `balance_history` WHEN EXISTS (SELECT 1 FROM `balance_history` WHERE kind = NEW.kind AND item_id = NEW.item_id AND day = NEW.day) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `balance_history_key_fixed` BEFORE UPDATE OF `kind`, `item_id`, `day` ON `balance_history` BEGIN SELECT RAISE(ABORT, 'A balance keeps what it is for and its day'); END;
