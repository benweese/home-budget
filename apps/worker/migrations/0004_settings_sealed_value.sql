-- One encrypted secret kept on the existing Settings table (no new table): the SimpleFIN access URL, sealed with the
-- SETTINGS_KEY Worker secret (AES-GCM, a fresh nonce on every write; see src/simplefin/sealed.ts). Null = nothing stored.
-- Only the `simplefin_access` row uses it; every other read of Settings leaves the column out.
ALTER TABLE `settings` ADD `sealed_value` text;--> statement-breakpoint
-- The row that holds it, with an empty `value` (it is not a setting with a value: the Settings list leaves it out).
-- Connecting sets its sealed_value, disconnecting sets it back to null. Settings rows can't be deleted (trigger), so it stays.
INSERT INTO `settings` (`key`, `effective_from`, `value`, `label`, `notes`) VALUES ('simplefin_access', '2000-01-01', '', 'SimpleFIN connection', 'The encrypted access URL lives in the sealed_value column. It is never shown or returned.');
