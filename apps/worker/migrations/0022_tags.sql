CREATE TABLE `tags` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`label` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	CONSTRAINT "tags_name" CHECK(length("tags"."name") BETWEEN 1 AND 30 AND "tags"."name" GLOB '[a-z]*' AND "tags"."name" NOT GLOB '*[^a-z0-9-]*' AND "tags"."name" NOT GLOB '*--*' AND "tags"."name" NOT GLOB '*-'),
	CONSTRAINT "tags_label" CHECK(length(trim("tags"."label")) BETWEEN 1 AND 40),
	CONSTRAINT "tags_note" CHECK(length("tags"."note") <= 200),
	CONSTRAINT "tags_created_at" CHECK(("tags"."created_at" IS NULL OR (substr("tags"."created_at", 11, 1) = 'T'
		AND substr("tags"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("tags"."created_at", 1, 10)) IS substr("tags"."created_at", 1, 10)
		AND substr("tags"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("tags"."created_at", 12, 8)) IS substr("tags"."created_at", 12, 8)
		AND ((length("tags"."created_at") = 20 AND substr("tags"."created_at", 20, 1) = 'Z')
			OR (length("tags"."created_at") BETWEEN 22 AND 30 AND substr("tags"."created_at", 20, 1) = '.' AND substr("tags"."created_at", -1) = 'Z'
				AND substr("tags"."created_at", 21, length("tags"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "tags_archived_at" CHECK(("tags"."archived_at" IS NULL OR (substr("tags"."archived_at", 11, 1) = 'T'
		AND substr("tags"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("tags"."archived_at", 1, 10)) IS substr("tags"."archived_at", 1, 10)
		AND substr("tags"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("tags"."archived_at", 12, 8)) IS substr("tags"."archived_at", 12, 8)
		AND ((length("tags"."archived_at") = 20 AND substr("tags"."archived_at", 20, 1) = 'Z')
			OR (length("tags"."archived_at") BETWEEN 22 AND 30 AND substr("tags"."archived_at", 20, 1) = '.' AND substr("tags"."archived_at", -1) = 'Z'
				AND substr("tags"."archived_at", 21, length("tags"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_name_unique` ON `tags` (`name`);--> statement-breakpoint
-- The guards every history table has: never deleted (archive instead), never replaced, the id never changes. A tag's name never changes
-- either: notes already write it as `#name`, so a new word is a new row. Two names that differ only by hyphens (eating-out, eatingout)
-- are the same word to the note reader, so the second is refused.
CREATE TRIGGER `tags_no_delete` BEFORE DELETE ON `tags` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `tags_no_replace` BEFORE INSERT ON `tags` WHEN EXISTS (SELECT 1 FROM `tags` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `tags_id_fixed` BEFORE UPDATE OF `id` ON `tags` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `tags_name_fixed` BEFORE UPDATE OF `name` ON `tags` WHEN NEW.name IS NOT OLD.name BEGIN SELECT RAISE(ABORT, 'A tag name never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `tags_name_key` BEFORE INSERT ON `tags` WHEN EXISTS (SELECT 1 FROM `tags` WHERE id <> NEW.id AND replace(name, '-', '') = replace(NEW.name, '-', '')) BEGIN SELECT RAISE(ABORT, 'That tag name is already on the list'); END;
