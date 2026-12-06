-- An admin's unlock of one locked line (MR-140): 1 = unlocked, still the bank's line, open to edit until the next bank check locks it again (or the admin does).
-- Only ever 1 on a Posted entry that is not confirmed; the check makes the database refuse any other state, so a writer that moves the status or confirms the entry must clear it.
-- Added in place, never by rebuilding the table: a rebuild would drop the guard triggers on `entries` (0001, 0002).
ALTER TABLE `entries` ADD `unlocked` integer DEFAULT false NOT NULL CONSTRAINT "entries_unlocked" CHECK(`unlocked` IN (0, 1) AND (`unlocked` = 0 OR (`status` = 'posted' AND `confirmed` = 0)));
