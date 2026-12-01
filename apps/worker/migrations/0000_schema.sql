CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`role` text NOT NULL,
	`last4` text NOT NULL,
	`bank_account_id` text NOT NULL,
	`words` text DEFAULT '[]' NOT NULL,
	`balance_cents` integer,
	`available_cents` integer,
	`balance_as_of` text,
	`created_at` text NOT NULL,
	`archived_at` text,
	CONSTRAINT "accounts_role" CHECK("accounts"."role" IN ('checking', 'savings', 'trust')),
	CONSTRAINT "accounts_last4" CHECK("accounts"."last4" IS NOT NULL AND ("accounts"."last4" IS NULL OR "accounts"."last4" GLOB '[0-9][0-9][0-9][0-9]')),
	CONSTRAINT "accounts_words" CHECK(json_valid("accounts"."words") AND json_type("accounts"."words") = 'array'),
	CONSTRAINT "accounts_cents" CHECK(("accounts"."balance_cents" IS NULL OR (typeof("accounts"."balance_cents") = 'integer' AND "accounts"."balance_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND ("accounts"."available_cents" IS NULL OR (typeof("accounts"."available_cents") = 'integer' AND "accounts"."available_cents" BETWEEN -9007199254740991 AND 9007199254740991))),
	CONSTRAINT "accounts_timestamps" CHECK(("accounts"."balance_as_of" IS NULL OR (substr("accounts"."balance_as_of", 11, 1) = 'T'
		AND substr("accounts"."balance_as_of", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("accounts"."balance_as_of", 1, 10)) IS substr("accounts"."balance_as_of", 1, 10)
		AND substr("accounts"."balance_as_of", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("accounts"."balance_as_of", 12, 8)) IS substr("accounts"."balance_as_of", 12, 8)
		AND ((length("accounts"."balance_as_of") = 20 AND substr("accounts"."balance_as_of", 20, 1) = 'Z')
			OR (length("accounts"."balance_as_of") BETWEEN 22 AND 30 AND substr("accounts"."balance_as_of", 20, 1) = '.' AND substr("accounts"."balance_as_of", -1) = 'Z'
				AND substr("accounts"."balance_as_of", 21, length("accounts"."balance_as_of") - 21) NOT GLOB '*[^0-9]*')))) AND ("accounts"."created_at" IS NULL OR (substr("accounts"."created_at", 11, 1) = 'T'
		AND substr("accounts"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("accounts"."created_at", 1, 10)) IS substr("accounts"."created_at", 1, 10)
		AND substr("accounts"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("accounts"."created_at", 12, 8)) IS substr("accounts"."created_at", 12, 8)
		AND ((length("accounts"."created_at") = 20 AND substr("accounts"."created_at", 20, 1) = 'Z')
			OR (length("accounts"."created_at") BETWEEN 22 AND 30 AND substr("accounts"."created_at", 20, 1) = '.' AND substr("accounts"."created_at", -1) = 'Z'
				AND substr("accounts"."created_at", 21, length("accounts"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND ("accounts"."archived_at" IS NULL OR (substr("accounts"."archived_at", 11, 1) = 'T'
		AND substr("accounts"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("accounts"."archived_at", 1, 10)) IS substr("accounts"."archived_at", 1, 10)
		AND substr("accounts"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("accounts"."archived_at", 12, 8)) IS substr("accounts"."archived_at", 12, 8)
		AND ((length("accounts"."archived_at") = 20 AND substr("accounts"."archived_at", 20, 1) = 'Z')
			OR (length("accounts"."archived_at") BETWEEN 22 AND 30 AND substr("accounts"."archived_at", 20, 1) = '.' AND substr("accounts"."archived_at", -1) = 'Z'
				AND substr("accounts"."archived_at", 21, length("accounts"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_role_active` ON `accounts` (`role`) WHERE "accounts"."archived_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_last4_active` ON `accounts` (`last4`) WHERE "accounts"."archived_at" IS NULL;--> statement-breakpoint
CREATE TABLE `aliases` (
	`id` text PRIMARY KEY NOT NULL,
	`match` text NOT NULL,
	`merchant` text NOT NULL,
	`envelope_id` text,
	`owner` text,
	`card_payment` integer DEFAULT false NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "aliases_card_payment" CHECK(("aliases"."card_payment" IS NULL OR "aliases"."card_payment" IN (0, 1))),
	CONSTRAINT "aliases_created_at" CHECK(("aliases"."created_at" IS NULL OR (substr("aliases"."created_at", 11, 1) = 'T'
		AND substr("aliases"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("aliases"."created_at", 1, 10)) IS substr("aliases"."created_at", 1, 10)
		AND substr("aliases"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("aliases"."created_at", 12, 8)) IS substr("aliases"."created_at", 12, 8)
		AND ((length("aliases"."created_at") = 20 AND substr("aliases"."created_at", 20, 1) = 'Z')
			OR (length("aliases"."created_at") BETWEEN 22 AND 30 AND substr("aliases"."created_at", 20, 1) = '.' AND substr("aliases"."created_at", -1) = 'Z'
				AND substr("aliases"."created_at", 21, length("aliases"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "aliases_archived_at" CHECK(("aliases"."archived_at" IS NULL OR (substr("aliases"."archived_at", 11, 1) = 'T'
		AND substr("aliases"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("aliases"."archived_at", 1, 10)) IS substr("aliases"."archived_at", 1, 10)
		AND substr("aliases"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("aliases"."archived_at", 12, 8)) IS substr("aliases"."archived_at", 12, 8)
		AND ((length("aliases"."archived_at") = 20 AND substr("aliases"."archived_at", 20, 1) = 'Z')
			OR (length("aliases"."archived_at") BETWEEN 22 AND 30 AND substr("aliases"."archived_at", 20, 1) = '.' AND substr("aliases"."archived_at", -1) = 'Z'
				AND substr("aliases"."archived_at", 21, length("aliases"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE INDEX `aliases_match_idx` ON `aliases` (`match`);--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` text NOT NULL,
	`actor_kind` text NOT NULL,
	`actor_id` text,
	`action` text NOT NULL,
	`table_name` text NOT NULL,
	`record_id` text NOT NULL,
	`before` text,
	`after` text,
	`run_id` text,
	FOREIGN KEY (`actor_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`run_id`) REFERENCES `reconcile_runs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "audit_log_at" CHECK(("audit_log"."at" IS NULL OR (substr("audit_log"."at", 11, 1) = 'T'
		AND substr("audit_log"."at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("audit_log"."at", 1, 10)) IS substr("audit_log"."at", 1, 10)
		AND substr("audit_log"."at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("audit_log"."at", 12, 8)) IS substr("audit_log"."at", 12, 8)
		AND ((length("audit_log"."at") = 20 AND substr("audit_log"."at", 20, 1) = 'Z')
			OR (length("audit_log"."at") BETWEEN 22 AND 30 AND substr("audit_log"."at", 20, 1) = '.' AND substr("audit_log"."at", -1) = 'Z'
				AND substr("audit_log"."at", 21, length("audit_log"."at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "audit_log_actor_kind" CHECK("audit_log"."actor_kind" IN ('person', 'reconcile', 'system')),
	CONSTRAINT "audit_log_actor" CHECK(("audit_log"."actor_kind" = 'person') = ("audit_log"."actor_id" IS NOT NULL)),
	CONSTRAINT "audit_log_json" CHECK(("audit_log"."before" IS NULL OR json_valid("audit_log"."before")) AND ("audit_log"."after" IS NULL OR json_valid("audit_log"."after")))
);
--> statement-breakpoint
CREATE INDEX `audit_log_record_idx` ON `audit_log` (`table_name`,`record_id`);--> statement-breakpoint
CREATE INDEX `audit_log_at_idx` ON `audit_log` (`at`);--> statement-breakpoint
CREATE TABLE `cards` (
	`id` text PRIMARY KEY NOT NULL,
	`last4` text NOT NULL,
	`owner` text NOT NULL,
	`from_date` text,
	`to_date` text,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`owner`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "cards_last4" CHECK("cards"."last4" IS NOT NULL AND ("cards"."last4" IS NULL OR "cards"."last4" GLOB '[0-9][0-9][0-9][0-9]')),
	CONSTRAINT "cards_dates" CHECK(("cards"."from_date" IS NULL OR ("cards"."from_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("cards"."from_date") IS "cards"."from_date")) AND ("cards"."to_date" IS NULL OR ("cards"."to_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("cards"."to_date") IS "cards"."to_date")) AND ("cards"."from_date" IS NULL OR "cards"."to_date" IS NULL OR "cards"."to_date" >= "cards"."from_date")),
	CONSTRAINT "cards_created_at" CHECK(("cards"."created_at" IS NULL OR (substr("cards"."created_at", 11, 1) = 'T'
		AND substr("cards"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("cards"."created_at", 1, 10)) IS substr("cards"."created_at", 1, 10)
		AND substr("cards"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("cards"."created_at", 12, 8)) IS substr("cards"."created_at", 12, 8)
		AND ((length("cards"."created_at") = 20 AND substr("cards"."created_at", 20, 1) = 'Z')
			OR (length("cards"."created_at") BETWEEN 22 AND 30 AND substr("cards"."created_at", 20, 1) = '.' AND substr("cards"."created_at", -1) = 'Z'
				AND substr("cards"."created_at", 21, length("cards"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "cards_archived_at" CHECK(("cards"."archived_at" IS NULL OR (substr("cards"."archived_at", 11, 1) = 'T'
		AND substr("cards"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("cards"."archived_at", 1, 10)) IS substr("cards"."archived_at", 1, 10)
		AND substr("cards"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("cards"."archived_at", 12, 8)) IS substr("cards"."archived_at", 12, 8)
		AND ((length("cards"."archived_at") = 20 AND substr("cards"."archived_at", 20, 1) = 'Z')
			OR (length("cards"."archived_at") BETWEEN 22 AND 30 AND substr("cards"."archived_at", 20, 1) = '.' AND substr("cards"."archived_at", -1) = 'Z'
				AND substr("cards"."archived_at", 21, length("cards"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE TABLE `entries` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`previous_amount_cents` integer,
	`expected_final_cents` integer,
	`status` text NOT NULL,
	`source` text NOT NULL,
	`confirmed` integer DEFAULT false NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`owner` text NOT NULL,
	`merchant` text,
	`movement_kind` text,
	`recurring_id` text,
	`scheduled_date` text,
	`created_by` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`recurring_id`) REFERENCES `recurring`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "entries_date" CHECK("entries"."date" IS NOT NULL AND ("entries"."date" IS NULL OR ("entries"."date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("entries"."date") IS "entries"."date")) AND ("entries"."scheduled_date" IS NULL OR ("entries"."scheduled_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("entries"."scheduled_date") IS "entries"."scheduled_date"))),
	CONSTRAINT "entries_cents" CHECK(("entries"."amount_cents" IS NULL OR (typeof("entries"."amount_cents") = 'integer' AND "entries"."amount_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND ("entries"."previous_amount_cents" IS NULL OR (typeof("entries"."previous_amount_cents") = 'integer' AND "entries"."previous_amount_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND ("entries"."expected_final_cents" IS NULL OR (typeof("entries"."expected_final_cents") = 'integer' AND "entries"."expected_final_cents" BETWEEN -9007199254740991 AND 9007199254740991))),
	CONSTRAINT "entries_status" CHECK("entries"."status" IN ('planned', 'charged', 'pending', 'posted')),
	CONSTRAINT "entries_source" CHECK("entries"."source" IN ('typed', 'bank')),
	CONSTRAINT "entries_movement_kind" CHECK("entries"."movement_kind" IN ('mortgage borrow', 'mortgage payback', 'savings in', 'savings out', 'hobby transfer', 'trust return', 'family loan in', 'family loan payback', 'allowance')),
	CONSTRAINT "entries_confirmed" CHECK("entries"."confirmed" IN (0, 1) AND ("entries"."confirmed" = 0 OR "entries"."status" = 'posted')),
	CONSTRAINT "entries_owner" CHECK(length("entries"."owner") > 0),
	CONSTRAINT "entries_expected_final" CHECK("entries"."expected_final_cents" IS NULL OR "entries"."status" = 'pending'),
	CONSTRAINT "entries_amount_changed" CHECK("entries"."previous_amount_cents" IS NULL OR ("entries"."status" <> 'planned' AND "entries"."previous_amount_cents" <> "entries"."amount_cents")),
	CONSTRAINT "entries_timestamps" CHECK(("entries"."created_at" IS NULL OR (substr("entries"."created_at", 11, 1) = 'T'
		AND substr("entries"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("entries"."created_at", 1, 10)) IS substr("entries"."created_at", 1, 10)
		AND substr("entries"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("entries"."created_at", 12, 8)) IS substr("entries"."created_at", 12, 8)
		AND ((length("entries"."created_at") = 20 AND substr("entries"."created_at", 20, 1) = 'Z')
			OR (length("entries"."created_at") BETWEEN 22 AND 30 AND substr("entries"."created_at", 20, 1) = '.' AND substr("entries"."created_at", -1) = 'Z'
				AND substr("entries"."created_at", 21, length("entries"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND ("entries"."updated_at" IS NULL OR (substr("entries"."updated_at", 11, 1) = 'T'
		AND substr("entries"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("entries"."updated_at", 1, 10)) IS substr("entries"."updated_at", 1, 10)
		AND substr("entries"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("entries"."updated_at", 12, 8)) IS substr("entries"."updated_at", 12, 8)
		AND ((length("entries"."updated_at") = 20 AND substr("entries"."updated_at", 20, 1) = 'Z')
			OR (length("entries"."updated_at") BETWEEN 22 AND 30 AND substr("entries"."updated_at", 20, 1) = '.' AND substr("entries"."updated_at", -1) = 'Z'
				AND substr("entries"."updated_at", 21, length("entries"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND ("entries"."archived_at" IS NULL OR (substr("entries"."archived_at", 11, 1) = 'T'
		AND substr("entries"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("entries"."archived_at", 1, 10)) IS substr("entries"."archived_at", 1, 10)
		AND substr("entries"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("entries"."archived_at", 12, 8)) IS substr("entries"."archived_at", 12, 8)
		AND ((length("entries"."archived_at") = 20 AND substr("entries"."archived_at", 20, 1) = 'Z')
			OR (length("entries"."archived_at") BETWEEN 22 AND 30 AND substr("entries"."archived_at", 20, 1) = '.' AND substr("entries"."archived_at", -1) = 'Z'
				AND substr("entries"."archived_at", 21, length("entries"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE INDEX `entries_date_idx` ON `entries` (`date`);--> statement-breakpoint
CREATE INDEX `entries_status_idx` ON `entries` (`status`);--> statement-breakpoint
CREATE INDEX `entries_recurring_idx` ON `entries` (`recurring_id`);--> statement-breakpoint
CREATE TABLE `entry_parts` (
	`entry_id` text NOT NULL,
	`position` integer NOT NULL,
	`envelope_id` text NOT NULL,
	`cents` integer NOT NULL,
	PRIMARY KEY(`entry_id`, `position`),
	FOREIGN KEY (`entry_id`) REFERENCES `entries`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "entry_parts_cents" CHECK(("entry_parts"."cents" IS NULL OR (typeof("entry_parts"."cents") = 'integer' AND "entry_parts"."cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "entry_parts"."cents" > 0),
	CONSTRAINT "entry_parts_position" CHECK(typeof("entry_parts"."position") = 'integer' AND "entry_parts"."position" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `entry_parts_envelope` ON `entry_parts` (`entry_id`,`envelope_id`);--> statement-breakpoint
CREATE INDEX `entry_parts_envelope_idx` ON `entry_parts` (`envelope_id`);--> statement-breakpoint
CREATE TABLE `envelope_moves` (
	`id` text PRIMARY KEY NOT NULL,
	`period_start` text NOT NULL,
	`from_envelope_id` text NOT NULL,
	`to_envelope_id` text NOT NULL,
	`cents` integer NOT NULL,
	`by_person_id` text NOT NULL,
	`made_on` text NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`from_envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`by_person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "envelope_moves_cents" CHECK(("envelope_moves"."cents" IS NULL OR (typeof("envelope_moves"."cents") = 'integer' AND "envelope_moves"."cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "envelope_moves"."cents" > 0),
	CONSTRAINT "envelope_moves_distinct" CHECK("envelope_moves"."from_envelope_id" <> "envelope_moves"."to_envelope_id"),
	CONSTRAINT "envelope_moves_dates" CHECK(("envelope_moves"."period_start" IS NULL OR ("envelope_moves"."period_start" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("envelope_moves"."period_start") IS "envelope_moves"."period_start")) AND ("envelope_moves"."made_on" IS NULL OR ("envelope_moves"."made_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("envelope_moves"."made_on") IS "envelope_moves"."made_on"))),
	CONSTRAINT "envelope_moves_created_at" CHECK(("envelope_moves"."created_at" IS NULL OR (substr("envelope_moves"."created_at", 11, 1) = 'T'
		AND substr("envelope_moves"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("envelope_moves"."created_at", 1, 10)) IS substr("envelope_moves"."created_at", 1, 10)
		AND substr("envelope_moves"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("envelope_moves"."created_at", 12, 8)) IS substr("envelope_moves"."created_at", 12, 8)
		AND ((length("envelope_moves"."created_at") = 20 AND substr("envelope_moves"."created_at", 20, 1) = 'Z')
			OR (length("envelope_moves"."created_at") BETWEEN 22 AND 30 AND substr("envelope_moves"."created_at", 20, 1) = '.' AND substr("envelope_moves"."created_at", -1) = 'Z'
				AND substr("envelope_moves"."created_at", 21, length("envelope_moves"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "envelope_moves_archived_at" CHECK(("envelope_moves"."archived_at" IS NULL OR (substr("envelope_moves"."archived_at", 11, 1) = 'T'
		AND substr("envelope_moves"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("envelope_moves"."archived_at", 1, 10)) IS substr("envelope_moves"."archived_at", 1, 10)
		AND substr("envelope_moves"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("envelope_moves"."archived_at", 12, 8)) IS substr("envelope_moves"."archived_at", 12, 8)
		AND ((length("envelope_moves"."archived_at") = 20 AND substr("envelope_moves"."archived_at", 20, 1) = 'Z')
			OR (length("envelope_moves"."archived_at") BETWEEN 22 AND 30 AND substr("envelope_moves"."archived_at", 20, 1) = '.' AND substr("envelope_moves"."archived_at", -1) = 'Z'
				AND substr("envelope_moves"."archived_at", 21, length("envelope_moves"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE INDEX `envelope_moves_period` ON `envelope_moves` (`period_start`);--> statement-breakpoint
CREATE TABLE `envelope_weekly_amounts` (
	`envelope_id` text NOT NULL,
	`effective_from` text NOT NULL,
	`cents` integer NOT NULL,
	PRIMARY KEY(`envelope_id`, `effective_from`),
	FOREIGN KEY (`envelope_id`) REFERENCES `envelopes`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "envelope_weekly_amounts_cents" CHECK(("envelope_weekly_amounts"."cents" IS NULL OR (typeof("envelope_weekly_amounts"."cents") = 'integer' AND "envelope_weekly_amounts"."cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "envelope_weekly_amounts"."cents" >= 0),
	CONSTRAINT "envelope_weekly_amounts_effective_from" CHECK(("envelope_weekly_amounts"."effective_from" IS NULL OR ("envelope_weekly_amounts"."effective_from" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("envelope_weekly_amounts"."effective_from") IS "envelope_weekly_amounts"."effective_from")))
);
--> statement-breakpoint
CREATE TABLE `envelopes` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`tag` text NOT NULL,
	`kind` text NOT NULL,
	`cadence` text NOT NULL,
	`custom_start` text,
	`custom_end` text,
	`custom_cents` integer,
	`closed_on` text,
	`private` integer DEFAULT false NOT NULL,
	`built_in` integer DEFAULT false NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "envelopes_kind" CHECK("envelopes"."kind" IN ('budget', 'fund')),
	CONSTRAINT "envelopes_cadence" CHECK("envelopes"."cadence" IN ('weekly', 'custom')),
	CONSTRAINT "envelopes_cadence_fields" CHECK(("envelopes"."cadence" = 'weekly' AND "envelopes"."custom_start" IS NULL AND "envelopes"."custom_end" IS NULL AND "envelopes"."custom_cents" IS NULL)
				OR ("envelopes"."cadence" = 'custom' AND "envelopes"."custom_start" IS NOT NULL AND "envelopes"."custom_end" IS NOT NULL
					AND ("envelopes"."custom_cents" IS NULL OR (typeof("envelopes"."custom_cents") = 'integer' AND "envelopes"."custom_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "envelopes"."custom_cents" >= 0 AND "envelopes"."custom_end" >= "envelopes"."custom_start")),
	CONSTRAINT "envelopes_dates" CHECK(("envelopes"."custom_start" IS NULL OR ("envelopes"."custom_start" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("envelopes"."custom_start") IS "envelopes"."custom_start")) AND ("envelopes"."custom_end" IS NULL OR ("envelopes"."custom_end" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("envelopes"."custom_end") IS "envelopes"."custom_end")) AND ("envelopes"."closed_on" IS NULL OR ("envelopes"."closed_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("envelopes"."closed_on") IS "envelopes"."closed_on"))),
	CONSTRAINT "envelopes_built_in" CHECK("envelopes"."built_in" = 0 OR ("envelopes"."cadence" = 'weekly' AND "envelopes"."closed_on" IS NULL AND "envelopes"."archived_at" IS NULL)),
	CONSTRAINT "envelopes_flags" CHECK(("envelopes"."private" IS NULL OR "envelopes"."private" IN (0, 1)) AND ("envelopes"."built_in" IS NULL OR "envelopes"."built_in" IN (0, 1))),
	CONSTRAINT "envelopes_created_at" CHECK(("envelopes"."created_at" IS NULL OR (substr("envelopes"."created_at", 11, 1) = 'T'
		AND substr("envelopes"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("envelopes"."created_at", 1, 10)) IS substr("envelopes"."created_at", 1, 10)
		AND substr("envelopes"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("envelopes"."created_at", 12, 8)) IS substr("envelopes"."created_at", 12, 8)
		AND ((length("envelopes"."created_at") = 20 AND substr("envelopes"."created_at", 20, 1) = 'Z')
			OR (length("envelopes"."created_at") BETWEEN 22 AND 30 AND substr("envelopes"."created_at", 20, 1) = '.' AND substr("envelopes"."created_at", -1) = 'Z'
				AND substr("envelopes"."created_at", 21, length("envelopes"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "envelopes_archived_at" CHECK(("envelopes"."archived_at" IS NULL OR (substr("envelopes"."archived_at", 11, 1) = 'T'
		AND substr("envelopes"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("envelopes"."archived_at", 1, 10)) IS substr("envelopes"."archived_at", 1, 10)
		AND substr("envelopes"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("envelopes"."archived_at", 12, 8)) IS substr("envelopes"."archived_at", 12, 8)
		AND ((length("envelopes"."archived_at") = 20 AND substr("envelopes"."archived_at", 20, 1) = 'Z')
			OR (length("envelopes"."archived_at") BETWEEN 22 AND 30 AND substr("envelopes"."archived_at", 20, 1) = '.' AND substr("envelopes"."archived_at", -1) = 'Z'
				AND substr("envelopes"."archived_at", 21, length("envelopes"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `envelopes_tag_unique` ON `envelopes` (`tag`);--> statement-breakpoint
CREATE TABLE `job_health` (
	`id` integer PRIMARY KEY NOT NULL,
	`last_good_pull_at` text,
	`last_good_live_run_at` text,
	`last_error` text,
	`last_error_at` text,
	`needs_relogin` integer DEFAULT false NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "job_health_single_row" CHECK("job_health"."id" = 1),
	CONSTRAINT "job_health_needs_relogin" CHECK(("job_health"."needs_relogin" IS NULL OR "job_health"."needs_relogin" IN (0, 1))),
	CONSTRAINT "job_health_timestamps" CHECK(("job_health"."last_good_pull_at" IS NULL OR (substr("job_health"."last_good_pull_at", 11, 1) = 'T'
		AND substr("job_health"."last_good_pull_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("job_health"."last_good_pull_at", 1, 10)) IS substr("job_health"."last_good_pull_at", 1, 10)
		AND substr("job_health"."last_good_pull_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("job_health"."last_good_pull_at", 12, 8)) IS substr("job_health"."last_good_pull_at", 12, 8)
		AND ((length("job_health"."last_good_pull_at") = 20 AND substr("job_health"."last_good_pull_at", 20, 1) = 'Z')
			OR (length("job_health"."last_good_pull_at") BETWEEN 22 AND 30 AND substr("job_health"."last_good_pull_at", 20, 1) = '.' AND substr("job_health"."last_good_pull_at", -1) = 'Z'
				AND substr("job_health"."last_good_pull_at", 21, length("job_health"."last_good_pull_at") - 21) NOT GLOB '*[^0-9]*')))) AND ("job_health"."last_good_live_run_at" IS NULL OR (substr("job_health"."last_good_live_run_at", 11, 1) = 'T'
		AND substr("job_health"."last_good_live_run_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("job_health"."last_good_live_run_at", 1, 10)) IS substr("job_health"."last_good_live_run_at", 1, 10)
		AND substr("job_health"."last_good_live_run_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("job_health"."last_good_live_run_at", 12, 8)) IS substr("job_health"."last_good_live_run_at", 12, 8)
		AND ((length("job_health"."last_good_live_run_at") = 20 AND substr("job_health"."last_good_live_run_at", 20, 1) = 'Z')
			OR (length("job_health"."last_good_live_run_at") BETWEEN 22 AND 30 AND substr("job_health"."last_good_live_run_at", 20, 1) = '.' AND substr("job_health"."last_good_live_run_at", -1) = 'Z'
				AND substr("job_health"."last_good_live_run_at", 21, length("job_health"."last_good_live_run_at") - 21) NOT GLOB '*[^0-9]*')))) AND ("job_health"."last_error_at" IS NULL OR (substr("job_health"."last_error_at", 11, 1) = 'T'
		AND substr("job_health"."last_error_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("job_health"."last_error_at", 1, 10)) IS substr("job_health"."last_error_at", 1, 10)
		AND substr("job_health"."last_error_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("job_health"."last_error_at", 12, 8)) IS substr("job_health"."last_error_at", 12, 8)
		AND ((length("job_health"."last_error_at") = 20 AND substr("job_health"."last_error_at", 20, 1) = 'Z')
			OR (length("job_health"."last_error_at") BETWEEN 22 AND 30 AND substr("job_health"."last_error_at", 20, 1) = '.' AND substr("job_health"."last_error_at", -1) = 'Z'
				AND substr("job_health"."last_error_at", 21, length("job_health"."last_error_at") - 21) NOT GLOB '*[^0-9]*')))) AND ("job_health"."updated_at" IS NULL OR (substr("job_health"."updated_at", 11, 1) = 'T'
		AND substr("job_health"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("job_health"."updated_at", 1, 10)) IS substr("job_health"."updated_at", 1, 10)
		AND substr("job_health"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("job_health"."updated_at", 12, 8)) IS substr("job_health"."updated_at", 12, 8)
		AND ((length("job_health"."updated_at") = 20 AND substr("job_health"."updated_at", 20, 1) = 'Z')
			OR (length("job_health"."updated_at") BETWEEN 22 AND 30 AND substr("job_health"."updated_at", 20, 1) = '.' AND substr("job_health"."updated_at", -1) = 'Z'
				AND substr("job_health"."updated_at", 21, length("job_health"."updated_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE TABLE `money_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`match` text NOT NULL,
	`money_in` text,
	`money_out` text,
	`person_id` text,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "money_movements_in" CHECK("money_movements"."money_in" IN ('mortgage borrow', 'mortgage payback', 'savings in', 'savings out', 'hobby transfer', 'trust return', 'family loan in', 'family loan payback', 'allowance')),
	CONSTRAINT "money_movements_out" CHECK("money_movements"."money_out" IN ('mortgage borrow', 'mortgage payback', 'savings in', 'savings out', 'hobby transfer', 'trust return', 'family loan in', 'family loan payback', 'allowance')),
	CONSTRAINT "money_movements_one_side" CHECK("money_movements"."money_in" IS NOT NULL OR "money_movements"."money_out" IS NOT NULL),
	CONSTRAINT "money_movements_person" CHECK("money_movements"."person_id" IS NULL OR ifnull("money_movements"."money_in", '') = 'allowance' OR ifnull("money_movements"."money_out", '') = 'allowance'),
	CONSTRAINT "money_movements_created_at" CHECK(("money_movements"."created_at" IS NULL OR (substr("money_movements"."created_at", 11, 1) = 'T'
		AND substr("money_movements"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("money_movements"."created_at", 1, 10)) IS substr("money_movements"."created_at", 1, 10)
		AND substr("money_movements"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("money_movements"."created_at", 12, 8)) IS substr("money_movements"."created_at", 12, 8)
		AND ((length("money_movements"."created_at") = 20 AND substr("money_movements"."created_at", 20, 1) = 'Z')
			OR (length("money_movements"."created_at") BETWEEN 22 AND 30 AND substr("money_movements"."created_at", 20, 1) = '.' AND substr("money_movements"."created_at", -1) = 'Z'
				AND substr("money_movements"."created_at", 21, length("money_movements"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "money_movements_archived_at" CHECK(("money_movements"."archived_at" IS NULL OR (substr("money_movements"."archived_at", 11, 1) = 'T'
		AND substr("money_movements"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("money_movements"."archived_at", 1, 10)) IS substr("money_movements"."archived_at", 1, 10)
		AND substr("money_movements"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("money_movements"."archived_at", 12, 8)) IS substr("money_movements"."archived_at", 12, 8)
		AND ((length("money_movements"."archived_at") = 20 AND substr("money_movements"."archived_at", 20, 1) = 'Z')
			OR (length("money_movements"."archived_at") BETWEEN 22 AND 30 AND substr("money_movements"."archived_at", 20, 1) = '.' AND substr("money_movements"."archived_at", -1) = 'Z'
				AND substr("money_movements"."archived_at", 21, length("money_movements"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE TABLE `people` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`role` text,
	`tag` text NOT NULL,
	`access_subject` text,
	`created_at` text NOT NULL,
	`archived_at` text,
	CONSTRAINT "people_role" CHECK("people"."role" IN ('admin', 'member')),
	CONSTRAINT "people_created_at" CHECK(("people"."created_at" IS NULL OR (substr("people"."created_at", 11, 1) = 'T'
		AND substr("people"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("people"."created_at", 1, 10)) IS substr("people"."created_at", 1, 10)
		AND substr("people"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("people"."created_at", 12, 8)) IS substr("people"."created_at", 12, 8)
		AND ((length("people"."created_at") = 20 AND substr("people"."created_at", 20, 1) = 'Z')
			OR (length("people"."created_at") BETWEEN 22 AND 30 AND substr("people"."created_at", 20, 1) = '.' AND substr("people"."created_at", -1) = 'Z'
				AND substr("people"."created_at", 21, length("people"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "people_archived_at" CHECK(("people"."archived_at" IS NULL OR (substr("people"."archived_at", 11, 1) = 'T'
		AND substr("people"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("people"."archived_at", 1, 10)) IS substr("people"."archived_at", 1, 10)
		AND substr("people"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("people"."archived_at", 12, 8)) IS substr("people"."archived_at", 12, 8)
		AND ((length("people"."archived_at") = 20 AND substr("people"."archived_at", 20, 1) = 'Z')
			OR (length("people"."archived_at") BETWEEN 22 AND 30 AND substr("people"."archived_at", 20, 1) = '.' AND substr("people"."archived_at", -1) = 'Z'
				AND substr("people"."archived_at", 21, length("people"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `people_tag_unique` ON `people` (`tag`);--> statement-breakpoint
CREATE UNIQUE INDEX `people_access_subject_unique` ON `people` (`access_subject`);--> statement-breakpoint
CREATE TABLE `pull_log` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`account_id` text NOT NULL,
	`pulled_at` text NOT NULL,
	`ok` integer NOT NULL,
	`error` text,
	`item_count` integer DEFAULT 0 NOT NULL,
	`pending_count` integer DEFAULT 0 NOT NULL,
	`bank_updated_on` text,
	FOREIGN KEY (`run_id`) REFERENCES `reconcile_runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "pull_log_ok" CHECK(("pull_log"."ok" IS NULL OR "pull_log"."ok" IN (0, 1))),
	CONSTRAINT "pull_log_timestamps" CHECK(("pull_log"."pulled_at" IS NULL OR (substr("pull_log"."pulled_at", 11, 1) = 'T'
		AND substr("pull_log"."pulled_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("pull_log"."pulled_at", 1, 10)) IS substr("pull_log"."pulled_at", 1, 10)
		AND substr("pull_log"."pulled_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("pull_log"."pulled_at", 12, 8)) IS substr("pull_log"."pulled_at", 12, 8)
		AND ((length("pull_log"."pulled_at") = 20 AND substr("pull_log"."pulled_at", 20, 1) = 'Z')
			OR (length("pull_log"."pulled_at") BETWEEN 22 AND 30 AND substr("pull_log"."pulled_at", 20, 1) = '.' AND substr("pull_log"."pulled_at", -1) = 'Z'
				AND substr("pull_log"."pulled_at", 21, length("pull_log"."pulled_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "pull_log_bank_updated_on" CHECK(("pull_log"."bank_updated_on" IS NULL OR ("pull_log"."bank_updated_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("pull_log"."bank_updated_on") IS "pull_log"."bank_updated_on"))),
	CONSTRAINT "pull_log_counts" CHECK("pull_log"."item_count" >= 0 AND "pull_log"."pending_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX `pull_log_run_idx` ON `pull_log` (`run_id`);--> statement-breakpoint
CREATE TABLE `reconcile_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`mode` text NOT NULL,
	`outcome` text NOT NULL,
	`window_from` text NOT NULL,
	`window_to` text NOT NULL,
	`today` text NOT NULL,
	`matched` integer DEFAULT 0 NOT NULL,
	`amount_differs` integer DEFAULT 0 NOT NULL,
	`missing` integer DEFAULT 0 NOT NULL,
	`extra` integer DEFAULT 0 NOT NULL,
	`pending` integer DEFAULT 0 NOT NULL,
	`added` integer DEFAULT 0 NOT NULL,
	`updated` integer DEFAULT 0 NOT NULL,
	`balance_diff_cents` integer,
	`error` text,
	CONSTRAINT "reconcile_runs_mode" CHECK("reconcile_runs"."mode" IN ('live', 'dry-run')),
	CONSTRAINT "reconcile_runs_outcome" CHECK("reconcile_runs"."outcome" IN ('ok', 'error', 'needs-relogin')),
	CONSTRAINT "reconcile_runs_dates" CHECK(("reconcile_runs"."window_from" IS NULL OR ("reconcile_runs"."window_from" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("reconcile_runs"."window_from") IS "reconcile_runs"."window_from")) AND ("reconcile_runs"."window_to" IS NULL OR ("reconcile_runs"."window_to" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("reconcile_runs"."window_to") IS "reconcile_runs"."window_to")) AND ("reconcile_runs"."today" IS NULL OR ("reconcile_runs"."today" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("reconcile_runs"."today") IS "reconcile_runs"."today"))),
	CONSTRAINT "reconcile_runs_timestamps" CHECK(("reconcile_runs"."started_at" IS NULL OR (substr("reconcile_runs"."started_at", 11, 1) = 'T'
		AND substr("reconcile_runs"."started_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("reconcile_runs"."started_at", 1, 10)) IS substr("reconcile_runs"."started_at", 1, 10)
		AND substr("reconcile_runs"."started_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("reconcile_runs"."started_at", 12, 8)) IS substr("reconcile_runs"."started_at", 12, 8)
		AND ((length("reconcile_runs"."started_at") = 20 AND substr("reconcile_runs"."started_at", 20, 1) = 'Z')
			OR (length("reconcile_runs"."started_at") BETWEEN 22 AND 30 AND substr("reconcile_runs"."started_at", 20, 1) = '.' AND substr("reconcile_runs"."started_at", -1) = 'Z'
				AND substr("reconcile_runs"."started_at", 21, length("reconcile_runs"."started_at") - 21) NOT GLOB '*[^0-9]*')))) AND ("reconcile_runs"."finished_at" IS NULL OR (substr("reconcile_runs"."finished_at", 11, 1) = 'T'
		AND substr("reconcile_runs"."finished_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("reconcile_runs"."finished_at", 1, 10)) IS substr("reconcile_runs"."finished_at", 1, 10)
		AND substr("reconcile_runs"."finished_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("reconcile_runs"."finished_at", 12, 8)) IS substr("reconcile_runs"."finished_at", 12, 8)
		AND ((length("reconcile_runs"."finished_at") = 20 AND substr("reconcile_runs"."finished_at", 20, 1) = 'Z')
			OR (length("reconcile_runs"."finished_at") BETWEEN 22 AND 30 AND substr("reconcile_runs"."finished_at", 20, 1) = '.' AND substr("reconcile_runs"."finished_at", -1) = 'Z'
				AND substr("reconcile_runs"."finished_at", 21, length("reconcile_runs"."finished_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "reconcile_runs_balance" CHECK(("reconcile_runs"."balance_diff_cents" IS NULL OR (typeof("reconcile_runs"."balance_diff_cents") = 'integer' AND "reconcile_runs"."balance_diff_cents" BETWEEN -9007199254740991 AND 9007199254740991))),
	CONSTRAINT "reconcile_runs_counts" CHECK("reconcile_runs"."matched" >= 0 AND "reconcile_runs"."amount_differs" >= 0 AND "reconcile_runs"."missing" >= 0 AND "reconcile_runs"."extra" >= 0 AND "reconcile_runs"."pending" >= 0 AND "reconcile_runs"."added" >= 0 AND "reconcile_runs"."updated" >= 0),
	CONSTRAINT "reconcile_runs_dry_writes" CHECK("reconcile_runs"."mode" = 'live' OR ("reconcile_runs"."added" = 0 AND "reconcile_runs"."updated" = 0))
);
--> statement-breakpoint
CREATE INDEX `reconcile_runs_started_idx` ON `reconcile_runs` (`started_at`);--> statement-breakpoint
CREATE TABLE `recurring` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`kind` text NOT NULL,
	`paycheck` text,
	`unit` text NOT NULL,
	`every` integer NOT NULL,
	`weekday` integer,
	`day_of_month` integer,
	`last_day` integer DEFAULT false NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text,
	`shift` text NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	CONSTRAINT "recurring_amount_cents" CHECK(("recurring"."amount_cents" IS NULL OR (typeof("recurring"."amount_cents") = 'integer' AND "recurring"."amount_cents" BETWEEN -9007199254740991 AND 9007199254740991))),
	CONSTRAINT "recurring_kind" CHECK("recurring"."kind" IN ('fixed', 'variable bill', 'flex', 'transfer', 'income')),
	CONSTRAINT "recurring_paycheck" CHECK("recurring"."paycheck" IN ('paycheck', 'mortgage paycheck')),
	CONSTRAINT "recurring_unit" CHECK("recurring"."unit" IN ('week', 'month', 'year')),
	CONSTRAINT "recurring_shift" CHECK("recurring"."shift" IN ('before', 'after', 'none')),
	CONSTRAINT "recurring_every" CHECK(typeof("recurring"."every") = 'integer' AND "recurring"."every" >= 1),
	CONSTRAINT "recurring_day" CHECK(("recurring"."unit" = 'week' AND typeof("recurring"."weekday") = 'integer' AND "recurring"."weekday" BETWEEN 0 AND 6 AND "recurring"."day_of_month" IS NULL AND "recurring"."last_day" = 0)
				OR ("recurring"."unit" IN ('month', 'year') AND "recurring"."weekday" IS NULL AND (
					(typeof("recurring"."day_of_month") = 'integer' AND "recurring"."day_of_month" BETWEEN 1 AND 31 AND "recurring"."last_day" = 0)
					OR ("recurring"."day_of_month" IS NULL AND "recurring"."last_day" = 1)))),
	CONSTRAINT "recurring_last_day" CHECK(("recurring"."last_day" IS NULL OR "recurring"."last_day" IN (0, 1))),
	CONSTRAINT "recurring_start_date" CHECK(("recurring"."start_date" IS NULL OR ("recurring"."start_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("recurring"."start_date") IS "recurring"."start_date"))),
	CONSTRAINT "recurring_end_date" CHECK(("recurring"."end_date" IS NULL OR ("recurring"."end_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("recurring"."end_date") IS "recurring"."end_date")) AND ("recurring"."end_date" IS NULL OR "recurring"."end_date" >= "recurring"."start_date")),
	CONSTRAINT "recurring_created_at" CHECK(("recurring"."created_at" IS NULL OR (substr("recurring"."created_at", 11, 1) = 'T'
		AND substr("recurring"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("recurring"."created_at", 1, 10)) IS substr("recurring"."created_at", 1, 10)
		AND substr("recurring"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("recurring"."created_at", 12, 8)) IS substr("recurring"."created_at", 12, 8)
		AND ((length("recurring"."created_at") = 20 AND substr("recurring"."created_at", 20, 1) = 'Z')
			OR (length("recurring"."created_at") BETWEEN 22 AND 30 AND substr("recurring"."created_at", 20, 1) = '.' AND substr("recurring"."created_at", -1) = 'Z'
				AND substr("recurring"."created_at", 21, length("recurring"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "recurring_archived_at" CHECK(("recurring"."archived_at" IS NULL OR (substr("recurring"."archived_at", 11, 1) = 'T'
		AND substr("recurring"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("recurring"."archived_at", 1, 10)) IS substr("recurring"."archived_at", 1, 10)
		AND substr("recurring"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("recurring"."archived_at", 12, 8)) IS substr("recurring"."archived_at", 12, 8)
		AND ((length("recurring"."archived_at") = 20 AND substr("recurring"."archived_at", 20, 1) = 'Z')
			OR (length("recurring"."archived_at") BETWEEN 22 AND 30 AND substr("recurring"."archived_at", 20, 1) = '.' AND substr("recurring"."archived_at", -1) = 'Z'
				AND substr("recurring"."archived_at", 21, length("recurring"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE TABLE `roll_state` (
	`entry_id` text PRIMARY KEY NOT NULL,
	`origin` text,
	`vanished_on` text,
	FOREIGN KEY (`entry_id`) REFERENCES `entries`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "roll_state_dates" CHECK(("roll_state"."origin" IS NULL OR ("roll_state"."origin" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("roll_state"."origin") IS "roll_state"."origin")) AND ("roll_state"."vanished_on" IS NULL OR ("roll_state"."vanished_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("roll_state"."vanished_on") IS "roll_state"."vanished_on")))
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text NOT NULL,
	`effective_from` text NOT NULL,
	`value` text NOT NULL,
	`label` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	PRIMARY KEY(`key`, `effective_from`),
	CONSTRAINT "settings_effective_from" CHECK(("settings"."effective_from" IS NULL OR ("settings"."effective_from" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("settings"."effective_from") IS "settings"."effective_from")))
);
