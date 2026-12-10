-- "The amount is different every time" (MR-210): a store like a grocery chain, whose total changes on every visit. The admin ticks it on the
-- Aliases page; reconcile then reads a difference from the bank's amount as expected (inside the store's usual range) and the app tracks the store's amounts.
-- 0 = no (every alias that exists today), 1 = yes. Unticking writes 0 again, so nothing is lost or locked in.
-- Added in place, never by rebuilding the table: a rebuild would drop the guard triggers on `aliases` (0001, 0002).
ALTER TABLE `aliases` ADD `varies` integer DEFAULT false NOT NULL CONSTRAINT "aliases_varies" CHECK(`varies` IN (0, 1));
