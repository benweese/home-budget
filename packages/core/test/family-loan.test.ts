import { describe, expect, it } from "vitest";
import {
	familyLoanDebtOwed,
	familyLoanMove,
	familyLoanOwed,
	parseIsoDate,
	type FamilyLoanEntry,
	type MovementRow,
	type DatedAmount,
} from "../src/index.ts";

const d = parseIsoDate;
// Fictional words: a tag for paying the loan back, a phrase for money borrowed.
const rows: readonly MovementRow[] = [
	{ match: "#cousin", moneyOut: "family loan payback" },
	{ match: "cousin loan", moneyIn: "family loan in", moneyOut: "family loan payback" },
];
const entry = (over: Partial<FamilyLoanEntry>): FamilyLoanEntry => ({
	date: d("2026-12-05"),
	amountCents: -25_000,
	status: "posted",
	note: "Venmo #cousin",
	...over,
});

describe("familyLoanMove (MR-137)", () => {
	it("reads a tagged payment out as a payback: it takes its amount from what is owed", () => {
		expect(familyLoanMove(entry({}), rows)).toEqual({ date: d("2026-12-05"), cents: -25_000 });
	});

	it("reads money in under the loan words as borrowed: it adds its amount", () => {
		expect(familyLoanMove(entry({ amountCents: 40_000, note: "cousin loan" }), rows)).toEqual({
			date: d("2026-12-05"),
			cents: 40_000,
		});
	});

	it("uses the kind saved on the entry before reading its note", () => {
		const saved = entry({ note: "birthday", movementKind: "family loan payback" });
		expect(familyLoanMove(saved, rows)).toEqual({ date: d("2026-12-05"), cents: -25_000 });
	});

	it("counts a charged and a pending entry, never a planned one", () => {
		expect(familyLoanMove(entry({ status: "charged" }), rows)?.cents).toBe(-25_000);
		expect(familyLoanMove(entry({ status: "pending" }), rows)?.cents).toBe(-25_000);
		expect(familyLoanMove(entry({ status: "planned" }), rows)).toBeUndefined();
	});

	it("ignores other movements, a tag on money in, a lookalike tag and a zero amount", () => {
		expect(familyLoanMove(entry({ note: "Venmo #cousins" }), rows)).toBeUndefined();
		expect(familyLoanMove(entry({ amountCents: 25_000 }), rows)).toBeUndefined();
		expect(familyLoanMove(entry({ amountCents: 0 }), rows)).toBeUndefined();
		const other: MovementRow = { match: "savings", moneyIn: "savings in" };
		expect(familyLoanMove(entry({ amountCents: 100, note: "savings" }), [other])).toBeUndefined();
	});
});

describe("familyLoanOwed (MR-137)", () => {
	const amounts = [
		{ from: d("2026-01-01"), cents: 1_500_000 },
		{ from: d("2026-12-01"), cents: 1_300_000 },
	];
	const move = (date: string, cents: number) => ({ date: d(date), cents });

	it("is the Settings amount in force when nothing moved", () => {
		expect(familyLoanOwed(amounts, [], d("2026-12-05"))).toBe(1_300_000);
		expect(familyLoanOwed(amounts, [], d("2026-06-01"))).toBe(1_500_000);
	});

	it("adds borrowed and takes off paid back, after the day the amount took effect", () => {
		const moves = [move("2026-12-02", -25_000), move("2026-12-04", 10_000)];
		expect(familyLoanOwed(amounts, moves, d("2026-12-05"))).toBe(1_285_000);
	});

	it("leaves out a move on the day the amount was typed, one before it and one after today", () => {
		const moves = [move("2026-12-01", -25_000), move("2026-11-20", -25_000), move("2026-12-06", -25_000)];
		expect(familyLoanOwed(amounts, moves, d("2026-12-05"))).toBe(1_300_000);
		expect(familyLoanOwed(amounts, [move("2026-12-06", -25_000)], d("2026-12-06"))).toBe(1_275_000);
	});

	it("counts a move on today", () => {
		expect(familyLoanOwed(amounts, [move("2026-12-05", -25_000)], d("2026-12-05"))).toBe(1_275_000);
	});

	it("starts again at a new Settings amount: only the moves after it count", () => {
		const moves = [move("2026-12-02", -25_000)];
		const reset = [...amounts, { from: d("2026-12-03"), cents: 1_000_000 }];
		expect(familyLoanOwed(reset, moves, d("2026-12-05"))).toBe(1_000_000);
	});

	it("can go below 0 when more is paid back than was owed", () => {
		expect(
			familyLoanOwed(
				[{ from: d("2026-12-01"), cents: 10_000 }],
				[move("2026-12-02", -25_000)],
				d("2026-12-05"),
			),
		).toBe(-15_000);
	});

	it("is none with no amount, one that starts later, or one turned off: moves alone make no balance", () => {
		const moves = [move("2026-12-02", -25_000)];
		expect(familyLoanOwed([], moves, d("2026-12-05"))).toBeUndefined();
		expect(familyLoanOwed([{ from: d("2026-12-20"), cents: 5 }], moves, d("2026-12-05"))).toBeUndefined();
		const off: DatedAmount[] = [...amounts, { from: d("2026-12-03"), cents: 0, off: true }];
		expect(familyLoanOwed(off, moves, d("2026-12-05"))).toBeUndefined();
	});
});

describe("familyLoanDebtOwed (MR-137)", () => {
	const loan = {
		status: "active",
		tracksFamilyLoan: true,
		balanceCents: 1_300_000,
		balanceAsOf: d("2026-12-01"),
	} as const;
	const move = (date: string, cents: number) => ({ date: d(date), cents });

	it("starts from the balance typed on the debt and applies the moves after its day, up to today", () => {
		const moves = [
			move("2026-12-01", -50_000),
			move("2026-12-02", -25_000),
			move("2026-12-04", 10_000),
			move("2026-12-09", -99_000),
		];
		expect(familyLoanDebtOwed(loan, moves, d("2026-12-05"))).toBe(1_285_000);
		expect(familyLoanDebtOwed(loan, [], d("2026-12-05"))).toBe(1_300_000);
	});

	it("goes below zero when more is paid back than was owed (the dashboard says so)", () => {
		expect(familyLoanDebtOwed(loan, [move("2026-12-02", -1_350_000)], d("2026-12-05"))).toBe(-50_000);
	});

	it("is none for no debt, a debt that isn't the family loan, a paid-off one, or one typed in after today", () => {
		expect(familyLoanDebtOwed(undefined, [], d("2026-12-05"))).toBeUndefined();
		expect(familyLoanDebtOwed({ ...loan, tracksFamilyLoan: false }, [], d("2026-12-05"))).toBeUndefined();
		const unmarked = { status: "active", balanceCents: 1_300_000, balanceAsOf: d("2026-12-01") } as const;
		expect(familyLoanDebtOwed(unmarked, [], d("2026-12-05"))).toBeUndefined();
		expect(familyLoanDebtOwed({ ...loan, status: "paid_off" }, [], d("2026-12-05"))).toBeUndefined();
		expect(
			familyLoanDebtOwed({ ...loan, balanceAsOf: d("2026-12-06") }, [], d("2026-12-05")),
		).toBeUndefined();
	});
});
