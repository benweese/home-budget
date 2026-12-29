import { describe, expect, it } from "vitest";
import {
	cardLineKind,
	cardTotals,
	closedCardCharges,
	dueDateIn,
	parseIsoDate,
	payoffProgress,
	paymentCheck,
	type DebtBankLine,
	type PaymentCheckInput,
} from "../src/index.ts";

const d = parseIsoDate;

const line = (day: string, amountCents: number, description = "PAYMENT RECEIVED"): DebtBankLine => ({
	id: `${day}-${String(amountCents)}-${description}`,
	day: d(day),
	amountCents,
	description,
});

/** A card paid $80.00 on the 15th, watched since Jan 1, with the bank's data current today. */
const check = (today: string, over: Partial<PaymentCheckInput> = {}) =>
	paymentCheck({
		payDay: 15,
		monthlyCents: 8_000,
		lines: [],
		watchedSince: d("2027-01-01"),
		through: d(today),
		today: d(today),
		...over,
	});

describe("dueDateIn", () => {
	it("is the pay day of that month, or its last day when it is shorter", () => {
		expect(dueDateIn(2027, 1, 15)).toBe("2027-01-15");
		expect(dueDateIn(2027, 2, 31)).toBe("2027-02-28");
		expect(dueDateIn(2028, 2, 30)).toBe("2028-02-29");
		expect(dueDateIn(2027, 4, 31)).toBe("2027-04-30");
		expect(dueDateIn(2027, 12, 31)).toBe("2027-12-31");
	});
});

describe("paymentCheck (MR-620)", () => {
	it("waits, without a warning, for 5 days after the pay day", () => {
		const since = { watchedSince: d("2027-02-01") };
		expect(check("2027-02-15", since)).toMatchObject({ state: "due", dueDate: "2027-02-15", missed: [] });
		expect(check("2027-02-16", since)).toMatchObject({ state: "due", dueDate: "2027-02-15", missed: [] });
		expect(check("2027-02-20", since)).toMatchObject({ state: "due", missed: [] });
	});

	it("says missing once the pay day is more than 5 days past", () => {
		expect(check("2027-02-21", { watchedSince: d("2027-02-01") })).toMatchObject({
			state: "missing",
			dueDate: "2027-02-15",
			missed: ["2027-02-15"],
		});
	});

	it("is upcoming before the pay day", () => {
		expect(check("2027-02-10", { watchedSince: d("2027-02-01") })).toMatchObject({
			state: "upcoming",
			dueDate: "2027-02-15",
			missed: [],
		});
	});

	it("ticks a payment that lands, early or late", () => {
		for (const day of ["2027-02-05", "2027-02-15", "2027-02-27", "2027-03-04"]) {
			expect(check("2027-03-04", { lines: [line(day, 8_000)] })).toMatchObject({
				state: "paid",
				dueDate: "2027-02-15",
				paidOn: day,
				paidCents: 8_000,
				missed: ["2027-01-15"],
			});
		}
	});

	it("counts a payment 10 days early for the next pay day, and 11 days early for the one before", () => {
		const since = { watchedSince: d("2027-02-01") };
		expect(check("2027-03-05", { ...since, lines: [line("2027-03-05", 8_000)] })).toMatchObject({
			state: "paid",
			dueDate: "2027-03-15",
			missed: ["2027-02-15"],
		});
		expect(check("2027-03-05", { ...since, lines: [line("2027-03-04", 8_000)] })).toMatchObject({
			dueDate: "2027-03-15",
			state: "upcoming",
			missed: [],
		});
	});

	it("allows $1.00 short, adds up two parts, and takes more than the amount", () => {
		const at = (lines: DebtBankLine[]) => check("2027-02-21", { watchedSince: d("2027-02-01"), lines }).state;
		expect(at([line("2027-02-15", 7_900)])).toBe("paid");
		expect(at([line("2027-02-15", 7_899)])).toBe("missing");
		expect(at([line("2027-02-14", 4_000), line("2027-02-16", 4_000)])).toBe("paid");
		expect(at([line("2027-02-15", 20_000)])).toBe("paid");
	});

	it("dates a payment in parts by the day it was enough, whatever order the lines come in", () => {
		const lines = [line("2027-02-16", 4_000), line("2027-02-14", 4_000)];
		expect(check("2027-02-21", { lines })).toMatchObject({ state: "paid", paidOn: "2027-02-16" });
	});

	it("never reads a charge as a payment", () => {
		expect(
			check("2027-02-21", { watchedSince: d("2027-02-01"), lines: [line("2027-02-15", -8_000, "STORE")] })
				.state,
		).toBe("missing");
	});

	it("never counts interest or a fee given back as a payment", () => {
		expect(
			check("2027-02-21", {
				watchedSince: d("2027-02-01"),
				lines: [line("2027-02-15", 8_000, "LATE FEE REVERSAL")],
			}).state,
		).toBe("missing");
	});

	it("does not warn about a pay day from before the card was watched", () => {
		expect(check("2027-02-21", { watchedSince: d("2027-02-16") })).toMatchObject({ missed: [] });
		expect(check("2027-02-21", { watchedSince: d("2027-02-16") }).state).toBe("unknown");
		expect(check("2027-02-21", { watchedSince: d("2027-02-15") }).state).toBe("missing");
	});

	it("does not warn when the bank's data stops before the 5 days are up", () => {
		expect(check("2027-02-25", { through: d("2027-02-20") })).toMatchObject({
			state: "unknown",
			missed: ["2027-01-15"],
		});
		expect(check("2027-02-25", { through: d("2027-02-21") }).state).toBe("missing");
	});

	it("keeps an earlier missed month beside the current one, up to 3 of them", () => {
		expect(check("2027-03-10", { lines: [] }).missed).toEqual(["2027-02-15", "2027-01-15"]);
		expect(check("2027-09-01", { lines: [] }).missed).toEqual(["2027-08-15", "2027-07-15", "2027-06-15"]);
	});

	it("says it in words", () => {
		expect(check("2027-02-10", { watchedSince: d("2027-02-01") }).text).toBe(
			"Next payment of $80.00 is due Mon, Feb 15.",
		);
		expect(check("2027-02-16").text).toBe("$80.00 was due Mon, Feb 15. Waiting for the bank to show it.");
		expect(check("2027-02-21", { watchedSince: d("2027-02-01") }).text).toBe(
			"$80.00 due Mon, Feb 15 has not shown up.",
		);
		expect(check("2027-02-21", { lines: [line("2027-02-16", 8_000)] }).text).toBe(
			"Paid: $80.00 landed Tue, Feb 16.",
		);
		expect(check("2027-02-25", { through: d("2027-02-20") }).text).toBe(
			"Can't check the Mon, Feb 15 payment yet: the bank's data for this card stops at Sat, Feb 20.",
		);
		expect(check("2027-02-21", { watchedSince: d("2027-02-16") }).text).toBe(
			"Payments are checked from the next pay day on.",
		);
	});
});

describe("cardLineKind (MR-621)", () => {
	it("reads interest, fees, charges and payments from the bank's words and sign", () => {
		expect(cardLineKind(line("2027-01-03", -2_000, "INTEREST CHARGE ON PURCHASES"))).toBe("interest");
		expect(cardLineKind(line("2027-01-03", -2_000, "Finance Charge"))).toBe("interest");
		expect(cardLineKind(line("2027-01-03", -3_500, "LATE FEE"))).toBe("fee");
		expect(cardLineKind(line("2027-01-03", -9_500, "ANNUAL FEES"))).toBe("fee");
		expect(cardLineKind(line("2027-01-03", -3_500, "Late Charge"))).toBe("fee");
		expect(cardLineKind(line("2027-01-03", -3_500, "OVER-LIMIT PENALTY"))).toBe("fee");
		expect(cardLineKind(line("2027-01-03", -3_500, "OVERLIMIT"))).toBe("fee");
		expect(cardLineKind(line("2027-01-03", -450, "COFFEE HOUSE"))).toBe("charge");
		expect(cardLineKind(line("2027-01-03", -450, "FEEDSTORE INTERESTING GOODS"))).toBe("charge");
		expect(cardLineKind(line("2027-01-03", 8_000, "PAYMENT THANK YOU"))).toBe("payment");
		expect(cardLineKind(line("2027-01-03", 3_500, "LATE FEE REVERSAL"))).toBe("fee");
		expect(cardLineKind(line("2027-01-03", 100, "INTEREST ADJUSTMENT"))).toBe("interest");
	});
});

describe("cardTotals (MR-621)", () => {
	const lines = [
		line("2026-12-30", -1_000, "INTEREST CHARGE"),
		line("2027-01-31", -2_000, "INTEREST CHARGE"),
		line("2027-02-01", -1_500, "INTEREST CHARGE"),
		line("2027-02-02", -3_500, "LATE FEE"),
		line("2027-02-05", 3_500, "LATE FEE REVERSAL"),
		line("2027-02-06", -900, "BOOKSHOP"),
		line("2027-02-07", 8_000, "PAYMENT"),
		line("2027-02-28", -700, "ANNUAL FEE"),
	];

	it("adds up interest and fees for this month and this year", () => {
		expect(cardTotals(lines, d("2027-02-10"))).toEqual({
			month: { interestCents: 1_500, feeCents: 700 },
			year: { interestCents: 3_500, feeCents: 700 },
		});
	});

	it("is all zero with no lines", () => {
		const none = { interestCents: 0, feeCents: 0 };
		expect(cardTotals([], d("2027-02-10"))).toEqual({ month: none, year: none });
	});
});

describe("closedCardCharges (MR-622)", () => {
	const lines = [
		line("2027-01-04", -900, "OLD SHOP"),
		line("2027-02-01", -1_200, "STREAMING CLUB"),
		line("2027-02-03", -3_500, "LATE FEE"),
		line("2027-02-03", -2_000, "INTEREST CHARGE"),
		line("2027-02-04", 8_000, "PAYMENT"),
		line("2027-02-09", -400, "BOOKSHOP"),
	];

	it("lists new purchases, newest first, never interest, fees or payments", () => {
		expect(closedCardCharges(lines, { since: d("2027-02-01"), today: d("2027-02-10") })).toEqual([
			{ id: lines[5]?.id, day: "2027-02-09", amountCents: -400, description: "BOOKSHOP" },
			{ id: lines[1]?.id, day: "2027-02-01", amountCents: -1_200, description: "STREAMING CLUB" },
		]);
	});

	it("lists a charge dated today, and never a $0.00 line", () => {
		const today = [line("2027-02-10", -100, "KIOSK"), line("2027-02-09", 0, "CARD CHECK")];
		expect(
			closedCardCharges(today, { since: d("2027-02-01"), today: d("2027-02-10") }).map((c) => c.day),
		).toEqual(["2027-02-10"]);
	});

	it("only goes back 30 days", () => {
		expect(
			closedCardCharges(lines, { since: d("2027-01-01"), today: d("2027-02-03") }).map((c) => c.day),
		).toEqual(["2027-02-01", "2027-01-04"]);
		expect(
			closedCardCharges(lines, { since: d("2027-01-01"), today: d("2027-02-04") }).map((c) => c.day),
		).toEqual(["2027-02-01"]);
	});
});

describe("payoffProgress (MR-623)", () => {
	const estimated = d("2029-06-10");
	const at = (projected: string | undefined, balanceCents = 100_000) =>
		payoffProgress({
			balanceCents,
			estimated,
			...(projected === undefined ? {} : { projected: d(projected) }),
		});

	it("is on track within a month either way", () => {
		for (const day of ["2029-05-28", "2029-06-30", "2029-07-01"]) {
			expect(at(day)).toMatchObject({ state: "on_track" });
		}
		expect(at("2029-06-01").text).toBe("On track for the estimate of Jun 2029.");
	});

	it("is ahead or behind by the months between the two", () => {
		expect(at("2029-04-30")).toEqual({
			state: "ahead",
			months: 2,
			text: "2 months ahead of the estimate: paid off around Apr 2029, not Jun 2029.",
		});
		expect(at("2030-08-01")).toEqual({
			state: "behind",
			months: 14,
			text: "14 months behind the estimate: paid off around Aug 2030, not Jun 2029.",
		});
	});

	it("says when it never pays off, and when it already has", () => {
		expect(at(undefined)).toEqual({
			state: "never",
			months: 0,
			text: "At this payment it isn't paid off, so it won't make the estimate of Jun 2029.",
		});
		expect(at(undefined, 0)).toEqual({ state: "paid", months: 0, text: "Paid off." });
	});
});

describe("late, returned and refunded money (MR-620)", () => {
	const since = { watchedSince: d("2027-01-01") };
	const paid = (day: string) => line(day, 8_000);

	it("lets a later month's extra payment cover an earlier miss", () => {
		const late = [paid("2027-01-15"), paid("2027-03-05")];
		expect(check("2027-03-22", { ...since, lines: late }).missed).toEqual(["2027-02-15"]);
		expect(check("2027-03-22", { ...since, lines: [...late, paid("2027-03-15")] }).missed).toEqual([]);
	});

	it("never lets an earlier month's extra cover a later miss", () => {
		const lines = [paid("2027-01-14"), paid("2027-01-15")];
		expect(check("2027-02-22", { ...since, lines }).missed).toEqual(["2027-02-15"]);
	});

	it("covers a miss only with a whole month's amount, to the dollar allowed", () => {
		const spare = (cents: number) =>
			check("2027-02-22", {
				watchedSince: d("2027-01-01"),
				lines: [line("2027-02-15", 8_000 + cents)],
			}).missed;
		expect(spare(7_899)).toEqual(["2027-01-15"]);
		expect(spare(7_900)).toEqual([]);
	});

	it("takes back a returned payment, even one returned in the next month's window", () => {
		const back = line("2027-02-08", -8_000, "RETURNED PAYMENT");
		const lines = [paid("2027-01-15"), back, paid("2027-02-15")];
		expect(check("2027-02-22", { ...since, lines })).toMatchObject({
			state: "paid",
			missed: ["2027-01-15"],
		});
	});

	it("leaves the payments alone when a returned one matches none of them", () => {
		const lines = [paid("2027-02-15"), line("2027-02-16", -500, "PAYMENT REVERSAL")];
		expect(check("2027-02-22", { watchedSince: d("2027-02-01"), lines })).toMatchObject({ state: "paid" });
	});

	it("doesn't count a refund as the payment", () => {
		const lines = [line("2027-02-14", 8_000, "STORE REFUND")];
		expect(check("2027-02-22", { watchedSince: d("2027-02-01"), lines })).toMatchObject({ state: "missing" });
	});

	it("names returned, refunded and loan interest payments for what they are", () => {
		const kind = (cents: number, description: string) => cardLineKind(line("2027-01-03", cents, description));
		expect(kind(-8_000, "PAYMENT RETURNED NSF")).toBe("returned");
		expect(kind(-3_500, "RETURNED PAYMENT FEE")).toBe("fee");
		expect(kind(-1_000, "RETURN SHIPPING CO")).toBe("charge");
		expect(kind(8_000, "MERCHANT REFUND")).toBe("credit");
		expect(kind(3_500, "LATE PAYMENT FEE REVERSAL")).toBe("fee");
		expect(kind(200, "INTEREST CHARGE REVERSAL")).toBe("interest");
		expect(kind(1_200, "INTEREST PAYMENT")).toBe("payment");
	});
});

describe("which payment and which miss (MR-620)", () => {
	const since = { watchedSince: d("2027-01-01") };
	const paid = (day: string, cents = 8_000) => line(day, cents);

	it("takes a returned payment from the latest one, not the first", () => {
		const lines = [paid("2027-01-15"), paid("2027-02-15"), line("2027-02-17", -8_000, "RETURNED PAYMENT")];
		expect(check("2027-02-22", { ...since, lines }).missed).toEqual(["2027-02-15"]);
	});

	it("covers only as many misses as the extra money reaches", () => {
		const lines = [paid("2027-03-15", 16_000)];
		expect(check("2027-03-22", { ...since, lines }).missed).toEqual(["2027-01-15"]);
	});
});
