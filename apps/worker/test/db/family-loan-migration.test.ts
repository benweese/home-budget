import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";

// Migration 0049 moves the family loan into Debts: the `family_loan_owed` and `family_lender_name` settings become one debt (marked as the
// family loan), and the two keys are archived (each row kept in the audit log) and deleted. The test DB is already migrated, so the
// migration's data statements (everything after the column and the index, which exist already) are run again over rows made here.
const migration = env.TEST_MIGRATIONS.find((m) => m.name.includes("family_loan_in_debts"));

const run = async (): Promise<void> => {
	for (const query of migration?.queries.slice(2) ?? []) await env.DB.prepare(query).run();
};
const first = async <T>(sql: string): Promise<T | null> => env.DB.prepare(sql).first<T>();
const count = async (sql: string): Promise<number> => (await first<{ n: number }>(sql))?.n ?? -1;
const setting = (key: string, from: string, value: string) =>
	env.DB.prepare("INSERT INTO settings (key, effective_from, value, label) VALUES (?, ?, ?, ?)").bind(
		key,
		from,
		value,
		key,
	);
const person = () =>
	env.DB.prepare(
		"INSERT INTO people (id, name, role, tag, created_at) VALUES ('migrant', 'Migrant', 'admin', 'migrant', '2026-01-01T00:00:00Z')",
	);

describe("migration 0049: the family loan moves into Debts", () => {
	test("is there, and the column and the index come first", () => {
		expect(migration?.queries[0]).toContain("ADD `tracks_family_loan`");
		expect(migration?.queries[1]).toContain("debts_family_loan_idx");
	});

	test("with no admin to own it, no debt is made, but the keys still go (and are kept in the audit log)", async () => {
		await env.DB.batch([setting("family_loan_owed", "2026-01-01", "500000")]);
		await run();
		expect(await count("SELECT count(*) AS n FROM debts")).toBe(0);
		expect(await count("SELECT count(*) AS n FROM settings WHERE key = 'family_loan_owed'")).toBe(0);
		expect(
			await count("SELECT count(*) AS n FROM audit_log WHERE record_id = 'family_loan_owed@2026-01-01'"),
		).toBe(1);
	});

	test("an amount of $0.00, or one that isn't whole cents, makes no debt", async () => {
		await env.DB.batch([person()]);
		for (const value of ["0", "12.5", "-5", ""]) {
			await env.DB.batch([setting("family_loan_owed", "2026-01-01", value)]);
			await run();
			expect(await count("SELECT count(*) AS n FROM debts"), value).toBe(0);
		}
	});

	test("the amount in force today, from the day it took effect, named for the lender; later rows are ignored", async () => {
		await env.DB.batch([
			setting("family_loan_owed", "2026-01-01", "900000"),
			setting("family_loan_owed", "2026-06-01", "1300000"),
			setting("family_loan_owed", "2999-01-01", "5"),
			setting("family_lender_name", "2026-01-01", "Old Name"),
			// Padded so the cut at 60 characters lands in spaces: the name is trimmed again (the table's name check refuses a trailing space).
			setting("family_lender_name", "2026-06-01", `  Uncle Fester${" ".repeat(48)}tail`),
		]);
		await run();
		expect(await first("SELECT * FROM debts")).toMatchObject({
			id: "debt-family-loan",
			name: "Uncle Fester",
			kind: "informal",
			balance_cents: 1_300_000,
			balance_as_of: "2026-06-01",
			apr_bp: 0,
			minimum_cents: 0,
			status: "active",
			tracks_family_loan: 1,
			created_by: "migrant",
		});
		expect(
			await count(
				"SELECT count(*) AS n FROM settings WHERE key IN ('family_loan_owed', 'family_lender_name')",
			),
		).toBe(0);
		const kept = await env.DB.prepare(
			"SELECT record_id FROM audit_log WHERE action = 'archive' AND table_name = 'settings' AND record_id LIKE 'family_%' ORDER BY record_id",
		).all<{ record_id: string }>();
		expect(kept.results.map((r) => r.record_id)).toEqual(
			expect.arrayContaining([
				"family_lender_name@2026-06-01",
				"family_loan_owed@2026-01-01",
				"family_loan_owed@2999-01-01",
			]),
		);
		expect(
			await count(
				"SELECT count(*) AS n FROM audit_log WHERE action = 'create' AND table_name = 'debts' AND record_id = 'debt-family-loan'",
			),
		).toBe(1);
		// The delete guard is back in place.
		await env.DB.batch([setting("guard_probe", "2031-01-01", "1")]);
		await expect(env.DB.prepare("DELETE FROM settings WHERE key = 'guard_probe'").run()).rejects.toThrow(
			/archived, never deleted/,
		);
	});
});
