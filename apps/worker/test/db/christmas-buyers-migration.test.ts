import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";

// Migration 0062 rebuilds three tables. This starts a second database one migration before it, fills the old tables the way a
// household would have, then migrates, with D1's foreign keys on as they are in production.

const TABLES = ["christmas_gifts", "christmas_budgets", "christmas_cards"] as const;
const AT = "2026-12-04T09:00:00.000Z";
const at = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith("0062_"));

const run = (sql: string) => env.SCRATCH.prepare(sql).run();
const all = async (sql: string) => (await env.SCRATCH.prepare(sql).all()).results;
const rows = (table: string) => all(`SELECT * FROM ${table} ORDER BY rowid`);
const names = (type: "trigger" | "index", table: string) =>
	all(
		`SELECT name FROM sqlite_master WHERE type = '${type}' AND tbl_name = '${table}' AND sql IS NOT NULL ORDER BY name`,
	);

const gift = (id: string, year: number, buyer: string | null, fund: string | null, archived: boolean) =>
	run(
		`INSERT INTO christmas_gifts (id, year, recipient, item, links, planned_cents, actual_cents, buyer, store, purchased_on, wrapped, sent, note, fund_id, created_by, created_at, archived_at)
		 VALUES ('${id}', ${String(year)}, 'Wednesday', 'Cloak', '["https://example.com/a"]', 1500, 1400, ${buyer === null ? "NULL" : `'${buyer}'`},
		 'Toy shop', '2026-12-01', 1, 0, 'velvet', ${fund === null ? "NULL" : `'${fund}'`}, 'gomez', '${AT}', ${archived ? `'${AT}'` : "NULL"})`,
	);
const setting = (key: string, value: string, from: string) =>
	run(
		`INSERT INTO settings (key, effective_from, value, label, notes) VALUES ('${key}', '${from}', '${value}', 'x', '')`,
	);

describe("migration 0062: Christmas buyers become a list", () => {
	test("keeps every row, index and trigger, and copies the saved name and tags", async () => {
		expect(at).toBeGreaterThan(0);
		await applyD1Migrations(env.SCRATCH, env.TEST_MIGRATIONS.slice(0, at));
		await run(
			`INSERT INTO people (id, name, role, tag, created_at) VALUES ('gomez', 'Gomez', 'admin', 'gomez', '${AT}')`,
		);
		await run(
			`INSERT INTO envelopes (id, kind, name, tag, cadence, created_by, created_at) VALUES ('fester', 'fund', 'Fester fund', 'festerfund', 'weekly', 'gomez', '${AT}')`,
		);
		await run(
			`INSERT INTO receipts (id, status, store, bought_on, total_cents, lines, created_by, created_at, updated_at) VALUES ('r1', 'confirmed', 'Toy shop', '2026-12-01', 1400, '[]', 'gomez', '${AT}', '${AT}')`,
		);
		await gift("g1", 2026, "santa", null, false);
		await gift("g2", 2026, "fund", "fester", false);
		await gift("g3", 2025, null, null, true);
		await gift("g4", 2025, "secret_santa", null, false);
		await run("UPDATE christmas_gifts SET receipt_id = 'r1', receipt_line = 'cloak|1400' WHERE id = 'g1'");
		await run(
			`INSERT INTO christmas_budgets (year, buyer, cents, set_by, updated_at) VALUES (2026, 'family', 5000, 'gomez', '${AT}'), (2025, 'santa', 100, 'gomez', '${AT}')`,
		);
		await run(
			`INSERT INTO christmas_cards (id, name, delivery, address, from_buyer, note, sent_year, created_by, created_at) VALUES ('c1', 'Cousin Itt', 'email', 'itt@example.com', 'family', 'hairy', 2026, 'gomez', '${AT}'), ('c2', 'Lurch', 'shipping', NULL, NULL, NULL, NULL, 'gomez', '${AT}')`,
		);
		// A closed year: its rows must still copy, and stay read-only afterwards.
		await run(
			`INSERT INTO christmas_seasons (year, closed_on, closed_by, closed_at) VALUES (2025, '2025-12-27', 'gomez', '${AT}')`,
		);
		await setting("christmas_fund_name", "Old name", "2026-01-01");
		await setting("christmas_fund_name", "Uncle Fester", "2026-06-01");
		await setting("christmas_tag_santa", "kringle", "2026-01-01");
		await setting("christmas_tag_family", "xmas", "2026-01-01");
		await setting("christmas_tag_family", "", "2026-06-01");

		const before = await Promise.all(TABLES.map(rows));
		const indexes = await Promise.all(TABLES.map((t) => names("index", t)));
		const triggers = await Promise.all(TABLES.map((t) => names("trigger", t)));

		await applyD1Migrations(env.SCRATCH, env.TEST_MIGRATIONS);

		expect(await Promise.all(TABLES.map(rows))).toEqual(before);
		expect(await Promise.all(TABLES.map((t) => names("index", t)))).toEqual(indexes);
		expect(await Promise.all(TABLES.map((t) => names("trigger", t)))).toEqual(triggers);
		expect(await all("PRAGMA foreign_key_check")).toEqual([]);
		expect(await all("SELECT name FROM sqlite_master WHERE name LIKE '__new%'")).toEqual([]);
		expect(await all("SELECT id, name, tag, archived_at FROM christmas_buyers ORDER BY sort_order")).toEqual([
			{ id: "santa", name: "Santa", tag: "kringle", archived_at: null },
			{ id: "family", name: "Family", tag: null, archived_at: null },
			{ id: "fund", name: "Uncle Fester", tag: null, archived_at: null },
			{ id: "secret_santa", name: "Secret Santa", tag: null, archived_at: null },
		]);

		// The guards work on the rebuilt tables.
		await expect(run("DELETE FROM christmas_gifts WHERE id = 'g1'")).rejects.toThrow(/never deleted/);
		await expect(run("UPDATE christmas_gifts SET note = 'x' WHERE id = 'g4'")).rejects.toThrow(/read-only/);
		await expect(run("UPDATE christmas_gifts SET buyer = 'elf' WHERE id = 'g1'")).rejects.toThrow(
			/FOREIGN KEY/,
		);
		await expect(run("UPDATE christmas_gifts SET buyer = 'santa' WHERE id = 'g2'")).rejects.toThrow(/CHECK/);
		await expect(run("DELETE FROM christmas_buyers WHERE id = 'santa'")).rejects.toThrow(/never deleted/);
	});

	test("a database with nothing saved keeps the four names", async () => {
		expect(
			await env.DB.prepare("SELECT count(*) AS n FROM christmas_buyers WHERE tag IS NULL").first("n"),
		).toBe(4);
	});
});
