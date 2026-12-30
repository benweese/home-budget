CREATE TABLE `bank_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`bank_account_id` text NOT NULL,
	`connection_id` text NOT NULL,
	`name` text NOT NULL,
	`institution` text,
	`last4` text,
	`balance_cents` integer,
	`balance_at` text,
	`problem` text,
	`problem_since` text,
	`missing_since` text,
	`checked_at` text NOT NULL,
	CONSTRAINT "bank_accounts_name" CHECK(length(trim("bank_accounts"."name")) > 0),
	CONSTRAINT "bank_accounts_last4" CHECK(("bank_accounts"."last4" IS NULL OR "bank_accounts"."last4" GLOB '[0-9][0-9][0-9][0-9]')),
	CONSTRAINT "bank_accounts_balance" CHECK(("bank_accounts"."balance_cents" IS NULL OR (typeof("bank_accounts"."balance_cents") = 'integer' AND "bank_accounts"."balance_cents" BETWEEN -9007199254740991 AND 9007199254740991))),
	CONSTRAINT "bank_accounts_problem" CHECK("bank_accounts"."problem" IN ('login', 'error', 'missing')),
	CONSTRAINT "bank_accounts_problem_since" CHECK(("bank_accounts"."problem" IS NULL) = ("bank_accounts"."problem_since" IS NULL)),
	CONSTRAINT "bank_accounts_times" CHECK(("bank_accounts"."balance_at" IS NULL OR (substr("bank_accounts"."balance_at", 11, 1) = 'T'
		AND substr("bank_accounts"."balance_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("bank_accounts"."balance_at", 1, 10)) IS substr("bank_accounts"."balance_at", 1, 10)
		AND substr("bank_accounts"."balance_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("bank_accounts"."balance_at", 12, 8)) IS substr("bank_accounts"."balance_at", 12, 8)
		AND ((length("bank_accounts"."balance_at") = 20 AND substr("bank_accounts"."balance_at", 20, 1) = 'Z')
			OR (length("bank_accounts"."balance_at") BETWEEN 22 AND 30 AND substr("bank_accounts"."balance_at", 20, 1) = '.' AND substr("bank_accounts"."balance_at", -1) = 'Z'
				AND substr("bank_accounts"."balance_at", 21, length("bank_accounts"."balance_at") - 21) NOT GLOB '*[^0-9]*')))) AND ("bank_accounts"."problem_since" IS NULL OR (substr("bank_accounts"."problem_since", 11, 1) = 'T'
		AND substr("bank_accounts"."problem_since", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("bank_accounts"."problem_since", 1, 10)) IS substr("bank_accounts"."problem_since", 1, 10)
		AND substr("bank_accounts"."problem_since", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("bank_accounts"."problem_since", 12, 8)) IS substr("bank_accounts"."problem_since", 12, 8)
		AND ((length("bank_accounts"."problem_since") = 20 AND substr("bank_accounts"."problem_since", 20, 1) = 'Z')
			OR (length("bank_accounts"."problem_since") BETWEEN 22 AND 30 AND substr("bank_accounts"."problem_since", 20, 1) = '.' AND substr("bank_accounts"."problem_since", -1) = 'Z'
				AND substr("bank_accounts"."problem_since", 21, length("bank_accounts"."problem_since") - 21) NOT GLOB '*[^0-9]*')))) AND ("bank_accounts"."missing_since" IS NULL OR (substr("bank_accounts"."missing_since", 11, 1) = 'T'
		AND substr("bank_accounts"."missing_since", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("bank_accounts"."missing_since", 1, 10)) IS substr("bank_accounts"."missing_since", 1, 10)
		AND substr("bank_accounts"."missing_since", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("bank_accounts"."missing_since", 12, 8)) IS substr("bank_accounts"."missing_since", 12, 8)
		AND ((length("bank_accounts"."missing_since") = 20 AND substr("bank_accounts"."missing_since", 20, 1) = 'Z')
			OR (length("bank_accounts"."missing_since") BETWEEN 22 AND 30 AND substr("bank_accounts"."missing_since", 20, 1) = '.' AND substr("bank_accounts"."missing_since", -1) = 'Z'
				AND substr("bank_accounts"."missing_since", 21, length("bank_accounts"."missing_since") - 21) NOT GLOB '*[^0-9]*')))) AND ("bank_accounts"."checked_at" IS NULL OR (substr("bank_accounts"."checked_at", 11, 1) = 'T'
		AND substr("bank_accounts"."checked_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("bank_accounts"."checked_at", 1, 10)) IS substr("bank_accounts"."checked_at", 1, 10)
		AND substr("bank_accounts"."checked_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("bank_accounts"."checked_at", 12, 8)) IS substr("bank_accounts"."checked_at", 12, 8)
		AND ((length("bank_accounts"."checked_at") = 20 AND substr("bank_accounts"."checked_at", 20, 1) = 'Z')
			OR (length("bank_accounts"."checked_at") BETWEEN 22 AND 30 AND substr("bank_accounts"."checked_at", 20, 1) = '.' AND substr("bank_accounts"."checked_at", -1) = 'Z'
				AND substr("bank_accounts"."checked_at", 21, length("bank_accounts"."checked_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bank_accounts_bank_unique` ON `bank_accounts` (`connection_id`,`bank_account_id`);