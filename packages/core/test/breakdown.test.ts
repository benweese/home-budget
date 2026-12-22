import { describe, expect, it } from "vitest";
import {
	BREAKDOWN_WORDS,
	PRIVATE_DESCRIPTION,
	breakdownName,
	breakdownPage,
	type BreakdownPage,
	type BreakdownReport,
	type Envelope,
	type ForecastEntry,
	type Receipt,
	type LedgerEntryFacts,
	type LedgerSnapshot,
} from "../src/index.ts";
import { d, entry, ledgerOf, now, weekly } from "./ledger-fixture.ts";

const fund: Envelope = {
	id: "trip",
	name: "Beach trip",
	tag: "trip",
	kind: "fund",
	cadence: { kind: "custom", start: d("2026-11-01"), end: d("2026-12-31"), cents: 90_000 },
	private: false,
	createdBy: "gomez",
	builtIn: false,
};

const groceries = weekly("groceries", "Groceries", 22_500);

/** A part is a size: the entry says which way the money went. */
const part = (envelopeId: string, cents: number) => ({ envelopeId, cents: Math.abs(cents) });

function snapshotOf(
	entries: readonly ForecastEntry[],
	over: {
		envelopes?: readonly Envelope[];
		facts?: readonly LedgerEntryFacts[];
		viewerId?: string;
	} = {},
): LedgerSnapshot {
	const base = ledgerOf({
		entries: [...entries],
		envelopes: [...(over.envelopes ?? [fund, groceries])],
	});
	return {
		...base,
		viewerId: over.viewerId ?? base.viewerId,
		entryFacts: over.facts ?? [],
	};
}

const reportOf = (page: BreakdownPage): BreakdownReport => {
	if (page.report === undefined) throw new Error("no report");
	return page.report;
};

const figures = (report: BreakdownReport): [string, number][] =>
	report.figures.map((f) => [f.label, f.cents]);

const lineIds = (report: BreakdownReport): string[] => report.lines.map((l) => l.id);

const spend = (day: string, cents: number, id: string, over: Partial<ForecastEntry> = {}): ForecastEntry =>
	entry(day, cents, {
		id,
		note: id,
		status: "posted",
		parts: [part("trip", cents)],
		...over,
	});

const facts = (entryId: string, over: Partial<LedgerEntryFacts>): LedgerEntryFacts => ({
	entryId,
	source: "typed",
	confirmed: false,
	...over,
});

const fundPage = (snapshot: LedgerSnapshot, range: { from?: string; to?: string } = {}) =>
	breakdownPage(snapshot, now, {
		pick: { kind: "fund", id: "trip" },
		...(range.from === undefined ? {} : { from: d(range.from) }),
		...(range.to === undefined ? {} : { to: d(range.to) }),
	});

const tagPage = (snapshot: LedgerSnapshot, tag: string, range: { from?: string; to?: string } = {}) =>
	breakdownPage(snapshot, now, {
		pick: { kind: "tag", tag },
		...(range.from === undefined ? {} : { from: d(range.from) }),
		...(range.to === undefined ? {} : { to: d(range.to) }),
	});

describe("the choices", () => {
	it("offers each fund the viewer may see, a closed one marked, and nothing that isn't a fund", () => {
		const old: Envelope = { ...fund, id: "old", name: "Old fund", tag: "old", closedOn: d("2026-01-01") };
		const theirs: Envelope = {
			...fund,
			id: "secret",
			name: "Secret fund",
			tag: "secret",
			private: true,
			createdBy: "morticia",
		};
		const page = breakdownPage(snapshotOf([], { envelopes: [fund, old, theirs, groceries] }), now, {});
		expect(page.funds).toEqual([
			{ id: "trip", name: "Beach trip" },
			{ id: "old", name: "Old fund (closed)" },
		]);
		expect(page.report).toBeUndefined();
		expect(page.notFound).toBeUndefined();
	});

	it("offers each free tag once, not the words that name an envelope, a person or none", () => {
		const page = breakdownPage(
			snapshotOf([
				spend("2026-12-01", -100, "a", { note: "x #Vacation #trip #groceries" }),
				spend("2026-12-02", -100, "b", { note: "y #vacation #gomez #none #private #Back-to_school" }),
			]),
			now,
			{},
		);
		expect(page.tags).toEqual([
			{ key: "backtoschool", label: "#back-to_school" },
			{ key: "vacation", label: "#vacation" },
		]);
	});

	it("never offers a tag from a line the viewer can't read, a planned one or a later one", () => {
		const page = breakdownPage(
			snapshotOf(
				[
					spend("2026-12-01", -100, "hidden", { note: "x #theirs" }),
					spend("2026-12-01", -100, "soon", { note: "x #soon", status: "planned" }),
					spend("2026-12-20", -100, "later", { note: "x #later" }),
				],
				{ facts: [facts("hidden", { privateBy: "morticia" })] },
			),
			now,
			{},
		);
		expect(page.tags).toEqual([]);
	});

	it("says a fund that isn't offered isn't there", () => {
		const page = breakdownPage(snapshotOf([]), now, { pick: { kind: "fund", id: "groceries" } });
		expect(page.notFound).toBe(true);
		expect(page.report).toBeUndefined();
	});
});

describe("a fund's breakdown", () => {
	const snapshot = snapshotOf([
		spend("2026-12-02", -2_000, "Candles"),
		spend("2026-11-05", -10_000, "Kites"),
		spend("2026-11-20", -1_500, "Back to them", { fundReturn: true }),
		// Savings paying checking back: inside the household, so never in the report.
		spend("2026-11-21", 5_000, "Paid back"),
		spend("2026-12-03", -700, "Waiting", { status: "planned" }),
		spend("2026-12-20", -800, "Next week"),
		spend("2026-10-30", -900, "Too early"),
		entry("2026-12-02", -4_000, {
			id: "other",
			note: "Food",
			status: "posted",
			parts: [part("groceries", -4_000)],
		}),
	]);

	it("lists only the fund's spending and money given back, oldest first", () => {
		const report = reportOf(fundPage(snapshot));
		expect(lineIds(report)).toEqual(["Kites", "Back to them", "Candles"]);
		expect(report.lines.map((l) => [l.dayText, l.name, l.kind, l.amountCents])).toEqual([
			["Nov 5, 2026", "Kites", "spent", -10_000],
			["Nov 20, 2026", "Back to them", "returned", -1_500],
			["Dec 2, 2026", "Candles", "spent", -2_000],
		]);
		expect(report.title).toBe("Beach trip");
		expect(report.periodText).toBe("Nov 1, 2026 to Dec 3, 2026");
	});

	it("adds up: started with, spent, given back and left", () => {
		expect(figures(reportOf(fundPage(snapshot)))).toEqual([
			["Started with", 90_000],
			["Spent", 12_000],
			["Given back", 1_500],
			["Left", 76_500],
		]);
	});

	it("says how many planned lines were left out", () => {
		expect(reportOf(fundPage(snapshot)).plannedLeftOut).toBe(1);
	});

	it("carries what was left into a later first day, and stops at the last day", () => {
		const report = reportOf(fundPage(snapshot, { from: "2026-11-20", to: "2026-11-30" }));
		expect(lineIds(report)).toEqual(["Back to them"]);
		expect(report.periodText).toBe("Nov 20, 2026 to Nov 30, 2026");
		expect(figures(report)).toEqual([
			["Left before Nov 20, 2026", 80_000],
			["Spent", 0],
			["Given back", 1_500],
			["Left", 78_500],
		]);
	});

	it("never goes past today or before the fund's first day", () => {
		const report = reportOf(fundPage(snapshot, { from: "2026-01-01", to: "2027-01-01" }));
		expect(report.periodText).toBe("Nov 1, 2026 to Dec 3, 2026");
		expect(figures(report)[0]).toEqual(["Started with", 90_000]);
	});

	it("has no lines and its whole amount left when nothing was spent", () => {
		const report = reportOf(fundPage(snapshotOf([])));
		expect(report.lines).toEqual([]);
		expect(figures(report)).toEqual([
			["Started with", 90_000],
			["Spent", 0],
			["Left", 90_000],
		]);
	});

	it("says how far over it is", () => {
		const report = reportOf(fundPage(snapshotOf([spend("2026-12-01", -90_100, "All")])));
		expect(figures(report).at(-1)).toEqual(["Over by", 100]);
	});

	it("shows a correction as an adjustment without its note, and counts it", () => {
		const corrected: Envelope = {
			...fund,
			corrections: [
				{ id: "c1", date: d("2026-11-10"), cents: 500, note: "household words", by: "gomez" },
				{ id: "c2", date: d("2026-12-20"), cents: 900, note: "later", by: "gomez" },
			],
		};
		const report = reportOf(fundPage(snapshotOf([], { envelopes: [corrected] })));
		expect(report.lines.map((l) => [l.name, l.kind, l.amountCents])).toEqual([
			[BREAKDOWN_WORDS.adjustment, "adjustment", -500],
		]);
		expect(JSON.stringify(report)).not.toContain("household words");
		expect(figures(report)).toEqual([
			["Started with", 90_000],
			["Spent", 0],
			["Adjustments", 500],
			["Left", 89_500],
		]);
	});

	it("shows only the fund's share of a split purchase, and says it is part of one", () => {
		const report = reportOf(
			fundPage(
				snapshotOf([
					spend("2026-12-01", -10_000, "Store", {
						note: "Store #trip:30 #groceries",
						parts: [part("trip", -3_000), part("groceries", -7_000)],
					}),
				]),
			),
		);
		const line = report.lines[0];
		expect(line?.amountCents).toBe(-3_000);
		expect(line?.partOfLarger).toBe(true);
		expect(line?.name).toBe("Store");
		expect(JSON.stringify(report)).not.toMatch(/\b7000\b/);
		expect(JSON.stringify(report)).not.toContain("groceries");
	});

	it("keeps a person's private line in the total without saying what it was", () => {
		const report = reportOf(
			fundPage(
				snapshotOf([spend("2026-12-01", -100, "Surprise")], {
					facts: [facts("Surprise", { privateBy: "morticia", userNote: "a ring" })],
				}),
			),
		);
		expect(report.lines[0]?.name).toBe(PRIVATE_DESCRIPTION);
		expect(report.lines[0]?.note).toBeUndefined();
		expect(figures(report)[1]).toEqual(["Spent", 100]);
	});

	it("carries a person's note on a line, with its tags taken out", () => {
		const report = reportOf(
			fundPage(
				snapshotOf([spend("2026-12-01", -100, "Shop")], {
					facts: [facts("Shop", { userNote: "Winter coat #vacation" })],
				}),
			),
		);
		expect(report.lines[0]?.note).toBe("Winter coat");
	});
});

describe("a tag's breakdown", () => {
	const snapshot = snapshotOf([
		spend("2026-10-02", -1_000, "one", { note: "Old shop #vacation", parts: [] }),
		spend("2026-12-01", -5_000, "two", { note: "Big shop #Vacation:12.50", parts: [] }),
		spend("2026-12-02", 300, "three", { note: "Refund #vacation", parts: [] }),
		spend("2026-12-02", -999, "four", { note: "Not this #vacations", parts: [] }),
		spend("2026-12-03", -50, "five", { note: "Later #vacation", status: "planned", parts: [] }),
	]);

	it("lists every line with that exact tag, oldest first, with the tagged amount", () => {
		const report = reportOf(tagPage(snapshot, "vacation"));
		expect(report.lines.map((l) => [l.id, l.amountCents, l.partOfLarger])).toEqual([
			["one", -1_000, false],
			["two", -1_250, true],
			["three", 300, false],
		]);
		expect(report.title).toBe("Vacation");
		expect(report.periodText).toBe("Oct 2, 2026 to Dec 3, 2026");
		expect(report.plannedLeftOut).toBe(1);
	});

	it("adds up what was spent, what came back and the total", () => {
		expect(figures(reportOf(tagPage(snapshot, "vacation")))).toEqual([
			["Spent", 2_250],
			["Came back", 300],
			["Total", 1_950],
		]);
	});

	it("keeps both ends of a range", () => {
		const report = reportOf(tagPage(snapshot, "#Vacation", { from: "2026-12-01", to: "2026-12-01" }));
		expect(lineIds(report)).toEqual(["two"]);
		expect(figures(report)).toEqual([["Total", 1_250]]);
	});

	it("never takes more than the purchase, and takes all of it for an amount it can't read", () => {
		const report = reportOf(
			tagPage(
				snapshotOf([
					spend("2026-12-01", -500, "over", { note: "x #vacation:9", parts: [] }),
					spend("2026-12-02", -500, "bad", { note: "y #vacation:lots", parts: [] }),
				]),
				"vacation",
			),
		);
		expect(report.lines.map((l) => l.amountCents)).toEqual([-500, -500]);
	});

	it("reads a tag in a person's note on the line too", () => {
		const report = reportOf(
			tagPage(
				snapshotOf([spend("2026-12-01", -500, "Shop", { parts: [] })], {
					facts: [facts("Shop", { userNote: "#vacation sandals" })],
				}),
				"vacation",
			),
		);
		expect(report.lines[0]?.note).toBe("sandals");
	});

	it("leaves out a line drawing on another person's private envelope", () => {
		const theirs: Envelope = { ...groceries, private: true, createdBy: "morticia" };
		const page = tagPage(
			snapshotOf(
				[spend("2026-12-01", -500, "x", { note: "x #vacation", parts: [part("groceries", -500)] })],
				{ envelopes: [theirs] },
			),
			"vacation",
		);
		expect(page.notFound).toBe(true);
	});

	it("says a tag nothing carries isn't there", () => {
		expect(tagPage(snapshot, "nothing").notFound).toBe(true);
		expect(tagPage(snapshot, "#").notFound).toBe(true);
	});
});

describe("a name that goes to someone outside", () => {
	it.each([
		["Toy Shop #trip", "Toy Shop"],
		["AMZN *482 order", "AMZN order"],
		["Store x1234", "Store"],
		["Card ending in 9876 Shop", "Shop"],
		["Order 1234".concat("567"), "Order"],
		["Class of 2027 party", "Class of 2027 party"],
		["#trip", ""],
	])("%s reads %s", (note, name) => {
		expect(breakdownName(note)).toBe(name);
	});

	it("uses the bank's name when the line has no words, and a plain word when it has none either", () => {
		const report = reportOf(
			breakdownPage(
				snapshotOf([
					spend("2026-12-01", -100, "a", { note: "" }),
					spend("2026-12-02", -100, "b", { note: "#trip" }),
				]),
				now,
				{ pick: { kind: "fund", id: "trip" } },
				[{ id: "a", merchant: "CRYPT SUPPLY *482" }],
			),
		);
		expect(report.lines.map((l) => l.name)).toEqual(["CRYPT SUPPLY", BREAKDOWN_WORDS.purchase]);
	});

	it("says nothing of a line the server marks hidden", () => {
		const report = reportOf(
			breakdownPage(
				snapshotOf([spend("2026-12-01", -100, "a", { note: "Secret" })]),
				now,
				{ pick: { kind: "fund", id: "trip" } },
				[{ id: "a", merchant: "Secret Bank Name", hidden: true }],
			),
		);
		expect(report.lines[0]?.name).toBe(PRIVATE_DESCRIPTION);
		expect(JSON.stringify(report)).not.toContain("Secret");
	});
});

describe("the edges", () => {
	const ids = (snapshot: LedgerSnapshot, range: { from?: string; to?: string } = {}) =>
		lineIds(reportOf(fundPage(snapshot, range)));

	it("offers the viewer's own private fund, one that starts today, and no later one; a later close isn't marked", () => {
		const mine: Envelope = { ...fund, id: "mine", name: "Mine", tag: "mine", private: true };
		const starting = (id: string, start: string): Envelope => ({
			...fund,
			id,
			name: id,
			tag: id,
			cadence: { kind: "custom", start: d(start), end: d("2027-01-31"), cents: 100 },
		});
		const closing: Envelope = { ...fund, closedOn: d("2026-12-04") };
		const shut: Envelope = { ...starting("shut", "2026-11-01"), closedOn: d("2026-12-03") };
		const page = breakdownPage(
			snapshotOf([], {
				envelopes: [closing, mine, shut, starting("today", "2026-12-03"), starting("soon", "2026-12-04")],
			}),
			now,
			{},
		);
		expect(page.funds.map((f) => f.name)).toEqual(["Beach trip", "Mine", "shut (closed)", "today"]);
	});

	it("puts two lines of one day in id order", () => {
		expect(ids(snapshotOf([spend("2026-12-01", -100, "b"), spend("2026-12-01", -100, "a")]))).toEqual([
			"a",
			"b",
		]);
	});

	it("counts a planned line from the first day on, not one before it", () => {
		const snapshot = snapshotOf(
			["2026-11-09", "2026-11-10", "2026-11-11"].map((day) => spend(day, -100, day, { status: "planned" })),
		);
		expect(reportOf(fundPage(snapshot, { from: "2026-11-10" })).plannedLeftOut).toBe(2);
	});

	it("takes a correction on the fund's first day and on the last day asked, and none before the fund", () => {
		const corrected: Envelope = {
			...fund,
			corrections: ["2026-10-31", "2026-11-01", "2026-12-01"].map((day) => ({
				id: day,
				date: d(day),
				cents: 100,
				note: "",
				by: "gomez",
			})),
		};
		const snapshot = snapshotOf([], { envelopes: [corrected] });
		expect(ids(snapshot, { to: "2026-12-01" })).toEqual(["2026-11-01", "2026-12-01"]);
		// The one dated before the fund is not in the opening figure either.
		expect(figures(reportOf(fundPage(snapshot)))[0]).toEqual(["Started with", 90_000]);
	});

	it("words corrections that put money back", () => {
		const corrected: Envelope = {
			...fund,
			corrections: [{ id: "c", date: d("2026-11-10"), cents: -500, note: "", by: "gomez" }],
		};
		const report = reportOf(
			fundPage(snapshotOf([spend("2026-11-05", -1_000, "x")], { envelopes: [corrected] })),
		);
		expect(figures(report)).toContainEqual(["Adjustments added", 500]);
		expect(figures(report).at(-1)).toEqual(["Left", 89_500]);
	});

	it("says nothing is left, not over, at exactly zero", () => {
		const report = reportOf(fundPage(snapshotOf([spend("2026-12-01", -90_000, "All")])));
		expect(figures(report).at(-1)).toEqual(["Left", 0]);
	});

	it("never names a period that ends before it starts", () => {
		const snapshot = snapshotOf([spend("2026-12-01", -100, "x", { note: "x #vacation", parts: [] })]);
		const later = { from: "2026-12-10" };
		expect(reportOf(fundPage(snapshot, later)).periodText).toBe("Dec 10, 2026 to Dec 10, 2026");
		expect(reportOf(tagPage(snapshot, "vacation", later)).periodText).toBe("Dec 10, 2026 to Dec 10, 2026");
	});

	it("adds two amounts under one tag, leaves another tag's amount alone, and skips a line of nothing", () => {
		const report = reportOf(
			tagPage(
				snapshotOf([
					spend("2026-12-01", -1_000, "two", { note: "x #vacation:2 #other:5 #Vacation:1", parts: [] }),
					spend("2026-12-02", 0, "none", { note: "x #vacation", parts: [] }),
				]),
				"vacation",
			),
		);
		expect(report.lines.map((l) => [l.id, l.amountCents])).toEqual([["two", -300]]);
	});

	it("totals nothing, not money came back, when as much came back as was spent", () => {
		const report = reportOf(
			tagPage(
				snapshotOf([
					spend("2026-12-01", -500, "out", { note: "#vacation", parts: [] }),
					spend("2026-12-02", 500, "in", { note: "#vacation", parts: [] }),
				]),
				"vacation",
			),
		);
		expect(figures(report).at(-1)).toEqual(["Total", 0]);
		const more = reportOf(
			tagPage(snapshotOf([spend("2026-12-02", 500, "in", { note: "#vacation", parts: [] })]), "vacation"),
		);
		expect(figures(more).at(-1)).toEqual(["Came back more than spent", 500]);
	});

	it("offers no other spelling of an envelope's tag, and keeps a tag's first spelling", () => {
		const snapshot = snapshotOf([
			spend("2026-12-01", -100, "a", { note: "#grocery #Back-to_school", parts: [] }),
			spend("2026-12-02", -100, "b", { note: "#backtoschool", parts: [] }),
		]);
		const vocabulary = {
			...snapshot.tagVocabulary,
			envelopes: [...snapshot.tagVocabulary.envelopes, { tag: "grocery", envelopeId: "groceries" }],
		};
		const page = breakdownPage({ ...snapshot, tagVocabulary: vocabulary }, now, {});
		expect(page.tags).toEqual([{ key: "backtoschool", label: "#back-to_school" }]);
	});

	it("reads the lines of the viewer's own private fund, and offers a tag from a line dated today", () => {
		const mine: Envelope = { ...fund, private: true };
		const snapshot = snapshotOf([spend("2026-12-03", -100, "Flowers", { note: "Flowers #vacation" })], {
			envelopes: [mine],
		});
		expect(reportOf(fundPage(snapshot)).lines.map((l) => l.name)).toEqual(["Flowers"]);
		expect(breakdownPage(snapshot, now, {}).tags.map((t) => t.key)).toEqual(["vacation"]);
	});

	it("takes out three digits after a mark", () => {
		expect(breakdownName("Shop #123 *456")).toBe("Shop");
		expect(breakdownName("Room 204 for 2027")).toBe("Room 204 for 2027");
	});
});

/** Digits in the shapes of card, account and phone numbers, built from parts. */
const four = "13" + "13";
const full = ["4111", "1111", "1111", "1111"];

describe("nothing shaped like a number of the household's leaves", () => {
	it.each([
		`TOY BARN Gloomsville NJ S1${"0".repeat(8)} Card ${four}`,
		`TOY BARN ${full.join("-")}`,
		`TOY BARN ${full.join(" ")}`,
		`TOY BARN XXXX-${four}`,
		`TOY BARN x-${four}`,
		`TOY BARN ••••${four}`,
		`TOY BARN ...${four}`,
		`TOY BARN VISA ${four}`,
		`TOY BARN VISA 2024`,
		`TOY BARN Acct ending: ${four}`,
		`TOY BARN Card #: ${four}`,
		`TOY BARN ACCT${four}${four}`,
		`TOY BARN *${four}9X`,
		`TOY BARN ${["555", "123", "4567"].join("-")}`,
		`TOY BARN ${["555", "123", "4567"].join(" ")}`,
		`TOY BARN XXXX XXXX XXXX ${four}`,
		`TOY BARN someone@example.com`,
	])("%s", (line) => {
		const name = breakdownName(line);
		expect(name.startsWith("TOY BARN")).toBe(true);
		expect(name).not.toMatch(/\d{3}|@|\*|•|xxx/i);
	});

	it.each([
		["Boots#vacation", "Boots"],
		["Boots ##vacation", "Boots"],
		["Boots #xmas2", "Boots"],
		["Boots #vacation: 45", "Boots"],
		["Boots #vacation:$4.50 size 8", "Boots size 8"],
	])("%s loses its whole tag", (note, name) => {
		expect(breakdownName(note)).toBe(name);
	});
});

describe("a tag's share and what is never a tag's", () => {
	const share = (note: string, userNote?: string) =>
		reportOf(
			tagPage(
				snapshotOf([spend("2026-12-01", -5_000, "a", { note, parts: [] })], {
					facts: userNote === undefined ? [] : [facts("a", { userNote })],
				}),
				"sandals",
			),
		).lines.map((l) => l.amountCents);

	it.each([
		["Boots #sandals:30", "for the #sandals trip", -3_000],
		["Boots #sandals:30", "#sandals:30", -3_000],
		["Boots #sandals", "#sandals:30", -3_000],
		["Boots", "#sandals:30", -3_000],
		["Boots #sandals:30, socks", undefined, -3_000],
		["Boots #sandals:30. And #sandals", undefined, -3_000],
		["Boots #sandals:1,2.50", undefined, -1_250],
		["Boots #sandals:", undefined, -5_000],
	])("%s + %s", (note, userNote, cents) => {
		expect(share(note, userNote)).toEqual([cents]);
	});

	it("leaves out a line whose typed share is nothing", () => {
		expect(share("Boots #sandals:0")).toEqual([]);
	});

	it.each([{ movement: true }, { savingsIn: true }])(
		"never lists the household's own money moves (%o), or offers a tag from one",
		(over) => {
			const snapshot = snapshotOf(
				[
					spend("2026-12-01", -500, "shop", { note: "Pads #car", parts: [] }),
					spend("2026-12-02", 90_000, "move", { note: "From savings #car #rainy", parts: [] }),
				],
				{ facts: [facts("move", over)] },
			);
			expect(lineIds(reportOf(tagPage(snapshot, "car")))).toEqual(["shop"]);
			expect(breakdownPage(snapshot, now, {}).tags.map((t) => t.key)).toEqual(["car"]);
		},
	);

	it("offers no debt's tag", () => {
		const base = snapshotOf([spend("2026-12-01", -500, "a", { note: "Pay #carloan", parts: [] })]);
		const snapshot: LedgerSnapshot = {
			...base,
			tagVocabulary: { ...base.tagVocabulary, debts: [{ tag: "carloan", debtId: "d1" }] },
		};
		expect(breakdownPage(snapshot, now, {}).tags).toEqual([]);
	});

	it("heads a tag's report with its words, not a #tag", () => {
		const report = reportOf(
			tagPage(
				snapshotOf([spend("2026-12-01", -500, "a", { note: "x #Eating_Out", parts: [] })]),
				"eatingout",
			),
		);
		expect(report.title).toBe("Eating out");
	});

	it("says only where it stops when the last day is before the fund began", () => {
		const report = reportOf(fundPage(snapshotOf([]), { to: "2026-10-05" }));
		expect(report.periodText).toBe("Up to Oct 5, 2026");
		expect(figures(report)[0]).toEqual(["Started with", 90_000]);
	});
});

describe("where the line is drawn", () => {
	it.each([
		["Shelf 12 34 56", "Shelf 12 34 56"],
		["Ref 12 34 567", "Ref"],
		[`Ref A${four}`, "Ref"],
		["Class of 1999 reunion", "Class of 1999 reunion"],
		["Shop \uFF0A482", "Shop"],
	])("%s reads %s", (note, name) => {
		expect(breakdownName(note)).toBe(name);
	});

	it("takes the line's own share over the one in a person's note", () => {
		const report = reportOf(
			tagPage(
				snapshotOf([spend("2026-12-01", -5_000, "a", { note: "x #sandals:30", parts: [] })], {
					facts: [facts("a", { userNote: "#sandals:20" })],
				}),
				"sandals",
			),
		);
		expect(report.lines.map((l) => l.amountCents)).toEqual([-3_000]);
	});

	it("names the fund's first day when that is the last day asked", () => {
		const report = reportOf(fundPage(snapshotOf([]), { to: "2026-11-01" }));
		expect(report.periodText).toBe("Nov 1, 2026 to Nov 1, 2026");
	});
});

describe("a very long name", () => {
	it.each(["#", "*", ".", "1", "1 ", "x", "a", "-", " #", "•a"])(
		"made of %j over and over is cleaned quickly",
		(piece) => {
			const text = `${piece.repeat(60_000)}!`;
			const started = performance.now();
			breakdownName(text);
			expect(performance.now() - started).toBeLessThan(1_000);
		},
	);
});

const receipt = (id: string, entryId: string | null, over: Partial<Receipt> = {}): Receipt => ({
	id,
	status: "confirmed",
	store: "Printed store name",
	receiptNumber: null,
	boughtOn: d("2026-12-01"),
	totalCents: 500,
	taxCents: null,
	lines: [],
	entryId,
	file: "image/jpeg",
	createdBy: "gomez",
	updatedAt: "2026-12-01T18:00:00.000Z",
	...over,
});

describe("the receipts of a breakdown's lines", () => {
	const snapshot = snapshotOf([
		spend("2026-12-01", -500, "Toys", { note: "Toys #vacation" }),
		spend("2026-12-02", -500, "Candy", { note: "Candy #vacation" }),
		spend("2026-12-02", -700, "Other", { parts: [] }),
	]);
	const receiptsOf = (receipts: readonly Receipt[], pick = { kind: "fund", id: "trip" } as const) =>
		reportOf(breakdownPage(snapshot, now, { pick }, [], receipts)).receipts;

	it("lists each line's confirmed receipts in the lines' order, named as the line is", () => {
		const found = receiptsOf([
			receipt("c", "Candy", { file: "application/pdf" }),
			receipt("b", "Toys"),
			receipt("a", "Toys", { file: null }),
		]);
		expect(found.map((r) => [r.id, r.lineId, r.name, r.amountCents, r.file, r.showsMore])).toEqual([
			["a", "Toys", "Toys", -500, null, false],
			["b", "Toys", "Toys", -500, "image/jpeg", false],
			["c", "Candy", "Candy", -500, "application/pdf", false],
		]);
		expect(found[0]?.dayText).toBe("Dec 1, 2026");
		expect(JSON.stringify(found)).not.toContain("Printed");
	});

	it("leaves out an unchecked one, one on a line that isn't in the report and one on no line", () => {
		expect(
			receiptsOf([
				receipt("draft", "Toys", { status: "review" }),
				receipt("other", "Other"),
				receipt("loose", null),
			]),
		).toEqual([]);
	});

	it("never takes a receipt of a line the viewer can't read", () => {
		const hidden = breakdownPage(
			snapshot,
			now,
			{ pick: { kind: "fund", id: "trip" } },
			[{ id: "Toys", hidden: true, merchant: "x" }],
			[receipt("b", "Toys")],
		);
		expect(reportOf(hidden).receipts).toEqual([]);
	});

	it.each([
		["is only part of the report's line", "x #vacation:2", 500, true],
		["totals more than the line, past the matching slack", "x #vacation", 601, true],
		["totals a little more than the line", "x #vacation", 600, false],
		["has no total", "x #vacation", null, false],
	])("says a receipt shows more when it %s", (_why, note, totalCents, showsMore) => {
		const report = reportOf(
			breakdownPage(
				snapshotOf([spend("2026-12-01", -500, "a", { note, parts: [] })]),
				now,
				{ pick: { kind: "tag", tag: "vacation" } },
				[],
				[receipt("r", "a", { totalCents })],
			),
		);
		expect(report.receipts.map((r) => r.showsMore)).toEqual([showsMore]);
	});
});

describe("what a receipt shows", () => {
	const shows = (receipts: readonly Receipt[]) =>
		reportOf(
			breakdownPage(
				snapshotOf([spend("2026-12-01", -3_000, "a")]),
				now,
				{ pick: { kind: "fund", id: "trip" } },
				[],
				receipts,
			),
		).receipts.map((r) => r.showsMore);
	const items = (...cents: number[]) => cents.map((c) => ({ description: "item", cents: c }));

	it("counts its lines and tax, not only the total typed", () => {
		expect(shows([receipt("r", "a", { totalCents: 3_000, lines: items(8_000) })])).toEqual([true]);
		expect(shows([receipt("r", "a", { totalCents: 3_000, lines: items(2_800), taxCents: 301 })])).toEqual([
			true,
		]);
		expect(shows([receipt("r", "a", { totalCents: 3_000, lines: items(2_800), taxCents: 300 })])).toEqual([
			false,
		]);
	});

	it("says a part of a purchase shows more even with no total to go by", () => {
		const report = reportOf(
			breakdownPage(
				snapshotOf([spend("2026-12-01", -500, "a", { note: "x #vacation:2", parts: [] })]),
				now,
				{ pick: { kind: "tag", tag: "vacation" } },
				[],
				[receipt("r", "a", { totalCents: null })],
			),
		);
		expect(report.receipts.map((r) => r.showsMore)).toEqual([true]);
	});

	it("counts an exchange or a return by its size", () => {
		expect(shows([receipt("r", "a", { totalCents: -8_000 })])).toEqual([true]);
	});

	it("counts two receipts of one line together", () => {
		expect(
			shows([receipt("r", "a", { totalCents: 3_000 }), receipt("s", "a", { totalCents: 2_500 })]),
		).toEqual([true, true]);
		expect(
			shows([receipt("r", "a", { totalCents: 1_600 }), receipt("s", "a", { totalCents: 1_400 })]),
		).toEqual([false, false]);
	});
});
