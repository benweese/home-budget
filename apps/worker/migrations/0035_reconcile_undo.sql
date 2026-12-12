-- Undo the last reconcile run (docs/reconcile-page.md, MR-250 and MR-251). Additive: two new tables, no change to an existing one.
-- `reconcile_changes`: one row per entry a live run added or changed, with the entry's old values for a change. Written in the pull's
-- own batch. Only `undone` ever changes, once. `reconcile_undos`: one row per run the admin took back. Neither is ever deleted.
-- `entry_id` has no foreign key on purpose: a Ledger Remove really deletes a Planned line, and this log must never stop that (nor the
-- pull that writes it): a missing entry reads as "gone". `bank_line_id` is only NOT NULL: whatever id the bank sends (empty, long) is kept.
CREATE TABLE `reconcile_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`kind` text NOT NULL,
	`bank_line_id` text,
	`before_json` text,
	`undone` text,
	FOREIGN KEY (`run_id`) REFERENCES `reconcile_runs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "reconcile_changes_kind" CHECK("reconcile_changes"."kind" IN ('added', 'changed')),
	CONSTRAINT "reconcile_changes_undone" CHECK("reconcile_changes"."undone" IS NULL OR "reconcile_changes"."undone" IN ('reverted', 'edited', 'gone')),
	CONSTRAINT "reconcile_changes_shape" CHECK(("reconcile_changes"."kind" = 'added' AND "reconcile_changes"."before_json" IS NULL AND "reconcile_changes"."bank_line_id" IS NOT NULL) OR ("reconcile_changes"."kind" = 'changed' AND "reconcile_changes"."before_json" IS NOT NULL AND json_valid("reconcile_changes"."before_json") AND "reconcile_changes"."bank_line_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reconcile_changes_run_entry_idx` ON `reconcile_changes` (`run_id`,`entry_id`);--> statement-breakpoint
CREATE INDEX `reconcile_changes_entry_idx` ON `reconcile_changes` (`entry_id`);--> statement-breakpoint
CREATE INDEX `reconcile_changes_skip_idx` ON `reconcile_changes` (`kind`,`undone`);--> statement-breakpoint
CREATE TABLE `reconcile_undos` (
	`run_id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`person_id` text NOT NULL,
	`at` text NOT NULL,
	`reverted` integer NOT NULL,
	`left_alone` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `reconcile_runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "reconcile_undos_at" CHECK(("reconcile_undos"."at" IS NULL OR (substr("reconcile_undos"."at", 11, 1) = 'T'
		AND substr("reconcile_undos"."at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("reconcile_undos"."at", 1, 10)) IS substr("reconcile_undos"."at", 1, 10)
		AND substr("reconcile_undos"."at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("reconcile_undos"."at", 12, 8)) IS substr("reconcile_undos"."at", 12, 8)
		AND ((length("reconcile_undos"."at") = 20 AND substr("reconcile_undos"."at", 20, 1) = 'Z')
			OR (length("reconcile_undos"."at") BETWEEN 22 AND 30 AND substr("reconcile_undos"."at", 20, 1) = '.' AND substr("reconcile_undos"."at", -1) = 'Z'
				AND substr("reconcile_undos"."at", 21, length("reconcile_undos"."at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "reconcile_undos_counts" CHECK("reconcile_undos"."reverted" >= 0 AND "reconcile_undos"."left_alone" >= 0),
	CONSTRAINT "reconcile_undos_request" CHECK(length("reconcile_undos"."request_id") BETWEEN 8 AND 58)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reconcile_undos_request_idx` ON `reconcile_undos` (`request_id`);
--> statement-breakpoint
CREATE TRIGGER `reconcile_changes_no_delete` BEFORE DELETE ON `reconcile_changes` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `reconcile_changes_no_replace` BEFORE INSERT ON `reconcile_changes` WHEN EXISTS (SELECT 1 FROM `reconcile_changes` WHERE run_id = NEW.run_id AND entry_id = NEW.entry_id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `reconcile_changes_fixed` BEFORE UPDATE OF `id`, `run_id`, `entry_id`, `kind`, `bank_line_id`, `before_json` ON `reconcile_changes` BEGIN SELECT RAISE(ABORT, 'What a run changed never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `reconcile_changes_undone_once` BEFORE UPDATE OF `undone` ON `reconcile_changes` WHEN OLD.`undone` IS NOT NULL BEGIN SELECT RAISE(ABORT, 'A run is undone once'); END;
--> statement-breakpoint
CREATE TRIGGER `reconcile_undos_no_delete` BEFORE DELETE ON `reconcile_undos` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `reconcile_undos_no_update` BEFORE UPDATE ON `reconcile_undos` BEGIN SELECT RAISE(ABORT, 'This log is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `reconcile_undos_no_replace` BEFORE INSERT ON `reconcile_undos` WHEN EXISTS (SELECT 1 FROM `reconcile_undos` WHERE run_id = NEW.run_id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
