CREATE TABLE `bank_links` (
	`bank_line_id` text PRIMARY KEY NOT NULL,
	`entry_id` text NOT NULL,
	`run_id` text,
	`removed_at` text,
	CONSTRAINT "bank_links_line" CHECK(length(trim("bank_links"."bank_line_id")) > 0),
	CONSTRAINT "bank_links_removed_at" CHECK(("bank_links"."removed_at" IS NULL OR (substr("bank_links"."removed_at", 11, 1) = 'T'
		AND substr("bank_links"."removed_at", 1, 10) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(substr("bank_links"."removed_at", 1, 10)) IS substr("bank_links"."removed_at", 1, 10)
		AND substr("bank_links"."removed_at", 12, 8) GLOB '[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' AND time(substr("bank_links"."removed_at", 12, 8)) IS substr("bank_links"."removed_at", 12, 8)
		AND ((length("bank_links"."removed_at") = 20 AND substr("bank_links"."removed_at", 20, 1) = 'Z')
			OR (length("bank_links"."removed_at") BETWEEN 22 AND 30 AND substr("bank_links"."removed_at", 20, 1) = '.' AND substr("bank_links"."removed_at", -1) = 'Z'
				AND substr("bank_links"."removed_at", 21, length("bank_links"."removed_at") - 21) NOT GLOB '*[^0-9]*')))))
);
--> statement-breakpoint
CREATE INDEX `bank_links_entry_idx` ON `bank_links` (`entry_id`);