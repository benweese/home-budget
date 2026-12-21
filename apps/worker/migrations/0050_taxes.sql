-- Taxes (MR-446 to MR-454): each year's checklist of tax forms and the numbers copied off them, and the year's typed result (refund or
-- owed: `result_kind` + `result_cents`; no amount ever goes in an audit line). Additive only: two new tables, no other table is touched.
-- A year and a form are edited in place and NEVER deleted (Remove sets `archived_at`, once), with ONE guarded exception: a tax year that is
-- set aside (`archived_at`) may be deleted with its forms, only while its tombstone line (`audit_log`, action `delete`, the year number and
-- who/when, no content) exists: the Worker writes that line first, in the same batch (MR-456; the age rule needs the household's clock, so
-- it is the Worker's, not a trigger's). The CHECKs mirror core's `taxYearCheck`,
-- `taxItemCheck`, `taxResultCheck` and the form kinds; `values_json` holds the numbers (never in any audit line or log), its kind is the
-- form's kind, and a form can be `entered` only with numbers saved. No column holds a Social Security number.
CREATE TABLE `tax_items` (
	`id` text PRIMARY KEY NOT NULL,
	`year_id` text NOT NULL,
	`form_kind` text NOT NULL,
	`label` text NOT NULL,
	`holder` text NOT NULL,
	`status` text DEFAULT 'expected' NOT NULL,
	`where_it_lives` text DEFAULT '' NOT NULL,
	`values_json` text,
	`carried_from` integer DEFAULT false NOT NULL,
	`position` integer NOT NULL,
	`archived_at` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`year_id`) REFERENCES `tax_years`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "tax_items_form_kind" CHECK("tax_items"."form_kind" IN ('w2', '1098', '1099-int', '1099-r', '5498', 'childcare', 'nest-529', 'ne-vehicle-tax')),
	CONSTRAINT "tax_items_label" CHECK(length("tax_items"."label") BETWEEN 1 AND 60 AND "tax_items"."label" = trim("tax_items"."label")),
	CONSTRAINT "tax_items_holder" CHECK(length("tax_items"."holder") BETWEEN 1 AND 64),
	CONSTRAINT "tax_items_status" CHECK("tax_items"."status" IN ('expected', 'received', 'entered')),
	CONSTRAINT "tax_items_where" CHECK(length("tax_items"."where_it_lives") <= 200),
	CONSTRAINT "tax_items_values" CHECK(("tax_items"."values_json" IS NULL OR (json_valid("tax_items"."values_json") AND json_extract("tax_items"."values_json", '$.kind') IS "tax_items"."form_kind" AND length("tax_items"."values_json") <= 4000)) AND ("tax_items"."status" <> 'entered' OR "tax_items"."values_json" IS NOT NULL)),
	CONSTRAINT "tax_items_carried" CHECK("tax_items"."carried_from" IN (0, 1)),
	CONSTRAINT "tax_items_position" CHECK(typeof("tax_items"."position") = 'integer' AND "tax_items"."position" >= 0),
	CONSTRAINT "tax_items_archived_at" CHECK(("tax_items"."archived_at" IS NULL OR (substr("tax_items"."archived_at", 11, 1) = 'T'
		AND substr("tax_items"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("tax_items"."archived_at", 1, 10)) IS substr("tax_items"."archived_at", 1, 10)
		AND substr("tax_items"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("tax_items"."archived_at", 12, 8)) IS substr("tax_items"."archived_at", 12, 8)
		AND ((length("tax_items"."archived_at") = 20 AND substr("tax_items"."archived_at", 20, 1) = 'Z')
			OR (length("tax_items"."archived_at") BETWEEN 22 AND 30 AND substr("tax_items"."archived_at", 20, 1) = '.' AND substr("tax_items"."archived_at", -1) = 'Z'
				AND substr("tax_items"."archived_at", 21, length("tax_items"."archived_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "tax_items_created_at" CHECK(("tax_items"."created_at" IS NULL OR (substr("tax_items"."created_at", 11, 1) = 'T'
		AND substr("tax_items"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("tax_items"."created_at", 1, 10)) IS substr("tax_items"."created_at", 1, 10)
		AND substr("tax_items"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("tax_items"."created_at", 12, 8)) IS substr("tax_items"."created_at", 12, 8)
		AND ((length("tax_items"."created_at") = 20 AND substr("tax_items"."created_at", 20, 1) = 'Z')
			OR (length("tax_items"."created_at") BETWEEN 22 AND 30 AND substr("tax_items"."created_at", 20, 1) = '.' AND substr("tax_items"."created_at", -1) = 'Z'
				AND substr("tax_items"."created_at", 21, length("tax_items"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "tax_items"."created_at" IS NOT NULL),
	CONSTRAINT "tax_items_updated_at" CHECK(("tax_items"."updated_at" IS NULL OR (substr("tax_items"."updated_at", 11, 1) = 'T'
		AND substr("tax_items"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("tax_items"."updated_at", 1, 10)) IS substr("tax_items"."updated_at", 1, 10)
		AND substr("tax_items"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("tax_items"."updated_at", 12, 8)) IS substr("tax_items"."updated_at", 12, 8)
		AND ((length("tax_items"."updated_at") = 20 AND substr("tax_items"."updated_at", 20, 1) = 'Z')
			OR (length("tax_items"."updated_at") BETWEEN 22 AND 30 AND substr("tax_items"."updated_at", 20, 1) = '.' AND substr("tax_items"."updated_at", -1) = 'Z'
				AND substr("tax_items"."updated_at", 21, length("tax_items"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND "tax_items"."updated_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tax_items_label_idx` ON `tax_items` (`year_id`,`form_kind`,lower("label")) WHERE "tax_items"."archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX `tax_items_year_idx` ON `tax_items` (`year_id`,`position`);--> statement-breakpoint
CREATE TABLE `tax_years` (
	`id` text PRIMARY KEY NOT NULL,
	`year` integer NOT NULL,
	`appointment_date` text,
	`result_kind` text,
	`result_cents` integer,
	`archived_at` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "tax_years_year" CHECK(typeof("tax_years"."year") = 'integer' AND "tax_years"."year" BETWEEN 2000 AND 2100),
	CONSTRAINT "tax_years_appointment" CHECK(("tax_years"."appointment_date" IS NULL OR ("tax_years"."appointment_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("tax_years"."appointment_date") IS "tax_years"."appointment_date"))),
	CONSTRAINT "tax_years_result" CHECK(("tax_years"."result_kind" IS NULL AND "tax_years"."result_cents" IS NULL) OR ("tax_years"."result_kind" IS NOT NULL AND "tax_years"."result_kind" IN ('refund', 'owed') AND typeof("tax_years"."result_cents") = 'integer' AND "tax_years"."result_cents" BETWEEN 0 AND 1000000000)),
	CONSTRAINT "tax_years_archived_at" CHECK(("tax_years"."archived_at" IS NULL OR (substr("tax_years"."archived_at", 11, 1) = 'T'
		AND substr("tax_years"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("tax_years"."archived_at", 1, 10)) IS substr("tax_years"."archived_at", 1, 10)
		AND substr("tax_years"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("tax_years"."archived_at", 12, 8)) IS substr("tax_years"."archived_at", 12, 8)
		AND ((length("tax_years"."archived_at") = 20 AND substr("tax_years"."archived_at", 20, 1) = 'Z')
			OR (length("tax_years"."archived_at") BETWEEN 22 AND 30 AND substr("tax_years"."archived_at", 20, 1) = '.' AND substr("tax_years"."archived_at", -1) = 'Z'
				AND substr("tax_years"."archived_at", 21, length("tax_years"."archived_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "tax_years_created_at" CHECK(("tax_years"."created_at" IS NULL OR (substr("tax_years"."created_at", 11, 1) = 'T'
		AND substr("tax_years"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("tax_years"."created_at", 1, 10)) IS substr("tax_years"."created_at", 1, 10)
		AND substr("tax_years"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("tax_years"."created_at", 12, 8)) IS substr("tax_years"."created_at", 12, 8)
		AND ((length("tax_years"."created_at") = 20 AND substr("tax_years"."created_at", 20, 1) = 'Z')
			OR (length("tax_years"."created_at") BETWEEN 22 AND 30 AND substr("tax_years"."created_at", 20, 1) = '.' AND substr("tax_years"."created_at", -1) = 'Z'
				AND substr("tax_years"."created_at", 21, length("tax_years"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "tax_years"."created_at" IS NOT NULL),
	CONSTRAINT "tax_years_updated_at" CHECK(("tax_years"."updated_at" IS NULL OR (substr("tax_years"."updated_at", 11, 1) = 'T'
		AND substr("tax_years"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("tax_years"."updated_at", 1, 10)) IS substr("tax_years"."updated_at", 1, 10)
		AND substr("tax_years"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("tax_years"."updated_at", 12, 8)) IS substr("tax_years"."updated_at", 12, 8)
		AND ((length("tax_years"."updated_at") = 20 AND substr("tax_years"."updated_at", 20, 1) = 'Z')
			OR (length("tax_years"."updated_at") BETWEEN 22 AND 30 AND substr("tax_years"."updated_at", 20, 1) = '.' AND substr("tax_years"."updated_at", -1) = 'Z'
				AND substr("tax_years"."updated_at", 21, length("tax_years"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND "tax_years"."updated_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tax_years_year_idx` ON `tax_years` (`year`);
--> statement-breakpoint
CREATE TRIGGER `tax_years_no_delete` BEFORE DELETE ON `tax_years` WHEN OLD.archived_at IS NULL OR NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'tax_years' AND record_id = OLD.id AND action = 'delete') OR EXISTS (SELECT 1 FROM tax_items WHERE year_id = OLD.id) BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted: only a tax year that is set aside, with its tombstone written and its forms already gone, can be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `tax_years_no_replace` BEFORE INSERT ON `tax_years` WHEN EXISTS (SELECT 1 FROM `tax_years` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `tax_years_id_fixed` BEFORE UPDATE OF `id` ON `tax_years` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `tax_items_no_delete` BEFORE DELETE ON `tax_items` WHEN NOT EXISTS (SELECT 1 FROM tax_years WHERE id = OLD.year_id AND archived_at IS NOT NULL) OR NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'tax_years' AND record_id = OLD.year_id AND action = 'delete') BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted: only the forms of a tax year that is set aside, with its tombstone written, can be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `tax_items_no_replace` BEFORE INSERT ON `tax_items` WHEN EXISTS (SELECT 1 FROM `tax_items` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `tax_items_id_fixed` BEFORE UPDATE OF `id` ON `tax_items` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `tax_years_year_fixed` BEFORE UPDATE OF `year` ON `tax_years` BEGIN SELECT RAISE(ABORT, 'A tax year never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `tax_items_archived_once` BEFORE UPDATE OF `archived_at` ON `tax_items` WHEN OLD.archived_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'A form that is removed stays removed'); END;
--> statement-breakpoint
CREATE TRIGGER `tax_items_year_fixed` BEFORE UPDATE OF `year_id`, `form_kind` ON `tax_items` BEGIN SELECT RAISE(ABORT, 'A form never moves to another year or becomes another kind'); END;
