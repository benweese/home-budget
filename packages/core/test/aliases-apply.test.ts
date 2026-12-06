import { describe, expect, it } from "vitest";
import {
	ALIAS_APPLY_CAP,
	ALIAS_APPLY_SAMPLE,
	aliasApplyHeldWords,
	aliasApplyPlan,
	aliasApplyQuestion,
	aliasApplyResultWords,
	aliasEditChangesEntries,
	type AliasApplyEntry,
	type AliasApplyInput,
	type AliasRecord,
	type BankLineWords,
	type Envelope,
	type IsoDate,
} from "../src/index.ts";

const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ", "NY"],
	transferWords: ["transfer"],
};

const day = (text: string): IsoDate => {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(text);
	return text as IsoDate;
};

const TODAY = day("2026-12-05");

const envelope = (id: string, over: Partial<Envelope> = {}): Envelope => ({
	id,
	name: id,
	tag: id,
	kind: "budget",
	cadence: { kind: "weekly", amounts: [{ from: day("2026-01-06"), cents: 10_000 }] },
	private: false,
	createdBy: "gomez",
	builtIn: false,
	...over,
});

const envelopes = [envelope("groceries"), envelope("eatingout"), envelope("shopping")];

const alias = (
	id: string,
	match: string,
	merchant: string,
	over: Partial<AliasRecord> = {},
): AliasRecord => ({
	id,
	match,
	merchant,
	notes: "",
	...over,
});

const entry = (id: string, note: string, over: Partial<AliasApplyEntry> = {}): AliasApplyEntry => ({
	id,
	date: day("2026-12-01"),
	note,
	amountCents: -8_412,
	status: "posted",
	confirmed: false,
	owner: "household",
	parts: [],
	neededNote: false,
	handEdited: false,
	...over,
});

const table = [
	alias("a2", "Graveside Fuel", "Graveside Fuel"),
	alias("a3", "Ravens Roost", "The Raven's Roost"),
];

const input = (over: Partial<AliasApplyInput> = {}): AliasApplyInput => ({
	snapshot: {
		aliases: table,
		envelopes: [
			{ value: "groceries", label: "Groceries" },
			{ value: "eatingout", label: "Eating out" },
			{ value: "shopping", label: "Shopping" },
		],
		people: [
			{ value: "gomez", label: "Gomez" },
			{ value: "morticia", label: "Morticia" },
		],
		movements: [{ match: "to mortgage", moneyOut: "mortgage payback" }],
		words,
	},
	after: alias("a1", "Graveside", "Graveside Grocer", { envelopeId: "groceries", owner: "household" }),
	today: TODAY,
	envelopes,
	entries: [],
	...over,
});

const plan = (entries: AliasApplyEntry[], over: Partial<AliasApplyInput> = {}) =>
	aliasApplyPlan(input({ entries, ...over }));

describe("aliasApplyPlan", () => {
	it("gives an entry the alias's merchant, envelope and owner, with the words for it", () => {
		const result = plan([entry("e1", "GRAVESIDE GROCER #12", { owner: "gomez" })]);
		expect(result.count).toBe(1);
		expect(result.total).toBe(1);
		expect(result.rest).toBe(0);
		expect(result.question).toBe("Also apply to 1 earlier entry?");
		expect(result.changes).toEqual([
			{
				entryId: "e1",
				date: "2026-12-01",
				amountCents: -8_412,
				merchant: "Graveside Grocer",
				envelopeId: "groceries",
				owner: "household",
				text: "Tue, Dec 1: GRAVESIDE GROCER #12, −$84.12. Merchant becomes Graveside Grocer. Owner becomes Household (was Gomez). Envelope becomes Groceries (was No envelope).",
			},
		]);
		expect(result.sample).toEqual([result.changes.at(0)?.text]);
		expect(result.sampleMore).toBe("");
		expect(result.heldWords).toEqual([]);
	});

	it("changes only what differs: an entry that already has it all is not counted", () => {
		const result = plan([
			entry("e1", "GRAVESIDE GROCER", {
				merchant: "Graveside Grocer",
				owner: "household",
				parts: [{ envelopeId: "groceries", cents: 8_412 }],
			}),
			entry("e2", "GRAVESIDE GROCER", { merchant: "Graveside Grocer", owner: "household" }),
		]);
		expect(result.changes.map((c) => c.entryId)).toEqual(["e2"]);
		expect(result.changes.at(0)).toMatchObject({ envelopeId: "groceries" });
		expect(result.changes.at(0)?.merchant).toBeUndefined();
		expect(result.changes.at(0)?.owner).toBeUndefined();
	});

	it("takes the envelope away when the alias has none, and names the one it was in", () => {
		const result = plan(
			[
				entry("e1", "Graveside", {
					merchant: "Graveside Grocer",
					parts: [{ envelopeId: "shopping", cents: 8_412 }],
				}),
			],
			{ after: alias("a1", "Graveside", "Graveside Grocer") },
		);
		expect(result.changes.at(0)).toMatchObject({ envelopeId: null });
		expect(result.changes.at(0)?.text).toContain("Envelope becomes No envelope (was Shopping).");
	});

	it("leaves the owner alone when the alias has none", () => {
		const result = plan([entry("e1", "Graveside", { owner: "gomez" })], {
			after: alias("a1", "Graveside", "Graveside Grocer"),
		});
		expect(result.changes.at(0)?.owner).toBeUndefined();
	});

	it("never gives money in an envelope", () => {
		const result = plan([
			entry("e1", "Graveside refund", {
				amountCents: 2_000,
				merchant: "Graveside Grocer",
				owner: "household",
			}),
		]);
		expect(result.count).toBe(0);
	});

	it("keeps hand-set fields: a #tag, a person's edit, a split", () => {
		const result = plan([
			entry("tagged", "Graveside #shopping #morticia", { merchant: "Graveside Grocer" }),
			entry("edited", "Graveside", { merchant: "Graveside Grocer", handEdited: true }),
			entry("split", "Graveside", {
				merchant: "Graveside Grocer",
				owner: "household",
				parts: [
					{ envelopeId: "groceries", cents: 4_000 },
					{ envelopeId: "shopping", cents: 4_412 },
				],
			}),
		]);
		expect(result.count).toBe(0);
		expect(result.held.handSet).toBe(3);
		expect(result.heldWords).toEqual(["3 entries keep what a person set by hand."]);
	});

	it("still sets the merchant on an entry whose envelope and owner are hand-set", () => {
		const result = plan([entry("e1", "Graveside #shopping", { owner: "gomez" })]);
		expect(result.changes.at(0)).toMatchObject({ entryId: "e1", merchant: "Graveside Grocer" });
		expect(result.changes.at(0)?.envelopeId).toBeUndefined();
		expect(result.changes.at(0)?.owner).toBeUndefined();
		expect(result.held.handSet).toBe(1);
	});

	it("skips a note a person filled in (the bank's words are gone)", () => {
		const result = plan([entry("e1", "Graveside", { neededNote: true, handEdited: true })]);
		expect(result.count).toBe(0);
		expect(result.held.handSet).toBe(1);
		// A needed note nobody has filled in is still the bank's words.
		expect(plan([entry("e2", "Graveside", { neededNote: true })]).count).toBe(1);
	});

	it("skips locked entries and counts them", () => {
		const result = plan([
			entry("locked", "Graveside", { confirmed: true }),
			entry("posted-by-hand", "Graveside", { status: "posted", confirmed: false }),
			entry("charged", "Graveside", { status: "charged" }),
		]);
		expect(result.changes.map((c) => c.entryId).sort()).toEqual(["charged", "posted-by-hand"]);
		expect(result.held.locked).toBe(1);
		expect(result.heldWords).toEqual(["1 locked entry keeps what the bank confirmed."]);
	});

	it("leaves an entry to a longer alias", () => {
		const result = plan([entry("fuel", "Graveside Fuel NJ"), entry("shop", "Graveside Grocer")]);
		expect(result.changes.map((c) => c.entryId)).toEqual(["shop"]);
		expect(result.held.longer).toBe(1);
		expect(result.heldWords).toEqual(["1 entry is kept by a longer alias."]);
	});

	it("does not touch entries the words don't fit, before or after", () => {
		const result = plan([entry("other", "Cobweb box"), entry("roost", "Ravens Roost")]);
		expect(result.count).toBe(0);
		expect(result.held).toEqual({ locked: 0, longer: 0, tie: 0, movement: 0, handSet: 0, envelopeClosed: 0 });
	});

	it("leaves an entry the edit stopped fitting alone", () => {
		const before = alias("a1", "Graveside", "Graveside Grocer");
		const result = plan([entry("e1", "Graveside Grocer")], {
			before,
			after: alias("a1", "Cobweb", "Cobweb Box"),
			snapshot: { ...input().snapshot, aliases: [...table, before] },
		});
		expect(result.count).toBe(0);
		expect(result.held.longer).toBe(0);
	});

	it("skips money movements and ties", () => {
		const tied = alias("a9", "Graveside", "Graveside Hardware");
		const result = plan(
			[
				entry("move", "Online transfer to mortgage escrow Graveside", { amountCents: -72_500 }),
				entry("saved-move", "Graveside", { movementKind: "savings out" }),
				entry("tie", "Graveside"),
			],
			{ snapshot: { ...input().snapshot, aliases: [...table, tied] } },
		);
		expect(result.count).toBe(0);
		expect(result.held.movement).toBe(2);
		expect(result.held.tie).toBe(1);
		expect(result.heldWords).toEqual([
			"1 entry ties with another alias, so nothing is guessed.",
			"2 entries are money movements, which no alias changes.",
		]);
	});

	it("leaves the envelope when it isn't open on the entry's day", () => {
		const closed = envelope("groceries", { closedOn: day("2026-11-01") });
		const result = plan([entry("e1", "Graveside", { merchant: "Graveside Grocer", owner: "household" })], {
			envelopes: [closed, envelope("eatingout")],
		});
		expect(result.count).toBe(0);
		expect(result.held.envelopeClosed).toBe(1);
		expect(result.heldWords).toEqual(["1 entry keeps its envelope: the new one isn't open that day."]);
		const custom = envelope("groceries", {
			cadence: { kind: "custom", start: day("2026-12-10"), end: day("2026-12-20"), cents: 5_000 },
		});
		expect(
			plan([entry("e2", "Graveside", { merchant: "Graveside Grocer", owner: "household" })], {
				envelopes: [custom],
			}).held.envelopeClosed,
		).toBe(1);
		// An envelope that isn't known at all can't take it either.
		expect(
			plan([entry("e3", "Graveside", { merchant: "Graveside Grocer", owner: "household" })], {
				envelopes: [],
			}).held.envelopeClosed,
		).toBe(1);
	});

	it("applies to entries dated up to today, not after", () => {
		const result = plan([
			entry("today", "Graveside", { date: TODAY }),
			entry("tomorrow", "Graveside", { date: day("2026-12-06") }),
		]);
		expect(result.changes.map((c) => c.entryId)).toEqual(["today"]);
	});

	it("reads the note without its #tags and the way reconcile reads a debit line", () => {
		const ref = ["S", "0000", "1234"].join("");
		const result = plan([
			entry("debit", `Purchase authorized on 12/01 GRAVESIDE GROCER #12 NJ ${ref} Card 1031`),
			entry("tag", "Graveside #groceries"),
		]);
		expect(result.count).toBe(2);
	});

	it("lists the newest first and caps the batch, saying what waits", () => {
		const many = Array.from({ length: 7 }, (_, i) =>
			entry(`e${String(i)}`, "Graveside", { date: day(`2026-11-${String(10 + i)}`) }),
		);
		const result = plan(many, { cap: 3 });
		expect(result.changes.map((c) => c.entryId)).toEqual(["e6", "e5", "e4"]);
		expect(result.count).toBe(3);
		expect(result.total).toBe(7);
		expect(result.rest).toBe(4);
		expect(result.capWords).toBe('Only the newest 3 are applied now. 4 more wait for "Apply the rest".');
		expect(result.question).toBe("Also apply to 3 earlier entries?");
		expect(plan(many).capWords).toBe("");
		expect(ALIAS_APPLY_CAP).toBe(200);
	});

	it("breaks a tie of days by id", () => {
		const result = plan([entry("b", "Graveside"), entry("a", "Graveside")]);
		expect(result.changes.map((c) => c.entryId)).toEqual(["a", "b"]);
	});

	it("shows a few changes and says how many more", () => {
		const many = Array.from({ length: ALIAS_APPLY_SAMPLE + 2 }, (_, i) =>
			entry(`e${String(i)}`, "Graveside", { date: day(`2026-11-${String(10 + i)}`) }),
		);
		const result = plan(many);
		expect(result.sample).toHaveLength(ALIAS_APPLY_SAMPLE);
		expect(result.sampleMore).toBe("And 2 more.");
	});

	it("says nothing when an edit changes nothing an entry keeps, unless asked again", () => {
		const saved = alias("a1", "Graveside", "Graveside Grocer", { envelopeId: "groceries" });
		const same: AliasApplyInput = input({
			before: saved,
			after: { ...saved, notes: "New words" },
			entries: [entry("e1", "Graveside")],
			snapshot: { ...input().snapshot, aliases: [...table, saved] },
		});
		expect(aliasApplyPlan(same).count).toBe(0);
		expect(aliasApplyPlan({ ...same, again: true }).count).toBe(1);
	});

	it("asks when the Match, merchant, envelope or owner changed", () => {
		const saved = alias("a1", "Graveside", "Graveside Grocer", { envelopeId: "groceries", owner: "gomez" });
		expect(aliasEditChangesEntries(undefined, saved)).toBe(true);
		expect(aliasEditChangesEntries(saved, saved)).toBe(false);
		expect(aliasEditChangesEntries(saved, { ...saved, match: "Graveside Shop" })).toBe(true);
		expect(aliasEditChangesEntries(saved, { ...saved, merchant: "Graveside" })).toBe(true);
		expect(
			aliasEditChangesEntries(saved, alias("a1", "Graveside", "Graveside Grocer", { owner: "gomez" })),
		).toBe(true);
		expect(
			aliasEditChangesEntries(
				saved,
				alias("a1", "Graveside", "Graveside Grocer", { envelopeId: "groceries" }),
			),
		).toBe(true);
		expect(aliasEditChangesEntries(saved, { ...saved, cardPayment: true, notes: "x" })).toBe(false);
	});

	it("changes an entry that fits an edited row's new words, and not one that fit only the old ones", () => {
		const before = alias("a1", "Graveside", "Graveside Grocer");
		const result = plan([entry("e1", "Graveside Shop")], {
			before,
			after: alias("a1", "Graveside Shop", "Graveside Shop"),
			snapshot: { ...input().snapshot, aliases: [...table, before] },
		});
		expect(result.changes.map((c) => c.entryId)).toEqual(["e1"]);
		expect(result.changes.at(0)?.merchant).toBe("Graveside Shop");
	});

	it("names an envelope that isn't offered any more and an owner that isn't listed", () => {
		const result = plan([
			entry("e1", "Graveside", {
				owner: "ghost",
				parts: [{ envelopeId: "old", cents: 8_412 }],
				merchant: "Graveside Grocer",
			}),
		]);
		expect(result.changes.at(0)?.text).toContain("Owner becomes Household (was Someone else).");
		expect(result.changes.at(0)?.text).toContain("(was A closed envelope)");
	});

	it("names an entry with no words", () => {
		const result = plan([entry("e1", "#groceries Graveside")]);
		expect(result.changes.at(0)?.text.startsWith("Tue, Dec 1: Graveside, −$84.12.")).toBe(true);
		// A note that is only tags has no words to match, so no alias fits it.
		expect(plan([entry("e2", "#groceries")]).count).toBe(0);
	});
});

describe("the words", () => {
	it("words the question", () => {
		expect(aliasApplyQuestion(0)).toBe("");
		expect(aliasApplyQuestion(1)).toBe("Also apply to 1 earlier entry?");
		expect(aliasApplyQuestion(12)).toBe("Also apply to 12 earlier entries?");
	});

	it("words what was left alone", () => {
		expect(
			aliasApplyHeldWords({ locked: 0, longer: 0, tie: 0, movement: 0, handSet: 1, envelopeClosed: 0 }),
		).toEqual(["1 entry keeps what a person set by hand."]);
		expect(
			aliasApplyHeldWords({ locked: 2, longer: 2, tie: 0, movement: 1, handSet: 0, envelopeClosed: 2 }),
		).toEqual([
			"2 locked entries keep what the bank confirmed.",
			"2 entries are kept by a longer alias.",
			"1 entry is a money movement, which no alias changes.",
			"2 entries keep their envelope: the new one isn't open that day.",
		]);
	});

	it("words the result", () => {
		expect(aliasApplyResultWords(1, 0, 0)).toBe("Applied to 1 entry.");
		expect(aliasApplyResultWords(12, 0, 0)).toBe("Applied to 12 entries.");
		expect(aliasApplyResultWords(10, 2, 0)).toBe("10 applied, 2 changed meanwhile and were skipped.");
		expect(aliasApplyResultWords(10, 1, 0)).toBe("10 applied, 1 changed meanwhile and was skipped.");
		expect(aliasApplyResultWords(200, 0, 35)).toBe(
			"Applied to 200 entries. 35 more entries are still waiting.",
		);
		expect(aliasApplyResultWords(200, 0, 1)).toBe("Applied to 200 entries. 1 more entry is still waiting.");
	});
});
