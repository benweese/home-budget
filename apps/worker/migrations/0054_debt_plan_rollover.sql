-- Who gets the money a debt in the plan frees when it is paid off (MR-488). Additive: one column on `debt_plans` (ALTER TABLE ADD, never a
-- rebuild, so the guard triggers of 0052 stay; drizzle-kit offers a rebuild of the table and it is NOT applied, as a rebuild drops them).
-- 'smallest_balance' is what every plan did before this, so the default keeps every saved plan as it was. The CHECK mirrors core's
-- `PLAN_ROLLOVER_ORDERS`.
ALTER TABLE `debt_plans` ADD `rollover_order` text DEFAULT 'smallest_balance' NOT NULL CONSTRAINT "debt_plans_rollover_order" CHECK(`rollover_order` IN ('smallest_balance', 'highest_rate'));
