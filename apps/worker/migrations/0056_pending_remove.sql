-- MR-117: a Pending line the bank has not confirmed can be removed, like a Planned or Charged one.
DROP TRIGGER `entries_no_delete`;--> statement-breakpoint
CREATE TRIGGER `entries_no_delete` BEFORE DELETE ON `entries` WHEN NOT (OLD.status IN ('planned', 'charged', 'pending') AND OLD.confirmed = 0) BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;--> statement-breakpoint
-- MR-499: the lines pulls already added and that haven't posted (ones since set back to Charged by hand too) are
-- known from the start; the next pull learns the rest.
INSERT OR IGNORE INTO `bank_links` (`bank_line_id`, `entry_id`, `run_id`)
SELECT c.`bank_line_id`, c.`entry_id`, c.`run_id`
FROM `reconcile_changes` c JOIN `entries` e ON e.`id` = c.`entry_id`
WHERE c.`kind` = 'added' AND c.`undone` IS NULL AND length(trim(c.`bank_line_id`)) > 0
	AND e.`archived_at` IS NULL AND e.`status` <> 'posted'
ORDER BY c.`id` DESC;
