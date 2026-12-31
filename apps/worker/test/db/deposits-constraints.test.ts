/** The deposit tables (MR-590) and a 401(k)'s pay figures (MR-593): what a row may hold, and that rows stay. */

import { beforeAll, describe, expect, test } from "vitest";
import { seedAddams } from "../../src/db/seed.ts";
import { failure, sqlRun, testDb } from "./helpers.ts";

const db = testDb();

beforeAll(async () => {
	await seedAddams(db);
});

const AT = "2026-12-04T09:00:00.000Z";
const KEPT = /never deleted|never replaced|keep|kept|already exists/;

const insert = (table: string, row: Record<string, unknown>) => {
	const keys = Object.keys(row);
	return sqlRun(
		`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
		...Object.values(row),
	);
};

const feed = (over: Record<string, unknown> = {}) =>
	insert("deposit_feeds", {
		holder_id: "ret-001",
		bank_account_id: "acct-plan",
		since_day: "2026-12-01",
		through_day: "2026-12-04",
		created_at: AT,
		updated_at: AT,
		...over,
	});

const line = (over: Record<string, unknown> = {}) =>
	insert("deposit_lines", {
		holder_id: "ret-001",
		bank_line_id: "line-1",
		bank_account_id: "acct-plan",
		posted_on: "2026-12-02",
		cents: 100,
		description: "Contribution",
		created_at: AT,
		...over,
	});

describe("deposit tables", () => {
	test.each([
		["a day that isn't one", { since_day: "2026-02-30" }],
		["a watch that ends before it starts", { since_day: "2026-12-05" }],
	])("refuse a feed with %s", async (_name, over) => {
		expect(await failure(() => feed(over))).toMatch(/CHECK|constraint/i);
	});

	test.each([
		["part of a cent", { cents: 1.5 }],
		["a day that isn't one", { posted_on: "today" }],
		["more than 200 characters", { description: "x".repeat(201) }],
	])("refuse a line with %s", async (_name, over) => {
		expect(await failure(() => line(over))).toMatch(/CHECK|constraint/i);
	});

	test("keep a feed's holder and account, and a line exactly as first seen", async () => {
		await feed();
		await line();
		expect(await failure(() => feed())).toMatch(KEPT);
		expect(await failure(() => line())).toMatch(KEPT);
		expect(await failure(() => sqlRun("UPDATE deposit_feeds SET holder_id = 'ret-002'"))).toMatch(KEPT);
		expect(await failure(() => sqlRun("UPDATE deposit_lines SET cents = 1"))).toMatch(KEPT);
		expect(await failure(() => sqlRun("DELETE FROM deposit_feeds"))).toMatch(KEPT);
		expect(await failure(() => sqlRun("DELETE FROM deposit_lines"))).toMatch(KEPT);
		await sqlRun("UPDATE deposit_feeds SET through_day = '2026-12-05'");
	});

	test.each([
		["a percent over 100", { own_percent_bp: 10_001 }],
		["a negative company percent", { employer_percent_bp: -1 }],
		["a salary over $10,000,000", { salary_cents: 1_000_000_001 }],
		["part of a percent's basis point", { own_percent_bp: 1.5 }],
	])("refuse pay figures with %s", async (_name, over) => {
		expect(
			await failure(() =>
				insert("retirement_pay", { account_id: "ret-002", created_at: AT, updated_at: AT, ...over }),
			),
		).toMatch(/CHECK|constraint/i);
	});

	test("keep pay figures with their account", async () => {
		expect(await failure(() => sqlRun("UPDATE retirement_pay SET account_id = 'ret-003'"))).toMatch(KEPT);
		await sqlRun("UPDATE retirement_pay SET salary_cents = NULL");
	});
});
