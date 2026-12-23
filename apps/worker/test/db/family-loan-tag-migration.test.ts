import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";

// Migration 0059 lets the family loan have a tag: `debts.tag` is replaced by a column with the looser CHECK. The test DB is already
// migrated, so its statements are run again over rows made here (on a migrated table they swap the column once more).
const migration = env.TEST_MIGRATIONS.find((m) => m.name.includes("family_loan_tag"));

const all = async (sql: string): Promise<unknown[]> => (await env.DB.prepare(sql).all()).results;
const run = async (sql: string) => env.DB.prepare(sql).run();

const add = (id: string, tag: string | null, family: number) =>
	env.DB.prepare(
		`INSERT INTO debts (id, name, kind, balance_cents, balance_as_of, minimum_cents, status, tracks_family_loan, tag, created_by, created_at, updated_at)
		 VALUES (?, ?, 'informal', 10000, '2026-12-01', 0, 'active', ?, ?, 'migrant', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z')`,
	)
		.bind(id, id, family, tag)
		.run();

describe("migration 0059: the family loan may have a tag", () => {
	test("keeps every tag and row, the unique index and the guard triggers, and then takes a tagged family loan", async () => {
		await run(
			"INSERT INTO people (id, name, role, tag, created_at) VALUES ('migrant', 'Migrant', 'admin', 'migrant', '2026-01-01T00:00:00Z')",
		);
		await add("tagged", "cousin", 0);
		await add("loan", null, 1);
		await add("old", "oldcousin", 0);
		await run(
			"UPDATE debts SET status = 'paid_off', ended_at = '2026-12-02', balance_cents = 0 WHERE id = 'old'",
		);
		const rows = "SELECT * FROM debts ORDER BY id";
		const triggers =
			"SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'debts' ORDER BY name";
		const before = await all(rows);
		const guards = await all(triggers);
		expect(guards).toHaveLength(4);

		for (const query of migration?.queries ?? []) await run(query);

		expect(await all(rows)).toEqual(before);
		expect(await all(triggers)).toEqual(guards);
		await run("UPDATE debts SET tag = 'uncle' WHERE id = 'loan'");
		await expect(run("UPDATE debts SET tag = 'cousin' WHERE id = 'loan'")).rejects.toThrow(/UNIQUE/);
		await expect(run("UPDATE debts SET tag = 'Uncle' WHERE id = 'loan'")).rejects.toThrow(/debts_tag/);
		await expect(run("DELETE FROM debts WHERE id = 'loan'")).rejects.toThrow(/archived, never deleted/);
	});
});
