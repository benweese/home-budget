import { describe, expect, it } from "vitest";
import {
	BULK_FIX_MAX,
	BULK_REASONS,
	bulkEnvelopeChoices,
	bulkFixAnswer,
	bulkFixCheck,
	bulkFixPreview,
	bulkFixSummary,
	bulkRuleMerchant,
	bulkUndoSummary,
	EMPTY_SEARCH_FORM,
	ledgerSearch,
	ledgerSearchFilter,
	NO_ENVELOPE_FILTER,
	pickedWords,
	SEARCH_MINUS,
	SEARCH_PAGE_DEFAULT,
	SEARCH_PAGE_MAX,
	SEARCH_TEXT_MAX,
	SEARCH_WORDS,
	searchAmount,
	searchDayText,
	searchEnvelopeChoices,
	searchFormCheck,
	searchTagsOf,
	tallyBulk,
	type BulkLineResult,
	type Envelope,
	type ForecastEntry,
	type LedgerEntryFacts,
	type LedgerSearchQuery,
	type LedgerSnapshot,
	type PickedRow,
	type SearchableLine,
} from "../src/index.ts";
import { d, entry, ledgerOf, now, weekly } from "./ledger-fixture.ts";

const query = (extra: Partial<LedgerSearchQuery> = {}): LedgerSearchQuery => ({
	q: "",
	tag: "",
	envelope: "",
	direction: "any",
	offset: 0,
	limit: SEARCH_PAGE_DEFAULT,
	...extra,
});

const line = (
	id: string,
	date: string,
	cents: number,
	note: string,
	envelopeIds: string[] = [],
): SearchableLine => ({
	id,
	date: d(date),
	amountCents: cents,
	note,
	envelopeIds,
});

describe("the search form (MR-180)", () => {
	it("makes the first page's query from what was typed, trimmed", () => {
		const checked = searchFormCheck({
			q: "  gift   card ",
			tag: " #xmas ",
			from: "2026-01-02",
			to: "2026-03-04",
			envelope: "groceries",
			direction: "out",
		});
		expect(checked).toEqual({
			ok: true,
			query: {
				q: "gift card",
				tag: "#xmas",
				from: "2026-01-02",
				to: "2026-03-04",
				envelope: "groceries",
				direction: "out",
				offset: 0,
				limit: SEARCH_PAGE_DEFAULT,
			},
		});
	});

	it("leaves out an empty day and accepts the same day for both ends", () => {
		const open = searchFormCheck(EMPTY_SEARCH_FORM);
		expect(open.ok && "from" in open.query).toBe(false);
		expect(open.ok && "to" in open.query).toBe(false);
		expect(searchFormCheck({ ...EMPTY_SEARCH_FORM, from: "2026-05-05", to: "2026-05-05" }).ok).toBe(true);
	});

	it("words each mistake on its own field and focuses the first", () => {
		const checked = searchFormCheck({
			...EMPTY_SEARCH_FORM,
			q: "x".repeat(SEARCH_TEXT_MAX + 1),
			tag: "y".repeat(SEARCH_TEXT_MAX + 1),
			from: "2026-13-01",
			to: "soon",
		});
		expect(checked).toMatchObject({
			ok: false,
			firstField: "q",
			summary: "Nothing was searched. Fix the 4 marked fields and try again.",
		});
		expect(!checked.ok && checked.problems.map((p) => [p.field, p.message])).toEqual([
			["q", "Keep the words under 100 characters."],
			["tag", "Keep the tags under 100 characters."],
			["from", "Use a real day, like 2026-11-30."],
			["to", "Use a real day, like 2026-11-30."],
		]);
		// Exactly the limit is fine.
		expect(searchFormCheck({ ...EMPTY_SEARCH_FORM, q: "x".repeat(SEARCH_TEXT_MAX) }).ok).toBe(true);
	});

	it("refuses a last day before the first, on the last day's field, and says 1 field", () => {
		const checked = searchFormCheck({ ...EMPTY_SEARCH_FORM, from: "2026-05-06", to: "2026-05-05" });
		expect(checked).toMatchObject({
			ok: false,
			firstField: "to",
			summary: "Nothing was searched. Fix the 1 marked field and try again.",
		});
		expect(!checked.ok && checked.problems).toEqual([
			{ field: "to", message: "The last day can't be before the first day." },
		]);
	});
});

describe("the form's length limits", () => {
	it("takes exactly the longest words and tags, and refuses one more", () => {
		const longest = "a".repeat(SEARCH_TEXT_MAX);
		expect(searchFormCheck({ ...EMPTY_SEARCH_FORM, q: longest, tag: longest }).ok).toBe(true);
		const over = searchFormCheck({ ...EMPTY_SEARCH_FORM, q: `${longest}a`, tag: `${longest}a` });
		expect(!over.ok && over.problems.map((p) => p.field)).toEqual(["q", "tag"]);
		expect(SEARCH_PAGE_DEFAULT).toBe(50);
	});
});

describe("tags typed in the form", () => {
	it("reads #tags, words, commas, an amount part and case, once each", () => {
		expect(searchTagsOf("#bfund, #XMAS bfund #eating-out:12.50")).toEqual(["bfund", "xmas", "eatingout"]);
		expect(searchTagsOf("  ")).toEqual([]);
		expect(searchTagsOf("#a:b:c :x #:")).toEqual(["a"]);
		expect(searchTagsOf(":".repeat(5000))).toEqual([]);
		expect(searchTagsOf("##a")).toEqual(["a"]);
	});
});

describe("the filter (MR-180)", () => {
	const lines = [
		line("a", "2026-03-01", -1_000, "Gift card #xmas"),
		line("b", "2026-03-05", -2_000, "Venmo - dinner #bfund", ["fun"]),
		line("c", "2026-03-05", 5_000, "Refund Gift card #xmas:5", ["fun"]),
		line("d", "2026-02-20", -300, "Coffee #xmasparty"),
		line("e", "2026-03-09", -400, "Coffee"),
		{ ...line("f", "2026-03-09", 0, "Zero line"), merchant: "GIFT SHOP LLC" },
	];
	const ids = (page: { readonly lines: readonly SearchableLine[] }): string[] => page.lines.map((l) => l.id);

	it("returns everything newest first, then by id descending, with nothing asked", () => {
		expect(ids(ledgerSearchFilter(lines, query()))).toEqual(["f", "e", "c", "b", "a", "d"]);
	});

	it("puts lines of one day in descending id order whatever order they came in", () => {
		const same = [
			line("a", "2026-03-05", -1, "One"),
			line("c", "2026-03-05", -1, "Three"),
			line("b", "2026-03-05", -1, "Two"),
		];
		expect(ids(ledgerSearchFilter(same, query()))).toEqual(["c", "b", "a"]);
		expect(ids(ledgerSearchFilter([...same].reverse(), query()))).toEqual(["c", "b", "a"]);
	});

	it("matches every word against the note or the bank's merchant, in any case", () => {
		expect(ids(ledgerSearchFilter(lines, query({ q: "gift" })))).toEqual(["f", "c", "a"]);
		expect(ids(ledgerSearchFilter(lines, query({ q: "GIFT card" })))).toEqual(["c", "a"]);
		expect(ids(ledgerSearchFilter(lines, query({ q: "gift nope" })))).toEqual([]);
	});

	it("matches a whole #tag, any of several, ignoring case, _ and -, and never a longer tag", () => {
		expect(ids(ledgerSearchFilter(lines, query({ tag: "#xmas" })))).toEqual(["c", "a"]);
		expect(ids(ledgerSearchFilter(lines, query({ tag: "xmas #bfund" })))).toEqual(["c", "b", "a"]);
		expect(ids(ledgerSearchFilter(lines, query({ tag: "#XMAS_PARTY" })))).toEqual(["d"]);
		const hyphen = [line("h", "2026-03-01", -1, "Pizza #eating-out")];
		expect(ids(ledgerSearchFilter(hyphen, query({ tag: "eating_out" })))).toEqual(["h"]);
	});

	it("keeps a day range inclusive at both ends, and either end alone", () => {
		expect(ids(ledgerSearchFilter(lines, query({ from: d("2026-03-05"), to: d("2026-03-05") })))).toEqual([
			"c",
			"b",
		]);
		expect(ids(ledgerSearchFilter(lines, query({ from: d("2026-03-06") })))).toEqual(["f", "e"]);
		expect(ids(ledgerSearchFilter(lines, query({ to: d("2026-02-28") })))).toEqual(["d"]);
	});

	it("filters by envelope, by none, and by direction (zero is neither out nor in)", () => {
		expect(ids(ledgerSearchFilter(lines, query({ envelope: "fun" })))).toEqual(["c", "b"]);
		expect(ids(ledgerSearchFilter(lines, query({ envelope: NO_ENVELOPE_FILTER })))).toEqual([
			"f",
			"e",
			"a",
			"d",
		]);
		expect(ids(ledgerSearchFilter(lines, query({ direction: "out" })))).toEqual(["e", "b", "a", "d"]);
		expect(ids(ledgerSearchFilter(lines, query({ direction: "in" })))).toEqual(["c"]);
	});

	it("combines the filters", () => {
		expect(
			ids(ledgerSearchFilter(lines, query({ tag: "xmas", direction: "out", envelope: "none" }))),
		).toEqual(["a"]);
	});

	it("pages: offset and limit, the next offset only while more is left, and a limit kept between 1 and the max", () => {
		const first = ledgerSearchFilter(lines, query({ limit: 4 }));
		expect(ids(first)).toEqual(["f", "e", "c", "b"]);
		expect(first).toMatchObject({ total: 6, offset: 0, limit: 4, nextOffset: 4 });
		const second = ledgerSearchFilter(lines, query({ limit: 4, offset: 4 }));
		expect(ids(second)).toEqual(["a", "d"]);
		expect(second.nextOffset).toBeUndefined();
		expect(ledgerSearchFilter(lines, query({ limit: 6 })).nextOffset).toBeUndefined();
		expect(ledgerSearchFilter(lines, query({ limit: 0 })).limit).toBe(1);
		expect(ledgerSearchFilter(lines, query({ limit: 9_999 })).limit).toBe(SEARCH_PAGE_MAX);
		expect(ledgerSearchFilter(lines, query({ offset: -5 })).offset).toBe(0);
		expect(SEARCH_PAGE_MAX).toBe(200);
	});
});

describe("money in the rows", () => {
	it("writes money out with U+2212 and money in with no sign", () => {
		expect(searchAmount(-640)).toEqual({ text: "−$6.40", direction: "out" });
		expect(searchAmount(125_000)).toEqual({ text: "$1,250.00", direction: "in" });
		expect(searchAmount(0)).toEqual({ text: "$0.00", direction: "zero" });
		expect(SEARCH_MINUS).toBe("−");
	});
	it("spells the year of a day", () => {
		expect(searchDayText(d("2026-12-15"))).toBe("Tue, Dec 15, 2026");
	});
});

// ---------------------------------------------------------------------------------------------------------------
// The rows, on a snapshot

const groceries = weekly("groceries", "Groceries", 15_000);
const shopping = weekly("shopping", "Shopping", 10_000);
const custom = (
	id: string,
	name: string,
	start: string,
	end: string,
	extra: Partial<Envelope> = {},
): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "custom", start: d(start), end: d(end), cents: 30_000 },
	private: false,
	createdBy: "gomez",
	builtIn: false,
	...extra,
});
const xmas = custom("xmas", "Christmas", "2026-11-20", "2026-12-31", { closedOn: d("2026-12-02") });
const oldFund = custom("old", "Old fund", "2025-01-01", "2025-02-28", { closedOn: d("2025-02-28") });
const later = custom("later", "Later fund", "2026-12-10", "2026-12-31");
const hers = custom("hers", "Her surprise", "2026-11-01", "2026-12-31", {
	private: true,
	createdBy: "morticia",
});
const envelopes = [groceries, shopping, xmas, oldFund, later, hers];

const bank = (id: string, date: string, cents: number, note: string, extra: Partial<ForecastEntry> = {}) => ({
	entry: { id, date: d(date), amountCents: cents, status: "posted" as const, note, parts: [], ...extra },
	facts: { entryId: id, source: "bank" as const, confirmed: true } satisfies LedgerEntryFacts,
});

const rows = [
	bank("old1", "2026-01-10", -1_250, "Gift card #xmas"),
	bank("old2", "2026-01-12", -2_000, "Gift card #bfund"),
	bank("new1", "2026-11-25", -3_000, "Gift card #xmas"),
	bank("inc", "2026-11-26", 9_000, "Paycheck"),
	bank("grocer", "2026-11-27", -4_500, "Grocer", { parts: [{ envelopeId: "groceries", cents: 4_500 }] }),
	bank("split", "2026-11-28", -5_000, "Split", {
		parts: [
			{ envelopeId: "groceries", cents: 2_500 },
			{ envelopeId: "shopping", cents: 2_500 },
		],
	}),
	bank("secret", "2026-11-29", -700, "Her gift #hers", { parts: [{ envelopeId: "hers", cents: 700 }] }),
	bank("hidden", "2026-11-30", -800, "Private transaction"),
];
const snapshotOf = (viewerId = "gomez"): LedgerSnapshot => ({
	...ledgerOf({ entries: rows.map((r) => r.entry), facts: rows.map((r) => r.facts), envelopes, viewerId }),
	entryFacts: rows.map((r) => (r.entry.id === "hidden" ? { ...r.facts, privateBy: "morticia" } : r.facts)),
});
const extras = rows.map((r) => ({ id: r.entry.id, updatedAt: `v-${r.entry.id}` }));
const search = (extra: Partial<LedgerSearchQuery> = {}, viewerId = "gomez") =>
	ledgerSearch(snapshotOf(viewerId), extras, query(extra), now);

describe("ledgerSearch (MR-180)", () => {
	it("finds old lines the Ledger doesn't show, newest first, with their day spelled out", () => {
		const answer = search({ tag: "#xmas #bfund" });
		expect(answer.rows.map((r) => [r.id, r.dayText, r.updatedAt])).toEqual([
			["new1", "Wed, Nov 25, 2026", "v-new1"],
			["old2", "Mon, Jan 12, 2026", "v-old2"],
			["old1", "Sat, Jan 10, 2026", "v-old1"],
		]);
		expect(answer.total).toBe(3);
	});

	it("never lists another person's Private line or a line in her private envelope, and the filter can't find them", () => {
		const ids = search().rows.map((r) => r.id);
		expect(ids).not.toContain("hidden");
		expect(ids).not.toContain("secret");
		expect(search({ q: "private" }).rows).toEqual([]);
		expect(search({ tag: "hers" }).rows.map((r) => r.id)).toEqual([]);
		// Her own Private line is hers to find.
		const mine = ledgerSearch(snapshotOf("morticia"), extras, query({}), now);
		expect(mine.rows.map((r) => r.id)).toContain("hidden");
		expect(mine.rows.map((r) => r.id)).toContain("secret");
	});

	it("marks only the viewer's own Private line, so a bulk fix never offers a rule from it", () => {
		const own = ledgerSearch(snapshotOf("morticia"), extras, query({}), now).rows;
		expect(own.find((r) => r.id === "hidden")?.private).toBe(true);
		expect(own.find((r) => r.id === "grocer")).not.toHaveProperty("private");
		const grocer = own.find((r) => r.id === "grocer");
		const hidden = own.find((r) => r.id === "hidden");
		if (grocer === undefined || hidden === undefined) throw new Error("fixture");
		// The same place twice, one of them Private: no rule.
		expect(bulkRuleMerchant([grocer, { ...grocer, private: true }])).toBeUndefined();
		expect(bulkRuleMerchant([grocer, { ...grocer }])).toBe("Grocer");
	});

	it("leaves out a line the server says is hidden, whatever it says", () => {
		const hide = extras.map((e) => (e.id === "old1" ? { ...e, hidden: true as const } : e));
		const answer = ledgerSearch(snapshotOf(), hide, query({ tag: "xmas" }), now);
		expect(answer.rows.map((r) => r.id)).toEqual(["new1"]);
	});

	it("names each line's envelope: none, one, several, and one it no longer knows", () => {
		const all = search().rows;
		const label = (id: string) => all.find((r) => r.id === id)?.envelopeLabel;
		expect(label("old1")).toBe("No envelope");
		expect(label("grocer")).toBe("Groceries");
		expect(label("split")).toBe("Several envelopes");
		// An envelope no list knows any more (taken out for good) is "an earlier envelope", and its line is still found.
		const lost = bank("lost", "2026-11-24", -100, "Lost one", {
			parts: [{ envelopeId: "gone", cents: 100 }],
		});
		const stray = ledgerSearch(
			{
				...snapshotOf(),
				ledger: { ...snapshotOf().ledger, entries: [lost.entry] },
				entryFacts: [lost.facts],
			},
			[],
			query({}),
			now,
		);
		expect(stray.rows.map((r) => [r.id, r.envelopeLabel])).toEqual([["lost", "An earlier envelope"]]);
	});

	it("says whether each line can be fixed, and the envelopes that covered its own day", () => {
		const all = search().rows;
		const fixOf = (id: string) => all.find((r) => r.id === id)?.fix;
		// Jan 10, 2026: weekly ones, never the old fund (2025) or a fund that starts in December.
		expect(fixOf("old1")).toEqual({ ok: true, envelopeIds: ["", "groceries", "shopping"] });
		// Nov 25: the closed Christmas envelope is offered as well.
		expect(fixOf("new1")).toEqual({ ok: true, envelopeIds: ["", "groceries", "shopping", "xmas"] });
		expect(fixOf("inc")).toEqual({ ok: false, reason: BULK_REASONS.moneyIn });
		expect(fixOf("split")).toEqual({ ok: false, reason: BULK_REASONS.split });
	});

	it("tells a locked line from an unlocked and an open one in words", () => {
		const open = entry("2026-12-01", -100, { id: "open", note: "Open one" });
		const unlockedLine = bank("unl", "2026-11-20", -100, "Unlocked one");
		const snap: LedgerSnapshot = {
			...snapshotOf(),
			ledger: { ...snapshotOf().ledger, entries: [open, unlockedLine.entry] },
			entryFacts: [{ ...unlockedLine.facts, confirmed: false, unlocked: true }],
		};
		const found = ledgerSearch(snap, [], query({}), now);
		expect(found.rows.map((r) => [r.id, r.stateText, r.fix.ok ? "ok" : r.fix.reason])).toEqual([
			["open", "Charged", BULK_REASONS.notLocked],
			["unl", "Unlocked", BULK_REASONS.unlocked],
		]);
		expect(search().rows.find((r) => r.id === "grocer")?.stateText).toBe("Posted, locked");
	});

	it("calls a Posted line set by hand 'Posted', and gives an unlocked flag on a line that isn't Posted no meaning", () => {
		const byHand = { ...bank("hand", "2026-11-20", -100, "By hand").entry };
		const planned = entry("2026-12-02", -100, { id: "plan", note: "Planned one" });
		const snap: LedgerSnapshot = {
			...snapshotOf(),
			ledger: { ...snapshotOf().ledger, entries: [planned, byHand] },
			entryFacts: [
				{ entryId: "hand", source: "typed", confirmed: false },
				{ entryId: "plan", source: "typed", confirmed: false, unlocked: true },
			],
		};
		const found = ledgerSearch(snap, [], query({}), now);
		expect(found.rows.map((r) => [r.id, r.stateText])).toEqual([
			["plan", "Charged"],
			["hand", "Posted"],
		]);
	});

	it("gives a line the server has no version for an empty one, so a press on it is skipped as stale", () => {
		expect(ledgerSearch(snapshotOf(), [], query({}), now).rows.every((r) => r.updatedAt === "")).toBe(true);
		expect(search().rows.find((r) => r.id === "grocer")?.updatedAt).toBe("v-grocer");
	});

	it("offers the envelope filter every visible envelope, with closed and archived said, and never her private one", () => {
		expect(searchEnvelopeChoices(snapshotOf(), now)).toEqual([
			{ value: "groceries", label: "Groceries" },
			{ value: "shopping", label: "Shopping" },
			{ value: "xmas", label: "Christmas (closed)" },
			{ value: "old", label: "Old fund (archived)" },
			{ value: "later", label: "Later fund" },
		]);
		expect(searchEnvelopeChoices(snapshotOf("morticia"), now).map((c) => c.value)).toContain("hers");
	});

	it("names a line by its merchant when it has no note, and says so when it has neither", () => {
		const snap: LedgerSnapshot = {
			...snapshotOf(),
			ledger: {
				...snapshotOf().ledger,
				entries: [
					entry("2026-12-01", -100, { id: "n1", note: "" }),
					entry("2026-12-01", -100, { id: "n2", note: " " }),
				],
			},
			entryFacts: [],
		};
		const found = ledgerSearch(snap, [{ id: "n1", merchant: "RAVEN EATS", updatedAt: "u" }], query({}), now);
		expect(found.rows.map((r) => r.name)).toEqual(["(no name)", "RAVEN EATS"]);
	});

	it("returns the page's paging fields", () => {
		const page = search({ limit: 2 });
		expect(page).toMatchObject({ offset: 0, limit: 2, nextOffset: 2 });
		expect(page.total).toBe(6);
	});
});

// ---------------------------------------------------------------------------------------------------------------
// The picker and the question

const pick = (id: string): PickedRow => {
	const found = search({ limit: 200 }).rows.find((r) => r.id === id);
	if (found === undefined) throw new Error(`no row ${id}`);
	return found;
};
const choices = searchEnvelopeChoices(snapshotOf(), now);

describe("the envelopes offered for the lines picked", () => {
	it("offers what covered every line's day, No envelope first, and what covered only some with how many", () => {
		const picked = [pick("old1"), pick("new1"), pick("grocer")];
		const offered = bulkEnvelopeChoices(picked, choices);
		expect(offered.all.map((c) => c.value)).toEqual(["", "groceries", "shopping"]);
		expect(offered.some).toEqual([{ value: "xmas", label: "Christmas (closed)", takes: 2, of: 3 }]);
	});

	it("leaves the lines that can't be fixed out of the count, and offers only No envelope when none can", () => {
		const offered = bulkEnvelopeChoices([pick("old1"), pick("inc")], choices);
		expect(offered.all.map((c) => c.value)).toEqual(["", "groceries", "shopping"]);
		expect(offered.some).toEqual([]);
		expect(bulkEnvelopeChoices([pick("inc")], choices)).toEqual({
			all: [{ value: "", label: "No envelope" }],
			some: [],
		});
		expect(bulkEnvelopeChoices([], choices).all).toHaveLength(1);
	});
});

describe("the question before a press (MR-180)", () => {
	it("counts the changes, lists the first five in words with the sign, and says what stays", () => {
		const picked = [pick("old1"), pick("old2"), pick("new1"), pick("grocer")];
		const preview = bulkFixPreview(picked, "groceries", "Groceries");
		expect(preview.question).toBe("Put 3 lines in Groceries?");
		expect(preview.count).toBe(3);
		expect(preview.first.map((c) => c.text)).toEqual([
			"Sat, Jan 10, 2026: Gift card #xmas, \u2212$12.50, from no envelope to Groceries.",
			"Mon, Jan 12, 2026: Gift card #bfund, \u2212$20.00, from no envelope to Groceries.",
			"Wed, Nov 25, 2026: Gift card #xmas, \u2212$30.00, from no envelope to Groceries.",
		]);
		expect(preview.notes).toEqual([
			"1 line is already in Groceries and stays as it is.",
			"Only the envelope changes: no amount, day or lock. You can undo the whole batch right after.",
		]);
		expect([preview.yesLabel, preview.noLabel]).toEqual(["Yes, fix them", "Keep them as they are"]);
	});

	it("lists only the first five, and says how many can't take the envelope and are skipped", () => {
		const many: PickedRow[] = Array.from({ length: 7 }, (_, i) => ({ ...pick("old1"), id: `m${String(i)}` }));
		const picked = [...many, pick("new1"), pick("inc")];
		// Christmas covered Nov 25 only: 1 line changes, the 7 January lines and the money in are skipped.
		const xmasPlan = bulkFixPreview(picked, "xmas", "Christmas (closed)");
		expect(xmasPlan.count).toBe(1);
		expect(xmasPlan.notes.at(0)).toBe(
			"8 lines can't go in Christmas (closed) and are skipped: the envelope didn't cover their days, or the line can't be fixed here.",
		);
		const shop = bulkFixPreview(picked, "shopping", "Shopping");
		expect(shop.count).toBe(8);
		expect(shop.first).toHaveLength(5);
		expect(shop.notes).toHaveLength(2);
		expect(shop.notes.at(0)).toBe(
			"1 line can't go in Shopping and is skipped: the envelope didn't cover its day, or the line can't be fixed here.",
		);
	});

	it("says No envelope as 'no envelope' inside a sentence, and one line as 'line'", () => {
		const preview = bulkFixPreview([pick("grocer")], "", "No envelope");
		expect(preview.question).toBe("Put 1 line in no envelope?");
		expect(preview.first.at(0)?.text).toBe(
			"Fri, Nov 27, 2026: Grocer, −$45.00, from Groceries to no envelope.",
		);
		expect(bulkFixPreview([pick("grocer")], "groceries", "Groceries").count).toBe(0);
		expect(pickedWords(1)).toBe("1 line picked");
		expect(pickedWords(0)).toBe("0 lines picked");
	});
});

// ---------------------------------------------------------------------------------------------------------------
// The check

const stamps = (over: Record<string, string> = {}) =>
	new Map<string, string>([...extras.map((e) => [e.id, e.updatedAt] as const), ...Object.entries(over)]);
const asked = (ids: readonly string[], envelopeId: string, over: Record<string, string> = {}) => ({
	envelopeId,
	lines: ids.map((id) => ({
		id,
		updatedAt: `v-${id}`,
		...(over[id] === undefined ? {} : { updatedAt: over[id] }),
	})),
});
const outcomes = (result: ReturnType<typeof bulkFixCheck>) => (result.ok ? result.plan.outcomes : []);

describe("bulkFixCheck (MR-180)", () => {
	it("plans the single-line fix for each line: the envelope changes, nothing else", () => {
		const result = bulkFixCheck(snapshotOf(), asked(["old1", "new1"], "groceries"), stamps(), now);
		expect(result.ok && result.plan.envelopeLabel).toBe("Groceries");
		const [first, second] = outcomes(result);
		expect(first).toMatchObject({ kind: "fix", id: "old1" });
		expect(second).toMatchObject({ kind: "fix", id: "new1" });
		if (first?.kind !== "fix") throw new Error("not a fix");
		expect(first.write).toMatchObject({
			entryId: "old1",
			date: d("2026-01-10"),
			amountCents: -1_250,
			note: "Gift card #xmas",
			status: "posted",
			confirmed: true,
			parts: [{ envelopeId: "groceries", cents: 1_250 }],
		});
		expect(first.undone).toBe("Undone. Gift card #xmas is back as it was.");
	});

	it("can take a line out of its envelope", () => {
		const result = bulkFixCheck(snapshotOf(), asked(["grocer"], ""), stamps(), now);
		expect(result.ok && result.plan.envelopeLabel).toBe("No envelope");
		const [only] = outcomes(result);
		expect(only?.kind === "fix" && only.write.parts).toEqual([]);
	});

	it("leaves a line already in the envelope alone", () => {
		expect(outcomes(bulkFixCheck(snapshotOf(), asked(["grocer"], "groceries"), stamps(), now))).toEqual([
			{ kind: "same", id: "grocer" },
		]);
		expect(outcomes(bulkFixCheck(snapshotOf(), asked(["old1"], ""), stamps(), now))).toEqual([
			{ kind: "same", id: "old1" },
		]);
	});

	it("skips a line that changed since it was listed as stale, and one that is gone as gone", () => {
		const result = bulkFixCheck(
			snapshotOf(),
			asked(["old1", "new1", "ghost"], "groceries", { old1: "v-older" }),
			stamps(),
			now,
		);
		expect(outcomes(result)).toEqual([
			{ kind: "skip", id: "old1", why: "stale", message: SEARCH_WORDS.staleLine },
			expect.objectContaining({ kind: "fix", id: "new1" }),
			{ kind: "skip", id: "ghost", why: "gone", message: SEARCH_WORDS.notThere },
		]);
		// In the snapshot but not in the version list: gone.
		const noStamp = new Map([["new1", "v-new1"]]);
		expect(outcomes(bulkFixCheck(snapshotOf(), asked(["old1"], "groceries"), noStamp, now))).toEqual([
			{ kind: "skip", id: "old1", why: "gone", message: SEARCH_WORDS.notThere },
		]);
	});

	it("skips a line the rules refuse, in the rule's own words, and one whose day the envelope didn't cover", () => {
		const result = bulkFixCheck(snapshotOf(), asked(["inc", "split", "old1", "new1"], "xmas"), stamps(), now);
		expect(outcomes(result)).toEqual([
			{ kind: "skip", id: "inc", why: "refused", message: BULK_REASONS.moneyIn },
			{ kind: "skip", id: "split", why: "refused", message: BULK_REASONS.split },
			{
				kind: "skip",
				id: "old1",
				why: "refused",
				message: "Christmas (closed) didn't cover Sat, Jan 10, 2026.",
			},
			expect.objectContaining({ kind: "fix", id: "new1" }),
		]);
	});

	it("skips a line whose #tag names another envelope, with the single-line words", () => {
		const tagged = bank("tagged", "2026-11-25", -100, "Pizza #groceries");
		const snap: LedgerSnapshot = {
			...snapshotOf(),
			ledger: { ...snapshotOf().ledger, entries: [...snapshotOf().ledger.entries, tagged.entry] },
			entryFacts: [...snapshotOf().entryFacts, tagged.facts],
			tagVocabulary: {
				...snapshotOf().tagVocabulary,
				envelopes: [
					{ tag: "groceries", envelopeId: "groceries" },
					{ tag: "shopping", envelopeId: "shopping" },
				],
			},
		};
		const result = bulkFixCheck(snap, asked(["tagged"], "shopping"), stamps({ tagged: "v-tagged" }), now);
		expect(outcomes(result)).toEqual([
			{
				kind: "skip",
				id: "tagged",
				why: "refused",
				message: "The note's #tag and the envelope you picked don't match. Change one of them so they agree.",
			},
		]);
	});

	it("never plans another person's Private line or one in her private envelope: they are not there", () => {
		const gone = (id: string) => ({ kind: "skip", id, why: "gone", message: SEARCH_WORDS.notThere });
		expect(
			outcomes(bulkFixCheck(snapshotOf(), asked(["hidden", "secret"], "groceries"), stamps(), now)),
		).toEqual([gone("hidden"), gone("secret")]);
	});

	it("keeps a line the admin made Private Private when its envelope is fixed", () => {
		const mine = bank("mine", "2026-11-24", -900, "My own gift");
		const snap: LedgerSnapshot = {
			...snapshotOf(),
			ledger: { ...snapshotOf().ledger, entries: [...snapshotOf().ledger.entries, mine.entry] },
			entryFacts: [...snapshotOf().entryFacts, { ...mine.facts, privateBy: "gomez" }],
		};
		const [outcome] = outcomes(
			bulkFixCheck(snap, asked(["mine"], "groceries"), stamps({ mine: "v-mine" }), now),
		);
		expect(outcome?.kind === "fix" && outcome.write.privateBy).toBe("gomez");
		const [open] = outcomes(bulkFixCheck(snapshotOf(), asked(["old1"], "groceries"), stamps(), now));
		expect(open?.kind === "fix" && open.write.privateBy).toBeUndefined();
	});

	it("fixes a line named twice once", () => {
		expect(
			outcomes(bulkFixCheck(snapshotOf(), asked(["old1", "old1"], "groceries"), stamps(), now)),
		).toHaveLength(1);
	});

	it("refuses the press itself in words: a member, nothing picked, too many, an envelope that isn't there", () => {
		expect(bulkFixCheck(snapshotOf("morticia"), asked(["old1"], "groceries"), stamps(), now)).toEqual({
			ok: false,
			message: "Only Gomez can do that.",
		});
		expect(bulkFixCheck(snapshotOf(), asked([], "groceries"), stamps(), now)).toEqual({
			ok: false,
			message: SEARCH_WORDS.nothingPicked,
		});
		const tooMany = Array.from({ length: BULK_FIX_MAX + 1 }, (_, i) => `l${String(i)}`);
		expect(bulkFixCheck(snapshotOf(), asked(tooMany, "groceries"), stamps(), now)).toEqual({
			ok: false,
			message: "Pick at most 100 lines at a time.",
		});
		const exactly = Array.from({ length: BULK_FIX_MAX }, (_, i) => `l${String(i)}`);
		expect(bulkFixCheck(snapshotOf(), asked(exactly, "groceries"), stamps(), now).ok).toBe(true);
		expect(bulkFixCheck(snapshotOf(), asked(["old1"], "nope"), stamps(), now)).toEqual({
			ok: false,
			message: SEARCH_WORDS.badEnvelope,
		});
		// Her private envelope is "not there" for Gomez.
		expect(bulkFixCheck(snapshotOf(), asked(["old1"], "hers"), stamps(), now).ok).toBe(false);
	});

	it("falls back to 'the admin' when the admin has no name", () => {
		const nameless: LedgerSnapshot = {
			...snapshotOf("morticia"),
			people: [
				{ id: "gomez", name: "  ", role: "admin", avatar: null },
				{ id: "morticia", name: "Morticia", role: "member", avatar: null },
			],
		};
		expect(bulkFixCheck(nameless, asked(["old1"], ""), stamps(), now)).toEqual({
			ok: false,
			message: "Only the admin can do that.",
		});
	});
});

// ---------------------------------------------------------------------------------------------------------------
// The answer

describe("the answer of a press (MR-180)", () => {
	it("lists only the lines that were skipped, with their names and why, and counts every result", () => {
		const plan = bulkFixCheck(
			snapshotOf(),
			asked(["old1", "old2", "new1", "inc", "grocer"], "groceries", { old2: "changed" }),
			stamps(),
			now,
		);
		if (!plan.ok) throw new Error(plan.message);
		const results = new Map<string, BulkLineResult>([
			["old1", "fixed"],
			["old2", "stale"],
			["new1", "gone"],
			["inc", "refused"],
			["grocer", "same"],
		]);
		const answer = bulkFixAnswer({
			batchId: "b1",
			plan: plan.plan,
			results,
			nameOf: (id) => `Name of ${id}`,
		});
		expect(answer).toMatchObject({
			ok: true,
			batchId: "b1",
			envelopeLabel: "Groceries",
			fixed: 1,
			same: 1,
			stale: 1,
			gone: 1,
			refused: 1,
		});
		expect(answer.skipped).toEqual([
			{ id: "old2", name: "Name of old2", why: "stale", message: SEARCH_WORDS.staleLine },
			{ id: "new1", name: "(a line that is gone)", why: "gone", message: SEARCH_WORDS.notThere },
			{ id: "inc", name: "Name of inc", why: "refused", message: BULK_REASONS.moneyIn },
		]);
		expect(answer.summary).toBe(
			"1 fixed, 1 already in Groceries, 1 changed meanwhile and was skipped, 1 is gone and was skipped, 1 can't be fixed this way and was skipped.",
		);
	});

	it("explains a line the plan fixed but the write found stale or gone (a race after the check)", () => {
		const plan = bulkFixCheck(snapshotOf(), asked(["old1", "old2"], "groceries"), stamps(), now);
		if (!plan.ok) throw new Error(plan.message);
		const raced = bulkFixAnswer({
			batchId: "b2",
			plan: plan.plan,
			results: new Map<string, BulkLineResult>([
				["old1", "stale"],
				["old2", "gone"],
			]),
			nameOf: (id) => id,
		});
		expect(raced.skipped.map((l) => [l.id, l.message])).toEqual([
			["old1", SEARCH_WORDS.staleLine],
			["old2", SEARCH_WORDS.notThere],
		]);
		const unwritten = bulkFixAnswer({
			batchId: "b3",
			plan: plan.plan,
			results: new Map(),
			nameOf: (id) => id,
		});
		expect(unwritten.skipped).toEqual([]);
	});
});

describe("what a press says (MR-180)", () => {
	const say = (results: readonly BulkLineResult[], label = "Groceries") =>
		bulkFixSummary(tallyBulk(results), label);
	const times = (n: number, what: BulkLineResult): BulkLineResult[] => Array.from({ length: n }, () => what);

	it("counts each result", () => {
		expect(tallyBulk(["fixed", "fixed", "same", "stale", "gone", "refused", "refused"])).toEqual({
			fixed: 2,
			same: 1,
			stale: 1,
			gone: 1,
			refused: 2,
		});
	});

	it("says it in plain words, the counts first", () => {
		expect(say([...times(18, "fixed"), ...times(2, "stale")])).toBe(
			"18 fixed, 2 changed meanwhile and were skipped.",
		);
		expect(say(times(1, "fixed"))).toBe("1 fixed.");
		expect(say([...times(1, "fixed"), ...times(1, "stale")])).toBe(
			"1 fixed, 1 changed meanwhile and was skipped.",
		);
	});

	it("names every other result, singular and plural", () => {
		expect(
			say([...times(3, "fixed"), ...times(2, "same"), ...times(1, "gone"), ...times(2, "refused")]),
		).toBe(
			"3 fixed, 2 already in Groceries, 1 is gone and was skipped, 2 can't be fixed this way and were skipped.",
		);
		expect(say([...times(1, "fixed"), ...times(2, "gone"), ...times(1, "refused")])).toBe(
			"1 fixed, 2 are gone and were skipped, 1 can't be fixed this way and was skipped.",
		);
		expect(say(times(1, "same"), "No envelope")).toBe("Nothing was fixed: 1 already in no envelope.");
	});

	it("says so when nothing was fixed", () => {
		expect(say(times(2, "stale"))).toBe("Nothing was fixed: 2 changed meanwhile and were skipped.");
		expect(say([])).toBe("Nothing was changed.");
	});

	it("says what undoing the whole batch did", () => {
		expect(bulkUndoSummary(18, 0)).toBe("Undone. 18 lines are back as they were.");
		expect(bulkUndoSummary(1, 0)).toBe("Undone. 1 line is back as it was.");
		expect(bulkUndoSummary(17, 1)).toBe(
			"Undone. 17 lines are back as they were. 1 line couldn't be put back because it changed after the fix, or it is too late.",
		);
		expect(bulkUndoSummary(2, 2)).toContain("2 lines couldn't be put back because they changed");
		expect(bulkUndoSummary(0, 3)).toBe(
			"Nothing could be undone. 3 lines changed after the fix, or it is too late.",
		);
		expect(bulkUndoSummary(0, 0)).toBe("There was nothing to undo.");
	});
});
