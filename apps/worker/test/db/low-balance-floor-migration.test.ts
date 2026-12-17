import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";

// Migration 0044 removes the retired `low_balance_floor` setting. The test DB is already migrated, so the migration's own statements are
// run again over rows made here: the rows go (each kept first in the audit log), and the delete guard is back in place afterwards.
const migration = env.TEST_MIGRATIONS.find((m) => m.name.includes("drop_low_balance_floor"));

const run = async (): Promise<void> => {
	for (const query of migration?.queries ?? []) await env.DB.prepare(query).run();
};
const count = async (sql: string): Promise<number> =>
	(await env.DB.prepare(sql).first<{ n: number }>())?.n ?? -1;

describe("migration 0044: the low-balance floor setting is gone", () => {
	test("is there", () => {
		expect(migration?.queries.length).toBeGreaterThan(0);
	});

	test("with no such row it changes nothing", async () => {
		const before = await count("SELECT count(*) AS n FROM settings");
		const audit = await count("SELECT count(*) AS n FROM audit_log");
		await run();
		expect(await count("SELECT count(*) AS n FROM settings")).toBe(before);
		expect(await count("SELECT count(*) AS n FROM audit_log")).toBe(audit);
	});

	test("deletes every row of it, keeps each in the audit log, leaves other settings and puts the guard back", async () => {
		await env.DB.prepare(
			"INSERT INTO settings (key, effective_from, value, label) VALUES ('low_balance_floor', '2031-01-01', '30000', 'Low-balance alert floor'), ('low_balance_floor', '2031-06-01', '', 'Low-balance alert floor')",
		).run();
		const others = await count("SELECT count(*) AS n FROM settings WHERE key <> 'low_balance_floor'");
		await run();
		expect(await count("SELECT count(*) AS n FROM settings WHERE key = 'low_balance_floor'")).toBe(0);
		expect(await count("SELECT count(*) AS n FROM settings WHERE key <> 'low_balance_floor'")).toBe(others);
		const kept = await env.DB.prepare(
			"SELECT record_id, before FROM audit_log WHERE action = 'archive' AND table_name = 'settings' AND record_id LIKE 'low_balance_floor@%' ORDER BY record_id",
		).all<{ record_id: string; before: string }>();
		expect(kept.results.map((r) => r.record_id)).toEqual([
			"low_balance_floor@2031-01-01",
			"low_balance_floor@2031-06-01",
		]);
		expect(JSON.parse(kept.results[0]?.before ?? "null")).toMatchObject({
			key: "low_balance_floor",
			value: "30000",
		});
		await env.DB.prepare(
			"INSERT INTO settings (key, effective_from, value, label) VALUES ('guard_probe', '2031-01-01', '1', 'Probe')",
		).run();
		await expect(env.DB.prepare("DELETE FROM settings WHERE key = 'guard_probe'").run()).rejects.toThrow(
			/archived, never deleted/,
		);
	});
});
