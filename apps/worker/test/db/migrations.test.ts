import { env } from "cloudflare:workers";
import { getTableColumns, getTableName } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
	ACCOUNT_ROLES,
	ACTOR_KINDS,
	BOB_ASK_KINDS,
	BOB_CHANNELS,
	CADENCE_KINDS,
	ENTRY_SOURCES,
	ENTRY_STATUSES,
	ENVELOPE_KINDS,
	FLAG_DISMISSAL_KINDS,
	MOVEMENT_KINDS,
	PAYCHECK_FLAGS,
	RECURRING_KINDS,
	RECURRING_SUBKINDS,
	RETIREMENT_ACCOUNT_KINDS,
	RETIREMENT_BALANCE_SOURCES,
	ROLES,
	RUN_MODES,
	RUN_OUTCOMES,
	SCHEDULE_UNITS,
	SHIFTS,
} from "../../src/db/enums.ts";
import { TABLES } from "../../src/db/schema.ts";

const tableSql = async (table: string): Promise<string> =>
	(
		await env.DB.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
			.bind(table)
			.first<{ sql: string }>()
	)?.sql ?? "";

describe("the migrations", () => {
	test("create exactly the tables of the schema", async () => {
		const { results } = await env.DB.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'",
		).all<{ name: string }>();
		expect(results.map((r) => r.name).sort()).toEqual(TABLES.map((t) => getTableName(t)).sort());
	});

	test("use NO ACTION on every foreign key, never CASCADE or RESTRICT", async () => {
		let checked = 0;
		for (const table of TABLES) {
			const { results } = await env.DB.prepare(`PRAGMA foreign_key_list("${getTableName(table)}")`).all<{
				on_delete: string;
				on_update: string;
			}>();
			for (const fk of results) {
				expect(fk.on_delete).toBe("NO ACTION");
				expect(fk.on_update).toBe("NO ACTION");
				checked++;
			}
		}
		expect(checked).toBeGreaterThan(15);
	});

	test("never drop a table but to rebuild it, never cascade or restrict, and keep every GLOB / LIKE pattern within D1's 50 bytes", () => {
		const all = env.TEST_MIGRATIONS.flatMap((m) => m.queries).join("\n");
		// The only drops allowed are the rebuilds named here, each a copy into `__new_<table>` renamed back in the same migration.
		const rebuilds: Record<string, string[]> = {
			// Migration 0062 drops the four-buyer CHECKs, which SQLite can't do in place.
			"0062_christmas_buyers.sql": ["christmas_budgets", "christmas_cards", "christmas_gifts"],
		};
		for (const { name, queries } of env.TEST_MIGRATIONS) {
			const sql = queries.join("\n");
			const dropped = [...sql.matchAll(/DROP\s+TABLE\s+`?(\w+)`?/gi)].map((m) => m[1] ?? "");
			expect(dropped.sort(), name).toEqual(rebuilds[name] ?? []);
			for (const table of dropped) {
				expect(sql, name).toContain(`INSERT INTO \`__new_${table}\``);
				expect(sql, name).toContain(`ALTER TABLE \`__new_${table}\` RENAME TO \`${table}\``);
			}
		}
		expect(all).not.toMatch(/ON\s+(DELETE|UPDATE)\s+(CASCADE|RESTRICT|SET)/i);
		const patterns = [...all.matchAll(/\b(?:GLOB|LIKE)\s+'((?:[^']|'')*)'/gi)].map((m) => m[1] ?? "");
		expect(patterns.length).toBeGreaterThan(5);
		for (const pattern of patterns) expect(new TextEncoder().encode(pattern).length).toBeLessThanOrEqual(50);
	});

	test("spell out every fixed choice of the code in a CHECK, so a new choice needs a new migration", async () => {
		const checks: [string, string, readonly string[]][] = [
			["people", "role", ROLES],
			["recurring", "kind", RECURRING_KINDS],
			["recurring", "subkind", RECURRING_SUBKINDS],
			["recurring", "paycheck", PAYCHECK_FLAGS],
			["recurring", "unit", SCHEDULE_UNITS],
			["recurring", "shift", SHIFTS],
			["envelopes", "kind", ENVELOPE_KINDS],
			["envelopes", "cadence", CADENCE_KINDS],
			["entries", "status", ENTRY_STATUSES],
			["entries", "source", ENTRY_SOURCES],
			["entries", "movement_kind", MOVEMENT_KINDS],
			["money_movements", "money_in", MOVEMENT_KINDS],
			["money_movements", "money_out", MOVEMENT_KINDS],
			["accounts", "role", ACCOUNT_ROLES],
			["reconcile_runs", "mode", RUN_MODES],
			["reconcile_runs", "outcome", RUN_OUTCOMES],
			["audit_log", "actor_kind", ACTOR_KINDS],
			["bob_asks", "channel", BOB_CHANNELS],
			["bob_asks", "kind", BOB_ASK_KINDS],
			["flag_dismissals", "kind", FLAG_DISMISSAL_KINDS],
			["retirement_accounts", "kind", RETIREMENT_ACCOUNT_KINDS],
			["retirement_balances", "source", RETIREMENT_BALANCE_SOURCES],
		];
		for (const [table, column, values] of checks) {
			const list = values.map((v) => `'${v}'`).join(", ");
			expect(await tableSql(table), `${table}.${column}`).toContain(`"${table}"."${column}" IN (${list})`);
		}
	});

	test("check that every money column holds whole cents", async () => {
		const moneyColumns = TABLES.flatMap((table) => {
			const columns: Record<string, { name: string }> = getTableColumns(table);
			return Object.values(columns)
				.filter((c) => c.name.endsWith("cents"))
				.map((c) => [getTableName(table), c.name] as const);
		});
		expect(moneyColumns.length).toBeGreaterThanOrEqual(11);
		for (const [table, column] of moneyColumns) {
			expect(await tableSql(table), `${table}.${column}`).toContain(
				`typeof("${table}"."${column}") = 'integer'`,
			);
		}
	});

	test("guard every history table: no DELETE, no REPLACE, fixed keys, append-only logs", async () => {
		const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all<{
			name: string;
		}>();
		const names = results.map((r) => r.name).sort();
		const all = TABLES.map((t) => getTableName(t));
		// Working data (replaced when an entry's split is edited; run state; the ledger's short-lived rows; what the pull read from the debts' accounts) is unguarded on purpose.
		const history = all.filter(
			(n) =>
				![
					"entry_parts",
					"roll_state",
					"ledger_work",
					"bank_links",
					"bank_accounts",
					"debt_bank_watch",
					"debt_bank_lines",
				].includes(n),
		);
		// Settings and the one job-health row may be replaced; every other history table may not.
		const replaceable = ["settings", "job_health"];
		const idTables = [
			"christmas_buyers",
			"people",
			"recurring",
			"envelopes",
			"envelope_moves",
			"fund_corrections",
			"plan_deposits",
			"bob_proposals",
			"debts",
			"debt_plans",
			"tax_years",
			"tax_items",
			"entries",
			"aliases",
			"money_movements",
			"cards",
			"tags",
			"sale_events",
			"accounts",
			"reconcile_runs",
			"planned_costs",
			"reminders",
			"receipts",
			"christmas_gifts",
			"christmas_people",
			"christmas_cards",
			"christmas_plans",
			"retirement_profiles",
			"retirement_accounts",
			"retirement_balances",
			"retirement_estimates",
			"retirement_assumptions",
			"college_kids",
			"college_assumptions",
			"retirement_pay",
			"deposit_feeds",
		];
		const expected = [
			...history.map((n) => `${n}_no_delete`),
			"audit_log_no_update",
			"pull_log_no_update",
			"bob_asks_no_update",
			"bob_proposals_payload_fixed",
			"bob_proposals_decided_final",
			"debts_paid_off_final",
			"debt_plans_ended_final",
			"tax_years_year_fixed",
			"tax_items_archived_once",
			"tax_items_year_fixed",
			"flag_dismissals_no_update",
			"reconcile_undos_no_update",
			"reconcile_changes_fixed",
			"reconcile_changes_undone_once",
			"flag_asks_no_update",
			"entry_flag_marks_no_update",
			"occurrence_changes_no_update",
			...history.filter((n) => !replaceable.includes(n)).map((n) => `${n}_no_replace`),
			...idTables.map((n) => `${n}_id_fixed`),
			"balance_history_key_fixed",
			"settings_key_fixed",
			"envelope_weekly_amounts_key_fixed",
			"envelope_weekly_amounts_weekly_only",
			"envelope_closures_key_fixed",
			"envelope_closures_weekly_only",
			"tags_name_fixed",
			"tags_name_key",
			"planned_costs_added_by_fixed",
			"planned_costs_archived_once",
			"sale_events_tag_fixed",
			"sale_events_created_fixed",
			"reminders_created_fixed",
			"reminders_archived_once",
			"receipts_created_fixed",
			"receipts_archived_once",
			"christmas_gifts_created_fixed",
			"christmas_buyers_created_fixed",
			"christmas_gifts_archived_once",
			"christmas_gifts_closed_insert",
			"christmas_gifts_closed_update",
			"christmas_budgets_key_fixed",
			"christmas_budgets_closed_insert",
			"christmas_budgets_closed_update",
			"christmas_seasons_no_update",
			"christmas_people_created_fixed",
			"christmas_people_archived_once",
			"christmas_cards_created_fixed",
			"christmas_cards_archived_once",
			"christmas_plans_created_fixed",
			"christmas_plans_archived_once",
			"christmas_people_closed_insert",
			"christmas_people_closed_update",
			"christmas_plans_closed_insert",
			"christmas_plans_closed_update",
			"retirement_accounts_created_fixed",
			"retirement_accounts_archived_once",
			"retirement_estimates_values_fixed",
			"retirement_estimates_archived_once",
			"college_kids_created_fixed",
			"college_kids_archived_once",
			"deposit_lines_no_update",
		].sort();
		expect(names).toEqual(expected);
		expect(history).toHaveLength(53);
	});
});
