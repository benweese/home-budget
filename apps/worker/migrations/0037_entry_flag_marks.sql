-- "Look at this later" marks on Ledger lines (docs/flags.md, MR-248 to MR-250): one append-only row per press. A `marked` = 1 row puts a
-- mark on a line, a `marked` = 0 row takes it off, and the newest row for an entry says which. Household-wide. The row's own id is
-- what its flag's id is made from. `entry_id` is not a foreign key: a Ledger Remove really deletes a Planned or Charged line, and this
-- log is never deleted. No UPDATE, no DELETE, no REPLACE over an existing id.
CREATE TABLE `entry_flag_marks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`request_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`marked` integer NOT NULL,
	`marked_by` text NOT NULL,
	`requested_at` text NOT NULL,
	FOREIGN KEY (`marked_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "entry_flag_marks_marked" CHECK(("entry_flag_marks"."marked" IS NULL OR "entry_flag_marks"."marked" IN (0, 1))),
	CONSTRAINT "entry_flag_marks_requested_at" CHECK(("entry_flag_marks"."requested_at" IS NULL OR (substr("entry_flag_marks"."requested_at", 11, 1) = 'T'
		AND substr("entry_flag_marks"."requested_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("entry_flag_marks"."requested_at", 1, 10)) IS substr("entry_flag_marks"."requested_at", 1, 10)
		AND substr("entry_flag_marks"."requested_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("entry_flag_marks"."requested_at", 12, 8)) IS substr("entry_flag_marks"."requested_at", 12, 8)
		AND ((length("entry_flag_marks"."requested_at") = 20 AND substr("entry_flag_marks"."requested_at", 20, 1) = 'Z')
			OR (length("entry_flag_marks"."requested_at") BETWEEN 22 AND 30 AND substr("entry_flag_marks"."requested_at", 20, 1) = '.' AND substr("entry_flag_marks"."requested_at", -1) = 'Z'
				AND substr("entry_flag_marks"."requested_at", 21, length("entry_flag_marks"."requested_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "entry_flag_marks_request" CHECK(length("entry_flag_marks"."request_id") BETWEEN 8 AND 58),
	CONSTRAINT "entry_flag_marks_entry" CHECK(length("entry_flag_marks"."entry_id") BETWEEN 1 AND 64)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `entry_flag_marks_request_idx` ON `entry_flag_marks` (`request_id`);--> statement-breakpoint
CREATE INDEX `entry_flag_marks_entry_idx` ON `entry_flag_marks` (`entry_id`,`id`);
--> statement-breakpoint
CREATE TRIGGER `entry_flag_marks_no_delete` BEFORE DELETE ON `entry_flag_marks` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `entry_flag_marks_no_update` BEFORE UPDATE ON `entry_flag_marks` BEGIN SELECT RAISE(ABORT, 'This log is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `entry_flag_marks_no_replace` BEFORE INSERT ON `entry_flag_marks` WHEN EXISTS (SELECT 1 FROM `entry_flag_marks` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
