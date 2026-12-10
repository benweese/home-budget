-- The Escrow is the mortgage for one month, so the paycheck split (MR-181) reads it and the separate "Mortgage per month"
-- setting (key `mortgage_monthly`, added a day earlier) is gone from the app. Nothing a person typed there may be lost:
-- every row of it that holds a positive whole number of cents becomes an Escrow row on the same day. Where the Escrow already has a row for that
-- day, that row stays (a setting's key and day never change) and the other amount is written into its notes instead.
-- The old rows themselves stay in the table (a setting is archived, never deleted); nothing reads them any more.
-- A database that never had a `mortgage_monthly` row is not touched.
INSERT INTO `settings` (`key`, `effective_from`, `value`, `label`, `notes`)
SELECT 'escrow', m.`effective_from`, m.`value`,
  COALESCE((SELECT e.`label` FROM `settings` e WHERE e.`key` = 'escrow' ORDER BY e.`effective_from` DESC LIMIT 1), 'Escrow'),
  'Moved here from Mortgage per month.'
FROM `settings` m
WHERE m.`key` = 'mortgage_monthly' AND m.`value` GLOB '[1-9]*' AND m.`value` NOT GLOB '*[^0-9]*'
  AND NOT EXISTS (SELECT 1 FROM `settings` e WHERE e.`key` = 'escrow' AND e.`effective_from` = m.`effective_from`);--> statement-breakpoint
UPDATE `settings`
SET `notes` = trim(`notes` || ' Mortgage per month said ' || (SELECT m.`value` FROM `settings` m WHERE m.`key` = 'mortgage_monthly' AND m.`effective_from` = `settings`.`effective_from`) || ' cents for this day.')
WHERE `key` = 'escrow' AND instr(`notes`, 'Mortgage per month said') = 0
  AND EXISTS (SELECT 1 FROM `settings` m WHERE m.`key` = 'mortgage_monthly' AND m.`value` GLOB '[1-9]*' AND m.`value` NOT GLOB '*[^0-9]*' AND m.`effective_from` = `settings`.`effective_from` AND m.`value` <> `settings`.`value`);
