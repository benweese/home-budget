CREATE TABLE `retirement_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`own_monthly_cents` integer DEFAULT 0 NOT NULL,
	`employer_monthly_cents` integer DEFAULT 0 NOT NULL,
	`last4` text,
	`bank_account_id` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "retirement_accounts_name" CHECK(length("retirement_accounts"."name") BETWEEN 1 AND 60 AND "retirement_accounts"."name" = trim("retirement_accounts"."name")),
	CONSTRAINT "retirement_accounts_kind" CHECK("retirement_accounts"."kind" IN ('workplace', 'ira')),
	CONSTRAINT "retirement_accounts_own" CHECK(("retirement_accounts"."own_monthly_cents" IS NULL OR (typeof("retirement_accounts"."own_monthly_cents") = 'integer' AND "retirement_accounts"."own_monthly_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "retirement_accounts"."own_monthly_cents" BETWEEN 0 AND 1000000),
	CONSTRAINT "retirement_accounts_employer" CHECK(("retirement_accounts"."employer_monthly_cents" IS NULL OR (typeof("retirement_accounts"."employer_monthly_cents") = 'integer' AND "retirement_accounts"."employer_monthly_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "retirement_accounts"."employer_monthly_cents" BETWEEN 0 AND 1000000 AND ("retirement_accounts"."kind" <> 'ira' OR "retirement_accounts"."employer_monthly_cents" = 0)),
	CONSTRAINT "retirement_accounts_last4" CHECK(("retirement_accounts"."last4" IS NULL OR "retirement_accounts"."last4" GLOB '[0-9][0-9][0-9][0-9]')),
	CONSTRAINT "retirement_accounts_created_at" CHECK(("retirement_accounts"."created_at" IS NULL OR (substr("retirement_accounts"."created_at", 11, 1) = 'T'
		AND substr("retirement_accounts"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_accounts"."created_at", 1, 10)) IS substr("retirement_accounts"."created_at", 1, 10)
		AND substr("retirement_accounts"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_accounts"."created_at", 12, 8)) IS substr("retirement_accounts"."created_at", 12, 8)
		AND ((length("retirement_accounts"."created_at") = 20 AND substr("retirement_accounts"."created_at", 20, 1) = 'Z')
			OR (length("retirement_accounts"."created_at") BETWEEN 22 AND 30 AND substr("retirement_accounts"."created_at", 20, 1) = '.' AND substr("retirement_accounts"."created_at", -1) = 'Z'
				AND substr("retirement_accounts"."created_at", 21, length("retirement_accounts"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "retirement_accounts"."created_at" IS NOT NULL),
	CONSTRAINT "retirement_accounts_updated_at" CHECK(("retirement_accounts"."updated_at" IS NULL OR (substr("retirement_accounts"."updated_at", 11, 1) = 'T'
		AND substr("retirement_accounts"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_accounts"."updated_at", 1, 10)) IS substr("retirement_accounts"."updated_at", 1, 10)
		AND substr("retirement_accounts"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_accounts"."updated_at", 12, 8)) IS substr("retirement_accounts"."updated_at", 12, 8)
		AND ((length("retirement_accounts"."updated_at") = 20 AND substr("retirement_accounts"."updated_at", 20, 1) = 'Z')
			OR (length("retirement_accounts"."updated_at") BETWEEN 22 AND 30 AND substr("retirement_accounts"."updated_at", 20, 1) = '.' AND substr("retirement_accounts"."updated_at", -1) = 'Z'
				AND substr("retirement_accounts"."updated_at", 21, length("retirement_accounts"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND "retirement_accounts"."updated_at" IS NOT NULL),
	CONSTRAINT "retirement_accounts_archived_at" CHECK(("retirement_accounts"."archived_at" IS NULL OR (substr("retirement_accounts"."archived_at", 11, 1) = 'T'
		AND substr("retirement_accounts"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_accounts"."archived_at", 1, 10)) IS substr("retirement_accounts"."archived_at", 1, 10)
		AND substr("retirement_accounts"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_accounts"."archived_at", 12, 8)) IS substr("retirement_accounts"."archived_at", 12, 8)
		AND ((length("retirement_accounts"."archived_at") = 20 AND substr("retirement_accounts"."archived_at", 20, 1) = 'Z')
			OR (length("retirement_accounts"."archived_at") BETWEEN 22 AND 30 AND substr("retirement_accounts"."archived_at", 20, 1) = '.' AND substr("retirement_accounts"."archived_at", -1) = 'Z'
				AND substr("retirement_accounts"."archived_at", 21, length("retirement_accounts"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE INDEX `retirement_accounts_person_idx` ON `retirement_accounts` (`person_id`);--> statement-breakpoint
CREATE TABLE `retirement_assumptions` (
	`id` text PRIMARY KEY NOT NULL,
	`growth_bp` integer NOT NULL,
	`spread_bp` integer NOT NULL,
	`withdrawal_bp` integer NOT NULL,
	`ss_low_percent` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "retirement_assumptions_id" CHECK("retirement_assumptions"."id" = 'household'),
	CONSTRAINT "retirement_assumptions_growth" CHECK(typeof("retirement_assumptions"."growth_bp") = 'integer' AND "retirement_assumptions"."growth_bp" BETWEEN 0 AND 1200),
	CONSTRAINT "retirement_assumptions_spread" CHECK(typeof("retirement_assumptions"."spread_bp") = 'integer' AND "retirement_assumptions"."spread_bp" BETWEEN 0 AND 500),
	CONSTRAINT "retirement_assumptions_withdrawal" CHECK(typeof("retirement_assumptions"."withdrawal_bp") = 'integer' AND "retirement_assumptions"."withdrawal_bp" BETWEEN 100 AND 1000),
	CONSTRAINT "retirement_assumptions_ss_low" CHECK(typeof("retirement_assumptions"."ss_low_percent") = 'integer' AND "retirement_assumptions"."ss_low_percent" BETWEEN 0 AND 100),
	CONSTRAINT "retirement_assumptions_created_at" CHECK(("retirement_assumptions"."created_at" IS NULL OR (substr("retirement_assumptions"."created_at", 11, 1) = 'T'
		AND substr("retirement_assumptions"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_assumptions"."created_at", 1, 10)) IS substr("retirement_assumptions"."created_at", 1, 10)
		AND substr("retirement_assumptions"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_assumptions"."created_at", 12, 8)) IS substr("retirement_assumptions"."created_at", 12, 8)
		AND ((length("retirement_assumptions"."created_at") = 20 AND substr("retirement_assumptions"."created_at", 20, 1) = 'Z')
			OR (length("retirement_assumptions"."created_at") BETWEEN 22 AND 30 AND substr("retirement_assumptions"."created_at", 20, 1) = '.' AND substr("retirement_assumptions"."created_at", -1) = 'Z'
				AND substr("retirement_assumptions"."created_at", 21, length("retirement_assumptions"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "retirement_assumptions"."created_at" IS NOT NULL),
	CONSTRAINT "retirement_assumptions_updated_at" CHECK(("retirement_assumptions"."updated_at" IS NULL OR (substr("retirement_assumptions"."updated_at", 11, 1) = 'T'
		AND substr("retirement_assumptions"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_assumptions"."updated_at", 1, 10)) IS substr("retirement_assumptions"."updated_at", 1, 10)
		AND substr("retirement_assumptions"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_assumptions"."updated_at", 12, 8)) IS substr("retirement_assumptions"."updated_at", 12, 8)
		AND ((length("retirement_assumptions"."updated_at") = 20 AND substr("retirement_assumptions"."updated_at", 20, 1) = 'Z')
			OR (length("retirement_assumptions"."updated_at") BETWEEN 22 AND 30 AND substr("retirement_assumptions"."updated_at", 20, 1) = '.' AND substr("retirement_assumptions"."updated_at", -1) = 'Z'
				AND substr("retirement_assumptions"."updated_at", 21, length("retirement_assumptions"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND "retirement_assumptions"."updated_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE `retirement_balances` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`as_of` text NOT NULL,
	`cents` integer NOT NULL,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `retirement_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "retirement_balances_as_of" CHECK(("retirement_balances"."as_of" IS NULL OR ("retirement_balances"."as_of" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("retirement_balances"."as_of") IS "retirement_balances"."as_of")) AND "retirement_balances"."as_of" IS NOT NULL),
	CONSTRAINT "retirement_balances_cents" CHECK(("retirement_balances"."cents" IS NULL OR (typeof("retirement_balances"."cents") = 'integer' AND "retirement_balances"."cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "retirement_balances"."cents" BETWEEN 0 AND 1000000000),
	CONSTRAINT "retirement_balances_source" CHECK("retirement_balances"."source" IN ('manual', 'bank')),
	CONSTRAINT "retirement_balances_created_at" CHECK(("retirement_balances"."created_at" IS NULL OR (substr("retirement_balances"."created_at", 11, 1) = 'T'
		AND substr("retirement_balances"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_balances"."created_at", 1, 10)) IS substr("retirement_balances"."created_at", 1, 10)
		AND substr("retirement_balances"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_balances"."created_at", 12, 8)) IS substr("retirement_balances"."created_at", 12, 8)
		AND ((length("retirement_balances"."created_at") = 20 AND substr("retirement_balances"."created_at", 20, 1) = 'Z')
			OR (length("retirement_balances"."created_at") BETWEEN 22 AND 30 AND substr("retirement_balances"."created_at", 20, 1) = '.' AND substr("retirement_balances"."created_at", -1) = 'Z'
				AND substr("retirement_balances"."created_at", 21, length("retirement_balances"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "retirement_balances"."created_at" IS NOT NULL),
	CONSTRAINT "retirement_balances_updated_at" CHECK(("retirement_balances"."updated_at" IS NULL OR (substr("retirement_balances"."updated_at", 11, 1) = 'T'
		AND substr("retirement_balances"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_balances"."updated_at", 1, 10)) IS substr("retirement_balances"."updated_at", 1, 10)
		AND substr("retirement_balances"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_balances"."updated_at", 12, 8)) IS substr("retirement_balances"."updated_at", 12, 8)
		AND ((length("retirement_balances"."updated_at") = 20 AND substr("retirement_balances"."updated_at", 20, 1) = 'Z')
			OR (length("retirement_balances"."updated_at") BETWEEN 22 AND 30 AND substr("retirement_balances"."updated_at", 20, 1) = '.' AND substr("retirement_balances"."updated_at", -1) = 'Z'
				AND substr("retirement_balances"."updated_at", 21, length("retirement_balances"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND "retirement_balances"."updated_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `retirement_balances_day_idx` ON `retirement_balances` (`account_id`,`as_of`);--> statement-breakpoint
CREATE TABLE `retirement_estimates` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`entered_year` integer NOT NULL,
	`at62_cents` integer NOT NULL,
	`at67_cents` integer NOT NULL,
	`at70_cents` integer NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "retirement_estimates_year" CHECK(typeof("retirement_estimates"."entered_year") = 'integer' AND "retirement_estimates"."entered_year" BETWEEN 2000 AND 2200),
	CONSTRAINT "retirement_estimates_at62" CHECK(("retirement_estimates"."at62_cents" IS NULL OR (typeof("retirement_estimates"."at62_cents") = 'integer' AND "retirement_estimates"."at62_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "retirement_estimates"."at62_cents" BETWEEN 0 AND 2000000),
	CONSTRAINT "retirement_estimates_at67" CHECK(("retirement_estimates"."at67_cents" IS NULL OR (typeof("retirement_estimates"."at67_cents") = 'integer' AND "retirement_estimates"."at67_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "retirement_estimates"."at67_cents" BETWEEN "retirement_estimates"."at62_cents" AND 2000000),
	CONSTRAINT "retirement_estimates_at70" CHECK(("retirement_estimates"."at70_cents" IS NULL OR (typeof("retirement_estimates"."at70_cents") = 'integer' AND "retirement_estimates"."at70_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "retirement_estimates"."at70_cents" BETWEEN "retirement_estimates"."at67_cents" AND 2000000),
	CONSTRAINT "retirement_estimates_created_at" CHECK(("retirement_estimates"."created_at" IS NULL OR (substr("retirement_estimates"."created_at", 11, 1) = 'T'
		AND substr("retirement_estimates"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_estimates"."created_at", 1, 10)) IS substr("retirement_estimates"."created_at", 1, 10)
		AND substr("retirement_estimates"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_estimates"."created_at", 12, 8)) IS substr("retirement_estimates"."created_at", 12, 8)
		AND ((length("retirement_estimates"."created_at") = 20 AND substr("retirement_estimates"."created_at", 20, 1) = 'Z')
			OR (length("retirement_estimates"."created_at") BETWEEN 22 AND 30 AND substr("retirement_estimates"."created_at", 20, 1) = '.' AND substr("retirement_estimates"."created_at", -1) = 'Z'
				AND substr("retirement_estimates"."created_at", 21, length("retirement_estimates"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "retirement_estimates"."created_at" IS NOT NULL),
	CONSTRAINT "retirement_estimates_archived_at" CHECK(("retirement_estimates"."archived_at" IS NULL OR (substr("retirement_estimates"."archived_at", 11, 1) = 'T'
		AND substr("retirement_estimates"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_estimates"."archived_at", 1, 10)) IS substr("retirement_estimates"."archived_at", 1, 10)
		AND substr("retirement_estimates"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_estimates"."archived_at", 12, 8)) IS substr("retirement_estimates"."archived_at", 12, 8)
		AND ((length("retirement_estimates"."archived_at") = 20 AND substr("retirement_estimates"."archived_at", 20, 1) = 'Z')
			OR (length("retirement_estimates"."archived_at") BETWEEN 22 AND 30 AND substr("retirement_estimates"."archived_at", 20, 1) = '.' AND substr("retirement_estimates"."archived_at", -1) = 'Z'
				AND substr("retirement_estimates"."archived_at", 21, length("retirement_estimates"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `retirement_estimates_year_idx` ON `retirement_estimates` (`person_id`,`entered_year`) WHERE "retirement_estimates"."archived_at" IS NULL;--> statement-breakpoint
CREATE TABLE `retirement_profiles` (
	`person_id` text PRIMARY KEY NOT NULL,
	`birth_month` text,
	`target_age` integer DEFAULT 65 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "retirement_profiles_birth_month" CHECK("retirement_profiles"."birth_month" IS NULL OR ("retirement_profiles"."birth_month" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND substr("retirement_profiles"."birth_month", 6, 2) BETWEEN '01' AND '12')),
	CONSTRAINT "retirement_profiles_target_age" CHECK(typeof("retirement_profiles"."target_age") = 'integer' AND "retirement_profiles"."target_age" BETWEEN 55 AND 70),
	CONSTRAINT "retirement_profiles_created_at" CHECK(("retirement_profiles"."created_at" IS NULL OR (substr("retirement_profiles"."created_at", 11, 1) = 'T'
		AND substr("retirement_profiles"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_profiles"."created_at", 1, 10)) IS substr("retirement_profiles"."created_at", 1, 10)
		AND substr("retirement_profiles"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_profiles"."created_at", 12, 8)) IS substr("retirement_profiles"."created_at", 12, 8)
		AND ((length("retirement_profiles"."created_at") = 20 AND substr("retirement_profiles"."created_at", 20, 1) = 'Z')
			OR (length("retirement_profiles"."created_at") BETWEEN 22 AND 30 AND substr("retirement_profiles"."created_at", 20, 1) = '.' AND substr("retirement_profiles"."created_at", -1) = 'Z'
				AND substr("retirement_profiles"."created_at", 21, length("retirement_profiles"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "retirement_profiles"."created_at" IS NOT NULL),
	CONSTRAINT "retirement_profiles_updated_at" CHECK(("retirement_profiles"."updated_at" IS NULL OR (substr("retirement_profiles"."updated_at", 11, 1) = 'T'
		AND substr("retirement_profiles"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_profiles"."updated_at", 1, 10)) IS substr("retirement_profiles"."updated_at", 1, 10)
		AND substr("retirement_profiles"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_profiles"."updated_at", 12, 8)) IS substr("retirement_profiles"."updated_at", 12, 8)
		AND ((length("retirement_profiles"."updated_at") = 20 AND substr("retirement_profiles"."updated_at", 20, 1) = 'Z')
			OR (length("retirement_profiles"."updated_at") BETWEEN 22 AND 30 AND substr("retirement_profiles"."updated_at", 20, 1) = '.' AND substr("retirement_profiles"."updated_at", -1) = 'Z'
				AND substr("retirement_profiles"."updated_at", 21, length("retirement_profiles"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND "retirement_profiles"."updated_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TRIGGER `retirement_profiles_no_delete` BEFORE DELETE ON `retirement_profiles` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_profiles_no_replace` BEFORE INSERT ON `retirement_profiles` WHEN EXISTS (SELECT 1 FROM `retirement_profiles` WHERE person_id = NEW.person_id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_profiles_id_fixed` BEFORE UPDATE OF `person_id`, `created_at` ON `retirement_profiles` BEGIN SELECT RAISE(ABORT, 'A profile keeps its person'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_accounts_no_delete` BEFORE DELETE ON `retirement_accounts` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_accounts_no_replace` BEFORE INSERT ON `retirement_accounts` WHEN EXISTS (SELECT 1 FROM `retirement_accounts` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_accounts_id_fixed` BEFORE UPDATE OF `id`, `person_id` ON `retirement_accounts` BEGIN SELECT RAISE(ABORT, 'An account keeps its id and its person'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_accounts_created_fixed` BEFORE UPDATE OF `created_by`, `created_at` ON `retirement_accounts` BEGIN SELECT RAISE(ABORT, 'Who added an account and when never change'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_accounts_archived_once` BEFORE UPDATE OF `archived_at` ON `retirement_accounts` WHEN OLD.archived_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'A removed account stays removed'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_balances_no_delete` BEFORE DELETE ON `retirement_balances` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_balances_no_replace` BEFORE INSERT ON `retirement_balances` WHEN EXISTS (SELECT 1 FROM `retirement_balances` WHERE id = NEW.id OR (account_id = NEW.account_id AND as_of = NEW.as_of)) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_balances_id_fixed` BEFORE UPDATE OF `id`, `account_id`, `as_of` ON `retirement_balances` BEGIN SELECT RAISE(ABORT, 'A balance keeps its account and its day'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_estimates_no_delete` BEFORE DELETE ON `retirement_estimates` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_estimates_no_replace` BEFORE INSERT ON `retirement_estimates` WHEN EXISTS (SELECT 1 FROM `retirement_estimates` WHERE id = NEW.id OR (person_id = NEW.person_id AND entered_year = NEW.entered_year AND archived_at IS NULL AND NEW.archived_at IS NULL)) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_estimates_id_fixed` BEFORE UPDATE OF `id`, `person_id`, `entered_year` ON `retirement_estimates` BEGIN SELECT RAISE(ABORT, 'An estimate keeps its id, its person and its year'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_estimates_values_fixed` BEFORE UPDATE OF `at62_cents`, `at67_cents`, `at70_cents`, `created_by`, `created_at` ON `retirement_estimates` BEGIN SELECT RAISE(ABORT, 'What was entered stays: enter it again for a new row'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_estimates_archived_once` BEFORE UPDATE OF `archived_at` ON `retirement_estimates` WHEN OLD.archived_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'A replaced estimate stays replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_assumptions_no_delete` BEFORE DELETE ON `retirement_assumptions` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_assumptions_no_replace` BEFORE INSERT ON `retirement_assumptions` WHEN EXISTS (SELECT 1 FROM `retirement_assumptions` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_assumptions_id_fixed` BEFORE UPDATE OF `id`, `created_at` ON `retirement_assumptions` BEGIN SELECT RAISE(ABORT, 'The assumptions keep their row'); END;
