-- Warning flags a person hid or showed again (docs/flags.md, MR-245): one append-only row per press. A `dismissed` row hides a flag (for good, or
-- through `snooze_until`), an `undone` row shows it again, and the latest row for a flag id is its state. Household-wide: either person
-- hiding a flag hides it for both. The flag id is a hash, never household text. No UPDATE, no DELETE, no REPLACE over an existing id.
CREATE TABLE `flag_dismissals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`request_id` text NOT NULL,
	`flag_id` text NOT NULL,
	`kind` text NOT NULL,
	`snooze_until` text,
	`person_id` text NOT NULL,
	`at` text NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "flag_dismissals_kind" CHECK("flag_dismissals"."kind" IN ('dismissed', 'undone')),
	CONSTRAINT "flag_dismissals_at" CHECK(("flag_dismissals"."at" IS NULL OR (substr("flag_dismissals"."at", 11, 1) = 'T'
		AND substr("flag_dismissals"."at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("flag_dismissals"."at", 1, 10)) IS substr("flag_dismissals"."at", 1, 10)
		AND substr("flag_dismissals"."at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("flag_dismissals"."at", 12, 8)) IS substr("flag_dismissals"."at", 12, 8)
		AND ((length("flag_dismissals"."at") = 20 AND substr("flag_dismissals"."at", 20, 1) = 'Z')
			OR (length("flag_dismissals"."at") BETWEEN 22 AND 30 AND substr("flag_dismissals"."at", 20, 1) = '.' AND substr("flag_dismissals"."at", -1) = 'Z'
				AND substr("flag_dismissals"."at", 21, length("flag_dismissals"."at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "flag_dismissals_snooze_until" CHECK(("flag_dismissals"."snooze_until" IS NULL OR ("flag_dismissals"."snooze_until" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("flag_dismissals"."snooze_until") IS "flag_dismissals"."snooze_until"))),
	CONSTRAINT "flag_dismissals_snooze_kind" CHECK("flag_dismissals"."snooze_until" IS NULL OR "flag_dismissals"."kind" = 'dismissed'),
	CONSTRAINT "flag_dismissals_request" CHECK(length("flag_dismissals"."request_id") BETWEEN 8 AND 58),
	CONSTRAINT "flag_dismissals_flag" CHECK(length("flag_dismissals"."flag_id") BETWEEN 10 AND 64)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `flag_dismissals_request_idx` ON `flag_dismissals` (`request_id`);--> statement-breakpoint
CREATE INDEX `flag_dismissals_flag_idx` ON `flag_dismissals` (`flag_id`,`id`);
--> statement-breakpoint
CREATE TRIGGER `flag_dismissals_no_delete` BEFORE DELETE ON `flag_dismissals` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `flag_dismissals_no_update` BEFORE UPDATE ON `flag_dismissals` BEGIN SELECT RAISE(ABORT, 'This log is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `flag_dismissals_no_replace` BEFORE INSERT ON `flag_dismissals` WHEN EXISTS (SELECT 1 FROM `flag_dismissals` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
