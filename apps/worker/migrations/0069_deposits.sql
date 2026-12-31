CREATE TABLE `deposit_feeds` (
	`holder_id` text NOT NULL,
	`bank_account_id` text NOT NULL,
	`since_day` text NOT NULL,
	`through_day` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`holder_id`, `bank_account_id`),
	CONSTRAINT "deposit_feeds_since" CHECK(("deposit_feeds"."since_day" IS NULL OR ("deposit_feeds"."since_day" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("deposit_feeds"."since_day") IS "deposit_feeds"."since_day")) AND "deposit_feeds"."since_day" IS NOT NULL),
	CONSTRAINT "deposit_feeds_through" CHECK(("deposit_feeds"."through_day" IS NULL OR ("deposit_feeds"."through_day" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("deposit_feeds"."through_day") IS "deposit_feeds"."through_day")) AND "deposit_feeds"."through_day" IS NOT NULL),
	CONSTRAINT "deposit_feeds_order" CHECK("deposit_feeds"."since_day" <= "deposit_feeds"."through_day"),
	CONSTRAINT "deposit_feeds_created_at" CHECK(("deposit_feeds"."created_at" IS NULL OR (substr("deposit_feeds"."created_at", 11, 1) = 'T'
		AND substr("deposit_feeds"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("deposit_feeds"."created_at", 1, 10)) IS substr("deposit_feeds"."created_at", 1, 10)
		AND substr("deposit_feeds"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("deposit_feeds"."created_at", 12, 8)) IS substr("deposit_feeds"."created_at", 12, 8)
		AND ((length("deposit_feeds"."created_at") = 20 AND substr("deposit_feeds"."created_at", 20, 1) = 'Z')
			OR (length("deposit_feeds"."created_at") BETWEEN 22 AND 30 AND substr("deposit_feeds"."created_at", 20, 1) = '.' AND substr("deposit_feeds"."created_at", -1) = 'Z'
				AND substr("deposit_feeds"."created_at", 21, length("deposit_feeds"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "deposit_feeds"."created_at" IS NOT NULL),
	CONSTRAINT "deposit_feeds_updated_at" CHECK(("deposit_feeds"."updated_at" IS NULL OR (substr("deposit_feeds"."updated_at", 11, 1) = 'T'
		AND substr("deposit_feeds"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("deposit_feeds"."updated_at", 1, 10)) IS substr("deposit_feeds"."updated_at", 1, 10)
		AND substr("deposit_feeds"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("deposit_feeds"."updated_at", 12, 8)) IS substr("deposit_feeds"."updated_at", 12, 8)
		AND ((length("deposit_feeds"."updated_at") = 20 AND substr("deposit_feeds"."updated_at", 20, 1) = 'Z')
			OR (length("deposit_feeds"."updated_at") BETWEEN 22 AND 30 AND substr("deposit_feeds"."updated_at", 20, 1) = '.' AND substr("deposit_feeds"."updated_at", -1) = 'Z'
				AND substr("deposit_feeds"."updated_at", 21, length("deposit_feeds"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND "deposit_feeds"."updated_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE `deposit_lines` (
	`holder_id` text NOT NULL,
	`bank_line_id` text NOT NULL,
	`bank_account_id` text NOT NULL,
	`posted_on` text NOT NULL,
	`cents` integer NOT NULL,
	`description` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`holder_id`, `bank_line_id`),
	CONSTRAINT "deposit_lines_posted_on" CHECK(("deposit_lines"."posted_on" IS NULL OR ("deposit_lines"."posted_on" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("deposit_lines"."posted_on") IS "deposit_lines"."posted_on")) AND "deposit_lines"."posted_on" IS NOT NULL),
	CONSTRAINT "deposit_lines_cents" CHECK(("deposit_lines"."cents" IS NULL OR (typeof("deposit_lines"."cents") = 'integer' AND "deposit_lines"."cents" BETWEEN -9007199254740991 AND 9007199254740991))),
	CONSTRAINT "deposit_lines_description" CHECK(length("deposit_lines"."description") <= 200),
	CONSTRAINT "deposit_lines_created_at" CHECK(("deposit_lines"."created_at" IS NULL OR (substr("deposit_lines"."created_at", 11, 1) = 'T'
		AND substr("deposit_lines"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("deposit_lines"."created_at", 1, 10)) IS substr("deposit_lines"."created_at", 1, 10)
		AND substr("deposit_lines"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("deposit_lines"."created_at", 12, 8)) IS substr("deposit_lines"."created_at", 12, 8)
		AND ((length("deposit_lines"."created_at") = 20 AND substr("deposit_lines"."created_at", 20, 1) = 'Z')
			OR (length("deposit_lines"."created_at") BETWEEN 22 AND 30 AND substr("deposit_lines"."created_at", 20, 1) = '.' AND substr("deposit_lines"."created_at", -1) = 'Z'
				AND substr("deposit_lines"."created_at", 21, length("deposit_lines"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "deposit_lines"."created_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX `deposit_lines_day_idx` ON `deposit_lines` (`holder_id`,`posted_on`);--> statement-breakpoint
CREATE TABLE `retirement_pay` (
	`account_id` text PRIMARY KEY NOT NULL,
	`own_percent_bp` integer,
	`employer_percent_bp` integer,
	`salary_cents` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `retirement_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "retirement_pay_own" CHECK("retirement_pay"."own_percent_bp" IS NULL OR (typeof("retirement_pay"."own_percent_bp") = 'integer' AND "retirement_pay"."own_percent_bp" BETWEEN 0 AND 10000)),
	CONSTRAINT "retirement_pay_employer" CHECK("retirement_pay"."employer_percent_bp" IS NULL OR (typeof("retirement_pay"."employer_percent_bp") = 'integer' AND "retirement_pay"."employer_percent_bp" BETWEEN 0 AND 10000)),
	CONSTRAINT "retirement_pay_salary" CHECK("retirement_pay"."salary_cents" IS NULL OR (("retirement_pay"."salary_cents" IS NULL OR (typeof("retirement_pay"."salary_cents") = 'integer' AND "retirement_pay"."salary_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "retirement_pay"."salary_cents" BETWEEN 0 AND 1000000000)),
	CONSTRAINT "retirement_pay_created_at" CHECK(("retirement_pay"."created_at" IS NULL OR (substr("retirement_pay"."created_at", 11, 1) = 'T'
		AND substr("retirement_pay"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_pay"."created_at", 1, 10)) IS substr("retirement_pay"."created_at", 1, 10)
		AND substr("retirement_pay"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_pay"."created_at", 12, 8)) IS substr("retirement_pay"."created_at", 12, 8)
		AND ((length("retirement_pay"."created_at") = 20 AND substr("retirement_pay"."created_at", 20, 1) = 'Z')
			OR (length("retirement_pay"."created_at") BETWEEN 22 AND 30 AND substr("retirement_pay"."created_at", 20, 1) = '.' AND substr("retirement_pay"."created_at", -1) = 'Z'
				AND substr("retirement_pay"."created_at", 21, length("retirement_pay"."created_at") - 21) NOT GLOB '*[^0-9]*')))) AND "retirement_pay"."created_at" IS NOT NULL),
	CONSTRAINT "retirement_pay_updated_at" CHECK(("retirement_pay"."updated_at" IS NULL OR (substr("retirement_pay"."updated_at", 11, 1) = 'T'
		AND substr("retirement_pay"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("retirement_pay"."updated_at", 1, 10)) IS substr("retirement_pay"."updated_at", 1, 10)
		AND substr("retirement_pay"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("retirement_pay"."updated_at", 12, 8)) IS substr("retirement_pay"."updated_at", 12, 8)
		AND ((length("retirement_pay"."updated_at") = 20 AND substr("retirement_pay"."updated_at", 20, 1) = 'Z')
			OR (length("retirement_pay"."updated_at") BETWEEN 22 AND 30 AND substr("retirement_pay"."updated_at", 20, 1) = '.' AND substr("retirement_pay"."updated_at", -1) = 'Z'
				AND substr("retirement_pay"."updated_at", 21, length("retirement_pay"."updated_at") - 21) NOT GLOB '*[^0-9]*')))) AND "retirement_pay"."updated_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TRIGGER `retirement_pay_no_delete` BEFORE DELETE ON `retirement_pay` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `deposit_feeds_no_delete` BEFORE DELETE ON `deposit_feeds` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `deposit_lines_no_delete` BEFORE DELETE ON `deposit_lines` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_pay_no_replace` BEFORE INSERT ON `retirement_pay` WHEN EXISTS (SELECT 1 FROM `retirement_pay` WHERE account_id = NEW.account_id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `deposit_feeds_no_replace` BEFORE INSERT ON `deposit_feeds` WHEN EXISTS (SELECT 1 FROM `deposit_feeds` WHERE holder_id = NEW.holder_id AND bank_account_id = NEW.bank_account_id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `deposit_lines_no_replace` BEFORE INSERT ON `deposit_lines` WHEN EXISTS (SELECT 1 FROM `deposit_lines` WHERE holder_id = NEW.holder_id AND bank_line_id = NEW.bank_line_id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `retirement_pay_id_fixed` BEFORE UPDATE OF `account_id`, `created_at` ON `retirement_pay` BEGIN SELECT RAISE(ABORT, 'Pay figures keep their account'); END;
--> statement-breakpoint
CREATE TRIGGER `deposit_feeds_id_fixed` BEFORE UPDATE OF `holder_id`, `bank_account_id`, `created_at` ON `deposit_feeds` BEGIN SELECT RAISE(ABORT, 'A feed keeps its holder and its bank account'); END;
--> statement-breakpoint
CREATE TRIGGER `deposit_lines_no_update` BEFORE UPDATE ON `deposit_lines` BEGIN SELECT RAISE(ABORT, 'A bank line is kept as first seen'); END;
