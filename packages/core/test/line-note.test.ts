import { describe, expect, it } from "vitest";
import {
	LINE_NOTE_MAX,
	LINE_NOTE_WORDS,
	ledgerSearch,
	ledgerView,
	lineNoteCheck,
	lineNoteDecision,
	lineNoteForm,
	redactLedgerFor,
	SAVINGS_IN_REASON_WORDS,
	searchLedger,
	textWithLineNote,
	NO_FILTERS,
	type LedgerEntryFacts,
	type LedgerEntryView,
} from "../src/index.ts";
import { d, entry, ledgerOf, now, weekly } from "./ledger-fixture.ts";

const lines = (facts: LedgerEntryFacts[]) =>
	ledgerOf({
		entries: [
			entry("2026-12-03", -640, { id: "bank", note: "Gloom Coffee", status: "posted" }),
			entry("2026-12-03", -2_000, { id: "venmo", note: "Venmo payment", status: "posted" }),
			entry("2026-12-03", -900, { id: "secret", note: "Surprise gift", status: "charged" }),
		],
		facts,
	});

const FACTS: LedgerEntryFacts[] = [
	{ entryId: "bank", source: "bank", confirmed: true, userNote: "Team coffee #xmas" },
	{ entryId: "venmo", source: "bank", confirmed: true },
	{ entryId: "secret", source: "typed", confirmed: false, privateBy: "gomez", userNote: "For Morticia" },
];

describe("checking a note (MR-270)", () => {
	it("trims and keeps one space between words", () => {
		expect(lineNoteCheck("  Team   coffee  ")).toEqual({ ok: true, note: "Team coffee" });
	});
	it("makes any run of spaces, even non-breaking ones, one space", () => {
		expect(lineNoteCheck("a\u00a0\u00a0b \u2003 c")).toEqual({ ok: true, note: "a b c" });
	});
	it("treats empty text as taking the note off", () => {
		expect(lineNoteCheck("   ")).toEqual({ ok: true, note: "" });
	});
	it("accepts exactly the longest note and refuses one more character", () => {
		expect(lineNoteCheck("a".repeat(LINE_NOTE_MAX))).toEqual({ ok: true, note: "a".repeat(LINE_NOTE_MAX) });
		expect(lineNoteCheck("a".repeat(LINE_NOTE_MAX + 1))).toEqual({
			ok: false,
			message: LINE_NOTE_WORDS.tooLong,
		});
	});
	it("counts characters, not UTF-16 units", () => {
		expect(lineNoteCheck("🐈".repeat(LINE_NOTE_MAX)).ok).toBe(true);
	});
	it("refuses control characters, even a line break in the middle", () => {
		expect(lineNoteCheck("one\u0000two")).toEqual({ ok: false, message: LINE_NOTE_WORDS.badChars });
		expect(lineNoteCheck("one\ntwo")).toEqual({ ok: false, message: LINE_NOTE_WORDS.badChars });
	});
});

describe("what a typed note does against the kept one", () => {
	it("writes a change", () => {
		expect(lineNoteDecision("New", "Old")).toEqual({
			ok: true,
			note: "New",
			repeat: false,
			message: LINE_NOTE_WORDS.saved,
		});
	});
	it("says so and writes nothing when it is already that note", () => {
		expect(lineNoteDecision(" Old ", "Old")).toEqual({
			ok: true,
			note: "Old",
			repeat: true,
			message: LINE_NOTE_WORDS.same,
		});
	});
	it("takes a note off with empty text", () => {
		expect(lineNoteDecision("", "Old")).toMatchObject({
			ok: true,
			note: "",
			repeat: false,
			message: LINE_NOTE_WORDS.cleared,
		});
		expect(lineNoteDecision("", "")).toMatchObject({ ok: true, repeat: true });
	});
	it("refuses a bad note with words", () => {
		expect(lineNoteDecision("x".repeat(LINE_NOTE_MAX + 1), "")).toEqual({
			ok: false,
			message: LINE_NOTE_WORDS.tooLong,
		});
	});
});

describe("the reason box on a Savings in line (MR-402)", () => {
	const pull = (cents: number, savingsIn: boolean) =>
		ledgerOf({
			entries: [entry("2026-12-03", cents, { id: "pull", note: "Transfer from savings", status: "posted" })],
			facts: [
				{
					entryId: "pull",
					source: "bank",
					confirmed: true,
					movement: true,
					...(savingsIn ? { savingsIn } : {}),
				},
			],
		});
	it("asks why on money pulled from savings, optional, with the note's own limits", () => {
		expect(lineNoteForm(pull(30_000, true), "pull")).toEqual({
			entryId: "pull",
			legend: "Why did you pull this from savings?",
			label: "Reason (optional)",
			hint: SAVINGS_IN_REASON_WORDS.hint,
			value: "",
			maxLength: LINE_NOTE_MAX,
			saveLabel: "Save reason",
		});
	});
	it("keeps the usual words on a line that is not money in from savings, even if marked", () => {
		expect(lineNoteForm(pull(30_000, false), "pull")?.label).toBe(LINE_NOTE_WORDS.label);
		expect(lineNoteForm(pull(-30_000, true), "pull")?.label).toBe(LINE_NOTE_WORDS.label);
	});
});

describe("the note's form", () => {
	it("is there for a bank line, a Venmo line and a locked line, for anyone", () => {
		const snapshot = lines(FACTS);
		expect(lineNoteForm(snapshot, "bank")).toMatchObject({
			entryId: "bank",
			value: "Team coffee #xmas",
			maxLength: LINE_NOTE_MAX,
		});
		expect(lineNoteForm(snapshot, "venmo")).toMatchObject({ value: "" });
		expect(lineNoteForm({ ...snapshot, viewerId: "morticia" }, "bank")).toBeDefined();
	});
	it("is missing for a line drawing on someone else's private envelope", () => {
		const snapshot = ledgerOf({
			entries: [
				entry("2026-12-03", -900, {
					id: "pe",
					note: "Surprise",
					parts: [{ envelopeId: "gift", cents: -900 }],
				}),
			],
			envelopes: [weekly("gift", "Morticia's surprise", 5_000, { private: true, createdBy: "morticia" })],
		});
		expect(lineNoteForm({ ...snapshot, viewerId: "gomez" }, "pe")).toBeUndefined();
		expect(lineNoteForm({ ...snapshot, viewerId: "morticia" }, "pe")).toBeDefined();
	});
	it("is missing for a line that isn't there and for someone else's Private line", () => {
		const snapshot = lines(FACTS);
		expect(lineNoteForm(snapshot, "nope")).toBeUndefined();
		expect(lineNoteForm({ ...snapshot, viewerId: "morticia" }, "secret")).toBeUndefined();
		expect(lineNoteForm({ ...snapshot, viewerId: "gomez" }, "secret")?.value).toBe("For Morticia");
	});
});

describe("a note goes with its description", () => {
	it("is withheld from everyone but the person who made the line Private", () => {
		const seen = redactLedgerFor({ ...lines(FACTS), viewerId: "morticia" }, "morticia");
		expect(seen.entryFacts.find((f) => f.entryId === "secret")).not.toHaveProperty("userNote");
		expect(seen.entryFacts.find((f) => f.entryId === "bank")?.userNote).toBe("Team coffee #xmas");
	});
	it("shows on the Ledger line, never on a withheld one", () => {
		const view = ledgerView({ ...lines(FACTS), viewerId: "morticia" }, now, d("2026-12-03"));
		const all: LedgerEntryView[] = view.columns.flatMap((c) => c.entries);
		expect(all.find((e) => e.id === "bank")?.userNote).toBe("Team coffee #xmas");
		expect(all.find((e) => e.id === "venmo")).not.toHaveProperty("userNote");
		expect(all.find((e) => e.id === "secret")).not.toHaveProperty("userNote");
	});
});

describe("reading a note for tags and search", () => {
	it("joins the line's own note and the person's note", () => {
		expect(textWithLineNote("Gloom Coffee", "Team #xmas")).toBe("Gloom Coffee Team #xmas");
		expect(textWithLineNote("Gloom Coffee", undefined)).toBe("Gloom Coffee");
		expect(textWithLineNote("Gloom Coffee", "")).toBe("Gloom Coffee");
	});
	it("finds a line by a word in its note and by a tag in it", () => {
		const snapshot = lines(FACTS);
		const byWord = searchLedger(snapshot, { ...NO_FILTERS, text: "team coffee", limit: 50 }, now);
		expect(byWord.days.flatMap((x) => x.lines.map((l) => l.id))).toEqual(["bank"]);
		const byTag = searchLedger(snapshot, { ...NO_FILTERS, tag: "#xmas", limit: 50 }, now);
		expect(byTag.days.flatMap((x) => x.lines.map((l) => [l.id, l.userNote]))).toEqual([
			["bank", "Team coffee #xmas"],
		]);
	});
	it("is found by the admin's Find and fix search too, and never on a line withheld from the viewer", () => {
		const snapshot = lines(FACTS);
		const found = ledgerSearch(
			snapshot,
			[],
			{ q: "team coffee", tag: "", direction: "any", envelope: "", limit: 50, offset: 0 },
			now,
		);
		expect(found.rows.map((r) => r.id)).toEqual(["bank"]);
		const tagged = ledgerSearch(
			snapshot,
			[],
			{ q: "", tag: "#xmas", direction: "any", envelope: "", limit: 50, offset: 0 },
			now,
		);
		expect(tagged.rows.map((r) => r.id)).toEqual(["bank"]);
		const other = ledgerSearch(
			{ ...snapshot, viewerId: "morticia" },
			[],
			{ q: "for morticia", tag: "", direction: "any", envelope: "", limit: 50, offset: 0 },
			now,
		);
		expect(other.rows).toEqual([]);
	});
	it("never finds, or shows, a note on someone else's Private line", () => {
		const snapshot = { ...lines(FACTS), viewerId: "morticia" };
		const found = searchLedger(snapshot, { ...NO_FILTERS, text: "for morticia", limit: 50 }, now);
		expect(found.count).toBe(0);
	});
});
