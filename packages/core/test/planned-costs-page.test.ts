import { describe, expect, it } from "vitest";
import {
	addDays,
	FORECAST_DAYS,
	parseIsoDate,
	plannedCostsPage,
	PLANNED_MAX_ACTIVE,
	type PartnerSnapshot,
	type PlannedCost,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03");
// Thu Dec 3 2026, 10:00 in New York.
const now = new Date("2026-12-03T15:00:00Z");
/** The last day the forecast reaches. */
const last = addDays(today, FORECAST_DAYS - 1);

const snapshot = (viewerId = "gomez", stale = false): PartnerSnapshot => ({
	viewerId,
	people: [
		{ id: "gomez", name: "Gomez", role: "admin", avatar: null },
		{ id: "morticia", name: "Morticia", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 50_000,
	freshness: { trouble: stale, lastLiveOkAt: now.getTime() - 3_600_000 },
	tagVocabulary: { envelopes: [], owners: [] },
	ledger: { openingCents: 700_000, entries: [], recurring: [], moves: [], envelopes: [] },
});

const cost = (over: Partial<PlannedCost> = {}): PlannedCost => ({
	id: "p1",
	name: "Gargoyle repair",
	amountCents: 25_000,
	kind: "need",
	date: d("2026-12-10"),
	addedBy: "morticia",
	...over,
});

/** A cost that waits for an event and has no day yet. */
const dayless = (id: string, name: string): PlannedCost => ({
	id,
	name,
	amountCents: 25_000,
	kind: "need",
	event: "A sale",
	addedBy: "morticia",
});

const page = (costs: readonly PlannedCost[], viewerId = "gomez") =>
	plannedCostsPage({ snapshot: snapshot(viewerId), costs }, now);

describe("plannedCostsPage: what a need says about the forecast", () => {
	const textOf = (date: NonNullable<PlannedCost["date"]>): string | undefined =>
		page([cost({ date })]).needs.at(0)?.forecastText;

	it("counts a need on its own day, today included", () => {
		expect(textOf(d("2026-12-10"))).toBe("The forecast counts it on Thu, Dec 10.");
		expect(textOf(today)).toBe("The forecast counts it today.");
	});

	it("says a day that has gone by is counted today, until it is removed or given a new day", () => {
		expect(textOf(d("2026-12-02"))).toContain("It was planned for Wed, Dec 2.");
	});

	it("counts the last day the forecast reaches, and says when a later day comes into it", () => {
		expect(textOf(last)).toMatch(/^The forecast counts it on /u);
		const later = textOf(addDays(last, 1));
		expect(later).toMatch(/^The forecast counts it from /u);
		expect(later).toBe("The forecast counts it from Fri, Dec 4, when its day comes into the next 90 days.");
	});

	it("says a need with only an event is waiting for a day", () => {
		expect(page([dayless("e1", "Crypt top-up")]).needs.at(0)?.forecastText).toContain("Waiting for a day");
	});
});

describe("plannedCostsPage: counts and the sentence about what is counted", () => {
	it("says one of each in the singular and many in the plural", () => {
		expect(page([cost(), cost({ id: "w1", kind: "want" })]).countText).toBe("1 need, 1 want.");
		expect(page([cost(), cost({ id: "p2" }), cost({ id: "w1", kind: "want" })]).countText).toBe(
			"2 needs, 1 want.",
		);
		expect(page([]).countText).toBe("0 needs, 0 wants.");
	});

	it("adds up the needs the forecast counts, the last day included and a day after it left out", () => {
		const view = page([
			cost({ id: "a", amountCents: 1_000, date: last }),
			cost({ id: "b", amountCents: 2_000, date: addDays(last, 1) }),
			cost({ id: "c", amountCents: 4_000, date: d("2026-11-20") }),
		]);
		expect(view.needsCountedCents).toBe(5_000);
		expect(view.needsCountedText).toBe("2 needs are counted in the next 90 days: $50.00.");
		expect(page([cost({ amountCents: 1_000 })]).needsCountedText).toBe(
			"1 need is counted in the next 90 days: $10.00.",
		);
		expect(page([cost({ date: addDays(last, 1) })]).needsCountedText).toBeUndefined();
	});

	it("holds at most the limit: one under it can add, at it cannot", () => {
		const many = (n: number): PlannedCost[] =>
			Array.from({ length: n }, (_, i) => cost({ id: `p-${String(i)}` }));
		const under = page(many(PLANNED_MAX_ACTIVE - 1));
		expect([under.canAdd, under.full]).toEqual([true, false]);
		const at = page(many(PLANNED_MAX_ACTIVE));
		expect([at.canAdd, at.full]).toEqual([false, true]);
		expect(page([]).empty).toBe(true);
		expect(page([cost()]).empty).toBe(false);
	});
});

describe("plannedCostsPage: the words on a row", () => {
	const row = (over: Partial<PlannedCost>) => page([cost(over)]).needs.at(0);

	it("names the kind and says the day, the event, or both", () => {
		expect(row({})?.kindText).toBe("Need");
		expect(page([cost({ kind: "want" })]).wants.at(0)?.kindText).toBe("Want");
		expect(row({})?.whenText).toBe("Thu, Dec 10");
		expect(row({ event: "Spring sale" })?.whenText).toBe("Thu, Dec 10 (Spring sale)");
		expect(page([dayless("e1", "Crypt top-up")]).needs.at(0)?.whenText).toBe("A sale");
	});

	it("names the admin without stray spaces", () => {
		const padded = snapshot();
		const people = padded.people.map((p) => (p.role === "admin" ? { ...p, name: " Gomez " } : p));
		const view = plannedCostsPage({ snapshot: { ...padded, people }, costs: [] }, now);
		expect(view.admin.name).toBe("Gomez");
	});
});

describe("plannedCostsPage: order and who may change a row", () => {
	const names = (rows: readonly { readonly name: string }[]): string[] => rows.map((r) => r.name);

	it("lists the earliest day first, rows with no day last, then by name, whatever order they came in", () => {
		const list = [
			dayless("e1", "Zeta"),
			cost({ id: "p2", name: "Beta", date: d("2026-12-20") }),
			dayless("e2", "Alpha"),
			cost({ id: "p3", name: "Gamma", date: d("2026-12-05") }),
			cost({ id: "p4", name: "Alpha", date: d("2026-12-20") }),
		];
		const expected = ["Gamma", "Alpha", "Beta", "Alpha", "Zeta"];
		expect(names(page(list).needs)).toEqual(expected);
		expect(names(page(list.toReversed()).needs)).toEqual(expected);
	});

	it("tells the viewer which rows are theirs to change: the adder's and, for the admin, every one", () => {
		const list = [cost({ id: "a", addedBy: "gomez" }), cost({ id: "b", addedBy: "morticia" })];
		expect(page(list, "gomez").needs.map((r) => r.canChange)).toEqual([true, true]);
		expect(page(list, "morticia").needs.map((r) => [r.id, r.canChange])).toEqual([
			["a", false],
			["b", true],
		]);
	});

	it("shows a banner when the numbers are old, and none when they are fresh", () => {
		expect(page([cost()]).banner).toBeUndefined();
		const old = plannedCostsPage({ snapshot: snapshot("gomez", true), costs: [cost()] }, now);
		expect(old.banner?.text).toContain("Ask Gomez");
	});
});
