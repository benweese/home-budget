-- What Bob's model spent (docs/bob.md): counts only, never the question or the answer. A question that reaches the model is
-- booked in two lines: `ask` reserves its worst case before the model is called, then `adjust` books the difference to the real
-- cost (zero or negative) and how many calls were made, so the two add up. The daily cap sums `neurons` over the UTC day.
-- Append-only like the other logs (no UPDATE, no DELETE, no REPLACE over an existing id).
CREATE TABLE `bob_asks` (
	`id` text PRIMARY KEY NOT NULL,
	`asked_on` text NOT NULL,
	`asked_at` text NOT NULL,
	`person_id` text,
	`channel` text NOT NULL,
	`kind` text NOT NULL,
	`neurons` integer NOT NULL,
	`model_calls` integer NOT NULL,
	CONSTRAINT "bob_asks_asked_on" CHECK(("bob_asks"."asked_on" IS NULL OR ("bob_asks"."asked_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("bob_asks"."asked_on") IS "bob_asks"."asked_on"))),
	CONSTRAINT "bob_asks_asked_at" CHECK(("bob_asks"."asked_at" IS NULL OR (substr("bob_asks"."asked_at", 11, 1) = 'T'
		AND substr("bob_asks"."asked_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("bob_asks"."asked_at", 1, 10)) IS substr("bob_asks"."asked_at", 1, 10)
		AND substr("bob_asks"."asked_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("bob_asks"."asked_at", 12, 8)) IS substr("bob_asks"."asked_at", 12, 8)
		AND ((length("bob_asks"."asked_at") = 20 AND substr("bob_asks"."asked_at", 20, 1) = 'Z')
			OR (length("bob_asks"."asked_at") BETWEEN 22 AND 30 AND substr("bob_asks"."asked_at", 20, 1) = '.' AND substr("bob_asks"."asked_at", -1) = 'Z'
				AND substr("bob_asks"."asked_at", 21, length("bob_asks"."asked_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "bob_asks_channel" CHECK("bob_asks"."channel" IN ('app', 'discord')),
	CONSTRAINT "bob_asks_kind" CHECK("bob_asks"."kind" IN ('ask', 'adjust')),
	CONSTRAINT "bob_asks_neurons" CHECK(typeof("bob_asks"."neurons") = 'integer' AND "bob_asks"."neurons" BETWEEN -1000000 AND 1000000 AND ("bob_asks"."kind" = 'adjust' OR "bob_asks"."neurons" >= 0)),
	CONSTRAINT "bob_asks_calls" CHECK(typeof("bob_asks"."model_calls") = 'integer' AND "bob_asks"."model_calls" BETWEEN 0 AND 20),
	CONSTRAINT "bob_asks_person" CHECK("bob_asks"."person_id" IS NULL OR length("bob_asks"."person_id") <= 64)
);
--> statement-breakpoint
CREATE INDEX `bob_asks_day_idx` ON `bob_asks` (`asked_on`,`person_id`);
--> statement-breakpoint
CREATE INDEX `bob_asks_at_idx` ON `bob_asks` (`asked_at`);
--> statement-breakpoint
CREATE TRIGGER `bob_asks_no_delete` BEFORE DELETE ON `bob_asks` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `bob_asks_no_update` BEFORE UPDATE ON `bob_asks` BEGIN SELECT RAISE(ABORT, 'This log is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `bob_asks_no_replace` BEFORE INSERT ON `bob_asks` WHEN EXISTS (SELECT 1 FROM `bob_asks` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
