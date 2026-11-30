-- Guards: nothing is deleted (archive instead), and the audit and pull logs are append-only.
-- Not covered on purpose: entry_parts (replaced when an entry's split is edited) and roll_state (working state).
CREATE TRIGGER `people_no_delete` BEFORE DELETE ON `people` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `settings_no_delete` BEFORE DELETE ON `settings` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `recurring_no_delete` BEFORE DELETE ON `recurring` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `envelopes_no_delete` BEFORE DELETE ON `envelopes` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `envelope_weekly_amounts_no_delete` BEFORE DELETE ON `envelope_weekly_amounts` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `envelope_moves_no_delete` BEFORE DELETE ON `envelope_moves` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `entries_no_delete` BEFORE DELETE ON `entries` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `aliases_no_delete` BEFORE DELETE ON `aliases` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `money_movements_no_delete` BEFORE DELETE ON `money_movements` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `cards_no_delete` BEFORE DELETE ON `cards` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `accounts_no_delete` BEFORE DELETE ON `accounts` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `reconcile_runs_no_delete` BEFORE DELETE ON `reconcile_runs` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `pull_log_no_delete` BEFORE DELETE ON `pull_log` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `job_health_no_delete` BEFORE DELETE ON `job_health` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `audit_log_no_delete` BEFORE DELETE ON `audit_log` BEGIN SELECT RAISE(ABORT, 'Rows are archived, never deleted'); END;
--> statement-breakpoint
CREATE TRIGGER `audit_log_no_update` BEFORE UPDATE ON `audit_log` BEGIN SELECT RAISE(ABORT, 'This log is append-only'); END;
--> statement-breakpoint
CREATE TRIGGER `pull_log_no_update` BEFORE UPDATE ON `pull_log` BEGIN SELECT RAISE(ABORT, 'This log is append-only'); END;
