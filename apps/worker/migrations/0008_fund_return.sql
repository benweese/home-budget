-- A fund's "check back": money out that goes back to whoever gave the fund, not spending (1 = a check back, null = anything else).
-- Money out only. Added in place, never by rebuilding the table: a rebuild would drop the guard triggers on `entries` (0001, 0002).
ALTER TABLE `entries` ADD `fund_return` integer CONSTRAINT "entries_fund_return" CHECK(`fund_return` IS NULL OR (`fund_return` = 1 AND `amount_cents` < 0));
