-- The family loan moves into Debts (MR-137, MR-420): a debt can be marked as the family loan (`tracks_family_loan`, money owed to a person only,
-- one active at most), and tagged money in and out move its balance. Additive: one column on `debts` (no rebuild, so its guard triggers stay).
ALTER TABLE `debts` ADD `tracks_family_loan` integer DEFAULT false NOT NULL CONSTRAINT "debts_family_loan" CHECK(`tracks_family_loan` IN (0, 1) AND (`tracks_family_loan` = 0 OR `kind` = 'informal'));--> statement-breakpoint
CREATE UNIQUE INDEX `debts_family_loan_idx` ON `debts` (`tracks_family_loan`) WHERE `tracks_family_loan` = 1 AND `status` = 'active';--> statement-breakpoint
-- What Settings held becomes the debt: the amount in force today, from the day it took effect (so the tagged moves after that day still count),
-- named for the lender (or "Family"). Nothing is made when no amount was set, it is $0.00 or less, or there is no admin to own it.
INSERT INTO `debts` (`id`, `name`, `kind`, `balance_cents`, `balance_as_of`, `apr_bp`, `minimum_cents`, `deferred_interest_cents`, `status`, `tracks_family_loan`, `created_by`, `created_at`, `updated_at`)
SELECT 'debt-family-loan',
  COALESCE((SELECT trim(substr(trim(`value`), 1, 60)) FROM `settings` WHERE `key` = 'family_lender_name' AND `effective_from` <= date('now') AND trim(`value`) <> '' ORDER BY `effective_from` DESC LIMIT 1), 'Family'),
  'informal', CAST(a.`value` AS integer), a.`effective_from`, 0, 0, 0, 'active', 1,
  (SELECT `id` FROM `people` WHERE `role` = 'admin' ORDER BY `id` LIMIT 1),
  strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
FROM (SELECT `value`, `effective_from` FROM `settings` WHERE `key` = 'family_loan_owed' AND `effective_from` <= date('now') ORDER BY `effective_from` DESC LIMIT 1) AS a
WHERE a.`value` GLOB '[0-9]*' AND a.`value` NOT GLOB '*[^0-9]*' AND length(a.`value`) <= 9 AND CAST(a.`value` AS integer) BETWEEN 1 AND 100000000
  AND EXISTS (SELECT 1 FROM `people` WHERE `role` = 'admin');--> statement-breakpoint
INSERT INTO `audit_log` (`at`, `actor_kind`, `action`, `table_name`, `record_id`, `after`)
SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'system', 'create', 'debts', `id`,
  json_object('name', `name`, 'kind', `kind`, 'balanceCents', `balance_cents`, 'trackFamilyLoan', 1, 'from', 'settings')
FROM `debts` WHERE `id` = 'debt-family-loan';--> statement-breakpoint
-- The two Settings keys are gone from the app (the Debts page holds them now). Rows are archived, never deleted: each is first kept in the append-only
-- audit log (an `archive` line whose `before` is the row), and the delete guard is dropped for the one DELETE and put back exactly as migration 0009 made it.
INSERT INTO `audit_log` (`at`, `actor_kind`, `action`, `table_name`, `record_id`, `before`)
SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'system', 'archive', 'settings', `key` || '@' || `effective_from`,
  json_object('key', `key`, 'effective_from', `effective_from`, 'value', `value`, 'label', `label`, 'notes', `notes`)
FROM `settings` WHERE `key` IN ('family_loan_owed', 'family_lender_name');--> statement-breakpoint
DROP TRIGGER `settings_no_delete`;--> statement-breakpoint
DELETE FROM `settings` WHERE `key` IN ('family_loan_owed', 'family_lender_name');--> statement-breakpoint
CREATE TRIGGER `settings_no_delete` BEFORE DELETE ON `settings` WHEN OLD.`key` = 'simplefin_access' OR NOT EXISTS (SELECT 1 FROM `audit_log` WHERE `id` = (SELECT max(`id`) FROM `audit_log`) AND `table_name` = 'settings' AND `action` = 'archive' AND `record_id` = OLD.`key` || '@' || OLD.`effective_from`) BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
