-- The weekly envelopes that came from the one-time spreadsheet import are the standing ones (MR-130), but the import left `built_in` at its default (0).
-- So the app did not count them: setup asked a household with no custom or fund envelope for one, and their weekly amount could not be changed or a week closed.
-- Only the import could make a weekly envelope that is not built in (the app makes custom ones only), so every open one is marked here.
-- Each gets an audit line first, holding what it was. Running it again changes nothing.
INSERT INTO `audit_log` (`at`, `actor_kind`, `action`, `table_name`, `record_id`, `before`, `after`)
SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'system', 'update', 'envelopes', `id`, json_object('built_in', 0), json_object('built_in', 1)
FROM `envelopes` WHERE `cadence` = 'weekly' AND `built_in` = 0 AND `closed_on` IS NULL AND `archived_at` IS NULL;--> statement-breakpoint
UPDATE `envelopes` SET `built_in` = 1 WHERE `cadence` = 'weekly' AND `built_in` = 0 AND `closed_on` IS NULL AND `archived_at` IS NULL;
