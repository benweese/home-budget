import { describe, expect, it } from "vitest";
import {
	buildMonthlyRecap,
	parseIsoDate,
	PRIVATE_DESCRIPTION,
	recapChangeText,
	recapMonthFromWords,
	recapMonthOf,
	type Envelope,
	type ForecastEntry,
	type RecapInput,
	type RecapView,
} from "../src/index.ts";
import { recapViewSchema } from "../src/wire.ts";

const d = parseIsoDate;
const ZONE = "America/New_York";
const NOW = new Date("2026-12-10T17:00:00Z");

const weekly = (id: string, name: string, extra: Partial<Envelope> = {}): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2024-01-01"), cents: 10_000 }] },
	private: false,
	createdBy: "gomez",
	builtIn: true,
	...extra,
});
const ENVELOPES: readonly Envelope[] = [weekly("groceries", "Groceries"), weekly("shopping", "Shopping")];
const WORDS = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};
const PEOPLE = [
	{ id: "gomez", name: "Gomez" },
	{ id: "morticia", name: "Morticia" },
];

let counter = 0;
/** A purchase: its entry and who owns it. */
const buy = (
	date: string,
	cents: number,
	note: string,
	envelopeId: string | null,
	owner = "gomez",
	extra: Partial<ForecastEntry> = {},
): { entry: ForecastEntry; owner: string } => ({
	owner,
	entry: {
		id: `r${String((counter += 1))}`,
		date: d(date),
		amountCents: -cents,
		status: "posted",
		note,
		parts: envelopeId === null ? [] : [{ envelopeId, cents }],
		...extra,
	},
});
type Buy = ReturnType<typeof buy>;

/** `noStart` leaves out the day the history began, so it is the earliest entry's (and, with no entries, there is none). */
type Extra = Partial<RecapInput> & { readonly noStart?: true };
const inputOf = (buys: readonly Buy[], { noStart, ...extra }: Extra = {}): RecapInput => ({
	viewerId: "gomez",
	timeZone: ZONE,
	envelopes: ENVELOPES,
	entries: buys.map((b) => b.entry),
	entryFacts: [],
	aliases: [{ match: "Graveside", merchant: "Graveside Grocer", envelopeId: "groceries" }],
	movements: [{ match: "to trust", moneyOut: "hobby transfer" }],
	words: WORDS,
	entryOwners: Object.fromEntries(buys.map((b) => [b.entry.id, b.owner])),
	people: PEOPLE,
	...(noStart === true ? {} : { historyStart: d("2026-01-01") }),
	...extra,
});
const recap = (
	buys: readonly Buy[],
	options: { month?: string; ownerId?: string; now?: Date } = {},
	extra: Extra = {},
): RecapView =>
	buildMonthlyRecap(inputOf(buys, extra), {
		now: options.now ?? NOW,
		...(options.month === undefined ? {} : { month: options.month }),
		...(options.ownerId === undefined ? {} : { ownerId: options.ownerId }),
	});

/** Six months of history before November: $100 of groceries in each (Gomez), shopping in two (Morticia). */
const history = (): Buy[] => [
	...["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"].map((m) =>
		buy(`${m}-05`, 10_000, "Graveside 101", "groceries"),
	),
	buy("2026-10-25", 3_000, "Hemlock & Co.", "shopping", "morticia"),
	buy("2026-09-28", 6_000, "Hemlock & Co.", "shopping", "morticia"),
];
const november = (): Buy[] => [
	buy("2026-11-03", 20_000, "Graveside 101", "groceries"),
	buy("2026-11-08", 5_000, "Hemlock & Co.", "shopping", "morticia"),
	buy("2026-11-20", 1_500, "Corner Kiosk", null, "household"),
];
const all = (): Buy[] => [...history(), ...november()];

describe("the month and its average (MR-410, MR-411)", () => {
	it("recaps last month by default, set against the average of the six months before it", () => {
		const view = recap(all());
		expect(view.month).toBe("2026-11");
		expect(view.label).toBe("November 2026");
		expect(view.current).toBe(false);
		expect(view.days).toBe(30);
		expect(view.state).toBe("ok");
		expect(view.totalCents).toBe(26_500);
		expect(view.count).toBe(3);
		expect(view.compare).toMatchObject({
			state: "ok",
			months: ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"],
			averageLabel: "6-month average",
			averageCents: 11_500,
			changeCents: 15_000,
			changePercent: 130,
			text: "Up $150.00 (130%) on the 6-month average",
		});
		expect(view.sentences[0]?.text).toBe(
			"The household spent $265.00 in November 2026, $150.00 (130%) more than the 6-month average ($115.00).",
		);
	});

	it("rounds an average half up to the cent", () => {
		const two = (oct: number): RecapView =>
			recap(
				[
					buy("2026-09-05", 100, "Graveside 101", "groceries"),
					buy("2026-10-05", oct, "Graveside 101", "groceries"),
					buy("2026-11-05", 100, "Graveside 101", "groceries"),
				],
				{ month: "2026-11" },
				{ historyStart: d("2026-09-01") },
			);
		// $1.01 over two months is 50.5 cents: 51. A whole cent stays as it is, and a third under half goes down.
		expect(two(1).compare.averageCents).toBe(51);
		expect(two(0).compare.averageCents).toBe(50);
		expect(two(2).compare.averageCents).toBe(51);
		const three = recap(
			[
				buy("2026-08-05", 1, "Graveside 101", "groceries"),
				buy("2026-10-05", 1, "Graveside 101", "groceries"),
				buy("2026-09-05", 0 + 1, "Graveside 101", "groceries"),
			],
			{ month: "2026-11" },
			{ historyStart: d("2026-08-01") },
		);
		expect(three.compare.averageCents).toBe(1);
		const third = recap(
			[buy("2026-08-05", 1, "Graveside 101", "groceries")],
			{ month: "2026-11" },
			{ historyStart: d("2026-08-01") },
		);
		expect(third.compare.averageCents).toBe(0);
		const twoThirds = recap(
			[buy("2026-08-05", 2, "Graveside 101", "groceries")],
			{ month: "2026-11" },
			{ historyStart: d("2026-08-01") },
		);
		expect(twoThirds.compare.averageCents).toBe(1);
	});

	it("asks for any month the history covers; a month not started, or not a month, reads as last month", () => {
		expect(recap(all(), { month: "2026-10" }).month).toBe("2026-10");
		expect(recap(all(), { month: "2027-01" }).month).toBe("2026-11");
		expect(recap(all(), { month: "2026-13" }).month).toBe("2026-11");
		expect(recap(all(), { month: "nope" }).month).toBe("2026-11");
		expect(recapMonthOf("2026-12", "2026-12")).toBe("2026-12");
		expect(recapMonthOf(undefined, "2026-01")).toBe("2025-12");
	});

	it("says there is no comparison when fewer than two earlier months have history", () => {
		const oneMonth = recap(all(), {}, { historyStart: d("2026-10-01") });
		expect(oneMonth.compare.state).toBe("not-enough-history");
		expect(oneMonth.compare.months).toEqual(["2026-10"]);
		expect(oneMonth.compare.averageCents).toBe(0);
		expect(oneMonth.compare.changeCents).toBe(0);
		expect(oneMonth.compare.changePercent).toBeNull();
		expect(oneMonth.envelopes.every((row) => row.changeText === "" && row.changeCents === 0)).toBe(true);
		expect(oneMonth.sentences[0]?.text).toBe(
			"The household spent $265.00 in November 2026. There are not enough earlier months to set it against an average yet.",
		);
		const twoMonths = recap(all(), {}, { historyStart: d("2026-09-01") });
		expect(twoMonths.compare.state).toBe("ok");
		expect(twoMonths.compare.months).toEqual(["2026-09", "2026-10"]);
		expect(twoMonths.compare.averageLabel).toBe("2-month average");
		// $100 + $100 + $60 + $30 over two months.
		expect(twoMonths.compare.averageCents).toBe(14_500);
	});

	it("leaves out a month the history began part-way through, and months before it", () => {
		const view = recap(all(), {}, { historyStart: d("2026-08-15") });
		expect(view.compare.months).toEqual(["2026-09", "2026-10"]);
		expect(view.compare.averageCents).toBe(14_500);
		const mid = recap(all(), { month: "2026-08" }, { historyStart: d("2026-08-15") });
		expect(mid.coverage).toBe("from-mid-month");
		expect(mid.compare.state).toBe("not-enough-history");
		expect(recap(all()).coverage).toBe("full");
		// History that begins on the 1st is whole.
		expect(recap(all(), { month: "2026-08" }, { historyStart: d("2026-08-01") }).coverage).toBe("full");
	});

	it("counts a month with history and no spending as zero in the average", () => {
		const view = recap([buy("2026-11-03", 6_000, "Graveside 101", "groceries")]);
		expect(view.compare.months).toHaveLength(6);
		expect(view.compare.averageCents).toBe(0);
		expect(view.compare.text).toBe("New: nothing in the 6-month average");
	});

	it("sets a month still going against the same days of each earlier month", () => {
		const buys = [
			...history(),
			buy("2026-11-05", 7_000, "Graveside 101", "groceries"),
			// Past the 10th of an earlier month: not in the average of the first ten days.
			buy("2026-11-20", 99_000, "Graveside 101", "groceries"),
			buy("2026-12-04", 15_000, "Graveside 101", "groceries"),
			buy("2026-12-20", 50_000, "Graveside 101", "groceries"),
		];
		const view = recap(buys, { month: "2026-12" });
		expect(view.current).toBe(true);
		expect(view.days).toBe(10);
		expect(view.totalCents).toBe(15_000);
		expect(view.compare.months).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
		// Days 1 to 10 only: five months of $100 and November's $70, over six months.
		expect(view.compare.averageCents).toBe(9_500);
		expect(view.sentences[0]?.text).toBe(
			"The household has spent $150.00 in December 2026 so far (Dec 1 to 10), $55.00 (58%) more than the 6-month average ($95.00).",
		);
	});

	it("reads the household's day, not the server's: a late evening in New York is still the 9th", () => {
		const late = new Date("2027-01-01T02:00:00Z");
		expect(recap(all(), { now: late }).month).toBe("2026-11");
		expect(recap(all(), { now: late }).today).toBe("2026-12-31");
	});

	it("says no history before the first day on record, and nothing spent for a month with none", () => {
		const early = recap(all(), { month: "2025-12" });
		expect(early.state).toBe("no-history");
		expect(early.sentences.map((s) => s.kind)).toEqual(["history-none"]);
		expect(early.sentences[0]?.text).toBe(
			"There is no history for December 2025: the first purchase on record is later.",
		);
		expect(recap([], { month: "2026-11" }, { noStart: true }).sentences[0]?.text).toBe(
			"Nothing is on record yet, so there is nothing to recap.",
		);
		const quiet = recap(history(), { month: "2026-11" });
		expect(quiet.state).toBe("nothing-spent");
		expect(quiet.sentences[0]).toMatchObject({
			kind: "nothing-spent",
			text: "Nothing was spent in November 2026.",
		});
		expect(recap(history(), { month: "2026-12" }).sentences[0]?.text).toBe(
			"Nothing has been spent in December 2026 so far.",
		);
	});

	it("offers the last twelve months the history covers, newest first", () => {
		const view = recap(all(), {}, { historyStart: d("2026-02-10") });
		expect(view.choices.map((c) => c.month)).toEqual([
			"2026-12",
			"2026-11",
			"2026-10",
			"2026-09",
			"2026-08",
			"2026-07",
			"2026-06",
			"2026-05",
			"2026-04",
			"2026-03",
			"2026-02",
		]);
		expect(view.choices.at(0)).toEqual({ month: "2026-12", label: "December 2026", current: true });
		const long = recap(all(), {}, { historyStart: d("2024-01-01") });
		expect(long.choices).toHaveLength(12);
		expect(long.choices.at(-1)?.month).toBe("2026-01");
		expect(recap([], {}, { noStart: true }).choices).toEqual([]);
	});

	it("never counts money in, money movements or a fund's money given back", () => {
		const extra = [
			buy("2026-11-04", 90_000, "Gallery pay", null, "gomez", { amountCents: 90_000 }),
			buy("2026-11-05", 50_000, "Transfer to trust", null),
			buy("2026-11-06", 4_000, "Check back", "groceries", "gomez", { fundReturn: true }),
			buy("2026-11-07", 70_000, "Mortgage set-aside", null, "gomez", { mortgage: "set-aside" }),
		];
		expect(recap([...all(), ...extra]).totalCents).toBe(26_500);
	});
});

describe("envelopes, stores and Flex (MR-412, MR-413, MR-414)", () => {
	it("lists envelopes biggest first with their own average, and keeps Flex apart", () => {
		const view = recap(all());
		expect(view.envelopes.map((e) => e.id)).toEqual(["groceries", "shopping"]);
		expect(view.envelopes[0]).toMatchObject({
			name: "Groceries",
			spentCents: 20_000,
			averageCents: 10_000,
			changeCents: 10_000,
			changePercent: 100,
			changeText: "Up $100.00 (100%) on the 6-month average",
			sharePercent: 75,
			hidden: false,
		});
		expect(view.envelopes[1]).toMatchObject({
			spentCents: 5_000,
			averageCents: 1_500,
			changeText: "Up $35.00 (233%) on the 6-month average",
			sharePercent: 19,
		});
		expect(view.flex).toMatchObject({
			spentCents: 1_500,
			averageCents: 0,
			count: 1,
			sharePercent: 6,
			changeText: "New: nothing in the 6-month average",
		});
		expect(view.sentences.map((s) => s.kind)).toEqual([
			"total",
			"envelope-up",
			"top-store",
			"flex",
			"top-spender",
		]);
		expect(view.sentences.find((s) => s.kind === "flex")?.text).toBe(
			"$15.00 (6%) had no envelope: Flex money.",
		);
		expect(view.sentences.find((s) => s.kind === "envelope-up")?.text).toBe(
			"Groceries is up $100.00 (100%) on the 6-month average.",
		);
	});

	it("keeps an envelope that went quiet, and says it went down", () => {
		const view = recap([...history(), buy("2026-11-03", 1_000, "Graveside 101", "groceries")]);
		const shopping = view.envelopes.find((e) => e.id === "shopping");
		expect(shopping).toMatchObject({
			spentCents: 0,
			averageCents: 1_500,
			changeCents: -1_500,
			changePercent: -100,
			changeText: "Down $15.00 (100%) on the 6-month average",
		});
		// The sentence names the envelope that fell furthest.
		expect(view.sentences.find((s) => s.kind === "envelope-down")?.text).toBe(
			"Groceries is down $90.00 (90%) on the 6-month average.",
		);
	});

	it("words a change that is exactly nothing, and a change too small for a percent", () => {
		expect(recapChangeText(500, 500, "6-month average")).toBe("Same as the 6-month average");
		expect(recapChangeText(0, 0, "6-month average")).toBe("Same as the 6-month average");
		expect(recapChangeText(100_001, 100_000, "6-month average")).toBe("Up $0.01 on the 6-month average");
		expect(recapChangeText(99_999, 100_000, "3-month average")).toBe("Down $0.01 on the 3-month average");
		expect(recapChangeText(150, 100, "6-month average")).toBe("Up $0.50 (50%) on the 6-month average");
		expect(recapChangeText(50, 100, "6-month average")).toBe("Down $0.50 (50%) on the 6-month average");
	});

	it("names stores the way Insights does, the top ten, and adds up the rest", () => {
		const stores = Array.from({ length: 12 }, (_, i) =>
			buy("2026-11-03", 1_000 + i * 100, `Shop ${String.fromCharCode(65 + i)}`, "shopping"),
		);
		const view = recap([...history(), ...stores, buy("2026-11-04", 2_000, "Graveside 101", "groceries")]);
		expect(view.stores).toHaveLength(10);
		expect(view.stores.map((s) => s.name)).toEqual([
			"Shop L",
			"Graveside Grocer",
			"Shop K",
			"Shop J",
			"Shop I",
			"Shop H",
			"Shop G",
			"Shop F",
			"Shop E",
			"Shop D",
		]);
		// A tie is broken by the bigger average, then by name.
		expect(view.otherStores).toEqual({ count: 3, spentCents: 3_300, averageCents: 0 });
	});

	it("gives a store its own average, over the same months", () => {
		const view = recap(all());
		expect(view.stores.find((s) => s.name === "Graveside Grocer")).toMatchObject({
			spentCents: 20_000,
			averageCents: 10_000,
			count: 1,
			sharePercent: 75,
		});
		expect(view.stores.find((s) => s.name === "Hemlock & Co.")).toMatchObject({
			spentCents: 5_000,
			averageCents: 1_500,
		});
	});

	it("counts a purchase with no store words, and a split entry once per envelope share", () => {
		const view = recap([
			...history(),
			buy("2026-11-03", 4_200, "Hemlock & Co.", "groceries", "gomez", {
				parts: [
					{ envelopeId: "groceries", cents: 3_000 },
					{ envelopeId: "shopping", cents: 1_200 },
				],
			}),
		]);
		expect(view.totalCents).toBe(4_200);
		expect(view.count).toBe(1);
		expect(view.envelopes.find((e) => e.id === "groceries")?.spentCents).toBe(3_000);
		expect(view.envelopes.find((e) => e.id === "shopping")?.spentCents).toBe(1_200);
		expect(view.stores.at(0)?.count).toBe(1);
	});
});

describe("who spent it (MR-415, MR-416)", () => {
	it("splits the month by owner, each against their own average", () => {
		const view = recap(all());
		expect(view.whoSpent.map((o) => o.ownerId)).toEqual(["gomez", "morticia", "household"]);
		expect(view.whoSpent[0]).toMatchObject({
			name: "Gomez",
			person: true,
			spentCents: 20_000,
			averageCents: 10_000,
			changeText: "Up $100.00 (100%) on the 6-month average",
			sharePercent: 75,
			count: 1,
		});
		expect(view.whoSpent[1]).toMatchObject({ name: "Morticia", spentCents: 5_000, averageCents: 1_500 });
		expect(view.whoSpent[2]).toMatchObject({
			name: "Household",
			person: false,
			spentCents: 1_500,
			averageCents: 0,
		});
		expect(view.sentences.find((s) => s.kind === "top-spender")).toMatchObject({
			text: "Gomez spent the most: $200.00, 75% of the month.",
			namesPerson: true,
		});
		expect(view.whoSpent.reduce((total, o) => total + o.spentCents, 0)).toBe(view.totalCents);
	});

	it("gives an entry nobody owns to the household, and an owner no one knows a plain name", () => {
		const buys = [...history(), buy("2026-11-03", 1_000, "Graveside 101", "groceries", "former")];
		const noOwner = inputOf(buys, { entryOwners: {} });
		const view = buildMonthlyRecap(noOwner, { now: NOW });
		expect(view.whoSpent.map((o) => [o.ownerId, o.name])).toContainEqual(["household", "Household"]);
		const gone = recap(buys);
		expect(gone.whoSpent.find((o) => o.ownerId === "former")).toMatchObject({
			name: "Someone else",
			person: false,
		});
		// An id like a property name is only an id.
		const odd = recap([buy("2026-11-03", 1_000, "Graveside 101", "groceries", "constructor")]);
		expect(odd.whoSpent.at(0)?.ownerId).toBe("constructor");
		const lookup = buildMonthlyRecap(inputOf([buy("2026-11-03", 1_000, "Graveside 101", "groceries")], {}), {
			now: NOW,
		});
		expect(lookup.whoSpent.at(0)?.ownerId).toBe("gomez");
		const proto = buildMonthlyRecap(
			inputOf(
				[
					{
						...buy("2026-11-03", 1_000, "Graveside 101", "groceries"),
						entry: { ...buy("2026-11-03", 1_000, "x", null).entry, id: "constructor" },
					},
				],
				{ entryOwners: {} },
			),
			{ now: NOW },
		);
		expect(proto.whoSpent.at(0)?.ownerId).toBe("household");
	});

	it("limits every section to one owner", () => {
		const view = recap(all(), { ownerId: "morticia" });
		expect(view.ownerId).toBe("morticia");
		expect(view.ownerName).toBe("Morticia");
		expect(view.totalCents).toBe(5_000);
		expect(view.compare.averageCents).toBe(1_500);
		expect(view.envelopes.map((e) => e.id)).toEqual(["shopping"]);
		expect(view.stores.map((s) => s.name)).toEqual(["Hemlock & Co."]);
		expect(view.flex.spentCents).toBe(0);
		expect(view.whoSpent.map((o) => o.ownerId)).toEqual(["morticia"]);
		expect(view.whoSpent[0]?.sharePercent).toBe(100);
		expect(view.sentences[0]).toMatchObject({
			text: "Morticia spent $50.00 in November 2026, $35.00 (233%) more than the 6-month average ($15.00).",
			namesPerson: true,
		});
		expect(view.sentences.map((s) => s.kind)).not.toContain("top-spender");
		const house = recap(all(), { ownerId: "household" });
		expect(house.ownerName).toBe("Household");
		expect(house.totalCents).toBe(1_500);
		expect(house.sentences[0]).toMatchObject({ namesPerson: false });
		expect(house.sentences[0]?.text).toBe(
			"The household's own spending was $15.00 in November 2026, $15.00 more than the 6-month average ($0.00).",
		);
		expect(recap(all()).ownerName).toBe("Everyone");
		expect(recap(all(), { ownerId: "nobody" }).ownerName).toBe("Someone else");
		expect(recap(all(), { ownerId: "nobody" }).totalCents).toBe(0);
	});

	it("offers each person, then the household, as who to look at", () => {
		expect(recap(all()).owners).toEqual([
			{ id: "gomez", name: "Gomez", person: true },
			{ id: "morticia", name: "Morticia", person: true },
			{ id: "household", name: "Household", person: false },
		]);
		// The same list whoever it is limited to, and whether or not they spent anything.
		expect(recap(all(), { ownerId: "morticia" }).owners).toEqual(recap(all()).owners);
	});

	it("says the card breakdown is not available, and why", () => {
		expect(recap(all()).cardLimitText).toMatch(/not which card/);
	});
});

describe("what the viewer may not read (MR-412, MR-413)", () => {
	const surprise: Envelope = weekly("private-1", "Private", {
		private: true,
		createdBy: "morticia",
		tag: "private-1",
	});
	const buys = (): Buy[] => [
		...history(),
		buy("2026-11-03", 4_000, "Secret admirer florist", "private-1", "morticia"),
		buy("2026-11-04", 2_500, "Hush Hush Gifts", "shopping", "morticia", { note: PRIVATE_DESCRIPTION }),
		buy("2026-11-05", 1_000, "Graveside 101", "groceries"),
	];
	const read = (viewerId: string): RecapView =>
		recap(
			buys(),
			{},
			{
				viewerId,
				envelopes: [...ENVELOPES, surprise],
			},
		);

	it("shows another person's private envelope as Private with its amount, and never a store name for it", () => {
		const view = read("gomez");
		const hidden = view.envelopes.find((e) => e.id === "private-1");
		expect(hidden).toMatchObject({ name: "Private", hidden: true, kind: "none", spentCents: 4_000 });
		expect(view.privateStore).toMatchObject({
			name: "Private purchases",
			hidden: true,
			spentCents: 6_500,
			count: 2,
		});
		const text = JSON.stringify(view);
		expect(text).not.toMatch(/florist|Hush|Secret admirer/);
		expect(view.stores.every((s) => !s.hidden)).toBe(true);
		// Counted under the owner, name withheld from every sentence.
		expect(view.whoSpent.find((o) => o.ownerId === "morticia")?.spentCents).toBe(6_500 + 0);
		expect(view.totalCents).toBe(7_500);
	});

	it("words a private envelope's change without its name", () => {
		const view = read("gomez");
		const row = view.envelopes.find((e) => e.id === "private-1");
		expect(row?.changeText).toBe("New: nothing in the 6-month average");
		const up = recap(
			[
				...history(),
				buy("2026-10-03", 1_000, "Secret admirer florist", "private-1", "morticia"),
				...buys().slice(8),
			],
			{},
			{ envelopes: [...ENVELOPES, surprise] },
		);
		expect(up.sentences.map((s) => s.text).join(" ")).toContain("A private envelope is up");
		expect(JSON.stringify(up)).not.toMatch(/florist/);
	});

	it("keeps the owner's own purchases readable to the owner", () => {
		const view = recap(
			[...history(), buy("2026-11-03", 4_000, "Secret admirer florist", "private-1", "morticia")],
			{},
			{ viewerId: "morticia", envelopes: [...ENVELOPES, { ...surprise, name: "Surprise gifts" }] },
		);
		expect(view.envelopes.find((e) => e.id === "private-1")).toMatchObject({
			name: "Surprise gifts",
			hidden: false,
		});
		expect(view.stores.map((s) => s.name)).toContain("Secret admirer florist");
	});
});

describe("the wire", () => {
	it("round trips every state", () => {
		for (const view of [
			recap(all()),
			recap(all(), { ownerId: "morticia" }),
			recap(all(), { month: "2026-12" }),
			recap(all(), { month: "2025-01" }),
			recap(history()),
			recap(all(), {}, { historyStart: d("2026-10-01") }),
			recap([], {}, { noStart: true }),
		]) {
			expect(recapViewSchema.parse(JSON.parse(JSON.stringify(view)))).toEqual(view);
		}
	});

	it("refuses an unknown field and a float", () => {
		const view: Record<string, unknown> = { ...recap(all()) };
		expect(recapViewSchema.safeParse({ ...view, extra: 1 }).success).toBe(false);
		expect(recapViewSchema.safeParse({ ...view, totalCents: 1.5 }).success).toBe(false);
	});
});

describe("every figure in a sentence is in its facts", () => {
	it("holds for each sentence", () => {
		const view = recap(all());
		for (const s of view.sentences) {
			const money = [...s.text.matchAll(/\$([\d,]+)\.(\d{2})/g)].map((m) =>
				Number(`${(m[1] ?? "").replaceAll(",", "")}${m[2] ?? ""}`),
			);
			const values = Object.values(s.facts).filter((f): f is number => typeof f === "number");
			for (const cents of money) expect(values.map(Math.abs)).toContain(cents);
		}
	});
});

describe("reading a month from words (MR-410)", () => {
	const read = (text: string, current = "2026-12"): string | undefined => recapMonthFromWords(text, current);
	it("reads a year-month, a name with or without a year, and last or this month", () => {
		expect(read("2026-11")).toBe("2026-11");
		expect(read(" 2026-12 ")).toBe("2026-12");
		expect(read("november")).toBe("2026-11");
		expect(read("Nov")).toBe("2026-11");
		expect(read("SEPT")).toBe("2026-09");
		expect(read("nov 2025")).toBe("2025-11");
		expect(read("November   2025")).toBe("2025-11");
		expect(read("december")).toBe("2026-12");
		expect(read("may")).toBe("2026-05");
		expect(read("last month")).toBe("2026-11");
		expect(read("this month")).toBe("2026-12");
		expect(read("last month", "2026-01")).toBe("2025-12");
	});
	it("takes a name after the current month to be last year's", () => {
		expect(read("december", "2026-11")).toBe("2025-12");
		expect(read("january", "2026-01")).toBe("2026-01");
	});
	it("reads nothing it is unsure of", () => {
		for (const text of [
			"",
			"2027-01",
			"2026-13",
			"2026-00",
			"dec 2027",
			"tomorrow",
			"nov 25",
			"11",
			"next month",
			"novem",
			"2026-1",
		]) {
			expect(read(text), text).toBeUndefined();
		}
	});
});

describe("edges the mutation sweep found (MR-410 to MR-416)", () => {
	const sentence = (view: RecapView, kind: string) => view.sentences.find((s) => s.kind === kind);

	it("breaks a tie in spending by the bigger average, then by name", () => {
		const prior = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"].map((m) =>
			buy(`${m}-05`, 600, "Zed Shop", "shopping"),
		);
		const view = recap([
			...prior,
			buy("2026-11-03", 1_000, "Alpha Shop", "shopping"),
			buy("2026-11-04", 1_000, "Zed Shop", "shopping"),
		]);
		expect(view.stores.map((s) => s.name)).toEqual(["Zed Shop", "Alpha Shop"]);
	});

	it("keeps a month the history began on the first day of, with its spending", () => {
		const view = recap([buy("2026-01-05", 1_000, "Graveside 101", "groceries")], { month: "2026-01" });
		expect(view.state).toBe("ok");
		expect(view.coverage).toBe("full");
		expect(view.compare.state).toBe("not-enough-history");
	});

	it("gives the stores past the top ten their own average", () => {
		const shops = Array.from({ length: 11 }, (_, i) => `Shop ${String.fromCharCode(65 + i)}`);
		const prior = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"].flatMap((m) =>
			shops.map((name) => buy(`${m}-05`, 600, name, "shopping")),
		);
		const now = shops.map((name, i) => buy("2026-11-03", 1_000 + i * 100, name, "shopping"));
		expect(recap([...prior, ...now]).otherStores).toEqual({ count: 1, spentCents: 1_000, averageCents: 600 });
	});

	it("puts the figures of the total in its facts, for one owner, the household, or everyone", () => {
		const everyone = sentence(recap(all()), "total");
		expect(everyone?.facts).toMatchObject({
			owner: null,
			averageCents: 11_500,
			changeCents: 15_000,
		});
		expect(everyone?.facts["changePercent"]).not.toBeNull();
		expect(sentence(recap(all(), { ownerId: "gomez" }), "total")?.facts["owner"]).toBeNull();
		expect(sentence(recap(all(), { ownerId: "household" }), "total")?.facts["owner"]).toBe("household");
		const short = sentence(
			recap([buy("2026-01-05", 1_000, "Graveside 101", "groceries")], { month: "2026-01" }),
			"total",
		);
		expect(short?.facts).toMatchObject({ averageCents: null, changeCents: null, changePercent: null });
	});

	it("says nothing of a new envelope's change, and words each piece of the top store and Flex", () => {
		const view = recap(
			[
				...history(),
				buy("2026-11-03", 90_000, "Paws & Claws", "pets"),
				buy("2026-11-04", 20_000, "Graveside 101", "groceries"),
			],
			{},
			{ envelopes: [...ENVELOPES, weekly("pets", "Pets")] },
		);
		const texts = view.sentences.map((s) => s.text);
		expect(texts.some((t) => t.startsWith("Pets is up"))).toBe(false);
		expect(texts).toContain("Groceries is up $100.00 (100%) on the 6-month average.");
		expect(texts).toContain("Paws & Claws is where the most went: $900.00 in 1 purchase, 82% of the month.");
		expect(sentence(view, "flex")).toBeUndefined();
	});

	it("leaves a change too small for a percent without one, in the total and in an envelope", () => {
		const prior = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"].map((m) =>
			buy(`${m}-05`, 100_000, "Graveside 101", "groceries"),
		);
		const view = recap([...prior, buy("2026-11-05", 100_100, "Graveside 101", "groceries")]);
		const texts = view.sentences.map((s) => s.text);
		expect(texts[0]).toContain("$1.00 more than the 6-month average");
		expect(texts[0]).not.toContain("%)");
		expect(texts).toContain("Groceries is up $1.00 on the 6-month average.");
	});

	it("says who spent the most only for everyone, with two or more owners, and words the household", () => {
		expect(sentence(recap(all(), { ownerId: "gomez" }), "top-spender")).toBeUndefined();
		const one = recap([
			...history().filter((b) => b.owner === "gomez"),
			buy("2026-11-03", 500, "Corner Kiosk", null),
		]);
		expect(one.whoSpent).toHaveLength(1);
		expect(sentence(one, "top-spender")).toBeUndefined();
		const house = recap([
			...history(),
			buy("2026-11-03", 9_000, "Corner Kiosk", null, "household"),
			buy("2026-11-04", 1_000, "Hemlock & Co.", "shopping", "morticia"),
		]);
		expect(sentence(house, "top-spender")).toMatchObject({
			text: "The household's own spending was the biggest: $90.00, 90% of the month.",
			namesPerson: false,
		});
	});
});

describe("a history with no start day on record (MR-410)", () => {
	it("starts at the earliest entry, so the month it began in is a part month", () => {
		const view = recap(
			[
				buy("2026-10-05", 1_000, "Graveside 101", "groceries"),
				buy("2026-11-05", 2_000, "Graveside 101", "groceries"),
			],
			{ month: "2026-11" },
			{ noStart: true },
		);
		expect(view.state).toBe("ok");
		expect(view.compare.state).toBe("not-enough-history");
	});

	it("says who spent the most only when someone spent something", () => {
		const view = recap([...history(), buy("2026-11-03", 100, "Graveside 101", "groceries")], {
			month: "2026-11",
		});
		expect(view.whoSpent.length).toBeGreaterThanOrEqual(2);
		expect(view.sentences.some((s) => s.kind === "top-spender")).toBe(true);
		const quiet = recap(history(), { month: "2026-11" });
		expect(quiet.state).toBe("nothing-spent");
		expect(quiet.sentences.some((s) => s.kind === "top-spender")).toBe(false);
	});
});
