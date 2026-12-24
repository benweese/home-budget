CREATE TABLE `college_assumptions` (
	`id` text PRIMARY KEY NOT NULL,
	`growth_bp` integer NOT NULL,
	`cost_increase_bp` integer NOT NULL,
	`four_year_cents` integer NOT NULL,
	`two_year_cents` integer NOT NULL,
	`four_year_price_year` integer NOT NULL,
	`two_year_price_year` integer NOT NULL,
	`set_by` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`set_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "college_assumptions_id" CHECK("college_assumptions"."id" = 'household'),
	CONSTRAINT "college_assumptions_rates" CHECK(typeof("college_assumptions"."growth_bp") = 'integer' AND "college_assumptions"."growth_bp" BETWEEN 0 AND 1500 AND typeof("college_assumptions"."cost_increase_bp") = 'integer' AND "college_assumptions"."cost_increase_bp" BETWEEN 0 AND 1500),
	CONSTRAINT "college_assumptions_costs" CHECK(("college_assumptions"."four_year_cents" IS NULL OR (typeof("college_assumptions"."four_year_cents") = 'integer' AND "college_assumptions"."four_year_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "college_assumptions"."four_year_cents" BETWEEN 100 AND 50000000 AND ("college_assumptions"."two_year_cents" IS NULL OR (typeof("college_assumptions"."two_year_cents") = 'integer' AND "college_assumptions"."two_year_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "college_assumptions"."two_year_cents" BETWEEN 100 AND 50000000),
	CONSTRAINT "college_assumptions_price_years" CHECK(typeof("college_assumptions"."four_year_price_year") = 'integer' AND "college_assumptions"."four_year_price_year" BETWEEN 2000 AND 2300 AND typeof("college_assumptions"."two_year_price_year") = 'integer' AND "college_assumptions"."two_year_price_year" BETWEEN 2000 AND 2300),
	CONSTRAINT "college_assumptions_updated_at" CHECK(("college_assumptions"."updated_at" IS NULL OR (substr("college_assumptions"."updated_at", 11, 1) = 'T'
		AND substr("college_assumptions"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("college_assumptions"."updated_at", 1, 10)) IS substr("college_assumptions"."updated_at", 1, 10)
		AND substr("college_assumptions"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("college_assumptions"."updated_at", 12, 8)) IS substr("college_assumptions"."updated_at", 12, 8)
		AND ((length("college_assumptions"."updated_at") = 20 AND substr("college_assumptions"."updated_at", 20, 1) = 'Z')
			OR (length("college_assumptions"."updated_at") BETWEEN 22 AND 30 AND substr("college_assumptions"."updated_at", 20, 1) = '.' AND substr("college_assumptions"."updated_at", -1) = 'Z'
				AND substr("college_assumptions"."updated_at", 21, length("college_assumptions"."updated_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE TABLE `college_kids` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`birth_year` integer NOT NULL,
	`birth_month` integer NOT NULL,
	`goal` text NOT NULL,
	`start_year` integer,
	`balance_cents` integer NOT NULL,
	`balance_as_of` text NOT NULL,
	`monthly_cents` integer NOT NULL,
	`year_cost_cents` integer,
	`year_cost_price_year` integer,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`created_by`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "college_kids_name" CHECK(length("college_kids"."name") BETWEEN 1 AND 40 AND "college_kids"."name" = trim("college_kids"."name")),
	CONSTRAINT "college_kids_birth" CHECK(typeof("college_kids"."birth_year") = 'integer' AND "college_kids"."birth_year" BETWEEN 1900 AND 2200 AND typeof("college_kids"."birth_month") = 'integer' AND "college_kids"."birth_month" BETWEEN 1 AND 12),
	CONSTRAINT "college_kids_goal" CHECK("college_kids"."goal" IN ('two_year', 'four_year', 'undecided')),
	CONSTRAINT "college_kids_start_year" CHECK("college_kids"."start_year" IS NULL OR (typeof("college_kids"."start_year") = 'integer' AND "college_kids"."start_year" BETWEEN 1900 AND 2300)),
	CONSTRAINT "college_kids_balance" CHECK(("college_kids"."balance_cents" IS NULL OR (typeof("college_kids"."balance_cents") = 'integer' AND "college_kids"."balance_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "college_kids"."balance_cents" BETWEEN 0 AND 1000000000),
	CONSTRAINT "college_kids_balance_as_of" CHECK(("college_kids"."balance_as_of" IS NULL OR ("college_kids"."balance_as_of" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date("college_kids"."balance_as_of") IS "college_kids"."balance_as_of")) AND "college_kids"."balance_as_of" IS NOT NULL),
	CONSTRAINT "college_kids_monthly" CHECK(("college_kids"."monthly_cents" IS NULL OR (typeof("college_kids"."monthly_cents") = 'integer' AND "college_kids"."monthly_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND "college_kids"."monthly_cents" BETWEEN 0 AND 10000000),
	CONSTRAINT "college_kids_year_cost" CHECK(("college_kids"."year_cost_cents" IS NULL OR (typeof("college_kids"."year_cost_cents") = 'integer' AND "college_kids"."year_cost_cents" BETWEEN -9007199254740991 AND 9007199254740991)) AND ("college_kids"."year_cost_cents" IS NULL OR "college_kids"."year_cost_cents" BETWEEN 100 AND 50000000)),
	CONSTRAINT "college_kids_year_cost_price_year" CHECK(("college_kids"."year_cost_price_year" IS NULL) = ("college_kids"."year_cost_cents" IS NULL) AND ("college_kids"."year_cost_price_year" IS NULL OR (typeof("college_kids"."year_cost_price_year") = 'integer' AND "college_kids"."year_cost_price_year" BETWEEN 2000 AND 2300))),
	CONSTRAINT "college_kids_created_at" CHECK(("college_kids"."created_at" IS NULL OR (substr("college_kids"."created_at", 11, 1) = 'T'
		AND substr("college_kids"."created_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("college_kids"."created_at", 1, 10)) IS substr("college_kids"."created_at", 1, 10)
		AND substr("college_kids"."created_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("college_kids"."created_at", 12, 8)) IS substr("college_kids"."created_at", 12, 8)
		AND ((length("college_kids"."created_at") = 20 AND substr("college_kids"."created_at", 20, 1) = 'Z')
			OR (length("college_kids"."created_at") BETWEEN 22 AND 30 AND substr("college_kids"."created_at", 20, 1) = '.' AND substr("college_kids"."created_at", -1) = 'Z'
				AND substr("college_kids"."created_at", 21, length("college_kids"."created_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "college_kids_updated_at" CHECK(("college_kids"."updated_at" IS NULL OR (substr("college_kids"."updated_at", 11, 1) = 'T'
		AND substr("college_kids"."updated_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("college_kids"."updated_at", 1, 10)) IS substr("college_kids"."updated_at", 1, 10)
		AND substr("college_kids"."updated_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("college_kids"."updated_at", 12, 8)) IS substr("college_kids"."updated_at", 12, 8)
		AND ((length("college_kids"."updated_at") = 20 AND substr("college_kids"."updated_at", 20, 1) = 'Z')
			OR (length("college_kids"."updated_at") BETWEEN 22 AND 30 AND substr("college_kids"."updated_at", 20, 1) = '.' AND substr("college_kids"."updated_at", -1) = 'Z'
				AND substr("college_kids"."updated_at", 21, length("college_kids"."updated_at") - 21) NOT GLOB '*[^0-9]*'))))),
	CONSTRAINT "college_kids_archived_at" CHECK(("college_kids"."archived_at" IS NULL OR (substr("college_kids"."archived_at", 11, 1) = 'T'
		AND substr("college_kids"."archived_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("college_kids"."archived_at", 1, 10)) IS substr("college_kids"."archived_at", 1, 10)
		AND substr("college_kids"."archived_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("college_kids"."archived_at", 12, 8)) IS substr("college_kids"."archived_at", 12, 8)
		AND ((length("college_kids"."archived_at") = 20 AND substr("college_kids"."archived_at", 20, 1) = 'Z')
			OR (length("college_kids"."archived_at") BETWEEN 22 AND 30 AND substr("college_kids"."archived_at", 20, 1) = '.' AND substr("college_kids"."archived_at", -1) = 'Z'
				AND substr("college_kids"."archived_at", 21, length("college_kids"."archived_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
-- A kid is archived, never deleted or replaced, and keeps its id and who added it (MR-566). The assumptions row is changed in place.
CREATE TRIGGER `college_kids_no_delete` BEFORE DELETE ON `college_kids` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `college_kids_no_replace` BEFORE INSERT ON `college_kids` WHEN EXISTS (SELECT 1 FROM `college_kids` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are archived, never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `college_kids_id_fixed` BEFORE UPDATE OF `id` ON `college_kids` BEGIN SELECT RAISE(ABORT, 'A kid keeps its id'); END;
--> statement-breakpoint
CREATE TRIGGER `college_kids_created_fixed` BEFORE UPDATE OF `created_by`, `created_at` ON `college_kids` BEGIN SELECT RAISE(ABORT, 'Who added a kid and when never change'); END;
--> statement-breakpoint
CREATE TRIGGER `college_kids_archived_once` BEFORE UPDATE OF `archived_at` ON `college_kids` WHEN OLD.archived_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'A removed kid stays removed'); END;
--> statement-breakpoint
CREATE TRIGGER `college_assumptions_no_delete` BEFORE DELETE ON `college_assumptions` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `college_assumptions_no_replace` BEFORE INSERT ON `college_assumptions` WHEN EXISTS (SELECT 1 FROM `college_assumptions` WHERE id = NEW.id) BEGIN SELECT RAISE(ABORT, 'A row with that key already exists: rows are never replaced'); END;
--> statement-breakpoint
CREATE TRIGGER `college_assumptions_id_fixed` BEFORE UPDATE OF `id` ON `college_assumptions` BEGIN SELECT RAISE(ABORT, 'The assumptions keep their id'); END;
