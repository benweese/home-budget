CREATE TABLE `ledger_work` (
	`key` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`actor_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`payload` text NOT NULL,
	`audit_count` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ledger_work_kind" CHECK("ledger_work"."kind" IN ('request', 'undo')),
	CONSTRAINT "ledger_work_payload" CHECK(json_valid("ledger_work"."payload")),
	CONSTRAINT "ledger_work_at" CHECK(("ledger_work"."created_at" IS NULL OR (substr("ledger_work"."created_at", 11, 1) = 'T'
		AND substr("ledger_work"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("ledger_work"."created_at", 1, 10)) IS substr("ledger_work"."created_at", 1, 10)
		AND substr("ledger_work"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("ledger_work"."created_at", 12, 8)) IS substr("ledger_work"."created_at", 12, 8)
		AND ((length("ledger_work"."created_at") = 20 AND substr("ledger_work"."created_at", 20, 1) = 'Z')
			OR (length("ledger_work"."created_at") BETWEEN 22 AND 30 AND substr("ledger_work"."created_at", 20, 1) = '.' AND substr("ledger_work"."created_at", -1) = 'Z'
				AND substr("ledger_work"."created_at", 21, length("ledger_work"."created_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE INDEX `ledger_work_at_idx` ON `ledger_work` (`created_at`);--> statement-breakpoint
ALTER TABLE `entries` ADD `private_by` text REFERENCES people(id);--> statement-breakpoint
ALTER TABLE `entries` ADD `needed_note` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- The Lynx Ledger's Remove is a real delete (ADR 0020): a Planned or Charged entry the bank has not confirmed may go.
-- Every other row, and every other table, still refuses DELETE. Same trigger name, so the guard tests still find it.
DROP TRIGGER `entries_no_delete`;--> statement-breakpoint
CREATE TRIGGER `entries_no_delete` BEFORE DELETE ON `entries` WHEN NOT (OLD.status IN ('planned', 'charged') AND OLD.confirmed = 0) BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
