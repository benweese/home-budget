import { describe, expect, test } from "vitest";
import {
	builtInChristmasBuyers,
	christmasPage,
	christmasTaggedCents,
	parseIsoDate,
	tagTotalsView,
	type ChristmasData,
	type ChristmasGift,
	type ChristmasTaggedLine,
} from "../src/index.ts";

const day = parseIsoDate;
const TAGS = { santa: "santa", family: "xmas", fund: "fester-fund", secret_santa: "secretsanta" } as const;
const line = (amountCents: number, note: string, extra: Partial<ChristmasTaggedLine> = {}) => ({
	date: day("2026-12-01"),
	amountCents,
	status: "posted" as const,
	note,
	...extra,
});
const totals = (...lines: ChristmasTaggedLine[]) => christmasTaggedCents(lines, TAGS, 2026);
const zero = { santa: 0, family: 0, fund: 0, secret_santa: 0 };

describe("christmasTaggedCents", () => {
	test("a tagged charge counts for its buyer, a refund takes off, and a total is never below zero", () => {
		expect(totals(line(-5_000, "Toys #santa"), line(1_000, "Back #santa"))).toEqual({
			...zero,
			santa: 4_000,
		});
		expect(totals(line(1_000, "Back #santa"), line(-400, "Bow #santa"))).toEqual(zero);
	});

	test("only buyers with a tag are answered", () => {
		expect(christmasTaggedCents([line(-500, "#xmas")], { family: "xmas" }, 2026)).toEqual({ family: 500 });
		expect(christmasTaggedCents([line(-500, "#xmas")], {}, 2026)).toEqual({});
	});

	test("the calendar year's lines only, both ends included; Planned and $0.00 lines don't count", () => {
		const on = (date: string) => line(-100, "#santa", { date: day(date) });
		expect(totals(on("2025-12-31"), on("2026-01-01"), on("2026-12-31"), on("2027-01-01")).santa).toBe(200);
		expect(totals(line(-100, "#santa", { status: "planned" })).santa).toBe(0);
		for (const status of ["charged", "pending", "posted"] as const) {
			expect(totals(line(-100, "#santa", { status })).santa).toBe(100);
		}
		expect(totals(line(0, "#santa:5")).santa).toBe(0);
	});

	test("tags match as notes compare them, whole words only", () => {
		expect(totals(line(-100, "#Fester_Fund")).fund).toBe(100);
		expect(totals(line(-100, "#santas #santa2x")).santa).toBe(0);
	});

	test("an amount takes its part; a bare tag takes what the written amounts leave", () => {
		expect(totals(line(-10_000, "#santa:20"))).toEqual({ ...zero, santa: 2_000 });
		expect(totals(line(-10_000, "#santa:20 #xmas"))).toEqual({ ...zero, santa: 2_000, family: 8_000 });
		expect(totals(line(-10_000, "#festerfund:30 #xmas")).family).toBe(7_000);
		expect(totals(line(-10_000, "#groceries:30 #santa")).santa).toBe(7_000);
		expect(totals(line(-10_000, "#groceries #santa")).santa).toBe(10_000);
		// Amounts past the line leave a bare tag nothing, never less than nothing.
		expect(totals(line(-500, "#santa"), line(-100, "#groceries:90 #gifts:90 #santa")).santa).toBe(500);
	});

	test("one charge is never counted twice, and never more than the line", () => {
		expect(totals(line(-5_000, "#santa #xmas"))).toEqual({ ...zero, santa: 5_000 });
		expect(totals(line(-5_000, "#santa #santa")).santa).toBe(5_000);
		expect(totals(line(-5_000, "#santa:40 #xmas:40"))).toEqual({ ...zero, santa: 4_000, family: 1_000 });
		expect(totals(line(-5_000, "#santa:90")).santa).toBe(5_000);
		expect(totals(line(-5_000, "#santa:20 #santa")).santa).toBe(2_000);
		expect(totals(line(-5_000, "#santa:10 #santa:15")).santa).toBe(2_500);
		expect(totals(line(-5_000, "#santa:abc")).santa).toBe(0);
	});

	test("a person's note is read only when the line's own has no buyer's tag", () => {
		expect(totals(line(-800, "TOY SHOP", { userNote: "#santa" })).santa).toBe(800);
		expect(totals(line(-800, "TOY #xmas", { userNote: "#santa" }))).toEqual({ ...zero, family: 800 });
	});
});

describe("tag totals", () => {
	test("a buyer's tag is not counted as a word that isn't on the tag list", () => {
		const entries = [{ date: day("2026-12-01"), amountCents: -100, note: "#xmas #typo", hidden: false }];
		const range = { from: day("2026-12-01"), to: day("2026-12-03") };
		expect(tagTotalsView(entries, [], [], range, "").unlistedCount).toBe(2);
		expect(tagTotalsView(entries, [], [], range, "", ["XMas"]).unlistedCount).toBe(1);
	});
});

describe("the page", () => {
	const gift = (id: string, buyer: string | undefined, cents: number, bought: boolean): ChristmasGift => ({
		id,
		year: 2026,
		recipient: "Wednesday",
		item: id,
		links: [],
		plannedCents: cents,
		...(buyer === undefined ? {} : { buyer }),
		...(bought ? { purchasedOn: day("2026-12-01") } : {}),
		wrapped: false,
		sent: false,
		archived: false,
	});
	const data: ChristmasData = {
		today: day("2026-12-03"),
		year: 2026,
		years: [2026],
		gifts: [
			gift("a", "santa", 8_000, true),
			gift("b", "family", 4_000, true),
			gift("c", undefined, 700, true),
			gift("d", "fund", 2_500, false),
		],
		people: [],
		budgets: [{ buyer: "santa", cents: 8_500 }],
		funds: [],
		cards: [{ id: "c", name: "Lurch", delivery: "shipping", fromBuyer: "fund" }],
		plans: [],
		viewerRole: "admin",
		buyers: builtInChristmasBuyers().map((b) => (b.id === "fund" ? { ...b, name: "Uncle Fester" } : b)),
		tagged: { santa: 9_000, family: 1_000, fund: 3_000 },
	};

	test("spent is the larger of bought and tagged, so a gift and its charge count once", () => {
		const page = christmasPage(data);
		expect(page.categories.map((c) => [c.buyer, c.boughtCents, c.taggedCents, c.spentCents])).toEqual([
			["santa", 8_000, 9_000, 9_000],
			["family", 4_000, 1_000, 4_000],
			["fund", 0, 3_000, 3_000],
			["secret_santa", 0, undefined, 0],
		]);
		expect(page.categories[0]?.text).toBe("Over budget by $5.00 ($90.00 of $85.00)");
		expect(page.dashboard).toMatchObject({
			boughtCents: 12_700,
			taggedCents: 13_000,
			spentCents: 16_700,
			leftCents: -1_500,
		});
		expect(page.dashboard.spending.map((s) => s.cents)).toEqual([9_000, 4_000, 3_000, 0, 700]);
		expect(page.dashboard.columns.map((c) => c.cents)).toEqual([15_200, 16_700]);
	});

	test("the Fund buyer goes by its name everywhere the page says it", () => {
		const page = christmasPage(data);
		expect(page.fundBuyerLabel).toBe("Uncle Fester");
		expect(page.categories[2]?.label).toBe("Uncle Fester");
		expect(page.dashboard.spending[2]?.label).toBe("Uncle Fester");
		expect(page.buyerOptions.map((o) => o.label)).toEqual([
			"Santa",
			"Family",
			"Uncle Fester",
			"Secret Santa",
		]);
		expect(page.groups.flatMap((g) => g.gifts).find((g) => g.id === "d")?.buyerLabel).toBe("Uncle Fester");
		expect(page.cards.rows[0]?.fromLabel).toBe("Uncle Fester");
	});

	test("with no tags nothing is added", () => {
		const untagged = { ...data };
		delete untagged.tagged;
		const view = christmasPage(untagged);
		expect(view.dashboard.taggedCents).toBeUndefined();
		expect(view.dashboard.spentCents).toBe(view.dashboard.boughtCents);
	});
});
