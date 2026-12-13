-- Row count of every table, one statement each (D1 allows only a few terms in one compound SELECT), for the restore
-- drill in docs/ops-runbook. The list matches src/backup/tables.ts: a test fails when they differ.
SELECT 'people' AS table_name, count(*) AS row_count FROM people;
SELECT 'settings' AS table_name, count(*) AS row_count FROM settings;
SELECT 'recurring' AS table_name, count(*) AS row_count FROM recurring;
SELECT 'envelopes' AS table_name, count(*) AS row_count FROM envelopes;
SELECT 'envelope_weekly_amounts' AS table_name, count(*) AS row_count FROM envelope_weekly_amounts;
SELECT 'envelope_closures' AS table_name, count(*) AS row_count FROM envelope_closures;
SELECT 'envelope_moves' AS table_name, count(*) AS row_count FROM envelope_moves;
SELECT 'fund_corrections' AS table_name, count(*) AS row_count FROM fund_corrections;
SELECT 'plan_deposits' AS table_name, count(*) AS row_count FROM plan_deposits;
SELECT 'entries' AS table_name, count(*) AS row_count FROM entries;
SELECT 'entry_parts' AS table_name, count(*) AS row_count FROM entry_parts;
SELECT 'roll_state' AS table_name, count(*) AS row_count FROM roll_state;
SELECT 'ledger_work' AS table_name, count(*) AS row_count FROM ledger_work;
SELECT 'aliases' AS table_name, count(*) AS row_count FROM aliases;
SELECT 'money_movements' AS table_name, count(*) AS row_count FROM money_movements;
SELECT 'cards' AS table_name, count(*) AS row_count FROM cards;
SELECT 'tags' AS table_name, count(*) AS row_count FROM tags;
SELECT 'accounts' AS table_name, count(*) AS row_count FROM accounts;
SELECT 'reconcile_runs' AS table_name, count(*) AS row_count FROM reconcile_runs;
SELECT 'pull_log' AS table_name, count(*) AS row_count FROM pull_log;
SELECT 'job_health' AS table_name, count(*) AS row_count FROM job_health;
SELECT 'audit_log' AS table_name, count(*) AS row_count FROM audit_log;
SELECT 'bob_asks' AS table_name, count(*) AS row_count FROM bob_asks;
SELECT 'bob_proposals' AS table_name, count(*) AS row_count FROM bob_proposals;
SELECT 'flag_dismissals' AS table_name, count(*) AS row_count FROM flag_dismissals;
SELECT 'entry_flag_marks' AS table_name, count(*) AS row_count FROM entry_flag_marks;
