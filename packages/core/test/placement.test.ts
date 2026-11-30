import { describe, expect, it } from "vitest";
import {
	addDays,
	debitMonthDay,
	isPaycheck,
	parseIsoDate,
	placementDates,
	postingCoveredDays,
	purchaseDate,
	reconcileMatch,
	RECONCILE_TOLERANCE_DAYS,
	spreadPostings,
	type BankItem,
	type BankLineWords,
	type MatchContext,
	type RecordEntry,
} from "../src/index.ts";

const d = parseIsoDate;
const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on", "Recurring payment authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};
const paycheckWords = ["payroll", "direct dep"];

const item = (id: string, posted: string, description = "Coffee") => ({ id, posted: d(posted), description });
const days = (m: ReadonlyMap<string, string>) => [...m.values()];

describe("postingCoveredDays", () => {
	it("is the posting day plus the closed days right before it", () => {
		expect(postingCoveredDays(d("2026-12-07"))).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);
		expect(postingCoveredDays(d("2026-12-09"))).toEqual(["2026-12-09"]);
	});

	it("reaches back over a holiday next to a weekend", () => {
		// Martin Luther King Jr. Day is Monday Jan 18, 2027; New Year's Day is Friday Jan 1, 2027.
		expect(postingCoveredDays(d("2027-01-19"))).toEqual([
			"2027-01-16",
			"2027-01-17",
			"2027-01-18",
			"2027-01-19",
		]);
		expect(postingCoveredDays(d("2027-01-04"))).toEqual([
			"2027-01-01",
			"2027-01-02",
			"2027-01-03",
			"2027-01-04",
		]);
	});
});

describe("postingCoveredDays across holiday weekends", () => {
	it("never reaches further back than the match tolerance, 2026 to 2032", () => {
		let worst = 0;
		for (let day = d("2026-01-01"); day !== "2033-01-01"; day = addDays(day, 1)) {
			worst = Math.max(worst, postingCoveredDays(day).length - 1);
		}
		expect(worst).toBe(3);
		expect(worst).toBeLessThanOrEqual(RECONCILE_TOLERANCE_DAYS);
	});
});

describe("debitMonthDay and purchaseDate", () => {
	it("reads the month and day after a debit lead", () => {
		expect(debitMonthDay("Purchase authorized on 12/05 Hemlock & Co Gloomsville NJ", words)).toEqual({
			month: 12,
			day: 5,
		});
		expect(debitMonthDay("Recurring payment authorized on 1/9 Crypt Insurance", words)).toEqual({
			month: 1,
			day: 9,
		});
		expect(debitMonthDay("Refund Purchase authorized on 12/05 Hemlock", words)).toBeUndefined();
		expect(debitMonthDay("Purchase authorized on Hemlock", words)).toBeUndefined();
		expect(debitMonthDay("Purchase authorized on 123/05 Hemlock", words)).toBeUndefined();
		expect(debitMonthDay("Purchase authorized on 12/05/26 Hemlock", words)).toBeUndefined();
		expect(
			debitMonthDay("12/05 Hemlock", { ...words, debitLeads: ["Purchase authorized on", " "] }),
		).toBeUndefined();
		expect(debitMonthDay("NIGHTSHADE HOLDINGS DIVIDEND", words)).toBeUndefined();
	});

	it("takes the posted year, or the year before when that would be after the posted day", () => {
		expect(purchaseDate("Purchase authorized on 12/05 Hemlock", d("2026-12-07"), words)).toBe("2026-12-05");
		expect(purchaseDate("Purchase authorized on 12/31 Hemlock", d("2027-01-04"), words)).toBe("2026-12-31");
		expect(purchaseDate("Purchase authorized on 01/04 Hemlock", d("2027-01-04"), words)).toBe("2027-01-04");
	});

	it("is undefined for a day that doesn't exist that year, or no debit lead", () => {
		expect(purchaseDate("Purchase authorized on 02/29 Hemlock", d("2028-03-01"), words)).toBe("2028-02-29");
		expect(purchaseDate("Purchase authorized on 02/29 Hemlock", d("2027-03-01"), words)).toBeUndefined();
		expect(purchaseDate("Purchase authorized on 02/29 Hemlock", d("2027-01-05"), words)).toBeUndefined();
		expect(purchaseDate("Purchase authorized on 02/29 Hemlock", d("2029-01-05"), words)).toBeUndefined();
		expect(purchaseDate("Purchase authorized on 13/01 Hemlock", d("2026-12-07"), words)).toBeUndefined();
		expect(purchaseDate("Purchase authorized on 00/01 Hemlock", d("2026-12-07"), words)).toBeUndefined();
		expect(purchaseDate("Purchase authorized on 11/31 Hemlock", d("2026-12-07"), words)).toBeUndefined();
		expect(purchaseDate("Purchase authorized on 12/00 Hemlock", d("2026-12-07"), words)).toBeUndefined();
		expect(purchaseDate("Coffee", d("2026-12-07"), words)).toBeUndefined();
	});
});

describe("spreadPostings", () => {
	it("spreads a Monday's postings by count over Sat / Sun / Mon in the bank's order, extras first", () => {
		const seven = ["a", "b", "c", "d", "e", "f", "g"].map((id) => item(id, "2026-12-07"));
		expect(days(spreadPostings(seven, new Set(), words))).toEqual([
			"2026-12-05",
			"2026-12-05",
			"2026-12-05",
			"2026-12-06",
			"2026-12-06",
			"2026-12-07",
			"2026-12-07",
		]);
		const two = spreadPostings([item("a", "2026-12-07"), item("b", "2026-12-07")], new Set(), words);
		expect(days(two)).toEqual(["2026-12-05", "2026-12-06"]);
	});

	it("leaves business-day postings and kept items on the posted day", () => {
		const r = spreadPostings(
			[item("a", "2026-12-07"), item("pay", "2026-12-07"), item("b", "2026-12-07"), item("w", "2026-12-09")],
			new Set(["pay"]),
			words,
		);
		expect(Object.fromEntries(r)).toEqual({
			a: "2026-12-05",
			pay: "2026-12-07",
			b: "2026-12-06",
			w: "2026-12-09",
		});
	});

	it("a card line bought in another envelope week goes on its purchase day", () => {
		// Tue Jan 19, 2027 covers Sat 16 – Tue 19; envelope weeks run Tue Jan 12 – Mon Jan 18, then from Tue 19.
		const r = spreadPostings(
			[
				item("sat", "2027-01-19", "Purchase authorized on 01/18 Hemlock"),
				item("sun", "2027-01-19"),
				item("mon", "2027-01-19"),
				item("tue", "2027-01-19", "Purchase authorized on 01/17 Hemlock"),
				item("wed", "2027-01-20", "Purchase authorized on 01/18 Hemlock"),
				item("same", "2027-01-21", "Purchase authorized on 01/19 Hemlock"),
				item("keep", "2027-01-20", "Purchase authorized on 01/18 Hemlock"),
			],
			new Set(["keep"]),
			words,
		);
		expect(Object.fromEntries(r)).toEqual({
			sat: "2027-01-16",
			sun: "2027-01-17",
			mon: "2027-01-18",
			tue: "2027-01-17",
			wed: "2027-01-18",
			same: "2027-01-21",
			keep: "2027-01-20",
		});
	});
});

describe("isPaycheck", () => {
	const bank = (cents: number, description: string): BankItem => ({
		id: "b",
		amountCents: cents,
		description,
		pending: false,
		posted: d("2026-12-04"),
	});

	it("is money in whose bank line or note has a paycheck word", () => {
		expect(isPaycheck(bank(200_000, "ACME PAYROLL 1204"), "", paycheckWords)).toBe(true);
		expect(isPaycheck(bank(200_000, "ACME DIRECT DEP 1204"), "", paycheckWords)).toBe(true);
		expect(isPaycheck(bank(200_000, "NIGHTSHADE HOLDINGS"), "Gomez payroll", paycheckWords)).toBe(true);
		expect(isPaycheck(bank(-200_000, "ACME PAYROLL"), "", paycheckWords)).toBe(false);
		expect(isPaycheck(bank(200_000, "GALLERY SALE"), "art", paycheckWords)).toBe(false);
		expect(isPaycheck(bank(200_000, "DIRECT DEPOSIT"), "", paycheckWords)).toBe(false);
		expect(isPaycheck(bank(200_000, "ACME PAYRO"), "", paycheckWords)).toBe(false);
		expect(isPaycheck(bank(0, "ACME PAYROLL"), "", paycheckWords)).toBe(false);
		expect(isPaycheck(bank(200_000, "DEP 1204"), "Gomez direct", paycheckWords)).toBe(false);
	});
});

describe("placementDates", () => {
	const ctx: MatchContext = { aliases: [], movements: [], words, accounts: [], mortgageWords: [] };
	const window = { from: d("2026-12-01"), to: d("2026-12-10"), today: d("2026-12-10") };
	const bank = (id: string, cents: number, description: string, posted?: string): BankItem => ({
		id,
		amountCents: cents,
		description,
		pending: posted === undefined,
		...(posted === undefined ? {} : { posted: d(posted) }),
	});
	const entry = (id: string, date: string, cents: number, note: string): RecordEntry => ({
		id,
		date: d(date),
		amountCents: cents,
		note,
	});

	it("spreads matched, amount-differs and missing posted items together; pending and unreported ones have no day", () => {
		const items = [
			bank("m", -500, "Coffee", "2026-12-07"),
			bank("diff", -900, "Purchase authorized on 12/06 Hemlock", "2026-12-07"),
			bank("miss", -700, "Tea", "2026-12-07"),
			bank("pend", -300, "Cake"),
			{ ...bank("pend-dated", -400, "Pie", "2026-12-07"), pending: true },
			bank("old", -600, "Scones", "2026-11-20"),
		];
		const r = reconcileMatch(
			items,
			[
				entry("e1", "2026-12-07", -500, "Coffee"),
				entry("e2", "2026-12-07", -800, "Hemlock"),
				entry("e-old", "2026-11-20", -600, "Scones"),
			],
			window,
			ctx,
		);
		expect(r.amountDiffers).toHaveLength(1);
		expect(r.matched.map((p) => p.bank.id)).toEqual(["m"]);
		expect(Object.fromEntries(placementDates(items, r, paycheckWords, words))).toEqual({
			m: "2026-12-05",
			diff: "2026-12-06",
			miss: "2026-12-07",
		});
	});

	it("keeps split parts and paychecks (by bank line or the matched note) on the posted day", () => {
		const items = [
			bank("s1", 200_000, "NIGHTSHADE DIVIDEND", "2026-12-07"),
			bank("s2", 100_000, "NIGHTSHADE DIVIDEND", "2026-12-07"),
			bank("pay", 150_000, "ACME PAYROLL", "2026-12-07"),
			bank("gal", 50_000, "GALLERY SALE", "2026-12-07"),
			bank("note", 40_000, "TRANSFER IN", "2026-12-07"),
			bank("x", -100, "Coffee", "2026-12-07"),
		];
		const r = reconcileMatch(
			items,
			[
				entry("e1", "2026-12-07", 300_000, "dividends"),
				entry("e2", "2026-12-07", 40_000, "Morticia payroll"),
			],
			window,
			ctx,
		);
		expect(Object.fromEntries(placementDates(items, r, paycheckWords, words))).toEqual({
			s1: "2026-12-07",
			s2: "2026-12-07",
			pay: "2026-12-07",
			gal: "2026-12-05",
			note: "2026-12-07",
			x: "2026-12-06",
		});
	});

	it("follows the bank's order, not the matcher's, and spreads amount-only matches", () => {
		const items = [
			bank("miss", -700, "Tea", "2026-12-07"),
			bank("m", -500, "Coffee", "2026-12-07"),
			bank("atm", -2_500, "ATM withdrawal", "2026-12-07"),
			bank("cake", -300, "Cake", "2026-12-07"),
		];
		const r = reconcileMatch(
			items,
			[entry("e1", "2026-12-07", -500, "Coffee"), entry("e2", "2026-12-07", -2_500, "cash")],
			window,
			ctx,
		);
		expect(r.matched.map((p) => p.how)).toEqual(["exact", "amount"]);
		expect(Object.fromEntries(placementDates(items, r, paycheckWords, words))).toEqual({
			miss: "2026-12-05",
			m: "2026-12-05",
			atm: "2026-12-06",
			cake: "2026-12-07",
		});
	});
});
