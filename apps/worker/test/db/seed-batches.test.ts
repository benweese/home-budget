import { SQLiteInsertBase } from "drizzle-orm/sqlite-core";
import { describe, expect, test } from "vitest";
import { addamsSeedRows, seedTables } from "../../src/db/seed.ts";
import { count, first, testDb } from "./helpers.ts";

/** D1 refuses a statement with more than 100 bound values. */
const D1_MAX_BOUND_VALUES = 100;

describe("the seed's insert statements", () => {
	// More rows than the Addams household has, so every table needs more than one statement.
	const many = 40;
	const rows = addamsSeedRows();
	const big = {
		...rows,
		reconcileRuns: Array.from({ length: many }, (_, i) => ({
			...first(rows.reconcileRuns),
			error: null,
			id: `run-big-${String(i)}`,
		})),
		entryParts: Array.from({ length: many }, (_, i) => ({ ...first(rows.entryParts), position: i })),
		envelopes: Array.from({ length: many }, (_, i) => ({
			...first(rows.envelopes),
			id: `e${String(i)}`,
			tag: `t${String(i)}`,
		})),
	};

	test("never bind more values than D1 allows, however many rows a table has", () => {
		const db = testDb();
		let statements = 0;
		for (const table of seedTables(big)) {
			for (const statement of table.statements(db)) {
				expect(statement).toBeInstanceOf(SQLiteInsertBase);
				if (!(statement instanceof SQLiteInsertBase)) continue;
				expect(statement.toSQL().params.length).toBeLessThanOrEqual(D1_MAX_BOUND_VALUES);
				statements++;
			}
		}
		expect(statements).toBeGreaterThan(20);
	});

	test("put every row of a long table in, none dropped between statements", async () => {
		const db = testDb();
		const [first, ...rest] = seedTables({
			...rows,
			reconcileRuns: big.reconcileRuns,
			pullLog: [],
			auditLog: [],
		}).flatMap((t) => t.statements(db));
		if (first === undefined) throw new Error("no statements");
		await db.batch([first, ...rest]);
		expect(await count("reconcile_runs")).toBe(many);
	});
});
