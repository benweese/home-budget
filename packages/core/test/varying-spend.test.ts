import { describe, expect, it } from "vitest";
import {
	EXPECTED_TAG,
	VARY_MIN_SAMPLES,
	VARY_SAMPLE,
	expectedToVaryView,
	medianCents,
	monthLabel,
	parseIsoDate,
	usualDifferenceWords,
	varyExpectation,
	varyPriorCents,
	varyWindowStart,
	varyingSpend,
	varyingTableView,
	type VaryEntry,
} from "../src/index.ts";

const d = parseIsoDate;
const NOW = new Date("2026-12-10T15:00:00Z");
const grocer = { id: "alias-1", merchant: "Corner Grocer", varies: true };
const entry = (id: string, date: string, cents: number, over: Partial<VaryEntry> = {}): VaryEntry => ({
	id,
	date: d(date),
	amountCents: -cents,
	status: "posted",
	merchant: "Corner Grocer",
	...over,
});

describe("medianCents", () => {
	it("takes the middle of an odd count, in any order", () => {
		expect(medianCents([300, 100, 200])).toBe(200);
	});
	it("takes the two middle numbers of an even count and rounds half a cent up", () => {
		expect(medianCents([100, 200, 300, 400])).toBe(250);
		expect(medianCents([101, 200])).toBe(151);
	});
	it("is 0 for none", () => {
		expect(medianCents([])).toBe(0);
	});
	it("does not reorder what it is given", () => {
		const given = [3, 1, 2];
		medianCents(given);
		expect(given).toEqual([3, 1, 2]);
	});
});

describe("months", () => {
	it("labels a month", () => {
		expect(monthLabel("2026-01")).toBe("Jan 2026");
		expect(monthLabel("2026-12")).toBe("Dec 2026");
	});
	it("opens the window on the first day of the month five months back", () => {
		expect(varyWindowStart(d("2026-12-10"))).toBe("2026-07-01");
		expect(varyWindowStart(d("2026-03-31"))).toBe("2025-10-01");
		expect(varyWindowStart(d("2026-06-01"))).toBe("2026-01-01");
	});
});

describe("varyingSpend", () => {
	const entries: VaryEntry[] = [
		entry("a", "2026-12-08", 11_000),
		entry("b", "2026-12-01", 9_000),
		entry("c", "2026-11-24", 10_000),
		entry("d", "2026-11-10", 7_500),
		entry("e", "2026-10-30", 12_000),
	];

	it("leaves a posted entry of nothing out: it is not money out", () => {
		const [store] = varyingSpend([...entries, entry("z", "2026-12-09", 0)], [grocer], NOW);
		expect(store?.count).toBe(5);
		expect(store?.recent.map((r) => r.entryId)).not.toContain("z");
	});

	it("lists only tracked aliases", () => {
		const out = varyingSpend(entries, [grocer, { id: "alias-2", merchant: "Corner Grocer" }], NOW);
		expect(out.map((s) => s.aliasId)).toEqual(["alias-1"]);
	});

	it("reads the amounts newest first with days ago, typical, lowest, highest and last against typical", () => {
		const [store] = varyingSpend(entries, [grocer], NOW);
		expect(store?.count).toBe(5);
		expect(store?.recent.map((r) => [r.entryId, r.cents, r.daysAgo])).toEqual([
			["a", 11_000, 2],
			["b", 9_000, 9],
			["c", 10_000, 16],
			["d", 7_500, 30],
			["e", 12_000, 41],
		]);
		expect(store?.typicalCents).toBe(10_000);
		expect(store?.lowestCents).toBe(7_500);
		expect(store?.highestCents).toBe(12_000);
		expect(store?.lastVsTypicalCents).toBe(1_000);
	});

	it("totals money out by month for six months, oldest first, empty months 0", () => {
		const [store] = varyingSpend(entries, [grocer], NOW);
		expect(store?.months.map((m) => [m.month, m.label, m.totalCents, m.count])).toEqual([
			["2026-07", "Jul 2026", 0, 0],
			["2026-08", "Aug 2026", 0, 0],
			["2026-09", "Sep 2026", 0, 0],
			["2026-10", "Oct 2026", 12_000, 1],
			["2026-11", "Nov 2026", 17_500, 2],
			["2026-12", "Dec 2026", 20_000, 2],
		]);
	});

	it("keeps only the latest 8 as recent but counts every one in the months", () => {
		const many = Array.from({ length: 10 }, (_, i) =>
			entry(`m${String(i)}`, `2026-1${String(i % 3)}-0${String(1 + (i % 9))}`, 1_000 + i),
		);
		const [store] = varyingSpend(many, [grocer], NOW);
		expect(store?.recent).toHaveLength(VARY_SAMPLE);
		expect(store?.count).toBe(10);
	});

	it("says nothing about usual with fewer than three amounts", () => {
		const [store] = varyingSpend(entries.slice(0, VARY_MIN_SAMPLES - 1), [grocer], NOW);
		expect(store?.typicalCents).toBeNull();
		expect(store?.lastVsTypicalCents).toBeNull();
		expect(store?.lowestCents).toBe(9_000);
		expect(store?.highestCents).toBe(11_000);
		const [three] = varyingSpend(entries.slice(0, VARY_MIN_SAMPLES), [grocer], NOW);
		expect(three?.typicalCents).toBe(10_000);
	});

	it("gives empty numbers for a store with no entries", () => {
		const [store] = varyingSpend([], [grocer], NOW);
		expect(store).toMatchObject({
			count: 0,
			recent: [],
			typicalCents: null,
			lowestCents: null,
			highestCents: null,
			lastVsTypicalCents: null,
		});
		expect(store?.months).toHaveLength(6);
	});

	it("counts only posted money out of this store, up to today, inside six months", () => {
		const noise: VaryEntry[] = [
			entry("planned", "2026-12-05", 5_000, { status: "planned" }),
			entry("pending", "2026-12-05", 5_000, { status: "pending" }),
			entry("refund", "2026-12-05", 5_000, { amountCents: 5_000 }),
			entry("future", "2026-12-11", 5_000),
			entry("old", "2026-06-30", 5_000),
			entry("other", "2026-12-05", 5_000, { merchant: "Fuel Stop" }),
			entry("none", "2026-12-05", 5_000, { merchant: null }),
			{ id: "unset", date: d("2026-12-05"), amountCents: -5_000, status: "posted" },
			entry("edge-in", "2026-07-01", 6_000),
			entry("today", "2026-12-10", 4_000),
		];
		const [store] = varyingSpend(noise, [grocer], NOW);
		expect(store?.recent.map((r) => r.entryId)).toEqual(["today", "edge-in"]);
		expect(store?.count).toBe(2);
	});

	it("matches the merchant ignoring case, spaces and punctuation", () => {
		const [store] = varyingSpend(
			[entry("x", "2026-12-01", 3_000, { merchant: "CORNER  grocer." })],
			[grocer],
			NOW,
		);
		expect(store?.count).toBe(1);
	});

	it("never tracks a blank merchant", () => {
		const [store] = varyingSpend(
			[entry("x", "2026-12-01", 3_000, { merchant: "" })],
			[{ id: "z", merchant: "", varies: true }],
			NOW,
		);
		expect(store?.count).toBe(0);
	});

	it("breaks a tie on the same day by id, newest id first", () => {
		const [store] = varyingSpend(
			[entry("a", "2026-12-01", 100), entry("b", "2026-12-01", 200)],
			[grocer],
			NOW,
		);
		expect(store?.recent.map((r) => r.entryId)).toEqual(["b", "a"]);
	});

	it("ends the history on the household's day, not the UTC day", () => {
		const late = new Date("2026-12-11T03:00:00Z");
		const e = [entry("x", "2026-12-10", 100)];
		expect(varyingSpend(e, [grocer], late, "America/New_York")[0]?.recent).toHaveLength(1);
		expect(varyingSpend(e, [grocer], late, "UTC")[0]?.recent).toHaveLength(1);
		expect(varyingSpend([entry("y", "2026-12-11", 100)], [grocer], late, "America/New_York")[0]?.count).toBe(
			0,
		);
		expect(varyingSpend([entry("y", "2026-12-11", 100)], [grocer], late, "UTC")[0]?.count).toBe(1);
	});

	it("rolls the months across a year end", () => {
		const jan = new Date("2027-01-15T12:00:00Z");
		const [store] = varyingSpend([entry("x", "2026-12-20", 100)], [grocer], jan);
		expect(store?.months.map((m) => m.month)).toEqual([
			"2026-08",
			"2026-09",
			"2026-10",
			"2026-11",
			"2026-12",
			"2027-01",
		]);
	});
});

describe("varyPriorCents", () => {
	const all = [
		entry("self", "2026-12-08", 14_000),
		entry("a", "2026-12-01", 9_000),
		entry("b", "2026-11-24", 10_000),
		entry("later", "2026-12-09", 1_000),
		entry("older", "2026-05-01", 1_000),
		entry("other", "2026-12-02", 1_000, { merchant: "Fuel Stop" }),
	];
	it("lists the store's earlier amounts newest first, leaving out the line itself, later days and anything outside six months", () => {
		expect(varyPriorCents(all, "Corner Grocer", { id: "self", date: d("2026-12-08") })).toEqual([
			9_000, 10_000,
		]);
	});
	it("counts the line's own day", () => {
		const same = [...all, entry("same-day", "2026-12-08", 2_000)];
		expect(varyPriorCents(same, "Corner Grocer", { id: "self", date: d("2026-12-08") })).toEqual([
			2_000, 9_000, 10_000,
		]);
	});
	it("stops at 8", () => {
		const nine = Array.from({ length: 9 }, (_, i) =>
			entry(`n${String(i)}`, `2026-11-${String(10 + i)}`, 100 + i),
		);
		expect(varyPriorCents(nine, "Corner Grocer", { id: "self", date: d("2026-12-08") })).toHaveLength(8);
	});
});

describe("varyExpectation", () => {
	const prior = [9_000, 11_000, 10_000]; // typical 10,000, highest 11,000
	it("makes no judgement with fewer than three amounts", () => {
		expect(varyExpectation(-10_000, [9_000, 11_000])).toEqual({ kind: "unknown" });
		expect(varyExpectation(-10_000, [])).toEqual({ kind: "unknown" });
	});
	it("makes no judgement for money in", () => {
		expect(varyExpectation(10_000, prior)).toEqual({ kind: "unknown" });
		expect(varyExpectation(0, prior)).toEqual({ kind: "unknown" });
	});
	it("expects an amount inside the range, and says how far from typical", () => {
		expect(varyExpectation(-12_400, prior)).toEqual({
			kind: "expected",
			amountCents: 12_400,
			typicalCents: 10_000,
			lowestCents: 9_000,
			highestCents: 11_000,
			samples: 3,
			differenceCents: 2_400,
		});
	});
	it("expects a lower amount, however small", () => {
		const r = varyExpectation(-100, prior);
		expect(r).toMatchObject({ kind: "expected", differenceCents: -9_900 });
	});
	it("expects exactly 50 per cent above the highest but not a cent more", () => {
		expect(varyExpectation(-16_500, prior).kind).toBe("expected");
		expect(varyExpectation(-16_501, prior).kind).toBe("far");
	});
	it("uses only the latest 8", () => {
		const nine = [10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 90_000];
		expect(varyExpectation(-16_000, nine)).toMatchObject({ kind: "far", samples: 8, highestCents: 10_000 });
	});
});

describe("words", () => {
	it("words the difference from usual", () => {
		expect(usualDifferenceWords(1_240)).toBe("$12.40 more than usual.");
		expect(usualDifferenceWords(-500)).toBe("$5.00 less than usual.");
		expect(usualDifferenceWords(0)).toBe("Right at the usual amount.");
	});
	it("words an expected reading and nothing else", () => {
		const reading = varyExpectation(-12_400, [9_000, 11_000, 10_000]);
		expect(expectedToVaryView(reading, "Corner Grocer")).toEqual({
			tagText: EXPECTED_TAG,
			usualText:
				"Usual at Corner Grocer: $100.00, the middle of the last 3 amounts (from $90.00 to $110.00).",
			differenceText: "$24.00 more than usual.",
			typicalCents: 10_000,
			differenceCents: 2_400,
		});
		expect(expectedToVaryView(varyExpectation(-99_900, [9_000, 11_000, 10_000]), "x")).toBeUndefined();
		expect(expectedToVaryView({ kind: "unknown" }, "x")).toBeUndefined();
	});
	it("words one store's table", () => {
		const [store] = varyingSpend(
			[
				entry("a", "2026-12-08", 11_000),
				entry("b", "2026-12-01", 9_000),
				entry("c", "2026-11-24", 10_000),
				entry("t", "2026-12-10", 10_000),
			],
			[grocer],
			NOW,
		);
		const view = varyingTableView(store ?? fail());
		expect(view.heading).toBe("How the amount varies at Corner Grocer");
		expect(view.summary).toEqual([
			"Usual: $100.00, the middle of the last 4 amounts.",
			"Lowest $90.00, highest $110.00.",
			"The latest was right at the usual amount.",
		]);
		const more = varyingTableView(
			varyingSpend(
				[entry("a", "2026-12-08", 12_400), entry("b", "2026-12-01", 9_000), entry("c", "2026-11-24", 10_000)],
				[grocer],
				NOW,
			)[0] ?? fail(),
		);
		expect(more.summary.at(-1)).toBe("The latest was $24.00 more than usual.");
		expect(view.amounts[0]).toEqual({
			entryId: "t",
			dayText: "Thu, Dec 10",
			agoText: "today",
			amountText: "$100.00",
			moneyCents: -10_000,
		});
		expect(view.amounts[1]?.agoText).toBe("2 days ago");
		// Each row carries its entry's id, so a drawn row's key is never the day and the amount (two the same day for the same sum).
		expect(view.amounts.map((a) => a.entryId)).toEqual(["t", "a", "b", "c"]);
		expect(view.months.at(-1)).toEqual({
			label: "Dec 2026",
			totalText: "$300.00",
			countText: "3 amounts",
			moneyCents: -30_000,
		});
		expect(view.months.at(-2)?.countText).toBe("1 amount");
	});
	it("says so when there is nothing, or too little", () => {
		const none = varyingTableView(varyingSpend([], [grocer], NOW)[0] ?? fail());
		expect(none.summary).toEqual(["No posted amounts at Corner Grocer in the last 6 months."]);
		expect(none.hasAmounts).toBe(false);
		const two = varyingTableView(
			varyingSpend([entry("a", "2026-12-09", 500), entry("b", "2026-12-08", 700)], [grocer], NOW)[0] ??
				fail(),
		);
		expect(two.summary).toEqual([
			"2 posted amounts so far. It takes 3 to say what is usual.",
			"Lowest $5.00, highest $7.00.",
		]);
		const one = varyingTableView(varyingSpend([entry("a", "2026-12-09", 500)], [grocer], NOW)[0] ?? fail());
		expect(one.summary[0]).toBe("1 posted amount so far. It takes 3 to say what is usual.");
		expect(one.amounts[0]?.agoText).toBe("yesterday");
		expect(one.hasAmounts).toBe(true);
		expect(one.amountsCaption).toBe("The last 1 amount, newest first");
		expect(two.amountsCaption).toBe("The last 2 amounts, newest first");
	});
});

function fail(): never {
	throw new Error("expected a value");
}
