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
		links: "[]",
		store: null,
		wrapped: 0,
		sent: 0,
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
			{ links: "nope" },
			{ links: "{}" },
			{ links: JSON.stringify(Array(11).fill("https://example.com")) },
			{ store: " " },
			{ store: "x".repeat(61) },
			{ wrapped: 2 },
			{ sent: 2 },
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

const insert = (table: string, row: Record<string, string | number | null>) => {
	const columns = Object.keys(row);
	return sqlRun(
		`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
		...Object.values(row),
	);
};

const base = { created_by: "gomez", created_at: AT, archived_at: null };
type Row = Record<string, string | number | null>;

// One good row of each other list, and rows that break one rule each.
const lists: readonly { table: string; good: Row; bad: readonly Row[]; closes: boolean }[] = [
	{
		table: "christmas_people",
		good: { ...base, id: "p1", year: 2031, name: "Lurch" },
		bad: [{ year: 2019 }, { name: " " }, { name: "x".repeat(61) }, { created_by: "nobody" }],
		closes: true,
	},
	{
		table: "christmas_cards",
		good: {
			...base,
			id: "c1",
			name: "Cousin Itt",
			delivery: "email",
			address: "itt@example.com",
			from_buyer: null,
			note: null,
			sent_year: null,
		},
		bad: [
			{ name: "" },
			{ delivery: "pigeon" },
			{ address: " " },
			{ address: "x".repeat(201) },
			{ from_buyer: "elf" },
			{ note: "" },
			{ sent_year: 1999 },
		],
		closes: false,
	},
	{
		table: "christmas_receipts",
		good: {
			...base,
			id: "r1",
			year: 2032,
			item: "Chess set",
			store: null,
			number: "DEMO-1",
			total_cents: 100,
		},
		bad: [
			{ item: " " },
			{ total_cents: 0 },
			{ total_cents: 1.5 },
			{ total_cents: 100_000_001 },
			{ store: "" },
			{ number: "x".repeat(61) },
		],
		closes: true,
	},
	{
		table: "christmas_plans",
		good: { ...base, id: "t1", year: 2033, day: 12, time: "18:00", what: "See the lights", done: 0 },
		bad: [
			{ day: 0 },
			{ day: 32 },
			{ day: 1.5 },
			{ time: "24:00" },
			{ time: "6pm" },
			{ what: " " },
			{ done: 2 },
		],
		closes: true,
	},
];

describe.each(lists)("$table", ({ table, good, bad, closes }) => {
	test("holds only what the rules allow, and is archived once, never deleted or replaced", async () => {
		for (const over of bad) {
			expect(
				await failure(() => insert(table, { ...good, id: "bad", ...over })),
				JSON.stringify(over),
			).toMatch(/constraint|FOREIGN KEY/i);
		}
		await insert(table, good);
		const id = String(good["id"]);
		expect(await failure(() => insert(table, good))).toMatch(/already exists/);
		expect(await failure(() => sqlRun(`DELETE FROM ${table} WHERE id = ?`, id))).toMatch(/never deleted/);
		expect(await failure(() => sqlRun(`UPDATE ${table} SET id = 'x' WHERE id = ?`, id))).toMatch(
			/keeps its id/,
		);
		expect(
			await failure(() => sqlRun(`UPDATE ${table} SET created_by = 'morticia' WHERE id = ?`, id)),
		).toMatch(/never change/);
		await sqlRun(`UPDATE ${table} SET archived_at = ? WHERE id = ?`, AT, id);
		expect(await failure(() => sqlRun(`UPDATE ${table} SET archived_at = NULL WHERE id = ?`, id))).toMatch(
			/stays removed/,
		);
	});

	test(closes ? "is read-only in a closed season" : "is not tied to a season", async () => {
		await sqlRun(
			`INSERT INTO christmas_seasons (year, closed_on, closed_by, closed_at) SELECT ?, '2031-12-26', 'gomez', ? WHERE NOT EXISTS (SELECT 1 FROM christmas_seasons WHERE year = ?)`,
			Number(good["year"] ?? 2031),
			AT,
			Number(good["year"] ?? 2031),
		);
		const another = () => insert(table, { ...good, id: `${table}-late` });
		if (closes) expect(await failure(another)).toMatch(/read-only/);
		else await another();
	});
});
