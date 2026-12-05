-- The Settings editor's Remove (MR-121): a change that was saved for a LATER day and then turned out wrong may be taken back.
-- The row goes, but never silently: its full content is kept in the append-only audit log first (an `archive` line whose
-- `before` is the row), and the database refuses the DELETE unless that line is the newest line in the log and names this row.
-- Same trigger name as before, so the guard tests still find it; every other way to delete a setting still aborts.
-- The sealed SimpleFIN row can never go. The Worker only writes that line for a row that starts after today, and only in one
-- batch with the DELETE (the day is free again afterwards: a setting's key + day never change, so it can't be moved instead).
DROP TRIGGER `settings_no_delete`;--> statement-breakpoint
CREATE TRIGGER `settings_no_delete` BEFORE DELETE ON `settings` WHEN OLD.`key` = 'simplefin_access' OR NOT EXISTS (SELECT 1 FROM `audit_log` WHERE `id` = (SELECT max(`id`) FROM `audit_log`) AND `table_name` = 'settings' AND `action` = 'archive' AND `record_id` = OLD.`key` || '@' || OLD.`effective_from`) BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
