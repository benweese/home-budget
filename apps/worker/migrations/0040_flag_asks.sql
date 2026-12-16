CREATE TABLE `flag_asks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`request_id` text NOT NULL,
	`flag_id` text NOT NULL,
	`asked_by` text NOT NULL,
	`at` text NOT NULL,
	FOREIGN KEY (`asked_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "flag_asks_at" CHECK(("flag_asks"."at" IS NULL OR (substr("flag_asks"."at", 11, 1) = 'T'
		AND substr("flag_asks"."at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("flag_asks"."at", 1, 10)) IS substr("flag_asks"."at", 1, 10)
		AND substr("flag_asks"."at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("flag_asks"."at", 12, 8)) IS substr("flag_asks"."at", 12, 8)
		AND ((length("flag_asks"."at") = 20 AND substr("flag_asks"."at", 20, 1) = 'Z')
			OR (length("flag_asks"."at") BETWEEN 22 AND 30 AND substr("flag_asks"."at", 20, 1) = '.' AND substr("flag_asks"."at", -1) = 'Z'
				AND substr("flag_asks"."at", 21, length("flag_asks"."at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "flag_asks_request" CHECK(length("flag_asks"."request_id") BETWEEN 8 AND 58),
	CONSTRAINT "flag_asks_flag" CHECK(length("flag_asks"."flag_id") BETWEEN 10 AND 64)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `flag_asks_request_idx` ON `flag_asks` (`request_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `flag_asks_flag_idx` ON `flag_asks` (`flag_id`);
--> statement-breakpoint
CREATE TRIGGER `flag_asks_no_delete` BEFORE DELETE ON `flag_asks` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `flag_asks_no_update` BEFORE UPDATE ON `flag_asks` BEGIN SELECT RAISE(ABORT, 'This log is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `flag_asks_no_replace` BEFORE INSERT ON `flag_asks` WHEN EXISTS (SELECT 1 FROM `flag_asks` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
