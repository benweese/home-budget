-- Guards, part 2 (additive: no table is rebuilt).
--
-- 1. No REPLACE. SQLite's INSERT OR REPLACE / REPLACE INTO deletes the row in its way without firing DELETE
--    triggers (D1 doesn't turn recursive triggers on), so 0001's guards don't see it. A BEFORE INSERT trigger
--    refuses any insert that would collide with an existing row on the primary key or on a unique key, which is
--    the only case where REPLACE deletes anything.
--    Not guarded on purpose: `settings` and `job_health` (a setting or the one health row may be replaced), and the
--    working tables `entry_parts` and `roll_state`.
-- 2. Keys don't change: ids, and the key + date of a settings row or a weekly amount, are never updated.
-- 3. A weekly amount belongs to a weekly envelope.
--
-- A migration that rebuilds one of these tables (CREATE new, copy, DROP, RENAME) drops its triggers: recreate them.
CREATE TRIGGER `people_no_replace` BEFORE INSERT ON `people` WHEN EXISTS (SELECT 1 FROM `people` WHERE id = NEW.id OR tag = NEW.tag OR (NEW.access_subject IS NOT NULL AND access_subject = NEW.access_subject)) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `recurring_no_replace` BEFORE INSERT ON `recurring` WHEN EXISTS (SELECT 1 FROM `recurring` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `envelopes_no_replace` BEFORE INSERT ON `envelopes` WHEN EXISTS (SELECT 1 FROM `envelopes` WHERE id = NEW.id OR tag = NEW.tag) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `envelope_weekly_amounts_no_replace` BEFORE INSERT ON `envelope_weekly_amounts` WHEN EXISTS (SELECT 1 FROM `envelope_weekly_amounts` WHERE envelope_id = NEW.envelope_id AND effective_from = NEW.effective_from) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `envelope_moves_no_replace` BEFORE INSERT ON `envelope_moves` WHEN EXISTS (SELECT 1 FROM `envelope_moves` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `entries_no_replace` BEFORE INSERT ON `entries` WHEN EXISTS (SELECT 1 FROM `entries` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `aliases_no_replace` BEFORE INSERT ON `aliases` WHEN EXISTS (SELECT 1 FROM `aliases` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `money_movements_no_replace` BEFORE INSERT ON `money_movements` WHEN EXISTS (SELECT 1 FROM `money_movements` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `cards_no_replace` BEFORE INSERT ON `cards` WHEN EXISTS (SELECT 1 FROM `cards` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `accounts_no_replace` BEFORE INSERT ON `accounts` WHEN EXISTS (SELECT 1 FROM `accounts` WHERE id = NEW.id OR (NEW.archived_at IS NULL AND archived_at IS NULL AND (role = NEW.role OR last4 = NEW.last4))) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `reconcile_runs_no_replace` BEFORE INSERT ON `reconcile_runs` WHEN EXISTS (SELECT 1 FROM `reconcile_runs` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `pull_log_no_replace` BEFORE INSERT ON `pull_log` WHEN EXISTS (SELECT 1 FROM `pull_log` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `audit_log_no_replace` BEFORE INSERT ON `audit_log` WHEN EXISTS (SELECT 1 FROM `audit_log` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `people_id_fixed` BEFORE UPDATE OF `id` ON `people` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `recurring_id_fixed` BEFORE UPDATE OF `id` ON `recurring` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `envelopes_id_fixed` BEFORE UPDATE OF `id` ON `envelopes` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `envelope_moves_id_fixed` BEFORE UPDATE OF `id` ON `envelope_moves` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `entries_id_fixed` BEFORE UPDATE OF `id` ON `entries` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `aliases_id_fixed` BEFORE UPDATE OF `id` ON `aliases` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `money_movements_id_fixed` BEFORE UPDATE OF `id` ON `money_movements` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `cards_id_fixed` BEFORE UPDATE OF `id` ON `cards` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `accounts_id_fixed` BEFORE UPDATE OF `id` ON `accounts` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `reconcile_runs_id_fixed` BEFORE UPDATE OF `id` ON `reconcile_runs` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `settings_key_fixed` BEFORE UPDATE OF `key`, `effective_from` ON `settings` BEGIN SELECT RAISE(ABORT, 'A setting''s key and date never change: add a row from a later date'); END;
--> statement-breakpoint
CREATE TRIGGER `envelope_weekly_amounts_key_fixed` BEFORE UPDATE OF `envelope_id`, `effective_from` ON `envelope_weekly_amounts` BEGIN SELECT RAISE(ABORT, 'A weekly amount''s envelope and date never change: add a row from a later date'); END;
--> statement-breakpoint
CREATE TRIGGER `envelope_weekly_amounts_weekly_only` BEFORE INSERT ON `envelope_weekly_amounts` WHEN (SELECT cadence FROM `envelopes` WHERE id = NEW.envelope_id) IS NOT 'weekly' BEGIN SELECT RAISE(ABORT, 'Only a weekly envelope has weekly amounts'); END;
