import { env } from "cloudflare:workers";
import { getTableColumns, getTableName } from "drizzle-orm";
import { expect } from "vitest";
import { createDb, type Db } from "../../src/db/index.ts";
import type { SeedRows } from "../../src/db/seed.ts";
import { seedTables } from "../../src/db/seed.ts";

/** A Drizzle handle on this test file's own local D1 database (every file starts empty, migrations applied). */
export const testDb = (): Db => createDb(env.DB);

/** The error a rejected statement throws, as text (Drizzle wraps D1's message in `cause`). */
export async function failure(run: () => Promise<unknown>): Promise<string> {
	try {
		await run();
	} catch (error) {
		const cause = error instanceof Error && error.cause instanceof Error ? ` ${error.cause.message}` : "";
		return `${error instanceof Error ? error.message : String(error)}${cause}`;
	}
	return "";
}

/** Runs one raw SQL statement on the test database. */
export const sqlRun = (statement: string, ...binds: unknown[]) =>
	env.DB.prepare(statement)
		.bind(...binds)
		.run();

/** Counts the rows of a table. */
export async function count(table: string): Promise<number> {
	const row = await env.DB.prepare(`SELECT count(*) AS n FROM "${table}"`).first<{ n: number }>();
	return row?.n ?? -1;
}

/** Every table holds exactly the seed rows (and nothing else), each row carrying at least the seeded values. */
export async function expectSeeded(db: Db, rows: SeedRows): Promise<void> {
	for (const { table, rows: expected } of seedTables(rows)) {
		// Migration 0004 makes one Settings row for the SimpleFIN connection; it is not part of any seed.
		const stored = (await db.select().from(table)).filter(
			(row) => !("key" in row && row.key === "simplefin_access"),
		);
		expect(stored, getTableName(table)).toHaveLength(expected.length);
		const keys = Object.keys(getTableColumns(table));
		for (const row of expected) {
			const defined = Object.fromEntries(
				Object.entries(row).filter(([key]) => keys.includes(key) && row[key] !== undefined),
			);
			expect(stored, getTableName(table)).toContainEqual(expect.objectContaining(defined));
		}
	}
}

/** The first element, or a clear failure (tests read seeded rows that must exist). */
export function first<T>(rows: readonly T[], what = "row"): T {
	const row = rows[0];
	if (row === undefined) throw new Error(`Expected a ${what}`);
	return row;
}

/** The element a predicate finds, or a clear failure. */
export function find<T>(rows: readonly T[], predicate: (row: T) => boolean, what = "row"): T {
	const row = rows.find(predicate);
	if (row === undefined) throw new Error(`Expected a ${what}`);
	return row;
}
