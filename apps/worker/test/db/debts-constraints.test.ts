import { beforeAll, describe, expect, test } from "vitest";
import { seedAddams } from "../../src/db/seed.ts";
import { failure, sqlRun, testDb } from "./helpers.ts";

const db = testDb();

beforeAll(async () => {
	await seedAddams(db);
});

const AT = "2026-12-04T09:00:00.000Z";

interface Row {
	id: string;
	name: string;
	kind: string;
	balance_cents: number;
	apr_bp: number;
	minimum_cents: number;
	end_date: string | null;
	promo_deadline: string | null;
	deferred_interest_cents: number;
	status: string;
	ended_at: string | null;
	recurring_id: string | null;
}

const CARD: Row = {
	id: "debt-guard",
	name: "Guard Card",
	kind: "revolving",
	balance_cents: 10_000,
	apr_bp: 1999,
	minimum_cents: 500,
	end_date: null,
	promo_deadline: null,
	deferred_interest_cents: 0,
	status: "active",
	ended_at: null,
	recurring_id: null,
};

const insert = (over: Partial<Row>) => {
	const r = { ...CARD, ...over };
	return sqlRun(
		`INSERT INTO debts (id, name, kind, balance_cents, balance_as_of, apr_bp, minimum_cents, end_date, promo_deadline,
			deferred_interest_cents, status, ended_at, recurring_id, created_by, created_at, updated_at)
		 VALUES (?, ?, ?, ?, '2026-12-01', ?, ?, ?, ?, ?, ?, ?, ?, 'gomez', ?, ?)`,
		r.id,
		r.name,
		r.kind,
		r.balance_cents,
		r.apr_bp,
		r.minimum_cents,
		r.end_date,
		r.promo_deadline,
		r.deferred_interest_cents,
		r.status,
		r.ended_at,
		r.recurring_id,
		AT,
		AT,
	);
};

describe("debts: the table says what core's debtCheck says", () => {
	test("each kind's good shape is saved", async () => {
		await insert({ id: "ok-card" });
		await insert({ id: "ok-fixed", kind: "fixed_term", apr_bp: 0, end_date: "2027-05-01" });
		await insert({ id: "ok-loan", kind: "installment", end_date: "2030-01-31" });
		await insert({
			id: "ok-promo",
			kind: "promo_purchase",
			promo_deadline: "2027-02-01",
			deferred_interest_cents: 400,
		});
		await insert({ id: "ok-plan", kind: "managed_plan", apr_bp: 0 });
		await insert({ id: "ok-plan-end", kind: "managed_plan", end_date: "2028-01-01" });
		await insert({ id: "ok-person", kind: "informal", apr_bp: 0, minimum_cents: 0 });
		await insert({ id: "ok-paid", status: "paid_off", ended_at: "2026-12-02", balance_cents: 0 });
	});

	test.each<[string, Partial<Row>, RegExp]>([
		["an empty name", { name: "" }, /debts_name/],
		["a name with spaces round it", { name: " Card " }, /debts_name/],
		["a name over 60 characters", { name: "x".repeat(61) }, /debts_name/],
		["a kind that isn't one", { kind: "mortgage" }, /debts_kind/],
		["a negative balance", { balance_cents: -1 }, /debts_balance/],
		["a balance over the cap", { balance_cents: 100_000_001 }, /debts_balance/],
		["a rate over 100%", { apr_bp: 10_001 }, /debts_apr/],
		["a rate on money owed to a person", { kind: "informal", apr_bp: 1, minimum_cents: 0 }, /debts_apr/],
		["no payment on a card", { minimum_cents: 0 }, /debts_minimum/],
		["a payment over the cap", { minimum_cents: 100_000_001 }, /debts_minimum/],
		["no end day on a loan", { kind: "installment", end_date: null }, /debts_end_date/],
		["no end day on fixed payments", { kind: "fixed_term", apr_bp: 0, end_date: null }, /debts_end_date/],
		["an end day on a card", { end_date: "2027-01-01" }, /debts_end_date/],
		["an end day past 2100", { kind: "installment", end_date: "2101-01-01" }, /debts_end_date/],
		["an end day that is not a day", { kind: "installment", end_date: "2027-02-30" }, /debts_end_date/],
		["no deadline on a store deal", { kind: "promo_purchase", promo_deadline: null }, /debts_promo_deadline/],
		["a deadline on a card", { promo_deadline: "2027-01-01" }, /debts_promo_deadline/],
		[
			"a deadline past 2100",
			{ kind: "promo_purchase", promo_deadline: "2101-01-01" },
			/debts_promo_deadline/,
		],
		["interest held back on a card", { deferred_interest_cents: 1 }, /debts_deferred_interest/],
		[
			"interest held back over the cap",
			{ kind: "promo_purchase", promo_deadline: "2027-01-01", deferred_interest_cents: 100_000_001 },
			/debts_deferred_interest/,
		],
		["a status that isn't one", { status: "gone" }, /debts_status/],
		["paid off with no day", { status: "paid_off", ended_at: null }, /debts_ended_at/],
		["a day paid off on an active debt", { ended_at: "2026-12-02" }, /debts_ended_at/],
	])("refuses %s", async (_what, over, pattern) => {
		expect(await failure(() => insert({ id: "bad", ...over }))).toMatch(pattern);
	});

	test("refuses a fractional amount", async () => {
		expect(await failure(() => sqlRun(`UPDATE debts SET balance_cents = 12.5 WHERE id = 'ok-card'`))).toMatch(
			/debts_balance/,
		);
	});

	test("one payment rule belongs to one debt", async () => {
		await insert({ id: "link-a", recurring_id: "recurring-004" });
		expect(await failure(() => insert({ id: "link-b", recurring_id: "recurring-004" }))).toMatch(
			/UNIQUE|constraint/i,
		);
		await insert({ id: "nolink-1" });
		await insert({ id: "nolink-2" });
	});

	test("a debt is never deleted, replaced or renumbered", async () => {
		expect(await failure(() => sqlRun("DELETE FROM debts"))).toMatch(/archived, never deleted/);
		expect(await failure(() => sqlRun("INSERT OR REPLACE INTO debts SELECT * FROM debts LIMIT 1"))).toMatch(
			/archived, never replaced|constraint|already exists/i,
		);
		expect(await failure(() => sqlRun("UPDATE debts SET id = 'other' WHERE id = 'ok-card'"))).toMatch(
			/never changes/,
		);
	});

	test("paid off is final: the status never moves back", async () => {
		await insert({ id: "final-1", status: "paid_off", ended_at: "2026-12-02", balance_cents: 0 });
		expect(
			await failure(() => sqlRun("UPDATE debts SET status = 'active', ended_at = NULL WHERE id = 'final-1'")),
		).toMatch(/is paid off is final/);
		expect(await failure(() => sqlRun("UPDATE debts SET status = 'paid_off' WHERE id = 'final-1'"))).toMatch(
			/is paid off is final/,
		);
	});
});
