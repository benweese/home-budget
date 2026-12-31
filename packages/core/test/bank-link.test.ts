import { describe, expect, it } from "vitest";
import {
	bankBalanceWins,
	bankLinkBalances,
	type BankBalanceFacts,
	type BankLinkRow,
} from "../src/bank-link.ts";
import { parseIsoDate } from "../src/dates.ts";

const today = parseIsoDate("2026-12-03");

const bank = (id: string, name: string, over: Partial<BankBalanceFacts> = {}): BankBalanceFacts => ({
	id,
	name,
	balanceCents: 500_000,
	balanceDate: parseIsoDate("2026-12-02"),
	...over,
});

type Typed = Pick<BankLinkRow, "id" | "last4" | "bankAccountId">;

const run = (
	rows: readonly Typed[],
	accounts: readonly BankBalanceFacts[],
	claimed: readonly string[] = [],
	errored: readonly string[] = [],
	over: Partial<BankLinkRow> = {},
) =>
	bankLinkBalances({
		rows: rows.map((r) => ({ ...r, blockedLast4: new Set<string>(), maxCents: 1_000_000_000, ...over })),
		accounts,
		claimed: new Set(claimed),
		errored: new Set(errored),
		today,
	}).map(({ row: { id }, bankAccountId, cents, asOf, rebind }) => ({
		id,
		bankAccountId,
		cents,
		asOf,
		rebind,
	}));

const row = { id: "ret-1", last4: "0042", bankAccountId: "" };

describe("matching a typed balance to the bank", () => {
	it("takes the one unclaimed account whose name holds the last 4, and remembers it", () => {
		expect(run([row], [bank("b1", "Brokerage (0042)"), bank("b2", "Savings (1111)")])).toEqual([
			{ id: "ret-1", bankAccountId: "b1", cents: 500_000, asOf: "2026-12-02", rebind: true },
		]);
	});

	it("looks for nothing with a blank last 4", () => {
		expect(run([{ ...row, last4: "" }], [bank("b1", "Brokerage (0042)")])).toEqual([]);
	});

	it("never guesses between two", () => {
		expect(run([row], [bank("b1", "Plan 0042"), bank("b2", "IRA 0042")])).toEqual([]);
	});

	it("leaves the household's own accounts alone", () => {
		expect(run([row], [bank("b1", "Savings 0042")], ["b1"])).toEqual([]);
		expect(run([{ ...row, bankAccountId: "b1" }], [bank("b1", "Savings 0042")], ["b1"])).toEqual([]);
	});

	it("gives an account wanted by two rows to neither", () => {
		expect(run([row, { id: "ret-2", last4: "0042", bankAccountId: "" }], [bank("b1", "Plan 0042")])).toEqual(
			[],
		);
	});

	it("follows the saved bank account over the last 4, without rebinding", () => {
		expect(
			run([{ ...row, bankAccountId: "b2" }], [bank("b1", "Plan 0042"), bank("b2", "Renamed plan")]),
		).toEqual([{ id: "ret-1", bankAccountId: "b2", cents: 500_000, asOf: "2026-12-02", rebind: false }]);
	});

	it("never moves a linked row to another account when its own is missing", () => {
		expect(run([{ ...row, bankAccountId: "old" }], [bank("b1", "Visa (0042)")])).toEqual([]);
	});

	it("reads the last 4 as the end of the account's number in the name, not any run of digits", () => {
		for (const name of ["Target Retirement 2045 Fund (9999)", "Plan 20456", "Plan 12045678"]) {
			expect(run([{ ...row, last4: "2045" }], [bank("b1", name)])).toEqual([]);
		}
		for (const name of ["Plan ...2045", "2045 - 401(k)", "Target 2060 Fund x2045", "Plan 99992045"]) {
			expect(run([{ ...row, last4: "2045" }], [bank("b1", name)])).toHaveLength(1);
		}
	});

	it("never newly takes an account whose last 4 is blocked for that row", () => {
		const blocked = { blockedLast4: new Set(["0042"]) };
		expect(run([row], [bank("b1", "Visa (0042)")], [], [], blocked)).toEqual([]);
		expect(run([{ ...row, bankAccountId: "b1" }], [bank("b1", "Visa (0042)")], [], [], blocked)).toHaveLength(
			1,
		);
	});

	it("blocks a last 4 for one row and not the next", () => {
		const rows = [
			{ ...row, blockedLast4: new Set(["0042"]), maxCents: 1_000_000 },
			{
				id: "debt-1",
				last4: "0042",
				bankAccountId: "",
				blockedLast4: new Set<string>(),
				maxCents: 1_000_000,
			},
		];
		const found = bankLinkBalances({
			rows,
			accounts: [bank("b1", "Visa (0042)", { balanceCents: 5 })],
			claimed: new Set(),
			errored: new Set(),
			today,
		});
		expect(found.map((f) => f.row.id)).toEqual(["debt-1"]);
	});

	it("reads what is owed whichever sign the bank gives it, only for a debt", () => {
		for (const balanceCents of [-12_345, 12_345]) {
			expect(run([row], [bank("b1", "Card 0042", { balanceCents })], [], [], { owed: true })).toMatchObject([
				{ cents: 12_345 },
			]);
		}
		expect(run([row], [bank("b1", "Card 0042", { balanceCents: -12_345 })])).toEqual([]);
		expect(
			run([row], [bank("b1", "Card 0042", { balanceCents: -101 })], [], [], { owed: true, maxCents: 100 }),
		).toEqual([]);
	});

	it("keeps each row's own limit", () => {
		expect(run([row], [bank("b1", "Plan 0042", { balanceCents: 101 })], [], [], { maxCents: 100 })).toEqual(
			[],
		);
		expect(
			run([row], [bank("b1", "Plan 0042", { balanceCents: 100 })], [], [], { maxCents: 100 }),
		).toHaveLength(1);
	});

	it("doesn't take an account another row already holds by its saved id", () => {
		expect(
			run([{ id: "ret-2", last4: "", bankAccountId: "b1" }, row], [bank("b1", "Plan 0042")]).map((u) => u.id),
		).toEqual(["ret-2"]);
	});

	it("does nothing for a row with neither a last 4 nor a saved account", () => {
		expect(run([{ id: "ret-1", bankAccountId: "" }], [bank("b1", "Anything")])).toEqual([]);
		expect(run([{ id: "ret-1", last4: "", bankAccountId: "" }], [bank("b1", "Anything")])).toEqual([]);
	});

	it("skips a balance it can't trust", () => {
		for (const balanceCents of [null, -1, 1_000_000_001, 10.5]) {
			expect(run([row], [bank("b1", "Plan 0042", { balanceCents })])).toEqual([]);
		}
		expect(run([row], [bank("b1", "Plan 0042", { balanceCents: 0 })])).toMatchObject([{ cents: 0 }]);
		expect(run([row], [bank("b1", "Plan 0042", { balanceCents: 1_000_000_000 })])).toHaveLength(1);
		expect(run([row], [bank("b1", "Plan 0042")], [], ["b1"])).toEqual([]);
	});

	it("dates the balance by the bank's day, never later than today", () => {
		const asOf = (balanceDate?: string) => {
			const account: BankBalanceFacts = {
				id: "b1",
				name: "Plan 0042",
				balanceCents: 1,
				...(balanceDate === undefined ? {} : { balanceDate: parseIsoDate(balanceDate) }),
			};
			return run([row], [account])[0]?.asOf;
		};
		expect(asOf("2026-11-01")).toBe("2026-11-01");
		expect(asOf("2026-12-03")).toBe("2026-12-03");
		expect(asOf("2026-12-09")).toBe("2026-12-03");
		expect(asOf()).toBe("2026-12-03");
	});
});

describe("whether the bank's figure replaces the saved one", () => {
	const day = parseIsoDate("2026-12-02");
	const wins = (fromBank: boolean, asOf: string, rebind = false) =>
		bankBalanceWins({ asOf: day, fromBank }, { asOf: parseIsoDate(asOf), rebind });

	it("takes a later day and never an earlier one", () => {
		expect(wins(false, "2026-12-03")).toBe(true);
		expect(wins(true, "2026-12-03")).toBe(true);
		expect(wins(true, "2026-12-01")).toBe(false);
		expect(wins(false, "2026-12-01", true)).toBe(false);
	});

	it("leaves a typed figure for its own day, unless the row is being linked", () => {
		expect(wins(false, "2026-12-02")).toBe(false);
		expect(wins(false, "2026-12-02", true)).toBe(true);
		expect(wins(true, "2026-12-02")).toBe(true);
	});
});
