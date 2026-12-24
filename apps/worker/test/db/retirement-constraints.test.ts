import { beforeAll, describe, expect, test } from "vitest";
import { seedAddams } from "../../src/db/seed.ts";
import { failure, sqlRun, testDb } from "./helpers.ts";

const db = testDb();

beforeAll(async () => {
	await seedAddams(db);
});

const AT = "2026-12-04T09:00:00.000Z";
const CHECK = /CHECK|constraint/i;
const KEPT = /never replaced|already exists/;

const account = (over: Record<string, unknown> = {}) => {
	const row = {
		id: "ret-guard",
		person_id: "gomez",
		name: "Sample",
		kind: "workplace",
		own_monthly_cents: 1,
		employer_monthly_cents: 1,
		last4: null,
		created_by: "gomez",
		created_at: AT,
		updated_at: AT,
		...over,
	};
	const keys = Object.keys(row);
	return sqlRun(
		`INSERT INTO retirement_accounts (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
		...Object.values(row),
	);
};

describe("retirement tables", () => {
	test.each([
		["a blank name", { name: " " }],
		["a name of 61 characters", { name: "x".repeat(61) }],
		["an unknown kind", { kind: "roth" }],
		["a negative contribution", { own_monthly_cents: -1 }],
		["a contribution over $10,000 a month", { own_monthly_cents: 1_000_001 }],
		["half a cent", { own_monthly_cents: 1.5 }],
		["employer money in an IRA", { kind: "ira" }],
		["a last 4 of three digits", { last4: "123" }],
		["a person who isn't there", { person_id: "nobody" }],
	])("refuse %s", async (_name, over) => {
		expect(await failure(() => account(over))).toMatch(/CHECK|FOREIGN KEY|constraint/i);
	});

	test("keep an account's person, and a removal for good", async () => {
		await account();
		expect(await failure(() => account())).toMatch(KEPT);
		expect(
			await failure(() =>
				sqlRun("UPDATE retirement_accounts SET person_id = 'morticia' WHERE id = 'ret-guard'"),
			),
		).toMatch(/keeps its id and its person/);
		expect(
			await failure(() =>
				sqlRun("UPDATE retirement_accounts SET created_at = ? WHERE id = 'ret-guard'", AT + "1"),
			),
		).toMatch(/never change/);
		await sqlRun("UPDATE retirement_accounts SET archived_at = ? WHERE id = 'ret-guard'", AT);
		expect(
			await failure(() => sqlRun("UPDATE retirement_accounts SET archived_at = NULL WHERE id = 'ret-guard'")),
		).toMatch(/stays removed/);
	});

	test("keep one balance a day, on a real day, never negative", async () => {
		const balance = (id: string, asOf: string, cents: number, source = "manual") =>
			sqlRun(
				"INSERT INTO retirement_balances (id, account_id, as_of, cents, source, created_at, updated_at) VALUES (?, 'ret-001', ?, ?, ?, ?, ?)",
				id,
				asOf,
				cents,
				source,
				AT,
				AT,
			);
		expect(await failure(() => balance("b1", "2026-02-30", 1))).toMatch(CHECK);
		expect(await failure(() => balance("b1", "2026-02-01", -1))).toMatch(CHECK);
		expect(await failure(() => balance("b1", "2026-02-01", 1_000_000_001))).toMatch(CHECK);
		expect(await failure(() => balance("b1", "2026-02-01", 1, "guess"))).toMatch(CHECK);
		await balance("b1", "2026-02-01", 1);
		expect(await failure(() => balance("b2", "2026-02-01", 2))).toMatch(KEPT);
		expect(
			await failure(() => sqlRun("UPDATE retirement_balances SET as_of = '2026-02-02' WHERE id = 'b1'")),
		).toMatch(/keeps its account and its day/);
	});

	test("keep what was entered in an estimate, with the figures in order", async () => {
		const estimate = (id: string, year: number, at62: number, at67: number, at70: number) =>
			sqlRun(
				"INSERT INTO retirement_estimates (id, person_id, entered_year, at62_cents, at67_cents, at70_cents, created_by, created_at) VALUES (?, 'gomez', ?, ?, ?, ?, 'gomez', ?)",
				id,
				year,
				at62,
				at67,
				at70,
				AT,
			);
		expect(await failure(() => estimate("e1", 2025, 3, 2, 4))).toMatch(CHECK);
		expect(await failure(() => estimate("e1", 2025, 1, 3, 2))).toMatch(CHECK);
		await estimate("e1", 2025, 1, 2, 3);
		expect(await failure(() => estimate("e2", 2025, 1, 2, 3))).toMatch(KEPT);
		expect(
			await failure(() => sqlRun("UPDATE retirement_estimates SET at62_cents = 2 WHERE id = 'e1'")),
		).toMatch(/enter it again/);
		await sqlRun("UPDATE retirement_estimates SET archived_at = ? WHERE id = 'e1'", AT);
		await estimate("e2", 2025, 1, 2, 3);
	});

	test("keep one birth month per person, and only a month", async () => {
		const profile = (birthMonth: string, age = 65) =>
			sqlRun(
				"INSERT INTO retirement_profiles (person_id, birth_month, target_age, created_at, updated_at) VALUES ('wednesday', ?, ?, ?, ?)",
				birthMonth,
				age,
				AT,
				AT,
			);
		expect(await failure(() => profile("1980-13"))).toMatch(CHECK);
		expect(await failure(() => profile("1980-01-05"))).toMatch(CHECK);
		expect(await failure(() => profile("1980-01", 54))).toMatch(CHECK);
		expect(await failure(() => profile("1980-01", 71))).toMatch(CHECK);
		await profile("1980-01");
		expect(await failure(() => profile("1980-02"))).toMatch(KEPT);
	});

	test("hold one row of assumptions within their limits", async () => {
		expect(
			await failure(() =>
				sqlRun("UPDATE retirement_assumptions SET growth_bp = 1201 WHERE id = 'household'"),
			),
		).toMatch(CHECK);
		expect(await failure(() => sqlRun("UPDATE retirement_assumptions SET id = 'other'"))).toMatch(
			/keep their row|CHECK/i,
		);
	});
});
