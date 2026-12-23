-- The family loan may have a debt tag like any other debt (MR-137, MR-484): the CHECK on `debts.tag` no longer refuses one. SQLite can't change
-- a CHECK in place, and rebuilding `debts` would drop the guard triggers of 0048, so only the column is replaced: the old one renamed away, a new `tag`
-- added with the new CHECK (core's `tagNameProblem`), the tags copied over (no trigger guards that column) and the old one dropped. No other column,
-- row or trigger is touched.
DROP INDEX `debts_tag_idx`;--> statement-breakpoint
ALTER TABLE `debts` RENAME COLUMN `tag` TO `tag_old`;--> statement-breakpoint
ALTER TABLE `debts` ADD `tag` text CONSTRAINT "debts_tag" CHECK(`tag` IS NULL OR (length(`tag`) BETWEEN 1 AND 30 AND `tag` GLOB '[a-z]*' AND `tag` NOT GLOB '*[^a-z-]*' AND `tag` NOT GLOB '*--*' AND `tag` NOT GLOB '*-'));--> statement-breakpoint
UPDATE `debts` SET `tag` = `tag_old`;--> statement-breakpoint
ALTER TABLE `debts` DROP COLUMN `tag_old`;--> statement-breakpoint
CREATE UNIQUE INDEX `debts_tag_idx` ON `debts` (`tag`);
