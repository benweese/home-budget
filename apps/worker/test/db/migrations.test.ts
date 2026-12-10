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
	MOVEMENT_KINDS,
	PAYCHECK_FLAGS,
	RECURRING_KINDS,
	RECURRING_SUBKINDS,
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

	test("never drop a table, cascade or restrict, and keep every GLOB / LIKE pattern within D1's 50 bytes", () => {
		const all = env.TEST_MIGRATIONS.flatMap((m) => m.queries).join("\n");
		expect(all).not.toMatch(/DROP\s+TABLE/i);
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
		// Working data (replaced when an entry's split is edited; run state; the ledger's short-lived rows) is unguarded on purpose.
		const history = all.filter((n) => !["entry_parts", "roll_state", "ledger_work"].includes(n));
		// Settings and the one job-health row may be replaced; every other history table may not.
		const replaceable = ["settings", "job_health"];
		const idTables = [
			"people",
			"recurring",
			"envelopes",
			"envelope_moves",
			"fund_corrections",
			"entries",
			"aliases",
			"money_movements",
			"cards",
			"tags",
			"accounts",
			"reconcile_runs",
		];
		const expected = [
			...history.map((n) => `${n}_no_delete`),
			"audit_log_no_update",
			"pull_log_no_update",
			"bob_asks_no_update",
			...history.filter((n) => !replaceable.includes(n)).map((n) => `${n}_no_replace`),
			...idTables.map((n) => `${n}_id_fixed`),
			"settings_key_fixed",
			"envelope_weekly_amounts_key_fixed",
			"envelope_weekly_amounts_weekly_only",
			"envelope_closures_key_fixed",
			"envelope_closures_weekly_only",
			"tags_name_fixed",
			"tags_name_key",
		].sort();
		expect(names).toEqual(expected);
		expect(history).toHaveLength(19);
	});
});

describe("the aliases.varies column (0032)", () => {
	test("is added in place: every old row reads 0, and the table keeps its guard triggers", async () => {
		const sql = await tableSql("aliases");
		expect(sql).toContain("`varies` integer DEFAULT false NOT NULL");
		expect(sql).toContain('CONSTRAINT "aliases_varies" CHECK(`varies` IN (0, 1))');
		const { results } = await env.DB.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'aliases' ORDER BY name",
		).all<{ name: string }>();
		expect(results.map((r) => r.name)).toEqual([
			"aliases_id_fixed",
			"aliases_no_delete",
			"aliases_no_replace",
		]);
		const migration = env.TEST_MIGRATIONS.find((m) => m.name.includes("aliases_varies"));
		expect(migration?.queries.join("\n")).not.toMatch(/DROP\s+TABLE|CREATE\s+TABLE/i);
	});
});
