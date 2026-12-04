import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { BackupError } from "../../src/backup/crypto.ts";
import { DUMP_TABLES, readMigrations, readTables } from "../../src/backup/dump.ts";
import { readManifest, renderDump } from "../../src/backup/format.ts";
import { seedApi } from "../api/helpers.ts";

seedApi();

const NASTY_NOTE = 'line one\nit\'s "quoted"; DROP TABLE people; -- ✓ 🎃\ttab';

beforeAll(async () => {
	await createDb(env.DB).insert(t.settings).values({
		key: "backup_test_note",
		value: "x",
		label: "Backup test",
		effectiveFrom: "2026-12-01",
		notes: NASTY_NOTE,
	});
});

async function listTables(d1: D1Database): Promise<string[]> {
	const { results } = await d1
		.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name",
		)
		.all<{ name: string }>();
	return results.map((r) => r.name);
}

describe("the table list", () => {
	test("is exactly the tables the migrations make (a new table must be added to the schema's TABLES, or this fails)", async () => {
		const real = (await listTables(env.DB)).filter((n) => n !== "d1_migrations" && !n.startsWith("_cf_"));
		expect([...DUMP_TABLES].sort()).toEqual(real);
	});

	test("parents come before the tables that point at them", () => {
		const at = (name: string) => DUMP_TABLES.indexOf(name);
		expect(at("people")).toBeLessThan(at("entries"));
		expect(at("envelopes")).toBeLessThan(at("entries"));
		expect(at("entries")).toBeLessThan(at("entry_parts"));
		expect(at("reconcile_runs")).toBeLessThan(at("pull_log"));
	});
});

describe("readTables", () => {
	test("every table, every row: the counts match the database", async () => {
		const tables = await readTables(env.DB);
		expect(tables.map((x) => x.name)).toEqual([...DUMP_TABLES]);
		for (const table of tables) {
			const count = await env.DB.prepare(`SELECT count(*) AS n FROM "${table.name}"`).first<number>("n");
			expect(table.rows.length, table.name).toBe(count);
		}
		expect(tables.find((x) => x.name === "people")?.rows.length).toBeGreaterThan(0);
		expect(tables.find((x) => x.name === "entries")?.rows.length).toBeGreaterThan(0);
	});

	test("a table the list doesn't name stops the backup, it is never silently left out", async () => {
		await env.DB.exec("CREATE TABLE zz_new_thing (id TEXT)");
		try {
			await expect(readTables(env.DB)).rejects.toThrow(
				expect.objectContaining({ code: "table_list_changed" }),
			);
			await expect(readTables(env.DB)).rejects.toThrow(BackupError);
		} finally {
			await env.DB.exec("DROP TABLE zz_new_thing");
		}
		expect((await readTables(env.DB)).length).toBe(DUMP_TABLES.length);
	});

	test("the migrations are read for the header", async () => {
		const names = await readMigrations(env.DB);
		expect(names.length).toBeGreaterThan(0);
		expect(names.every((n) => n.endsWith(".sql"))).toBe(true);
	});
});

describe("restore: the file loads into an empty, migrated database and gives back the same rows", () => {
	test("every table's rows are identical, including awkward text", async () => {
		const tables = await readTables(env.DB);
		const dump = renderDump(
			{ day: "2026-12-03", createdAt: "2026-12-03T09:00:00.000Z", migrations: await readMigrations(env.DB) },
			tables,
		);
		const manifest = readManifest(dump);
		expect(manifest?.tables.map((x) => x.name)).toEqual([...DUMP_TABLES]);

		await applyD1Migrations(env.SCRATCH, env.TEST_MIGRATIONS);
		expect(await env.SCRATCH.prepare("SELECT count(*) AS n FROM people").first<number>("n")).toBe(0);
		// The way the restore steps run the file: statement by statement, in file order.
		const statements = dump
			.split("\n")
			.filter((line) => line !== "" && !line.startsWith("-- "))
			.map((line) => env.SCRATCH.prepare(line));
		await env.SCRATCH.batch(statements);

		for (const table of DUMP_TABLES) {
			const from = await env.DB.prepare(`SELECT * FROM "${table}"`).all();
			const to = await env.SCRATCH.prepare(`SELECT * FROM "${table}"`).all();
			const key = (rows: readonly unknown[]) => rows.map((r) => JSON.stringify(r)).sort();
			expect(key(to.results), table).toEqual(key(from.results));
			expect(to.results.length, table).toBe(manifest?.tables.find((x) => x.name === table)?.rows);
		}
		const note = await env.SCRATCH.prepare(
			"SELECT notes FROM settings WHERE key = 'backup_test_note'",
		).first<string>("notes");
		expect(note).toBe(NASTY_NOTE);
	});
});
