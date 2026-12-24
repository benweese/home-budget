import { describe, expect, it } from "vitest";
import { parseIsoDate } from "../../src/dates.ts";
import { retirementBankBalances, type BankBalanceFacts } from "../../src/retirement/bank.ts";

const today = parseIsoDate("2026-12-03");

const bank = (id: string, name: string, over: Partial<BankBalanceFacts> = {}): BankBalanceFacts => ({
	id,
	name,
	balanceCents: 500_000,
	balanceDate: parseIsoDate("2026-12-02"),
	...over,
});

const run = (
	rows: Parameters<typeof retirementBankBalances>[0]["rows"],
	accounts: readonly BankBalanceFacts[],
	claimed: readonly string[] = [],
	errored: readonly string[] = [],
) =>
	retirementBankBalances({
		rows,
		accounts,
		claimed: new Set(claimed),
		householdLast4: new Set(),
		errored: new Set(errored),
		today,
	});

const row = { id: "ret-1", last4: "0042", bankAccountId: "" };

describe("matching a retirement account to the bank", () => {
	it("takes the one unclaimed account whose name holds the last 4, and remembers it", () => {
		expect(run([row], [bank("b1", "Brokerage (0042)"), bank("b2", "Savings (1111)")])).toEqual([
			{ id: "ret-1", bankAccountId: "b1", cents: 500_000, asOf: "2026-12-02", rebind: true },
		]);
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

	it("never takes an account whose last 4 belong to a card or a household account", () => {
		expect(
			retirementBankBalances({
				rows: [row],
				accounts: [bank("b1", "Visa (0042)")],
				claimed: new Set(),
				householdLast4: new Set(["0042"]),
				errored: new Set(),
				today,
			}),
		).toEqual([]);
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
