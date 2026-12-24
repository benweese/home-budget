ALTER TABLE `christmas_gifts` ADD `receipt_id` text REFERENCES receipts(id);--> statement-breakpoint
ALTER TABLE `christmas_gifts` ADD `receipt_line` text;
