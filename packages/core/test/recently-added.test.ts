import { describe, expect, it } from "vitest";
import {
	checkUndo,
	parseIsoDate,
	RECENT_ADDS_DAYS,
	RECENT_ADDS_LIMIT,
	recentlyAdded,
	UNDO_MESSAGES,
	UNDONE_MESSAGES,
	undoFactsOf,
	type AddedFact,
	type Envelope,
	type ForecastEntry,
	type PartnerSnapshot,
} from "../src/index.ts";

const d = parseIsoDate;
// Thu Dec 3 2026, 10:00 in New York (UTC-5).
const now = new Date("2026-12-03T15:00:00Z");

const weekly = (id: string, name: string, extra: Partial<Envelope> = {}): Envelope => ({
	id,
	name,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: d("2026-11-24"), cents: 20_000 }] },
	private: false,
	createdBy: "gomez",
	builtIn: true,
	...extra,
});

const entry = (id: string, extra: Partial<ForecastEntry> = {}): ForecastEntry => ({
	id,
	date: d("2026-12-03"),
	amountCents: -1_500,
	status: "charged",
	note: "socks",
	parts: [{ envelopeId: "shopping", cents: 1_500 }],
	...extra,
});

/** Added by Morticia at 9:30 today, untouched. */
const fact = (entryId: string, extra: Partial<AddedFact> = {}): AddedFact => ({
	entryId,
	addedBy: "morticia",
	addedAt: "2026-12-03T14:30:00.000Z",
	updatedAt: "2026-12-03T14:30:00.000Z",
	confirmed: false,
	...extra,
});

function snapshot(
	entries: readonly ForecastEntry[],
	added: readonly AddedFact[] | undefined,
	viewerId = "morticia",
): PartnerSnapshot {
	return {
		viewerId,
		people: [
			{ id: "gomez", name: "Gomez", role: "admin", avatar: "badge-1" },
			{ id: "morticia", name: "Morticia", role: "member", avatar: null },
		],
		timeZone: "America/New_York",
		cushionCents: 0,
		freshness: { trouble: false },
		tagVocabulary: { envelopes: [], owners: [] },
		...(added === undefined ? {} : { added }),
		ledger: {
			openingCents: 100_000,
			entries,
			recurring: [],
			envelopes: [
				weekly("shopping", "Shopping"),
				weekly("groceries", "Groceries"),
				weekly("secret", "Surprise gift", { private: true, createdBy: "gomez" }),
			],
			moves: [],
			setAside: [],
		},
	};
}

describe("recentlyAdded: a fixed example", () => {
	// Five adds across two weeks, two people; one posted and locked, one changed, one too old, one from the bank.
	const entries = [
		entry("a", { note: "socks" }),
		entry("b", { note: "lunch", amountCents: -1_250, date: d("2026-12-02"), parts: [] }),
		entry("c", {
			note: "gift",
			amountCents: -4_000,
			status: "posted",
			parts: [{ envelopeId: "secret", cents: 4_000 }],
		}),
		entry("d", { note: "tea", amountCents: -700, parts: [{ envelopeId: "groceries", cents: 700 }] }),
		entry("old", { note: "ages ago", date: d("2026-11-10") }),
		entry("bank", { note: "from the bank" }),
	];
	const added = [
		fact("a"),
		fact("b", {
			addedAt: "2026-12-02T23:30:00.000Z",
			updatedAt: "2026-12-02T23:30:00.000Z",
			addedBy: "gomez",
		}),
		fact("c", {
			addedBy: "gomez",
			addedAt: "2026-12-01T20:00:00.000Z",
			updatedAt: "2026-12-02T20:00:00.000Z",
			confirmed: true,
		}),
		fact("d", {
			addedAt: "2026-11-30T12:00:00.000Z",
			updatedAt: "2026-11-30T12:00:00.000Z",
			changedSince: true,
		}),
		fact("old", { addedAt: "2026-11-10T12:00:00.000Z", updatedAt: "2026-11-10T12:00:00.000Z" }),
	];

	it("lists the adds of the last 14 days, newest first, with who, when, where and the words", () => {
		const rows = recentlyAdded(snapshot(entries, added), now).rows;
		expect(rows.map((r) => r.entryId)).toEqual(["a", "b", "c", "d"]);
		expect(rows.at(0)).toEqual({
			entryId: "a",
			date: "2026-12-03",
			dayText: "Thu, Dec 3",
			label: "socks",
			amountCents: -1_500,
			amountText: "−$15.00",
			envelope: "Shopping",
			addedBy: { id: "morticia", name: "Morticia", avatar: null },
			addedText: "today, 9:30 AM",
			status: "charged",
			canUndo: true,
		});
		expect(rows.at(1)).toMatchObject({
			label: "lunch",
			amountText: "−$12.50",
			addedBy: { id: "gomez", name: "Gomez", avatar: "badge-1" },
			addedText: "yesterday, 6:30 PM",
			canUndo: false,
			undoReason: "not-yours",
			undoWords: UNDO_MESSAGES["not-yours"],
		});
		expect(rows.at(1)?.envelope).toBeUndefined();
	});

	it("says why a locked one and a changed one can't be undone, and hides another person's private envelope", () => {
		const rows = recentlyAdded(snapshot(entries, added), now).rows;
		expect(rows.at(2)).toMatchObject({
			entryId: "c",
			canUndo: false,
			undoReason: "not-yours",
			envelope: "Private",
		});
		expect(rows.at(3)).toMatchObject({
			entryId: "d",
			addedText: "Mon, Nov 30, 7:00 AM",
			canUndo: false,
			undoReason: "changed",
			undoWords: UNDO_MESSAGES.changed,
		});
	});

	it("the admin sees the same list and may undo a Member's, but not a locked one", () => {
		const rows = recentlyAdded(snapshot(entries, added, "gomez"), now).rows;
		expect(rows.map((r) => [r.entryId, r.canUndo, r.undoReason])).toEqual([
			["a", true, undefined],
			["b", true, undefined],
			["c", false, "locked"],
			["d", false, "changed"],
		]);
		// Gomez made the private envelope, so he sees its name.
		expect(rows.at(2)?.envelope).toBe("Surprise gift");
	});
});

describe("recentlyAdded: the edges", () => {
	it("is empty with no facts, or with facts whose entry is gone (undone entries are archived)", () => {
		expect(recentlyAdded(snapshot([entry("a")], []), now).rows).toEqual([]);
		expect(recentlyAdded(snapshot([entry("a")], undefined), now).rows).toEqual([]);
		expect(recentlyAdded(snapshot([], [fact("a")]), now).rows).toEqual([]);
	});

	it("an entry the app didn't add (no fact) never shows", () => {
		expect(recentlyAdded(snapshot([entry("bank")], [fact("other")]), now).rows).toEqual([]);
	});

	it("the 14th day back still counts, the 15th doesn't (on the household's clock, not UTC)", () => {
		// 2026-11-19 22:30 in New York is 2026-11-20 03:30 UTC: 14 days before Dec 3 is Nov 19.
		const edge = fact("a", { addedAt: "2026-11-20T03:30:00.000Z", updatedAt: "2026-11-20T03:30:00.000Z" });
		const before = fact("b", { addedAt: "2026-11-19T04:30:00.000Z", updatedAt: "2026-11-19T04:30:00.000Z" });
		const rows = recentlyAdded(snapshot([entry("a"), entry("b")], [edge, before]), now).rows;
		expect(RECENT_ADDS_DAYS).toBe(14);
		expect(rows.map((r) => r.entryId)).toEqual(["a"]);
	});

	it("holds at most 10 rows, the newest ten", () => {
		const ids = Array.from({ length: 12 }, (_, i) => `e${String(i).padStart(2, "0")}`);
		const added = ids.map((id, i) =>
			fact(id, {
				addedAt: new Date(Date.parse("2026-12-02T12:00:00Z") + i * 60_000).toISOString(),
				updatedAt: new Date(Date.parse("2026-12-02T12:00:00Z") + i * 60_000).toISOString(),
			}),
		);
		const rows = recentlyAdded(
			snapshot(
				ids.map((id) => entry(id)),
				added,
			),
			now,
		).rows;
		expect(RECENT_ADDS_LIMIT).toBe(10);
		expect(rows.map((r) => r.entryId)).toEqual(ids.slice(2).reverse());
	});

	it("two added in the same moment keep a steady order by id", () => {
		const rows = recentlyAdded(snapshot([entry("b"), entry("a")], [fact("b"), fact("a")]), now).rows;
		expect(rows.map((r) => r.entryId)).toEqual(["a", "b"]);
	});

	it("a note-less entry reads 'No note'; money in has a plus; an entry with two envelopes names both once", () => {
		const rows = recentlyAdded(
			snapshot(
				[
					entry("a", { note: "", amountCents: 900 }),
					entry("b", {
						parts: [
							{ envelopeId: "shopping", cents: 500 },
							{ envelopeId: "groceries", cents: 400 },
							{ envelopeId: "shopping", cents: 100 },
						],
					}),
				],
				[
					fact("a"),
					fact("b", { addedAt: "2026-12-03T14:00:00.000Z", updatedAt: "2026-12-03T14:00:00.000Z" }),
				],
			),
			now,
		).rows;
		expect(rows.at(0)).toMatchObject({ label: "No note", amountText: "$9.00" });
		expect(rows.at(1)?.envelope).toBe("Shopping + Groceries");
	});

	it("a person who isn't in the household list reads as Someone with initials", () => {
		const rows = recentlyAdded(snapshot([entry("a")], [fact("a", { addedBy: "ghost" })], "gomez"), now).rows;
		expect(rows.at(0)?.addedBy).toEqual({ id: "ghost", name: "Someone", avatar: null });
	});

	it("an unreadable moment is skipped, not shown", () => {
		const rows = recentlyAdded(snapshot([entry("a")], [fact("a", { addedAt: "yesterday" })]), now).rows;
		expect(rows).toEqual([]);
	});

	it("a snapshot without its viewer is refused", () => {
		expect(() => recentlyAdded(snapshot([], [], "nobody"), now)).toThrow(RangeError);
	});
});

describe("recentlyAdded: more edges", () => {
	it("an envelope the ledger doesn't know reads as Private, and a zero amount has no plus", () => {
		const rows = recentlyAdded(
			snapshot([entry("a", { amountCents: 0, parts: [{ envelopeId: "gone", cents: 0 }] })], [fact("a")]),
			now,
		).rows;
		expect(rows.at(0)).toMatchObject({ amountText: "$0.00", envelope: "Private", label: "Private" });
	});

	it("an entry touched after it was added (a later moment, no audit line) can't be undone: changed", () => {
		const rows = recentlyAdded(
			snapshot([entry("a")], [fact("a", { updatedAt: "2026-12-03T14:45:00.000Z" })]),
			now,
		).rows;
		expect(rows.at(0)).toMatchObject({ canUndo: false, undoReason: "changed" });
	});

	it("a fact whose entry is gone from the ledger gives no undo facts and no row", () => {
		const s = snapshot([], [fact("a")]);
		expect(undoFactsOf(s, "a")).toBeUndefined();
		expect(recentlyAdded(s, now).rows).toEqual([]);
	});

	it("an entry that is no longer untouched because the bank moved it on can't be undone", () => {
		const rows = recentlyAdded(snapshot([entry("a", { status: "pending" })], [fact("a")]), now).rows;
		expect(rows.at(0)).toMatchObject({ canUndo: false, undoReason: "changed", status: "pending" });
	});

	it("the words for an undo that went through are fixed", () => {
		expect(UNDONE_MESSAGES.entry).toBe("Undone. The entry is archived, not deleted.");
		expect(UNDONE_MESSAGES.entryAndMove).toBe(
			"Undone. The entry and the move between envelopes are archived, not deleted.",
		);
	});
});

describe("recentlyAdded: tags in the note", () => {
	const gift = (note: string, viewerId = "morticia") =>
		snapshot(
			[entry("a", { note, parts: [{ envelopeId: "secret", cents: 1_500 }] })],
			[fact("a", { addedBy: "gomez" })],
			viewerId,
		);

	it("another person's private envelope: the label is neutral, so a #tag in the note can't leak its name", () => {
		const row = recentlyAdded(gift("surprise #surprise #morticia"), now).rows.at(0);
		expect(row).toMatchObject({ label: "Private", envelope: "Private" });
		expect(JSON.stringify(row)).not.toContain("surprise");
	});

	it("the owner of the private envelope sees the note, without its #tags", () => {
		const row = recentlyAdded(gift("surprise #secret #gomez", "gomez"), now).rows.at(0);
		expect(row?.label).toBe("surprise");
		expect(row?.envelope).toBe("Surprise gift");
	});

	it("tags are stripped from any note (owner tags, envelope tags); a note of only tags reads 'No note'", () => {
		const rows = recentlyAdded(
			snapshot(
				[entry("a", { note: "socks #shopping #morticia" }), entry("b", { note: "#groceries" })],
				[
					fact("a"),
					fact("b", { addedAt: "2026-12-03T14:00:00.000Z", updatedAt: "2026-12-03T14:00:00.000Z" }),
				],
			),
			now,
		).rows;
		expect(rows.map((r) => r.label)).toEqual(["socks", "No note"]);
	});
});

describe("undoFactsOf and checkUndo", () => {
	it("reads the rule's facts from the ledger entry and its fact", () => {
		const s = snapshot([entry("a", { status: "planned" })], [fact("a", { changedSince: true })]);
		expect(undoFactsOf(s, "a")).toEqual({
			id: "a",
			source: "typed",
			status: "planned",
			confirmed: false,
			createdBy: "morticia",
			createdAt: "2026-12-03T14:30:00.000Z",
			updatedAt: "2026-12-03T14:30:00.000Z",
			archived: false,
			changedSince: true,
		});
		expect(undoFactsOf(s, "missing")).toBeUndefined();
		expect(undoFactsOf(snapshot([entry("a")], []), "a")).toBeUndefined();
	});

	it("answers for the viewer", () => {
		const s = snapshot(
			[entry("a"), entry("p", { status: "posted" })],
			[fact("a"), fact("p", { confirmed: true })],
		);
		expect(checkUndo(s, "a")).toEqual({ ok: true });
		expect(checkUndo(s, "p")).toEqual({ ok: false, reason: "locked", message: UNDO_MESSAGES.locked });
		expect(checkUndo(s, "nope")).toEqual({
			ok: false,
			reason: "not-yours",
			message: UNDO_MESSAGES["not-yours"],
		});
		expect(checkUndo({ ...s, viewerId: "gomez" }, "nope")).toMatchObject({ ok: false, reason: "not-found" });
	});
});
