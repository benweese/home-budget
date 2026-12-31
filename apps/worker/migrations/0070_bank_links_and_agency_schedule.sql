-- Debts and 529 savings can be filled from a bank account by its last 4 (MR-551, MR-567), as retirement accounts are (MR-549). Columns are
-- added in place: rebuilding either table would drop its guard triggers.
ALTER TABLE `debts` ADD `last4` text CONSTRAINT "debts_last4" CHECK(`last4` IS NULL OR `last4` GLOB '[0-9][0-9][0-9][0-9]');--> statement-breakpoint
ALTER TABLE `debts` ADD `bank_account_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `debts` ADD `balance_from_bank` integer DEFAULT false NOT NULL CONSTRAINT "debts_balance_from_bank" CHECK(`balance_from_bank` IN (0, 1));--> statement-breakpoint
ALTER TABLE `college_kids` ADD `last4` text CONSTRAINT "college_kids_last4" CHECK(`last4` IS NULL OR `last4` GLOB '[0-9][0-9][0-9][0-9]');--> statement-breakpoint
ALTER TABLE `college_kids` ADD `bank_account_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `college_kids` ADD `balance_from_bank` integer DEFAULT false NOT NULL CONSTRAINT "college_kids_balance_from_bank" CHECK(`balance_from_bank` IN (0, 1));
--> statement-breakpoint
-- The agency may take money from checking twice a month (MR-508), and each debt in the plan may carry the day the agency pays it and its
-- listed payoff date (MR-509). Columns are added in place: rebuilding either table would drop its guard triggers.
ALTER TABLE `debt_plans` ADD `second_recurring_id` text CONSTRAINT "debt_plans_second_recurring" CHECK(`second_recurring_id` IS NULL OR `second_recurring_id` IS NOT `recurring_id`) REFERENCES `recurring`(`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `debt_plans_second_recurring_idx` ON `debt_plans` (`second_recurring_id`);--> statement-breakpoint
ALTER TABLE `debts` ADD `agency_day` integer CONSTRAINT "debts_agency_day" CHECK(`agency_day` IS NULL OR (`plan_id` IS NOT NULL AND typeof(`agency_day`) = 'integer' AND `agency_day` BETWEEN 1 AND 31));--> statement-breakpoint
ALTER TABLE `debts` ADD `agency_payoff_date` text CONSTRAINT "debts_agency_payoff_date" CHECK(`agency_payoff_date` IS NULL OR (`plan_id` IS NOT NULL AND `agency_payoff_date` GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(`agency_payoff_date`) IS `agency_payoff_date`));
