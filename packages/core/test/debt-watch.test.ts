import { describe, expect, it } from "vitest";
import {
	debtAlerts,
	debtsPage,
	debtWatchRow,
	parseIsoDate,
	type Debt,
	type DebtBankLine,
	type DebtBankWatch,
} from "../src/index.ts";
import { debtsSnapshotSchema } from "../src/wire.ts";

const d = parseIsoDate;
const today = d("2027-02-22");

const card: Debt = {
	id: "card-a",
	name: "Card A",
	kind: "revolving",
	balanceCents: 100_000,
	balanceAsOf: today,
	aprBp: 900,
	minimumCents: 8_000,
	deferredInterestCents: 0,
	status: "active",
	planId: "plan-1",
	agencyDay: 15,
};

const line = (day: string, amountCents: number, description: string): DebtBankLine => ({
	id: `${day}-${description}`,
	day: d(day),
	amountCents,
	description,
});

const watch = (lines: DebtBankLine[] = [], over: Partial<DebtBankWatch> = {}): DebtBankWatch => ({
	since: d("2027-02-01"),
	through: today,
	lines,
	...over,
});

const bought = line("2027-02-18", -1_200, "STREAMING CLUB");
const charged = line("2027-02-03", -2_000, "INTEREST CHARGE");

describe("debtWatchRow", () => {
	it("warns about no pay day before the payment checks started again", () => {
		const restarted = watch([], { paymentsSince: today });
		expect(debtWatchRow(card, restarted, today, undefined).paymentState).toBe("unknown");
		expect(debtAlerts([card], { [card.id]: restarted }, today).missedPayments).toEqual([]);
	});

	it("totals fees on a card that has charged no interest", () => {
		const late = watch([line("2027-02-03", -3_500, "LATE FEE")]);
		expect(debtWatchRow(card, late, today, undefined).chargesText).toContain("$35.00 this year");
	});

	it("says nothing about a debt with no bank account or estimate", () => {
		expect(debtWatchRow(card, undefined, today, undefined)).toEqual({
			paymentText: "",
			missedText: "",
			chargesText: "",
			newCharges: [],
			progressText: "",
		});
	});

	it("checks the payment, totals the charges and lists what was bought", () => {
		expect(debtWatchRow(card, watch([bought, charged]), today, undefined)).toMatchObject({
			paymentState: "missing",
			paymentText: "$80.00 due Mon, Feb 15 has not shown up.",
			missedText: "",
			chargesText: "Interest: $20.00 this month, $20.00 this year. Fees: $0.00 this month, $0.00 this year.",
			newCharges: ["$12.00 charged Thu, Feb 18: STREAMING CLUB"],
		});
		expect(debtWatchRow(card, watch(), today, undefined).chargesText).toBe(
			"No interest or fees seen this year.",
		);
		expect(debtWatchRow(card, watch([line("2027-02-18", -500, "")]), today, undefined).newCharges).toEqual([
			"$5.00 charged Thu, Feb 18",
		]);
	});

	it("names earlier missed pay days beside the current one", () => {
		const row = debtWatchRow(card, watch([], { since: d("2026-12-01") }), today, undefined);
		expect(row.missedText).toBe("No payment showed up for Fri, Jan 15 or Tue, Dec 15 either.");
	});

	it("only checks a payment for a debt in a plan, with a pay day, a monthly amount and something owed", () => {
		for (const over of [
			{ planId: undefined },
			{ agencyDay: undefined },
			{ minimumCents: 0 },
			{ balanceCents: 0 },
			{ status: "paid_off" as const },
		]) {
			expect(debtWatchRow({ ...card, ...over }, watch(), today, undefined).paymentText).toBe("");
		}
	});

	it("expects no more than what is left", () => {
		const row = debtWatchRow(
			{ ...card, balanceCents: 3_000 },
			watch([line("2027-02-15", 3_000, "PAYMENT")]),
			today,
			undefined,
		);
		expect(row.paymentState).toBe("paid");
	});

	it("counts a purchase as new on a card in a plan, even one marked paid off, and on no other", () => {
		const paid = { ...card, status: "paid_off" as const, balanceCents: 0 };
		expect(debtWatchRow(paid, watch([bought]), today, undefined).newCharges).toHaveLength(1);
		expect(
			debtWatchRow({ ...card, planId: undefined }, watch([bought]), today, undefined).newCharges,
		).toEqual([]);
	});

	it("compares the plan's date with the agency's estimate only for an active plan debt that lists one", () => {
		const listed = { ...card, agencyPayoffDate: d("2028-06-01") };
		expect(debtWatchRow(listed, undefined, today, d("2028-03-22"))).toMatchObject({ progressState: "ahead" });
		expect(debtWatchRow(listed, undefined, today, undefined)).toMatchObject({ progressState: "never" });
		expect(debtWatchRow(card, undefined, today, d("2028-03-22")).progressText).toBe("");
		expect(debtWatchRow({ ...listed, planId: undefined }, undefined, today, undefined).progressText).toBe("");
		expect(debtWatchRow({ ...listed, status: "paid_off" }, undefined, today, undefined).progressText).toBe(
			"",
		);
	});
});

describe("debtAlerts", () => {
	it("asks for no more than what is left", () => {
		const nearly = { ...card, balanceCents: 3_000 };
		expect(debtAlerts([nearly], { [card.id]: watch() }, today).missedPayments).toEqual([
			{ debtId: "card-a", debtName: "Card A", dueDate: "2027-02-15", monthlyCents: 3_000 },
		]);
	});

	it("lists each missed payment and each new charge", () => {
		const alerts = debtAlerts([card], { "card-a": watch([bought]) }, today);
		expect(alerts.missedPayments).toEqual([
			{ debtId: "card-a", debtName: "Card A", dueDate: "2027-02-15", monthlyCents: 8_000 },
		]);
		expect(alerts.closedCardCharges).toEqual([
			{
				debtId: "card-a",
				debtName: "Card A",
				lineId: bought.id,
				day: "2027-02-18",
				amountCents: -1_200,
				description: "STREAMING CLUB",
			},
		]);
		expect(debtAlerts([card], {}, today)).toEqual({ missedPayments: [], closedCardCharges: [] });
	});
});

describe("the Debts page", () => {
	const snapshot = {
		today,
		debts: [{ ...card, agencyPayoffDate: d("2030-01-01") }],
		extraCents: 0,
		paychecksLeft: {},
		plan: { id: "plan-1", name: "Example plan", status: "active" as const, billLinked: false },
		bank: { "card-a": watch([bought]) },
	};

	it("puts the watch on the debt's row, with the plan's own payoff date", () => {
		const [row] = debtsPage(snapshot, "member").active;
		expect(row?.watch.paymentState).toBe("missing");
		expect(row?.watch.progressState).toBe("ahead");
	});

	it("carries the bank's lines over the wire", () => {
		expect(debtsSnapshotSchema.safeParse(snapshot).success).toBe(true);
	});
});
