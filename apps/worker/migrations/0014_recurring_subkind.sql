-- Two more kinds for a recurring item, Subscription and Other (MR-124), added WITHOUT rebuilding the table: a rebuild would drop
-- the guard triggers on `recurring` (0001, 0002) and migrations never drop a table. The `kind` column's CHECK stays as it was; a
-- new nullable `subkind` names the two new kinds and sits on the stored kind that behaves the same: a subscription is stored as a
-- fixed bill (money out) and an Other item as a transfer (either way). The Worker maps the pair to one kind in `db/map.ts`.
-- Null = the kind column says it all, so every existing row stays exactly as it is.
ALTER TABLE `recurring` ADD `subkind` text CONSTRAINT "recurring_subkind" CHECK("recurring"."subkind" IS NULL OR ("recurring"."subkind" IN ('subscription', 'other') AND (("recurring"."subkind" = 'subscription' AND "recurring"."kind" = 'fixed') OR ("recurring"."subkind" = 'other' AND "recurring"."kind" = 'transfer'))));
