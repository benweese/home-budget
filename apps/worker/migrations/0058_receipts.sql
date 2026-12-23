CREATE TABLE `receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`status` text DEFAULT 'review' NOT NULL,
	`store` text,
	`receipt_number` text,
	`bought_on` text,
	`total_cents` integer,
	`tax_cents` integer,
	`lines` text DEFAULT '[]' NOT NULL,
	`entry_id` text,
	`file_key` text,
	`file_type` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "receipts_status" CHECK("receipts"."status" IN ('review', 'confirmed')),
	CONSTRAINT "receipts_confirmed_whole" CHECK("receipts"."status" <> 'confirmed' OR ("receipts"."store" IS NOT NULL AND "receipts"."bought_on" IS NOT NULL AND "receipts"."total_cents" IS NOT NULL)),
	CONSTRAINT "receipts_store" CHECK("receipts"."store" IS NULL OR length("receipts"."store") BETWEEN 1 AND 60),
	CONSTRAINT "receipts_number" CHECK("receipts"."receipt_number" IS NULL OR length("receipts"."receipt_number") BETWEEN 1 AND 60),
	CONSTRAINT "receipts_bought_on" CHECK(("receipts"."bought_on" IS NULL OR ("receipts"."bought_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("receipts"."bought_on") IS "receipts"."bought_on"))),
	CONSTRAINT "receipts_total" CHECK("receipts"."total_cents" IS NULL OR (typeof("receipts"."total_cents") = 'integer' AND "receipts"."total_cents" BETWEEN -100000000 AND 100000000 AND "receipts"."total_cents" <> 0)),
	CONSTRAINT "receipts_tax" CHECK("receipts"."tax_cents" IS NULL OR (typeof("receipts"."tax_cents") = 'integer' AND "receipts"."tax_cents" BETWEEN -100000000 AND 100000000)),
	CONSTRAINT "receipts_lines" CHECK(json_valid("receipts"."lines") AND json_type("receipts"."lines") IS 'array' AND length("receipts"."lines") <= 40000),
	CONSTRAINT "receipts_file" CHECK(("receipts"."file_key" IS NULL) = ("receipts"."file_type" IS NULL) AND ("receipts"."file_type" IS NULL OR "receipts"."file_type" IN ('image/jpeg', 'image/png', 'application/pdf'))),
	CONSTRAINT "receipts_created_at" CHECK(("receipts"."created_at" IS NULL OR (substr("receipts"."created_at", 11, 1) = 'T'
		AND substr("receipts"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("receipts"."created_at", 1, 10)) IS substr("receipts"."created_at", 1, 10)
		AND substr("receipts"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("receipts"."created_at", 12, 8)) IS substr("receipts"."created_at", 12, 8)
		AND ((length("receipts"."created_at") = 20 AND substr("receipts"."created_at", 20, 1) = 'Z')
			OR (length("receipts"."created_at") BETWEEN 22 AND 30 AND substr("receipts"."created_at", 20, 1) = '.' AND substr("receipts"."created_at", -1) = 'Z'
				AND substr("receipts"."created_at", 21, length("receipts"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "receipts"."created_at" IS NOT NULL),
	CONSTRAINT "receipts_updated_at" CHECK(("receipts"."updated_at" IS NULL OR (substr("receipts"."updated_at", 11, 1) = 'T'
		AND substr("receipts"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("receipts"."updated_at", 1, 10)) IS substr("receipts"."updated_at", 1, 10)
		AND substr("receipts"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("receipts"."updated_at", 12, 8)) IS substr("receipts"."updated_at", 12, 8)
		AND ((length("receipts"."updated_at") = 20 AND substr("receipts"."updated_at", 20, 1) = 'Z')
			OR (length("receipts"."updated_at") BETWEEN 22 AND 30 AND substr("receipts"."updated_at", 20, 1) = '.' AND substr("receipts"."updated_at", -1) = 'Z'
				AND substr("receipts"."updated_at", 21, length("receipts"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND "receipts"."updated_at" IS NOT NULL),
	CONSTRAINT "receipts_archived_at" CHECK(("receipts"."archived_at" IS NULL OR (substr("receipts"."archived_at", 11, 1) = 'T'
		AND substr("receipts"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("receipts"."archived_at", 1, 10)) IS substr("receipts"."archived_at", 1, 10)
		AND substr("receipts"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("receipts"."archived_at", 12, 8)) IS substr("receipts"."archived_at", 12, 8)
		AND ((length("receipts"."archived_at") = 20 AND substr("receipts"."archived_at", 20, 1) = 'Z')
			OR (length("receipts"."archived_at") BETWEEN 22 AND 30 AND substr("receipts"."archived_at", 20, 1) = '.' AND substr("receipts"."archived_at", -1) = 'Z'
				AND substr("receipts"."archived_at", 21, length("receipts"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE INDEX `receipts_entry_idx` ON `receipts` (`entry_id`);--> statement-breakpoint
CREATE TRIGGER `receipts_no_delete` BEFORE DELETE ON `receipts` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `receipts_no_replace` BEFORE INSERT ON `receipts` WHEN EXISTS (SELECT 1 FROM `receipts` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `receipts_id_fixed` BEFORE UPDATE OF `id` ON `receipts` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `receipts_created_fixed` BEFORE UPDATE OF `created_by`, `created_at`, `file_key`, `file_type` ON `receipts` BEGIN SELECT RAISE(ABORT, 'Who added a receipt, when, and its file never change'); END;
--> statement-breakpoint
CREATE TRIGGER `receipts_archived_once` BEFORE UPDATE OF `archived_at` ON `receipts` WHEN OLD.archived_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'A removed receipt stays removed'); END;
