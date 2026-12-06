-- Where the household put a line among its day's lines on the Lynx Ledger (MR-155): 0, 1, 2 ... Null = no place (the usual order).
-- Display only: no rule reads it, and writing it leaves `updated_at` alone. The check keeps it a small whole number.
-- Added in place, never by rebuilding the table: a rebuild would drop the guard triggers on `entries` (0001, 0002).
ALTER TABLE `entries` ADD `sort_order` integer CONSTRAINT "entries_sort_order" CHECK(`sort_order` IS NULL OR (typeof(`sort_order`) = 'integer' AND `sort_order` >= 0 AND `sort_order` < 1000));
