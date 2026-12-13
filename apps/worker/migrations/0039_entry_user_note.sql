-- A note a person writes about any Ledger line (MR-270): kept apart from `note` (the line's name, which reconcile and the aliases may
-- rewrite), so the bank never overwrites it. Null = none. One additive column; the length (1 to 200) is checked by core and the route,
-- since SQLite cannot add a CHECK to a table without rebuilding it (and a rebuild would drop the table's triggers).
ALTER TABLE `entries` ADD `user_note` text;
