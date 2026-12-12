import { describe, expect, it } from "vitest";
import { BOB_INSIGHTS_ROWS, insightsFacts, type InsightsView } from "@home-budget/core";
import { insightsView } from "./bob-views.ts";

// The edges of the Insights tool's words (MR-260): how many rows, the smallest amount that counts, the lines that come and go.

const gomez = (): InsightsView => insightsView("gomez");
const text = (view: InsightsView): string[] => insightsFacts(view).map((f) => f.text);

describe("insightsFacts: a highlight names a store and an envelope as the other lines do", () => {
	it("cleans the names in a highlight's sentence", () => {
		const view = gomez();
		const highlights = [
			{
				kind: "top-store",
				text: "$5.00 free @everyone is where the most went this month: $12.00 in 2 purchases, 40% of everything spent.",
				facts: { store: "$5.00 free @everyone", cents: 1200, sharePercent: 40, count: 2 },
			},
			{
				kind: "envelope-up",
				text: "Groceries $$ is up $3.00 (10%) on last month.",
				facts: { envelope: "Groceries $$", changeCents: 300, changePercent: 10 },
			},
		] as const;
		const [store, envelope] = insightsFacts({ ...view, highlights }).map((f) => f.text);
		expect(store).toBe(
			"5.00 free everyone is where the most went this month: $12.00 in 2 purchases, 40% of everything spent.",
		);
		expect(envelope).toBe("Groceries is up $3.00 (10%) on last month.");
	});

	it("leaves a sentence alone when a fact is no name (a number, nothing or an empty name)", () => {
		const view = gomez();
		const highlights = [
			{ kind: "quiet-month", text: "Nothing has been spent yet this month.", facts: { thisCents: 0 } },
			{ kind: "top-store", text: "Is where it went.", facts: { store: "", envelope: null } },
		] as const;
		expect(
			insightsFacts({ ...view, highlights })
				.map((f) => f.text)
				.slice(0, 2),
		).toEqual([
			"Nothing has been spent yet this month.",
			"Is where it went.",
		]);
	});
});

describe("insightsFacts: the lines and their labels", () => {
	it("labels the lines of a full month", () => {
		const labels = insightsFacts(gomez()).map((f) => f.label);
		expect(labels.at(0)).toBe("Highlight");
		expect(labels).toContain("This month against last");
		expect(labels.at(-1)).toBe("Month by month");
	});

	it("names at most three envelopes and three stores", () => {
		const view = gomez();
		const row = view.byEnvelope.at(0);
		const store = view.topStores.thisMonth.at(0);
		if (row === undefined || store === undefined) throw new Error("the fixture has no rows");
		const rows = Array.from({ length: 6 }, (_, i) => ({
			...row,
			id: `e${String(i)}`,
			name: `Crypt ${String(i)}`,
		}));
		const stores = Array.from({ length: 5 }, (_, i) => ({ ...store, name: `Store ${String(i)}` }));
		const many = { ...view, byEnvelope: rows, topStores: { ...view.topStores, thisMonth: stores } };
		const lines = text(many);
		expect(BOB_INSIGHTS_ROWS).toBe(3);
		expect(lines.filter((l) => / took .* this month, /.test(l))).toHaveLength(3);
		expect(lines.filter((l) => /^Store \d: /.test(l))).toHaveLength(3);
		expect(lines.some((l) => l.startsWith("Crypt 3 "))).toBe(false);
		expect(lines.some((l) => l.startsWith("Store 3: "))).toBe(false);
	});

	it("counts an envelope that took a cent, and leaves out one that took nothing", () => {
		const view = gomez();
		const row = view.byEnvelope.at(0);
		if (row === undefined) throw new Error("the fixture has no rows");
		const lines = text({
			...view,
			byEnvelope: [
				{ ...row, name: "One Cent", thisCents: 1 },
				{ ...row, name: "Nothing", thisCents: 0 },
			],
		});
		expect(lines.some((l) => l.startsWith("One Cent took −$0.01 this month"))).toBe(true);
		expect(lines.some((l) => l.startsWith("Nothing took "))).toBe(false);
	});

	it("says a private purchase total from one cent, and not at zero", () => {
		const view = gomez();
		const one = text({ ...view, topStores: { ...view.topStores, privateThisCents: 1 } });
		expect(one).toContain("Private purchases, names hidden: −$0.01.");
		expect(
			insightsFacts({ ...view, topStores: { ...view.topStores, privateThisCents: 1 } }).map((f) => f.label),
		).toContain("Private purchases");
		const none = text({ ...view, topStores: { ...view.topStores, privateThisCents: 0 } });
		expect(none.some((l) => l.startsWith("Private purchases"))).toBe(false);
	});

	it("leaves the month by month line out when there are no months, and an unnamed store is 'Unnamed'", () => {
		const view = gomez();
		expect(text({ ...view, months: [] }).some((l) => l.startsWith("Month by month"))).toBe(false);
		const store = view.topStores.thisMonth.at(0);
		if (store === undefined) throw new Error("the fixture has no stores");
		const lines = text({ ...view, topStores: { ...view.topStores, thisMonth: [{ ...store, name: "@@@" }] } });
		expect(lines.some((l) => l.startsWith("Unnamed: "))).toBe(true);
	});

	it("keeps a figure on every line that has one, and none on the ones that say words", () => {
		const facts = insightsFacts(gomez());
		expect(facts.find((f) => f.label === "Highlight")).not.toHaveProperty("cents");
		expect(facts.find((f) => f.label === "Month by month")).not.toHaveProperty("cents");
		expect(facts.find((f) => f.label === "This month against last")).toHaveProperty("cents");
	});

	it("says only the highlights when there is no history at all", () => {
		const view = insightsView("gomez", "empty");
		const facts = insightsFacts(view);
		expect(facts.map((f) => f.label)).toEqual(view.highlights.map(() => "Highlight"));
	});
});
