-- The low-balance alert always measures against the cushion now (MR-350): the optional `low_balance_floor` setting was never used and is gone from the app.
-- Any row of it is removed. Rows are archived, never deleted, so each one is first kept in the append-only audit log (an `archive` line whose `before` is the row),
-- and the delete guard is dropped for the one DELETE and put back exactly as migration 0009 made it. A database that never had a `low_balance_floor` row is not touched.
INSERT INTO `audit_log` (`at`, `actor_kind`, `action`, `table_name`, `record_id`, `before`)
SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'system', 'archive', 'settings', `key` || '@' || `effective_from`,
  json_object('key', `key`, 'effective_from', `effective_from`, 'value', `value`, 'label', `label`, 'notes', `notes`)
FROM `settings` WHERE `key` = 'low_balance_floor';--> statement-breakpoint
DROP TRIGGER `settings_no_delete`;--> statement-breakpoint
DELETE FROM `settings` WHERE `key` = 'low_balance_floor';--> statement-breakpoint
CREATE TRIGGER `settings_no_delete` BEFORE DELETE ON `settings` WHEN OLD.`key` = 'simplefin_access' OR NOT EXISTS (SELECT 1 FROM `audit_log` WHERE `id` = (SELECT max(`id`) FROM `audit_log`) AND `table_name` = 'settings' AND `action` = 'archive' AND `record_id` = OLD.`key` || '@' || OLD.`effective_from`) BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
