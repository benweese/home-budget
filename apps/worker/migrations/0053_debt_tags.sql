-- A debt's tag (MR-484 to MR-487): the word a Ledger note types after `#` to move that debt's live balance. Additive: one nullable column on
-- `debts` (ALTER TABLE ADD, never a rebuild, so the guard triggers of 0048 stay; drizzle-kit offered a rebuild of `debts` and of `envelopes`
-- from an old drift in its snapshot, and NEITHER is applied, as a rebuild drops the guard triggers of 0001, 0002 and 0048). The CHECK mirrors
-- core's `tagNameProblem` (the tag list's own shape: lower case letters and single hyphens, up to 30) and says the family loan has no tag. The
-- unique index is the exact word; the Worker also compares the way notes read tags (ignoring case, `-` and `_`) and against envelopes, funds,
-- people and the tag list. A paid-off debt keeps its tag, so an old note keeps its meaning.
ALTER TABLE `debts` ADD `tag` text CONSTRAINT "debts_tag" CHECK(`tag` IS NULL OR (length(`tag`) BETWEEN 1 AND 30 AND `tag` GLOB '[a-z]*' AND `tag` NOT GLOB '*[^a-z-]*' AND `tag` NOT GLOB '*--*' AND `tag` NOT GLOB '*-' AND `tracks_family_loan` = 0));--> statement-breakpoint
CREATE UNIQUE INDEX `debts_tag_idx` ON `debts` (`tag`);
