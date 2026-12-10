CREATE TABLE `fund_corrections` (
	`id` text PRIMARY KEY NOT NULL,
	`envelope_id` text NOT NULL,
	`day` text NOT NULL,
	`cents` integer NOT NULL,
	`note` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`undone_at` text,
	`undone_by` text,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`undone_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "fund_corrections_cents" CHECK(("fund_corrections"."cents" IS NULL OR (typeof("fund_corrections"."cents") = 'integer' AND "fund_corrections"."cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "fund_corrections"."cents" <> 0),
	CONSTRAINT "fund_corrections_day" CHECK(("fund_corrections"."day" IS NULL OR ("fund_corrections"."day" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("fund_corrections"."day") IS "fund_corrections"."day"))),
	CONSTRAINT "fund_corrections_note" CHECK(length("fund_corrections"."note") <= 200),
	CONSTRAINT "fund_corrections_created_at" CHECK(("fund_corrections"."created_at" IS NULL OR (substr("fund_corrections"."created_at", 11, 1) = 'T'
		AND substr("fund_corrections"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("fund_corrections"."created_at", 1, 10)) IS substr("fund_corrections"."created_at", 1, 10)
		AND substr("fund_corrections"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("fund_corrections"."created_at", 12, 8)) IS substr("fund_corrections"."created_at", 12, 8)
		AND ((length("fund_corrections"."created_at") = 20 AND substr("fund_corrections"."created_at", 20, 1) = 'Z')
			OR (length("fund_corrections"."created_at") BETWEEN 22 AND 30 AND substr("fund_corrections"."created_at", 20, 1) = '.' AND substr("fund_corrections"."created_at", -1) = 'Z'
				AND substr("fund_corrections"."created_at", 21, length("fund_corrections"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "fund_corrections_undone_at" CHECK(("fund_corrections"."undone_at" IS NULL OR (substr("fund_corrections"."undone_at", 11, 1) = 'T'
		AND substr("fund_corrections"."undone_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("fund_corrections"."undone_at", 1, 10)) IS substr("fund_corrections"."undone_at", 1, 10)
		AND substr("fund_corrections"."undone_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("fund_corrections"."undone_at", 12, 8)) IS substr("fund_corrections"."undone_at", 12, 8)
		AND ((length("fund_corrections"."undone_at") = 20 AND substr("fund_corrections"."undone_at", 20, 1) = 'Z')
			OR (length("fund_corrections"."undone_at") BETWEEN 22 AND 30 AND substr("fund_corrections"."undone_at", 20, 1) = '.' AND substr("fund_corrections"."undone_at", -1) = 'Z'
				AND substr("fund_corrections"."undone_at", 21, length("fund_corrections"."undone_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "fund_corrections_undone" CHECK(("fund_corrections"."undone_at" IS NULL) = ("fund_corrections"."undone_by" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `fund_corrections_envelope` ON `fund_corrections` (`envelope_id`);--> statement-breakpoint
-- Like the other history tables: no DELETE, no REPLACE over an existing id, and an id never changes. Undo sets `undone_at`; the row stays.
CREATE TRIGGER `fund_corrections_no_delete` BEFORE DELETE ON `fund_corrections` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `fund_corrections_no_replace` BEFORE INSERT ON `fund_corrections` WHEN EXISTS (SELECT 1 FROM `fund_corrections` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `fund_corrections_id_fixed` BEFORE UPDATE OF `id` ON `fund_corrections` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
