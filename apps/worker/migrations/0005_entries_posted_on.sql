-- The day the bank posted an entry, kept as a fact (null = not posted by the bank yet, or written before this was kept).
-- It only says when the bank posted; the entry's own day is where placement put it. It changes no balance, lock or rule.
-- Added in place, never by rebuilding the table: a rebuild would drop the guard triggers on `entries` (0001, 0002).
ALTER TABLE `entries` ADD `posted_on` text CONSTRAINT "entries_posted_on" CHECK(`posted_on` IS NULL OR (`posted_on` GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(`posted_on`) IS `posted_on`));
