import { beforeAll, describe, expect, test } from "vitest";
import { seedAddams } from "../../src/db/seed.ts";
import { count, failure, sqlRun, testDb } from "./helpers.ts";

const db = testDb();
const AT = "2026-12-04T09:00:00.000Z";

beforeAll(async () => {
	await seedAddams(db);
});

const gift = (id: string, over: Record<string, string | number | null> = {}) => {
	const row: Record<string, string | number | null> = {
		id,
		year: 2026,
		recipient: "Wednesday",
		item: "Crossbow kit",
		planned_cents: 5_000,
		actual_cents: null,
		buyer: "santa",
		purchased_on: null,
		note: null,
		fund_id: null,
		created_by: "gomez",
		created_at: AT,
		archived_at: null,
		...over,
	};
	const columns = Object.keys(row);
	return sqlRun(
		`INSERT INTO christmas_gifts (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
		...Object.values(row),
	);
};

describe("a Christmas gift", () => {
	test("holds only what the rules allow", async () => {
		const bad: Record<string, string | number | null>[] = [
			{ year: 2019 },
			{ year: 2101 },
			{ recipient: "  " },
			{ recipient: "x".repeat(61) },
			{ item: "" },
			{ item: "x".repeat(121) },
			{ planned_cents: 0 },
			{ planned_cents: 100_000_001 },
			{ planned_cents: 10.5 },
			{ actual_cents: 0, purchased_on: "2026-12-01" },
			{ actual_cents: 500 },
			{ buyer: "elf" },
			{ purchased_on: "2026-02-30" },
			{ note: "" },
			{ note: "x".repeat(201) },
			{ fund_id: "fester" },
			{ fund_id: "no-such-fund", buyer: "fund" },
			{ created_by: "nobody" },
			{ created_at: "yesterday" },
		];
		for (const over of bad) {
			expect(await failure(() => gift("gift-bad", over)), JSON.stringify(over)).toMatch(
				/constraint|FOREIGN KEY/i,
			);
		}
		expect(await count("christmas_gifts")).toBe(0);
		await gift("gift-ok", {
			buyer: "fund",
			fund_id: "fester",
			purchased_on: "2026-12-01",
			actual_cents: 700,
		});
		expect(await count("christmas_gifts")).toBe(1);
	});

	test("is archived once, never deleted or replaced, and keeps its id, year and who added it", async () => {
		await gift("gift-keep");
		expect(await failure(() => sqlRun(`DELETE FROM christmas_gifts WHERE id = 'gift-keep'`))).toMatch(
			/archived, never deleted/,
		);
		expect(await failure(() => gift("gift-keep"))).toMatch(/already exists/);
		expect(await failure(() => sqlRun(`UPDATE christmas_gifts SET id = 'x' WHERE id = 'gift-keep'`))).toMatch(
			/keeps its id/,
		);
		expect(
			await failure(() => sqlRun(`UPDATE christmas_gifts SET year = 2027 WHERE id = 'gift-keep'`)),
		).toMatch(/keeps its id/);
		expect(
			await failure(() =>
				sqlRun(`UPDATE christmas_gifts SET created_by = 'morticia' WHERE id = 'gift-keep'`),
			),
		).toMatch(/never change/);
		await sqlRun(`UPDATE christmas_gifts SET planned_cents = 6000 WHERE id = 'gift-keep'`);
		await sqlRun(`UPDATE christmas_gifts SET archived_at = '${AT}' WHERE id = 'gift-keep'`);
		expect(
			await failure(() => sqlRun(`UPDATE christmas_gifts SET archived_at = NULL WHERE id = 'gift-keep'`)),
		).toMatch(/stays archived/);
	});
});

describe("a Christmas budget", () => {
	test("holds only what the rules allow, and is never deleted or moved to another key", async () => {
		const insert = (year: number, buyer: string, cents: number) =>
			sqlRun(
				`INSERT INTO christmas_budgets (year, buyer, cents, set_by, updated_at) VALUES (?, ?, ?, 'gomez', '${AT}')`,
				year,
				buyer,
				cents,
			);
		expect(await failure(() => insert(2026, "elf", 100))).toMatch(/constraint/i);
		expect(await failure(() => insert(2026, "santa", -1))).toMatch(/constraint/i);
		expect(await failure(() => insert(2026, "santa", 100_000_001))).toMatch(/constraint/i);
		expect(await failure(() => insert(1999, "santa", 100))).toMatch(/constraint/i);
		await insert(2026, "santa", 0);
		expect(await failure(() => insert(2026, "santa", 5))).toMatch(/already exists/);
		expect(await failure(() => sqlRun(`DELETE FROM christmas_budgets`))).toMatch(/never deleted/);
		expect(await failure(() => sqlRun(`UPDATE christmas_budgets SET buyer = 'family'`))).toMatch(
			/keeps its year/,
		);
		await sqlRun(`UPDATE christmas_budgets SET cents = 500 WHERE year = 2026 AND buyer = 'santa'`);
	});
});

describe("a closed Christmas season", () => {
	test("stays closed, and takes no new gift, no change and no budget", async () => {
		await gift("gift-2027", { year: 2027 });
		await sqlRun(
			`INSERT INTO christmas_seasons (year, closed_on, closed_by, closed_at) VALUES (2027, '2027-12-26', 'gomez', '${AT}')`,
		);
		expect(await failure(() => gift("gift-late", { year: 2027 }))).toMatch(/read-only/);
		expect(
			await failure(() => sqlRun(`UPDATE christmas_gifts SET planned_cents = 1 WHERE id = 'gift-2027'`)),
		).toMatch(/read-only/);
		expect(
			await failure(() =>
				sqlRun(
					`INSERT INTO christmas_budgets (year, buyer, cents, set_by, updated_at) VALUES (2027, 'santa', 1, 'gomez', '${AT}')`,
				),
			),
		).toMatch(/read-only/);
		await sqlRun(
			`INSERT INTO christmas_budgets (year, buyer, cents, set_by, updated_at) VALUES (2028, 'santa', 1, 'gomez', '${AT}')`,
		);
		expect(await failure(() => sqlRun(`UPDATE christmas_seasons SET closed_on = '2027-12-27'`))).toMatch(
			/stays closed/,
		);
		expect(await failure(() => sqlRun(`DELETE FROM christmas_seasons`))).toMatch(/stays closed/);
		expect(
			await failure(() =>
				sqlRun(
					`INSERT INTO christmas_seasons (year, closed_on, closed_by, closed_at) VALUES (2027, '2027-12-27', 'gomez', '${AT}')`,
				),
			),
		).toMatch(/stays closed/);
		expect(
			await failure(() =>
				sqlRun(
					`INSERT INTO christmas_seasons (year, closed_on, closed_by, closed_at) VALUES (2029, '2029-02-30', 'gomez', '${AT}')`,
				),
			),
		).toMatch(/constraint/i);
	});
});
