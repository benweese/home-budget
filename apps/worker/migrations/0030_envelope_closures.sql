-- A weekly envelope closed for one week (docs/money-rules.md, MR-184): one row per envelope and week, "closed" while `reopened_at` is
-- empty. It opens again by itself the week after, so no row is ever cleared or deleted: a reopen fills `reopened_at`, and closing the same
-- week again clears it (the audit log keeps each press). Like the other history tables: no DELETE, no REPLACE over an existing key, and the
-- key never changes. Only a weekly envelope has one (the same rule as its weekly amounts).
CREATE TABLE `envelope_closures` (
	`envelope_id` text NOT NULL,
	`week_start` text NOT NULL,
	`closed_by` text NOT NULL,
	`closed_at` text NOT NULL,
	`reopened_at` text,
	PRIMARY KEY(`envelope_id`, `week_start`),
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`closed_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	-- week_start is the first day of the envelope week (a Tuesday: weeks run Tuesday to Monday in the household's time zone, from
	-- `envelopeWeek`). The CHECK only keeps it a real date; the Worker writes the week holding today and refuses a press for another.
	CONSTRAINT "envelope_closures_week_start" CHECK(("envelope_closures"."week_start" IS NULL OR ("envelope_closures"."week_start" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("envelope_closures"."week_start") IS "envelope_closures"."week_start"))),
	CONSTRAINT "envelope_closures_closed_at" CHECK(("envelope_closures"."closed_at" IS NULL OR (substr("envelope_closures"."closed_at", 11, 1) = 'T'
		AND substr("envelope_closures"."closed_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("envelope_closures"."closed_at", 1, 10)) IS substr("envelope_closures"."closed_at", 1, 10)
		AND substr("envelope_closures"."closed_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("envelope_closures"."closed_at", 12, 8)) IS substr("envelope_closures"."closed_at", 12, 8)
		AND ((length("envelope_closures"."closed_at") = 20 AND substr("envelope_closures"."closed_at", 20, 1) = 'Z')
			OR (length("envelope_closures"."closed_at") BETWEEN 22 AND 30 AND substr("envelope_closures"."closed_at", 20, 1) = '.' AND substr("envelope_closures"."closed_at", -1) = 'Z'
				AND substr("envelope_closures"."closed_at", 21, length("envelope_closures"."closed_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "envelope_closures_reopened_at" CHECK(("envelope_closures"."reopened_at" IS NULL OR (substr("envelope_closures"."reopened_at", 11, 1) = 'T'
		AND substr("envelope_closures"."reopened_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("envelope_closures"."reopened_at", 1, 10)) IS substr("envelope_closures"."reopened_at", 1, 10)
		AND substr("envelope_closures"."reopened_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("envelope_closures"."reopened_at", 12, 8)) IS substr("envelope_closures"."reopened_at", 12, 8)
		AND ((length("envelope_closures"."reopened_at") = 20 AND substr("envelope_closures"."reopened_at", 20, 1) = 'Z')
			OR (length("envelope_closures"."reopened_at") BETWEEN 22 AND 30 AND substr("envelope_closures"."reopened_at", 20, 1) = '.' AND substr("envelope_closures"."reopened_at", -1) = 'Z'
				AND substr("envelope_closures"."reopened_at", 21, length("envelope_closures"."reopened_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE TRIGGER `envelope_closures_no_delete` BEFORE DELETE ON `envelope_closures` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `envelope_closures_no_replace` BEFORE INSERT ON `envelope_closures` WHEN EXISTS (SELECT 1 FROM `envelope_closures` WHERE envelope_id = NEW.envelope_id AND week_start = NEW.week_start) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `envelope_closures_key_fixed` BEFORE UPDATE OF `envelope_id`, `week_start` ON `envelope_closures` BEGIN SELECT RAISE(ABORT, 'A closure''s envelope and week never change: close another week instead'); END;
--> statement-breakpoint
CREATE TRIGGER `envelope_closures_weekly_only` BEFORE INSERT ON `envelope_closures` WHEN (SELECT cadence FROM `envelopes` WHERE id = NEW.envelope_id) IS NOT 'weekly' BEGIN SELECT RAISE(ABORT, 'Only a weekly envelope can be closed for a week'); END;
