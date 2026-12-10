-- What Bob proposed and is waiting for a person to confirm (docs/bob.md, ADR 0030). Core makes the payload; a button names only the id.
-- A confirm flips `open` to `done` once (a conditional UPDATE), so a double press writes once. Additive: one new table.
CREATE TABLE `bob_proposals` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`asker_id` text NOT NULL,
	`channel` text NOT NULL,
	`day` text NOT NULL,
	`kind` text NOT NULL,
	`undo_of` text,
	`payload` text NOT NULL,
	`label` text NOT NULL,
	`text` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`status` text NOT NULL,
	`result` text,
	`decided_at` text,
	FOREIGN KEY (`asker_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "bob_proposals_channel" CHECK("bob_proposals"."channel" IN ('app', 'discord')),
	CONSTRAINT "bob_proposals_day" CHECK(("bob_proposals"."day" IS NULL OR ("bob_proposals"."day" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("bob_proposals"."day") IS "bob_proposals"."day"))),
	CONSTRAINT "bob_proposals_kind" CHECK("bob_proposals"."kind" IN ('plan', 'charge', 'undo-charge')),
	CONSTRAINT "bob_proposals_status" CHECK("bob_proposals"."status" IN ('open', 'done', 'cancelled', 'expired')),
	CONSTRAINT "bob_proposals_created_at" CHECK(("bob_proposals"."created_at" IS NULL OR (substr("bob_proposals"."created_at", 11, 1) = 'T'
		AND substr("bob_proposals"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("bob_proposals"."created_at", 1, 10)) IS substr("bob_proposals"."created_at", 1, 10)
		AND substr("bob_proposals"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("bob_proposals"."created_at", 12, 8)) IS substr("bob_proposals"."created_at", 12, 8)
		AND ((length("bob_proposals"."created_at") = 20 AND substr("bob_proposals"."created_at", 20, 1) = 'Z')
			OR (length("bob_proposals"."created_at") BETWEEN 22 AND 30 AND substr("bob_proposals"."created_at", 20, 1) = '.' AND substr("bob_proposals"."created_at", -1) = 'Z'
				AND substr("bob_proposals"."created_at", 21, length("bob_proposals"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "bob_proposals_expires_at" CHECK(("bob_proposals"."expires_at" IS NULL OR (substr("bob_proposals"."expires_at", 11, 1) = 'T'
		AND substr("bob_proposals"."expires_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("bob_proposals"."expires_at", 1, 10)) IS substr("bob_proposals"."expires_at", 1, 10)
		AND substr("bob_proposals"."expires_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("bob_proposals"."expires_at", 12, 8)) IS substr("bob_proposals"."expires_at", 12, 8)
		AND ((length("bob_proposals"."expires_at") = 20 AND substr("bob_proposals"."expires_at", 20, 1) = 'Z')
			OR (length("bob_proposals"."expires_at") BETWEEN 22 AND 30 AND substr("bob_proposals"."expires_at", 20, 1) = '.' AND substr("bob_proposals"."expires_at", -1) = 'Z'
				AND substr("bob_proposals"."expires_at", 21, length("bob_proposals"."expires_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "bob_proposals_decided_at" CHECK("bob_proposals"."decided_at" IS NULL OR substr("bob_proposals"."decided_at", 11, 1) = 'T'),
	CONSTRAINT "bob_proposals_open_undecided" CHECK(("bob_proposals"."status" = 'open') = ("bob_proposals"."decided_at" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `bob_proposals_asker_day` ON `bob_proposals` (`asker_id`,`day`);--> statement-breakpoint
CREATE INDEX `bob_proposals_group` ON `bob_proposals` (`group_id`);--> statement-breakpoint
CREATE TRIGGER `bob_proposals_no_delete` BEFORE DELETE ON `bob_proposals` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `bob_proposals_no_replace` BEFORE INSERT ON `bob_proposals` WHEN EXISTS (SELECT 1 FROM `bob_proposals` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `bob_proposals_id_fixed` BEFORE UPDATE OF `id` ON `bob_proposals` BEGIN SELECT RAISE(ABORT, 'An id never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `bob_proposals_payload_fixed` BEFORE UPDATE OF `group_id`, `asker_id`, `channel`, `day`, `kind`, `undo_of`, `payload`, `label`, `text`, `created_at`, `expires_at` ON `bob_proposals` BEGIN SELECT RAISE(ABORT, 'What was proposed, for whom and until when never changes'); END;
--> statement-breakpoint
CREATE TRIGGER `bob_proposals_decided_final` BEFORE UPDATE OF `status` ON `bob_proposals` WHEN OLD.`status` <> 'open' BEGIN SELECT RAISE(ABORT, 'A decided suggestion stays decided'); END;
