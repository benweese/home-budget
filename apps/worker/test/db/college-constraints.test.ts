import { beforeAll, describe, expect, test } from "vitest";
import { seedAddams } from "../../src/db/seed.ts";
import { count, failure, sqlRun, testDb } from "./helpers.ts";

const db = testDb();
const AT = "2026-12-04T09:00:00.000Z";

beforeAll(async () => {
	await seedAddams(db);
	await kid("kid-1");
	await assumptions();
});

type Row = Record<string, string | number | null>;

const insert = (table: string, row: Row) => {
	const columns = Object.keys(row);
	return sqlRun(
		`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
		...Object.values(row),
	);
};

const kid = (id: string, over: Row = {}) =>
	insert("college_kids", {
		id,
		name: "Kid A",
		birth_year: 2012,
		birth_month: 3,
		goal: "four_year",
		start_year: null,
		balance_cents: 100,
		balance_as_of: "2026-12-01",
		monthly_cents: 100,
		year_cost_cents: null,
		year_cost_price_year: null,
		created_by: "gomez",
		created_at: AT,
		updated_at: AT,
		archived_at: null,
		...over,
	});

function assumptions(over: Row = {}) {
	return insert("college_assumptions", {
		id: "household",
		growth_bp: 500,
		cost_increase_bp: 300,
		four_year_cents: 100,
		two_year_cents: 100,
		four_year_price_year: 2026,
		two_year_price_year: 2026,
		set_by: "gomez",
		updated_at: AT,
		...over,
	});
}

describe("a college kid (MR-566)", () => {
	test("may hold a cost of its own with the school year it is the price for", async () => {
		await kid("kid-priced", { year_cost_cents: 100, year_cost_price_year: 2026 });
		expect(await count("college_kids")).toBe(2);
	});

	test("holds only what the rules allow", async () => {
		const bad: Row[] = [
			{ name: "" },
			{ name: " Kid A " },
			{ name: "x".repeat(41) },
			{ birth_year: 1899 },
			{ birth_year: 2201 },
			{ birth_month: 0 },
			{ birth_month: 13 },
			{ birth_month: 1.5 },
			{ goal: "other" },
			{ start_year: 2301 },
			{ balance_cents: -1 },
			{ balance_cents: 1_000_000_001 },
			{ balance_cents: 1.5 },
			{ balance_as_of: "2026-02-30" },
			{ balance_as_of: null },
			{ monthly_cents: -1 },
			{ monthly_cents: 10_000_001 },
			{ year_cost_cents: 99, year_cost_price_year: 2026 },
			{ year_cost_cents: 50_000_001, year_cost_price_year: 2026 },
			{ year_cost_cents: 100 },
			{ year_cost_price_year: 2026 },
			{ year_cost_cents: 100, year_cost_price_year: 1999 },
			{ year_cost_cents: 100, year_cost_price_year: 2301 },
			{ year_cost_cents: 100, year_cost_price_year: 2026.5 },
			{ created_by: "nobody" },
			{ created_at: "yesterday" },
			{ updated_at: "today" },
			{ archived_at: "no" },
		];
		for (const [i, over] of bad.entries()) {
			expect(await failure(() => kid(`bad-${String(i)}`, over)), JSON.stringify(over)).toMatch(
				/constraint|FOREIGN KEY/i,
			);
		}
	});

	test("is never deleted or replaced, keeps who added it, and stays removed once removed", async () => {
		expect(await failure(() => sqlRun("DELETE FROM college_kids"))).toMatch(/archived, never deleted/);
		expect(await failure(() => kid("kid-1"))).toMatch(/already exists|UNIQUE/);
		expect(await failure(() => sqlRun("UPDATE college_kids SET id = 'other'"))).toMatch(/keeps its id/);
		expect(await failure(() => sqlRun("UPDATE college_kids SET created_by = 'morticia'"))).toMatch(
			/never change/,
		);
		await sqlRun("UPDATE college_kids SET archived_at = ?", AT);
		expect(await failure(() => sqlRun("UPDATE college_kids SET archived_at = NULL"))).toMatch(
			/stays removed/,
		);
		expect(await count("college_kids")).toBe(2);
	});
});

describe("the college assumptions (MR-566)", () => {
	test("are one row within bounds, never deleted or replaced", async () => {
		const bad: Row[] = [
			{ id: "other" },
			{ growth_bp: 1501 },
			{ growth_bp: -1 },
			{ cost_increase_bp: 1501 },
			{ four_year_cents: 99 },
			{ two_year_cents: 50_000_001 },
			{ two_year_cents: 100.5 },
			{ four_year_price_year: 1999 },
			{ two_year_price_year: 2301 },
			{ four_year_price_year: 2026.5 },
			{ two_year_price_year: null },
		];
		for (const over of bad) {
			expect(
				await failure(() =>
					sqlRun(
						`UPDATE college_assumptions SET ${Object.keys(over)
							.map((column) => `${column} = ?`)
							.join(", ")}`,
						...Object.values(over),
					),
				),
				JSON.stringify(over),
			).toMatch(/constraint|keep their id/i);
		}
		expect(await failure(() => sqlRun("DELETE FROM college_assumptions"))).toMatch(/archived, never deleted/);
		expect(await failure(() => assumptions())).toMatch(/already exists|UNIQUE/);
		expect(await count("college_assumptions")).toBe(1);
	});
});
