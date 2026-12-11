import { describe, expect, it } from "vitest";
import {
	EMPTY_FIND_FORM,
	FIND_PAGE_DEFAULT,
	FIND_PAGE_MAX,
	FIND_TEXT_MAX,
	NO_ENVELOPE_FILTER,
	NO_FILTERS,
	PRIVATE_DESCRIPTION,
	findChoices,
	findFormCheck,
	findFormIsEmpty,
	findTagsOf,
	mergeFoundDays,
	hasFilters,
	redactLedgerFor,
	searchLedger,
	type Envelope,
	type FindFormText,
	type ForecastEntry,
	type LedgerEntryFacts,
	type LedgerFilters,
	type LedgerFound,
	type LedgerSnapshot,
} from "../src/index.ts";
import { d, entry, ledgerOf, now, weekly } from "./ledger-fixture.ts";

const query = (
	filters: Partial<LedgerFilters> = {},
	paging: { limit?: number; cursor?: string | undefined } = {},
) => ({
	...NO_FILTERS,
	...filters,
	limit: paging.limit ?? FIND_PAGE_DEFAULT,
	...(paging.cursor === undefined ? {} : { cursor: paging.cursor }),
});

const ids = (found: LedgerFound): string[] => found.days.flatMap((day) => day.lines.map((l) => l.id));

const fund: Envelope = {
	id: "trip",
	name: "Beach trip",
	tag: "trip",
	kind: "fund",
	cadence: { kind: "custom", start: d("2026-06-01"), end: d("2026-12-31"), cents: 90_000 },
	private: false,
	createdBy: "gomez",
	builtIn: false,
};

const groceries = weekly("groceries", "Groceries", 22_500);
const shopping = weekly("shopping", "Shopping", 9_000);

/** A small made-up ledger: eight lines over four days, a fund, a person's own lines and one recurring bill. */
function household(): {
	snapshot: LedgerSnapshot;
	byName: Record<string, ForecastEntry>;
} {
	const lines: Record<string, ForecastEntry> = {
		coffee: entry("2026-12-03", -640, {
			id: "coffee",
			note: "Gloom Coffee #eating-out",
			status: "posted",
			parts: [{ envelopeId: "shopping", cents: -640 }],
		}),
		market: entry("2026-12-03", -5_250, {
			id: "market",
			note: "Corner Grocer",
			status: "charged",
			parts: [{ envelopeId: "groceries", cents: -5_250 }],
		}),
		pay: entry("2026-12-02", 310_000, { id: "pay", note: "Paycheck", status: "posted" }),
		hardware: entry("2026-12-02", -3_500, {
			id: "hardware",
			note: "Lurch Hardware",
			status: "pending",
			parts: [{ envelopeId: "shopping", cents: -3_500 }],
		}),
		gift: entry("2026-11-20", -2_240, {
			id: "gift",
			note: "Candles #XMAS #Trip",
			status: "posted",
			parts: [{ envelopeId: "trip", cents: -2_240 }],
		}),
		rent: entry("2026-11-20", -120_000, {
			id: "rent",
			note: "Mortgage payment",
			status: "planned",
			recurring: { itemId: "mortgage", scheduled: d("2026-11-20") },
		}),
		refund: entry("2026-10-15", 1_999, {
			id: "refund",
			note: "Refund from the Gloom store",
			status: "posted",
		}),
		zero: entry("2026-10-15", 0, { id: "zero", note: "Zero line", status: "planned" }),
	};
	const facts: LedgerEntryFacts[] = [
		{ entryId: "coffee", source: "bank", confirmed: true, ownerId: "morticia" },
		{ entryId: "market", source: "typed", confirmed: false, ownerId: "gomez" },
		{ entryId: "gift", source: "typed", confirmed: false, ownerId: "morticia" },
	];
	return {
		snapshot: ledgerOf({
			entries: Object.values(lines),
			facts,
			envelopes: [groceries, shopping, fund],
		}),
		byName: lines,
	};
}

describe("searching the ledger with no filters (MR-196)", () => {
	it("lists every line newest day first, by day, with the count and what went out and came in", () => {
		const { snapshot } = household();
		const found = searchLedger(snapshot, query(), now);
		expect(found.days.map((x) => [x.date, x.dayText, x.lines.length])).toEqual([
			["2026-12-03", "Thu, Dec 3, 2026", 2],
			["2026-12-02", "Wed, Dec 2, 2026", 2],
			["2026-11-20", "Fri, Nov 20, 2026", 2],
			["2026-10-15", "Thu, Oct 15, 2026", 2],
		]);
		// Inside a day: the id, last first.
		expect(ids(found)).toEqual(["market", "coffee", "pay", "hardware", "rent", "gift", "zero", "refund"]);
		expect(found.count).toBe(8);
		expect(found.shown).toBe(8);
		expect(found.outCents).toBe(640 + 5_250 + 3_500 + 2_240 + 120_000);
		expect(found.inCents).toBe(310_000 + 1_999);
		expect(found.nextCursor).toBeUndefined();
		expect(found.countText).toBe("8 matches, $1,316.30 out, $3,119.99 in");
		expect(found.countParts).toEqual([
			"8 matches",
			", ",
			{ cents: 131_630, plain: true },
			" out, ",
			{ cents: 311_999, plain: true },
			" in",
		]);
	});

	it("says what a line is in words: status, envelope, owner, recurring", () => {
		const { snapshot } = household();
		const lines = searchLedger(snapshot, query(), now).days.flatMap((x) => x.lines);
		const line = (id: string) => lines.find((l) => l.id === id);
		expect(line("coffee")).toMatchObject({
			name: "Gloom Coffee #eating-out",
			statusWord: "Posted",
			envelope: "Shopping",
			owner: { id: "morticia", name: "Morticia", avatar: null },
			recurring: false,
			withheld: false,
		});
		expect(line("pay")?.envelope).toBe("No envelope");
		expect(line("pay")?.owner).toBeUndefined();
		expect(line("rent")).toMatchObject({ recurring: true, statusWord: "Planned" });
		expect(line("gift")?.envelope).toBe("Beach trip");
	});

	it("reads no lines as no matches, and one line as 1 match", () => {
		expect(searchLedger(ledgerOf(), query(), now)).toMatchObject({
			count: 0,
			outCents: 0,
			inCents: 0,
			days: [],
			countText: "No matches",
		});
		const { snapshot } = household();
		const one = searchLedger(snapshot, query({ text: "hardware" }), now);
		expect(one.countText).toBe("1 match, $35.00 out, $0.00 in");
	});

	it("names an unknown envelope, a masked one and a nameless line in words", () => {
		const nameless = entry("2026-12-01", -100, {
			id: "nameless",
			note: "  ",
			parts: [{ envelopeId: "gone-for-good", cents: -100 }],
		});
		const secret = weekly("secret", "Surprise", 1_000, { private: true, createdBy: "morticia" });
		const inSecret = entry("2026-12-01", -200, {
			id: "inSecret",
			note: "Present",
			parts: [{ envelopeId: "secret", cents: -200 }],
		});
		const snapshot = ledgerOf({ entries: [nameless, inSecret], envelopes: [secret] });
		const lines = searchLedger(snapshot, query(), now).days.flatMap((x) => x.lines);
		expect(lines.find((l) => l.id === "nameless")).toMatchObject({
			name: "(no name)",
			envelope: "An earlier envelope",
		});
		expect(lines.find((l) => l.id === "inSecret")?.envelope).toBe("Private");
		// The viewer may not pick it in a filter.
		expect(findChoices(snapshot, now).envelopes.map((c) => c.value)).not.toContain("secret");
	});
});

describe("each filter (MR-196)", () => {
	const { snapshot } = household();
	const find = (filters: Partial<LedgerFilters>, extras: { id: string; merchant?: string }[] = []) =>
		ids(searchLedger(snapshot, query(filters), now, extras));

	it("words: every word, any case, part of a word is enough", () => {
		expect(find({ text: "gloom" })).toEqual(["coffee", "refund"]);
		expect(find({ text: "GLOOM COF" })).toEqual(["coffee"]);
		expect(find({ text: "  loom   " })).toEqual(["coffee", "refund"]);
		expect(find({ text: "gloom hardware" })).toEqual([]);
		expect(find({ text: "no such words" })).toEqual([]);
	});

	it("words also read the bank's name for the line (the alias's merchant), and a nameless line reads as it", () => {
		expect(find({ text: "corner store" }, [{ id: "pay", merchant: "Corner Store Payroll" }])).toEqual([
			"pay",
		]);
		const bare = ledgerOf({ entries: [entry("2026-12-01", -100, { id: "bare", note: "" })] });
		const found = searchLedger(bare, query({ text: "payroll" }), now, [
			{ id: "bare", merchant: "Payroll Co" },
		]);
		expect(found.days.at(0)?.lines.at(0)?.name).toBe("Payroll Co");
	});

	it("tag: a word from a #tag in the note, any case, # and hyphens optional, any one of several", () => {
		expect(find({ tag: "eating-out" })).toEqual(["coffee"]);
		expect(find({ tag: "#EATINGOUT" })).toEqual(["coffee"]);
		expect(find({ tag: "xmas" })).toEqual(["gift"]);
		expect(find({ tag: "#trip:12.50" })).toEqual(["gift"]);
		expect(find({ tag: "xmas, eating_out" })).toEqual(["coffee", "gift"]);
		// A word that isn't a tag is not found by a tag search.
		expect(find({ tag: "candles" })).toEqual([]);
		expect(find({ tag: "gloom" })).toEqual([]);
	});

	it("tags are read the way a note's are: findTagsOf", () => {
		expect(findTagsOf("#Bfund #bfund, XMAS:12 eating-out ##x")).toEqual(["bfund", "xmas", "eatingout", "x"]);
		expect(findTagsOf("  ,  ")).toEqual([]);
	});

	it("from and to are days, both ends included", () => {
		expect(find({ from: d("2026-12-02") })).toEqual(["market", "coffee", "pay", "hardware"]);
		expect(find({ to: d("2026-11-20") })).toEqual(["rent", "gift", "zero", "refund"]);
		expect(find({ from: d("2026-11-20"), to: d("2026-12-02") })).toEqual(["pay", "hardware", "rent", "gift"]);
		expect(find({ from: d("2026-12-03"), to: d("2026-12-03") })).toEqual(["market", "coffee"]);
	});

	it("smallest and largest amount are sizes in cents, both ends included, whichever way the money goes", () => {
		expect(find({ minCents: 3_500, maxCents: 5_250 })).toEqual(["market", "hardware"]);
		expect(find({ minCents: 120_000 })).toEqual(["pay", "rent"]);
		expect(find({ maxCents: 640 })).toEqual(["coffee", "zero"]);
		expect(find({ minCents: 1_999, maxCents: 1_999 })).toEqual(["refund"]);
		expect(find({ minCents: 3_500, maxCents: 3_499 })).toEqual([]);
	});

	it("money out, money in: a $0.00 line is neither", () => {
		expect(find({ direction: "in" })).toEqual(["pay", "refund"]);
		expect(find({ direction: "out" })).toEqual(["market", "coffee", "hardware", "rent", "gift"]);
		expect(find({ direction: "any" })).toHaveLength(8);
	});

	it("envelope: one of the household's (a fund too), or no envelope", () => {
		expect(find({ envelope: "shopping" })).toEqual(["coffee", "hardware"]);
		expect(find({ envelope: "trip" })).toEqual(["gift"]);
		expect(find({ envelope: NO_ENVELOPE_FILTER })).toEqual(["pay", "rent", "zero", "refund"]);
		expect(find({ envelope: "nothing-like-it" })).toEqual([]);
	});

	it("owner: a person, or the household", () => {
		expect(find({ owner: "morticia" })).toEqual(["coffee", "gift"]);
		expect(find({ owner: "gomez" })).toEqual(["market"]);
		expect(find({ owner: "household" })).toEqual(["pay", "hardware", "rent", "zero", "refund"]);
	});

	it("status", () => {
		expect(find({ status: "posted" })).toEqual(["coffee", "pay", "gift", "refund"]);
		expect(find({ status: "pending" })).toEqual(["hardware"]);
		expect(find({ status: "planned" })).toEqual(["rent", "zero"]);
		expect(find({ status: "charged" })).toEqual(["market"]);
	});

	it("recurring: only a line that stands for a recurring item's day", () => {
		expect(find({ recurring: true })).toEqual(["rent"]);
	});

	it("filters narrow each other: every one has to agree", () => {
		expect(find({ text: "gloom", direction: "out", status: "posted", owner: "morticia" })).toEqual([
			"coffee",
		]);
		expect(find({ text: "gloom", direction: "in" })).toEqual(["refund"]);
		expect(find({ text: "gloom", direction: "in", owner: "morticia" })).toEqual([]);
		expect(find({ tag: "xmas", envelope: "trip", minCents: 2_000, from: d("2026-11-01") })).toEqual(["gift"]);
		expect(find({ tag: "xmas", envelope: "shopping" })).toEqual([]);
	});
});

describe("paging by cursor (MR-196)", () => {
	const { snapshot } = household();

	it("a page holds the limit, says where the next starts, and the totals cover every match", () => {
		const first = searchLedger(snapshot, query({}, { limit: 3 }), now);
		expect(ids(first)).toEqual(["market", "coffee", "pay"]);
		expect(first.shown).toBe(3);
		expect(first.count).toBe(8);
		expect(first.inCents).toBe(311_999);
		expect(first.nextCursor).toBe("2026-12-02|pay");
		const second = searchLedger(snapshot, query({}, { limit: 3, cursor: first.nextCursor }), now);
		expect(ids(second)).toEqual(["hardware", "rent", "gift"]);
		expect(second.count).toBe(8);
		expect(second.outCents).toBe(first.outCents);
		const third = searchLedger(snapshot, query({}, { limit: 3, cursor: second.nextCursor }), now);
		expect(ids(third)).toEqual(["zero", "refund"]);
		expect(third.nextCursor).toBeUndefined();
	});

	it("a day is split across pages, grouped on each", () => {
		const first = searchLedger(snapshot, query({}, { limit: 1 }), now);
		expect(first.days).toHaveLength(1);
		const second = searchLedger(snapshot, query({}, { limit: 1, cursor: first.nextCursor }), now);
		expect(second.days.at(0)?.date).toBe("2026-12-03");
		expect(ids(second)).toEqual(["coffee"]);
	});

	it("a line added on the cursor's own day is not skipped or repeated", () => {
		const after = "2026-12-03|market";
		expect(ids(searchLedger(snapshot, query({}, { cursor: after }), now)).at(0)).toBe("coffee");
		expect(ids(searchLedger(snapshot, query({}, { cursor: "2026-12-03|coffee" }), now)).at(0)).toBe("pay");
	});

	it("the limit is kept between 1 and the most a page holds", () => {
		const big = household();
		const many = Array.from({ length: FIND_PAGE_MAX + 20 }, (_, i) =>
			entry("2026-12-01", -100, { id: `m${String(1000 + i)}`, note: "Many" }),
		);
		const snap = ledgerOf({ entries: many });
		expect(searchLedger(snap, query({}, { limit: 100_000 }), now).shown).toBe(FIND_PAGE_MAX);
		expect(searchLedger(snap, query({}, { limit: 0 }), now).shown).toBe(1);
		expect(searchLedger(snap, query({}, { limit: -4 }), now).shown).toBe(1);
		expect(searchLedger(snap, query({}, { limit: 2.9 }), now).shown).toBe(2);
		expect(big.snapshot.ledger.entries).toHaveLength(8);
	});

	it("a cursor that is not one reads the first page", () => {
		expect(ids(searchLedger(snapshot, query({}, { cursor: "garbage" }), now))).toHaveLength(8);
		expect(ids(searchLedger(snapshot, query({}, { cursor: "|x" }), now))).toHaveLength(8);
		// A day with no bar after it is not a cursor either.
		expect(ids(searchLedger(snapshot, query({}, { cursor: "2026-12-03x" }), now))).toHaveLength(8);
		expect(ids(searchLedger(snapshot, query({}, { cursor: "2026-13-40|x" }), now))).toHaveLength(8);
	});
});

describe("privacy: a line the viewer may not read stays unread (MR-197)", () => {
	const secretNote = "Surprise ring #xmas for Morticia";
	const secret = entry("2026-12-01", -45_000, {
		id: "ring",
		note: secretNote,
		parts: [{ envelopeId: "shopping", cents: -45_000 }],
	});
	const open = entry("2026-12-01", -700, { id: "open", note: "Gloom Coffee" });
	const facts: LedgerEntryFacts[] = [
		{ entryId: "ring", source: "typed", confirmed: false, privateBy: "morticia", ownerId: "morticia" },
	];
	// What a snapshot holds when nothing has redacted it: the worst case, so the test shows the search itself keeps the note out.
	const raw = (viewerId: string): LedgerSnapshot =>
		ledgerOf({ entries: [secret, open], facts, envelopes: [shopping], viewerId });

	it("searching the hidden note, its tag or the bank's name for it finds nothing", () => {
		const snapshot = raw("gomez");
		const extras = [{ id: "ring", merchant: "Jewel Box Ltd" }];
		for (const filters of [
			{ text: "surprise" },
			{ text: "ring" },
			{ text: "morticia" },
			{ text: "jewel" },
			{ text: "Surprise ring" },
			{ tag: "xmas" },
		]) {
			expect(searchLedger(snapshot, query(filters), now, extras).count).toBe(0);
		}
	});

	it("it is found as what the Ledger shows: Private transaction, with its amount, day, envelope and owner", () => {
		const snapshot = raw("gomez");
		const found = searchLedger(snapshot, query({ text: "private" }), now, [
			{ id: "ring", merchant: "Jewel Box" },
		]);
		expect(found.days.flatMap((x) => x.lines)).toEqual([
			{
				id: "ring",
				date: "2026-12-01",
				name: PRIVATE_DESCRIPTION,
				withheld: true,
				amountCents: -45_000,
				status: "charged",
				statusWord: "Charged",
				envelope: "Shopping",
				owner: { id: "morticia", name: "Morticia", avatar: null },
				recurring: false,
			},
		]);
		// The totals count it: its amount is what the Ledger shows everyone.
		expect(searchLedger(snapshot, query({ minCents: 40_000 }), now).outCents).toBe(45_000);
		expect(
			JSON.stringify(searchLedger(snapshot, query(), now, [{ id: "ring", merchant: "Jewel Box" }])),
		).not.toMatch(/Surprise|Jewel|xmas/i);
	});

	it("the same holds on a snapshot the server already redacted", () => {
		const snapshot = redactLedgerFor(raw("gomez"), "gomez");
		expect(searchLedger(snapshot, query({ text: "surprise" }), now).count).toBe(0);
		expect(searchLedger(snapshot, query({ text: "private" }), now).count).toBe(1);
	});

	it("the person who made it Private reads and searches it as usual", () => {
		const snapshot = raw("morticia");
		const found = searchLedger(snapshot, query({ text: "surprise" }), now, [
			{ id: "ring", merchant: "Jewel Box" },
		]);
		expect(ids(found)).toEqual(["ring"]);
		expect(found.days.at(0)?.lines.at(0)).toMatchObject({ name: secretNote, withheld: false });
		expect(
			ids(searchLedger(snapshot, query({ text: "jewel" }), now, [{ id: "ring", merchant: "Jewel Box" }])),
		).toEqual(["ring"]);
		expect(ids(searchLedger(snapshot, query({ tag: "xmas" }), now))).toEqual(["ring"]);
	});

	it("a line the server marks hidden never matches on the bank's name", () => {
		const snapshot = ledgerOf({ entries: [open] });
		expect(
			searchLedger(snapshot, query({ text: "acme" }), now, [{ id: "open", merchant: "Acme", hidden: true }])
				.count,
		).toBe(0);
		expect(
			searchLedger(snapshot, query({ text: "acme" }), now, [{ id: "open", merchant: "Acme" }]).count,
		).toBe(1);
		expect(
			searchLedger(snapshot, query({ text: "gloom" }), now, [{ id: "open", merchant: "Acme", hidden: true }])
				.count,
		).toBe(1);
	});
});

describe("the form (MR-198)", () => {
	it("makes the filters from what was typed: trimmed, amounts in dollars as whole cents", () => {
		const checked = findFormCheck({
			text: "  gift   card ",
			tag: " #xmas ",
			from: "2026-01-02",
			to: "2026-03-04",
			min: "$1,200.50",
			max: "3000",
			direction: "out",
			envelope: "groceries",
			owner: "morticia",
			status: "posted",
			recurring: true,
		});
		expect(checked).toEqual({
			ok: true,
			filters: {
				text: "gift card",
				tag: "#xmas",
				from: "2026-01-02",
				to: "2026-03-04",
				minCents: 120_050,
				maxCents: 300_000,
				direction: "out",
				envelope: "groceries",
				owner: "morticia",
				status: "posted",
				recurring: true,
			},
		});
	});

	it("an empty form makes no filters at all", () => {
		const checked = findFormCheck(EMPTY_FIND_FORM);
		expect(checked).toEqual({ ok: true, filters: NO_FILTERS });
		expect(checked.ok && hasFilters(checked.filters)).toBe(false);
	});

	it("leaves out an empty day or amount, and takes $0 and the same day for both ends", () => {
		const open = findFormCheck({ ...EMPTY_FIND_FORM, min: "0", from: "2026-05-05", to: "2026-05-05" });
		expect(open.ok && open.filters).toMatchObject({ minCents: 0, from: "2026-05-05", to: "2026-05-05" });
		const none = findFormCheck(EMPTY_FIND_FORM);
		expect(none.ok && "minCents" in none.filters).toBe(false);
		expect(none.ok && "from" in none.filters).toBe(false);
	});

	it("words each mistake on its own field, in the form's order, and focuses the first", () => {
		const checked = findFormCheck({
			...EMPTY_FIND_FORM,
			text: "x".repeat(FIND_TEXT_MAX + 1),
			tag: "y".repeat(FIND_TEXT_MAX + 1),
			from: "2026-13-01",
			to: "soon",
			min: "-5",
			max: "1.234",
		});
		expect(checked).toMatchObject({
			ok: false,
			firstField: "text",
			summary: "Nothing was searched. Fix the 6 marked fields and try again.",
		});
		expect(!checked.ok && checked.problems.map((p) => [p.field, p.message])).toEqual([
			["text", "Keep the words under 100 characters."],
			["from", "Use a real day, like 2026-11-30."],
			["to", "Use a real day, like 2026-11-30."],
			["min", "Enter an amount in dollars and cents, like 12.50."],
			["max", "Enter an amount in dollars and cents, like 12.50."],
			["tag", "Keep the tag under 100 characters."],
		]);
		expect(findFormCheck({ ...EMPTY_FIND_FORM, text: "x".repeat(FIND_TEXT_MAX) }).ok).toBe(true);
		expect(findFormCheck({ ...EMPTY_FIND_FORM, tag: "y".repeat(FIND_TEXT_MAX) }).ok).toBe(true);
	});

	it("refuses a last day before the first, and a largest amount under the smallest, each on its own field", () => {
		const days = findFormCheck({ ...EMPTY_FIND_FORM, from: "2026-05-06", to: "2026-05-05" });
		expect(days).toMatchObject({
			ok: false,
			firstField: "to",
			summary: "Nothing was searched. Fix the 1 marked field and try again.",
		});
		expect(!days.ok && days.problems).toEqual([
			{ field: "to", message: "The last day can't be before the first day." },
		]);
		const money = findFormCheck({ ...EMPTY_FIND_FORM, min: "10.01", max: "10" });
		expect(!money.ok && money.problems).toEqual([
			{ field: "max", message: "The largest amount can't be less than the smallest." },
		]);
		expect(findFormCheck({ ...EMPTY_FIND_FORM, min: "10", max: "10.00" }).ok).toBe(true);
	});

	it("refuses an amount too big to be real", () => {
		const big = findFormCheck({ ...EMPTY_FIND_FORM, max: String(10 ** 7) + ".01" });
		expect(!big.ok && big.problems).toEqual([{ field: "max", message: "That amount is too big." }]);
		expect(findFormCheck({ ...EMPTY_FIND_FORM, max: String(10 ** 7) }).ok).toBe(true);
	});

	it("hasFilters is true for each thing set", () => {
		const set: Partial<LedgerFilters>[] = [
			{ text: "a" },
			{ tag: "a" },
			{ from: d("2026-01-01") },
			{ to: d("2026-01-01") },
			{ minCents: 0 },
			{ maxCents: 0 },
			{ direction: "in" },
			{ envelope: "x" },
			{ owner: "x" },
			{ status: "posted" },
			{ recurring: true },
		];
		for (const filters of set) expect(hasFilters({ ...NO_FILTERS, ...filters })).toBe(true);
	});
});

describe("the choices (MR-198)", () => {
	it("offers any, none, then every envelope the viewer may see, and anyone, the household, then each person", () => {
		const { snapshot } = household();
		const choices = findChoices(snapshot, now);
		expect(choices.envelopes.map((c) => c.value)).toEqual([
			"",
			NO_ENVELOPE_FILTER,
			"groceries",
			"shopping",
			"trip",
		]);
		expect(choices.envelopes.map((c) => c.label)).toEqual([
			"Any envelope",
			"No envelope",
			"Groceries",
			"Shopping",
			"Beach trip",
		]);
		expect(choices.owners).toEqual([
			{ value: "", label: "Anyone" },
			{ value: "household", label: "The household" },
			{ value: "gomez", label: "Gomez" },
			{ value: "morticia", label: "Morticia" },
		]);
	});
});

describe("reading pages one after another (MR-199)", () => {
	const { snapshot } = household();

	it("puts the pages back together: a day a page split is one day, nothing twice", () => {
		const first = searchLedger(snapshot, query({}, { limit: 1 }), now);
		const second = searchLedger(snapshot, query({}, { limit: 3, cursor: first.nextCursor }), now);
		const all = searchLedger(snapshot, query({}, { limit: 4 }), now);
		expect(mergeFoundDays(first.days, second.days)).toEqual(all.days);
		// The same page twice adds nothing.
		expect(mergeFoundDays(all.days, second.days)).toEqual(all.days);
		expect(mergeFoundDays([], first.days)).toEqual(first.days);
		expect(mergeFoundDays(first.days, [])).toEqual(first.days);
	});
});

describe("an empty form (MR-198)", () => {
	it("is empty with nothing typed or chosen, and not with any one thing", () => {
		expect(findFormIsEmpty(EMPTY_FIND_FORM)).toBe(true);
		expect(findFormIsEmpty({ ...EMPTY_FIND_FORM, text: "  ", tag: " ", min: " ", max: " " })).toBe(true);
		const set: Partial<FindFormText>[] = [
			{ text: "a" },
			{ tag: "a" },
			{ from: "2026-01-01" },
			{ to: "2026-01-01" },
			{ min: "0" },
			{ max: "0" },
			{ direction: "out" },
			{ envelope: "x" },
			{ owner: "x" },
			{ status: "posted" },
			{ recurring: true },
		];
		for (const change of set) expect(findFormIsEmpty({ ...EMPTY_FIND_FORM, ...change })).toBe(false);
	});
});

describe("review fixes: hidden envelopes, tags, amounts, speed (MR-196 to MR-199)", () => {
	const hiddenEnvelope = weekly("private-1", "Surprise", 5_000, { private: true, createdBy: "morticia" });
	const sealed = entry("2026-12-01", -800, {
		id: "sealed",
		note: "Dinner",
		parts: [{ envelopeId: "private-1", cents: -800 }],
	});
	const openLine = entry("2026-12-01", -300, {
		id: "open",
		note: "Coffee",
		parts: [{ envelopeId: "shopping", cents: -300 }],
	});

	it("an opaque private-N envelope id never groups or totals another person's private envelope", () => {
		const snapshot = ledgerOf({ entries: [sealed, openLine], envelopes: [shopping, hiddenEnvelope] });
		const found = searchLedger(snapshot, query({ envelope: "private-1" }), now);
		expect(found).toMatchObject({ count: 0, outCents: 0, inCents: 0, countText: "No matches" });
		// It is still one line of the whole ledger, called Private, and the creator's own id still works for the creator.
		expect(ids(searchLedger(snapshot, query(), now))).toEqual(["sealed", "open"]);
		expect(searchLedger(snapshot, query(), now).days.at(0)?.lines.at(0)?.envelope).toBe("Private");
		const hers = ledgerOf({
			entries: [sealed, openLine],
			envelopes: [shopping, hiddenEnvelope],
			viewerId: "morticia",
		});
		expect(ids(searchLedger(hers, query({ envelope: "private-1" }), now))).toEqual(["sealed"]);
	});

	it("a tag made only of marks (# or a comma) is a mistake on the Tag field, not 'matches all'", () => {
		for (const tag of ["#", ",", " # , ## ", ":"]) {
			const checked = findFormCheck({ ...EMPTY_FIND_FORM, tag });
			expect(checked.ok, JSON.stringify(tag)).toBe(false);
			expect(!checked.ok && checked.problems).toEqual([
				{ field: "tag", message: "Type a word from a #tag, like bfund." },
			]);
		}
		expect(findFormCheck({ ...EMPTY_FIND_FORM, tag: "#a" }).ok).toBe(true);
		expect(findFormCheck({ ...EMPTY_FIND_FORM, tag: "" }).ok).toBe(true);
		// Asked anyway (a request that skipped the form), it finds nothing rather than everything.
		const { snapshot } = household();
		expect(searchLedger(snapshot, query({ tag: "#" }), now).count).toBe(0);
	});

	it("an amount with a comma before exactly two digits at the end is refused, not read as thousands", () => {
		for (const text of ["12,50", "$12,50", "1,234,56", " 7,05 "]) {
			for (const field of ["min", "max"] as const) {
				const checked = findFormCheck({ ...EMPTY_FIND_FORM, [field]: text });
				expect(!checked.ok && checked.problems, text).toEqual([
					{ field, message: "Use a point for the cents, like 12.50." },
				]);
			}
		}
		const thousands = findFormCheck({ ...EMPTY_FIND_FORM, min: "1,250", max: "$2,000.50" });
		expect(thousands.ok && [thousands.filters.minCents, thousands.filters.maxCents]).toEqual([
			125_000, 200_050,
		]);
		// Exactly two digits is the rule: one digit after a comma is left to the shared reader (12,5 is $125).
		const one = findFormCheck({ ...EMPTY_FIND_FORM, min: "12,5" });
		expect(one.ok && one.filters.minCents).toBe(12_500);
		expect(findFormCheck({ ...EMPTY_FIND_FORM, min: "12.50" }).ok).toBe(true);
	});

	it("when a line has two sets of facts the first one is the line's, as the scan it replaced read them", () => {
		const line = entry("2026-12-01", -100, { id: "twice", note: "Twice" });
		const snapshot = {
			...ledgerOf({ entries: [line] }),
			entryFacts: [
				{ entryId: "twice", source: "typed" as const, confirmed: false, ownerId: "morticia" },
				{ entryId: "twice", source: "typed" as const, confirmed: false, ownerId: "gomez" },
			],
		};
		expect(ids(searchLedger(snapshot, query({ owner: "morticia" }), now))).toEqual(["twice"]);
		expect(ids(searchLedger(snapshot, query({ owner: "gomez" }), now))).toEqual([]);
	});

	it("a cursor whose line id holds a bar still pages: the id is everything after the first bar", () => {
		const lines = ["x|3", "x|2", "x|1"].map((id) => entry("2026-12-03", -100, { id, note: id }));
		const snapshot = ledgerOf({ entries: lines });
		const first = searchLedger(snapshot, query({}, { limit: 1 }), now);
		expect(ids(first)).toEqual(["x|3"]);
		expect(first.nextCursor).toBe("2026-12-03|x|3");
		const second = searchLedger(snapshot, query({}, { limit: 1, cursor: first.nextCursor }), now);
		expect(ids(second)).toEqual(["x|2"]);
		const third = searchLedger(snapshot, query({}, { limit: 1, cursor: second.nextCursor }), now);
		expect(ids(third)).toEqual(["x|1"]);
		expect(third.nextCursor).toBeUndefined();
	});

	it("reads each line's facts once: a few thousand lines with facts cost a few reads each, not a scan each", () => {
		const count = 5_000;
		const lines = Array.from({ length: count }, (_, i) =>
			entry("2026-12-01", -100 - i, { id: `bulk-${String(i)}`, note: `Line ${String(i)}` }),
		);
		const facts: LedgerEntryFacts[] = lines.map((line) => ({
			entryId: line.id,
			source: "bank",
			confirmed: true,
			ownerId: "gomez",
		}));
		let reads = 0;
		const counted = new Proxy(facts, {
			get(target, property, receiver) {
				if (typeof property === "string" && /^\d+$/.test(property)) reads += 1;
				return Reflect.get(target, property, receiver) as unknown;
			},
		});
		const snapshot = { ...ledgerOf({ entries: lines }), entryFacts: counted };
		const started = performance.now();
		const found = searchLedger(snapshot, query({ text: "4999" }), now);
		expect(performance.now() - started).toBeLessThan(3_000);
		expect(found.count).toBe(1);
		expect(reads).toBeLessThanOrEqual(count * 3);
	});
});
