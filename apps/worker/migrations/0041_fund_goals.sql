-- Fund goals (MR-320, ADR 0036): a fund may carry a goal, an amount to reach and optionally a day to reach it by. Additive only, and the
-- envelopes table is NOT rebuilt (a rebuild would drop its guard triggers, 0001 and 0002): two nullable columns are added in place.
-- Both null = no goal, exactly as before. These are separate from the savings-plan goal columns (0033): a plan has its own, and a
-- fund that holds a plan never takes one of these. A day needs an amount, and only a fund has either.
ALTER TABLE `envelopes` ADD `fund_target_cents` integer CONSTRAINT "envelopes_fund_target" CHECK(`fund_target_cents` IS NULL OR (typeof("envelopes"."fund_target_cents") = 'integer' AND `fund_target_cents` BETWEEN 1 AND 9007199254740991 AND `kind` = 'fund' AND `goal_target_cents` IS NULL));
--> statement-breakpoint
ALTER TABLE `envelopes` ADD `fund_target_date` text CONSTRAINT "envelopes_fund_target_date" CHECK(`fund_target_date` IS NULL OR (`fund_target_cents` IS NOT NULL AND `fund_target_date` GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(`fund_target_date`) IS `fund_target_date`));
