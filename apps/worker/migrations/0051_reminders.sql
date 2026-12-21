CREATE TABLE `reminders` (
	`id` text PRIMARY KEY NOT NULL,
	`text` text NOT NULL,
	`due_on` text NOT NULL,
	`done_at` text,
	`notified_at` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "reminders_text" CHECK(length(trim("reminders"."text")) BETWEEN 1 AND 200),
	CONSTRAINT "reminders_due" CHECK("reminders"."due_on" IS NOT NULL AND ("reminders"."due_on" IS NULL OR ("reminders"."due_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("reminders"."due_on") IS "reminders"."due_on"))),
	CONSTRAINT "reminders_done_at" CHECK(("reminders"."done_at" IS NULL OR (substr("reminders"."done_at", 11, 1) = 'T'
		AND substr("reminders"."done_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("reminders"."done_at", 1, 10)) IS substr("reminders"."done_at", 1, 10)
		AND substr("reminders"."done_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("reminders"."done_at", 12, 8)) IS substr("reminders"."done_at", 12, 8)
		AND ((length("reminders"."done_at") = 20 AND substr("reminders"."done_at", 20, 1) = 'Z')
			OR (length("reminders"."done_at") BETWEEN 22 AND 30 AND substr("reminders"."done_at", 20, 1) = '.' AND substr("reminders"."done_at", -1) = 'Z'
				AND substr("reminders"."done_at", 21, length("reminders"."done_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "reminders_notified_at" CHECK(("reminders"."notified_at" IS NULL OR (substr("reminders"."notified_at", 11, 1) = 'T'
		AND substr("reminders"."notified_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("reminders"."notified_at", 1, 10)) IS substr("reminders"."notified_at", 1, 10)
		AND substr("reminders"."notified_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("reminders"."notified_at", 12, 8)) IS substr("reminders"."notified_at", 12, 8)
		AND ((length("reminders"."notified_at") = 20 AND substr("reminders"."notified_at", 20, 1) = 'Z')
			OR (length("reminders"."notified_at") BETWEEN 22 AND 30 AND substr("reminders"."notified_at", 20, 1) = '.' AND substr("reminders"."notified_at", -1) = 'Z'
				AND substr("reminders"."notified_at", 21, length("reminders"."notified_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "reminders_created_at" CHECK(("reminders"."created_at" IS NULL OR (substr("reminders"."created_at", 11, 1) = 'T'
		AND substr("reminders"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("reminders"."created_at", 1, 10)) IS substr("reminders"."created_at", 1, 10)
		AND substr("reminders"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("reminders"."created_at", 12, 8)) IS substr("reminders"."created_at", 12, 8)
		AND ((length("reminders"."created_at") = 20 AND substr("reminders"."created_at", 20, 1) = 'Z')
			OR (length("reminders"."created_at") BETWEEN 22 AND 30 AND substr("reminders"."created_at", 20, 1) = '.' AND substr("reminders"."created_at", -1) = 'Z'
				AND substr("reminders"."created_at", 21, length("reminders"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "reminders_archived_at" CHECK(("reminders"."archived_at" IS NULL OR (substr("reminders"."archived_at", 11, 1) = 'T'
		AND substr("reminders"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("reminders"."archived_at", 1, 10)) IS substr("reminders"."archived_at", 1, 10)
		AND substr("reminders"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("reminders"."archived_at", 12, 8)) IS substr("reminders"."archived_at", 12, 8)
		AND ((length("reminders"."archived_at") = 20 AND substr("reminders"."archived_at", 20, 1) = 'Z')
			OR (length("reminders"."archived_at") BETWEEN 22 AND 30 AND substr("reminders"."archived_at", 20, 1) = '.' AND substr("reminders"."archived_at", -1) = 'Z'
				AND substr("reminders"."archived_at", 21, length("reminders"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
-- The guards every history table has: never deleted (a removed reminder is archived), never replaced, the id and who added it never change.
CREATE TRIGGER `reminders_no_delete` BEFORE DELETE ON `reminders` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `reminders_no_replace` BEFORE INSERT ON `reminders` WHEN EXISTS (SELECT 1 FROM `reminders` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `reminders_id_fixed` BEFORE UPDATE OF `id` ON `reminders` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `reminders_created_fixed` BEFORE UPDATE OF `created_by`, `created_at` ON `reminders` BEGIN SELECT RAISE(ABORT, 'Who added a reminder and when never change'); END;
--> statement-breakpoint
CREATE TRIGGER `reminders_archived_once` BEFORE UPDATE OF `archived_at` ON `reminders` WHEN OLD.archived_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'A removed reminder stays removed'); END;
