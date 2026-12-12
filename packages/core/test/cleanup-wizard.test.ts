import { describe, expect, it } from "vitest";
import {
	WIZARD_EXAMPLES,
	bobNameFor,
	cleanupMatchText,
	cleanupWizardPlan,
	cleanupWizardSnapshot,
	cleanupWizardView,
	parseIsoDate,
	wizardMove,
	WIZARD_START,
	type AliasRecord,
	type AliasesSnapshot,
	type BankLineWords,
	type CleanupWizardSnapshot,
	type TidyGroup,
	type WizardLine,
} from "../src/index.ts";

const d = parseIsoDate;
const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};
const aliases: AliasRecord[] = [
	{ id: "a1", match: "Graveside", merchant: "Graveside Grocer", envelopeId: "groceries", notes: "" },
	{ id: "a2", match: "Hemlock & Co", merchant: "Hemlock & Co.", notes: "" },
	{ id: "a3", match: "Mystery", merchant: "Card", notes: "" },
	{ id: "a4", match: "Vault", merchant: "Vault Savings", envelopeId: "secret", notes: "" },
];
const base: Omit<AliasesSnapshot, "lines"> = {
	aliases,
	envelopes: [{ value: "groceries", label: "Groceries" }],
	people: [],
	movements: [],
	words,
};
let n = 0;
const line = (text: string, date: string, cents = -1_000, hidden = false): WizardLine => ({
	id: `l${String(++n)}`,
	date: d(date),
	text,
	amountCents: cents,
	hidden,
});
const lines: WizardLine[] = [
	line("COBWEB SUBSCRIPTION BOX #12 NJ", "2026-11-01", -1_800),
	line("COBWEB SUBSCRIPTION BOX #14 NJ", "2026-12-01", -1_800),
	line("COBWEB SUBSCRIPTION BOX NJ", "2026-12-02", -1_850),
	line("COBWEB SUBSCRIPTION BOX #99 NJ", "2026-10-01", -1_800),
	line("RAVENS ROOST", "2026-12-03", -4_206),
	line("RAVENS ROOST", "2026-11-03", -1_890),
	line("GRAVESIDE GROCER #12", "2026-12-03", -8_000),
	line("Card", "2026-12-02"),
	line("MYSTERY SHOP", "2026-12-01"),
	line("MYSTERY SHOP", "2026-11-01"),
	line("MYSTERY SHOP", "2026-10-01"),
	// Another person's private envelope: never counted, never shown.
	line("MOONLIT CRYPT SECRETS", "2026-12-02", -9_900, true),
	line("MOONLIT CRYPT SECRETS", "2026-12-01", -9_900, true),
	line("MOONLIT CRYPT SECRETS", "2026-11-30", -9_900, true),
	line("LONE TAGGED SHOP #weekend", "2026-12-04"),
];
const make = (over: Partial<Parameters<typeof cleanupWizardSnapshot>[0]> = {}): CleanupWizardSnapshot =>
	cleanupWizardSnapshot({ snapshot: base, lines, ...over });

describe("cleanupMatchText", () => {
	it("keeps the leading words up to the first one with a digit", () => {
		expect(cleanupMatchText("COBWEB SUBSCRIPTION BOX #12 NJ")).toBe("COBWEB SUBSCRIPTION BOX");
		expect(cleanupMatchText("Ravens Roost")).toBe("Ravens Roost");
	});
	it("skips a word that is only punctuation without stopping", () => {
		expect(cleanupMatchText("ACME - STORE #4")).toBe("ACME STORE");
	});
	it("keeps at most four words", () => {
		expect(cleanupMatchText("ONE TWO THREE FOUR FIVE SIX")).toBe("ONE TWO THREE FOUR");
	});
	it("falls back to the name when it starts with a digit", () => {
		expect(cleanupMatchText("7 ELEVEN")).toBe("7 ELEVEN");
		expect(cleanupMatchText("  ")).toBe("");
	});
	it("never goes past 80 characters", () => {
		expect(cleanupMatchText("A".repeat(120)).length).toBe(80);
	});
});

describe("cleanupWizardSnapshot", () => {
	const snap = make();

	it("lists the names to fix, most lines first, then the newest", () => {
		expect(snap.groups.map((g) => [g.name, g.count])).toEqual([
			["COBWEB SUBSCRIPTION BOX NJ", 4],
			["RAVENS ROOST", 2],
			["LONE TAGGED SHOP", 1],
		]);
	});

	it("gives each group the words an alias would use", () => {
		expect(snap.groups.map((g) => g.match)).toEqual([
			"COBWEB SUBSCRIPTION BOX",
			"RAVENS ROOST",
			"LONE TAGGED SHOP",
		]);
	});

	it("shows the newest examples first, at most a few, and says how many more", () => {
		const cobweb = snap.groups.at(0);
		expect(WIZARD_EXAMPLES).toBe(3);
		expect(cobweb?.examples.map((e) => [e.date, e.text, e.amountCents])).toEqual([
			["2026-12-02", "COBWEB SUBSCRIPTION BOX NJ", -1_850],
			["2026-12-01", "COBWEB SUBSCRIPTION BOX #14 NJ", -1_800],
			["2026-11-01", "COBWEB SUBSCRIPTION BOX #12 NJ", -1_800],
		]);
		expect(cobweb?.more).toBe(1);
		expect(snap.groups.at(1)?.more).toBe(0);
	});

	it("never carries a note's #tags", () => {
		expect(snap.groups.at(2)?.examples.map((e) => e.text)).toEqual(["LONE TAGGED SHOP"]);
	});

	it("leaves hidden lines out entirely: not counted, not shown, no group", () => {
		expect(JSON.stringify(snap)).not.toMatch(/MOONLIT|CRYPT|9900|9_900/i);
		expect(snap.looked).toBe(lines.length - 3);
	});

	it("puts names no alias can fix here in their own list, with the reason in words", () => {
		expect(snap.elsewhere.map((e) => [e.name, e.count, e.why])).toEqual([
			[
				"MYSTERY SHOP",
				3,
				"An alias names this \"Card\", which can't name a place (only the bank's own words). Fix that alias on the Aliases page.",
			],
			["Card", 1, '"Card" is only the bank\'s own words. Give those entries a real name in the Ledger.'],
		]);
	});

	it("offers each existing place once, by name, without ones tied to a hidden envelope", () => {
		const shown = make({ hiddenEnvelopeIds: new Set(["secret"]) });
		expect(shown.merchants.map((m) => m.name)).toEqual(["Card", "Graveside Grocer", "Hemlock & Co."]);
		expect(snap.merchants.map((m) => m.name)).toContain("Vault Savings");
		const twins = make({
			snapshot: {
				...base,
				aliases: [...aliases, { id: "a5", match: "Gravesyde", merchant: "graveside grocer", notes: "" }],
			},
		});
		expect(twins.merchants.filter((m) => m.name.toLowerCase() === "graveside grocer")).toHaveLength(1);
	});

	it("is empty when every line reads as a place", () => {
		const none = cleanupWizardSnapshot({
			snapshot: base,
			lines: [line("GRAVESIDE GROCER #1", "2026-12-01")],
		});
		expect(none.groups).toEqual([]);
		expect(none.elsewhere).toEqual([]);
	});

	it("is the same whatever order the lines come in", () => {
		const shuffled = cleanupWizardSnapshot({ snapshot: base, lines: [...lines].reverse() });
		expect(shuffled).toEqual(snap);
	});

	it("counts a line as a group's own: a group's id is stable", () => {
		expect(new Set(snap.groups.map((g) => g.id)).size).toBe(snap.groups.length);
		expect(make().groups.map((g) => g.id)).toEqual(snap.groups.map((g) => g.id));
	});
});

describe("the wizard's steps", () => {
	const snap = make();
	const view = (state = WIZARD_START) => cleanupWizardView(snap, state);

	it("opens on the first group, as 1 of 3", () => {
		const v = view();
		expect(v).toMatchObject({ kind: "step", total: 3, position: 1, progress: "1 of 3", canBack: false });
		expect(v.group?.name).toBe("COBWEB SUBSCRIPTION BOX NJ");
		expect(v.saveLabel).toBe("Save and next");
	});

	it("the last step says finish", () => {
		const last = wizardMove(snap, wizardMove(snap, WIZARD_START, { kind: "skip" }), { kind: "skip" });
		expect(view(last)).toMatchObject({ progress: "3 of 3", saveLabel: "Save and finish", canBack: true });
	});

	it("skip marks the group and moves on; back returns to it", () => {
		const skipped = wizardMove(snap, WIZARD_START, { kind: "skip" });
		expect(skipped.at).toBe(1);
		expect(view(skipped).progress).toBe("2 of 3");
		const back = wizardMove(snap, skipped, { kind: "back" });
		expect(view(back)).toMatchObject({ position: 1, status: "skipped" });
	});

	it("a saved group is remembered by the name it was saved as", () => {
		const saved = wizardMove(snap, WIZARD_START, { kind: "saved", as: "Cobweb Subscription Box" });
		const back = wizardMove(snap, saved, { kind: "back" });
		expect(view(back)).toMatchObject({ status: "saved", savedAs: "Cobweb Subscription Box" });
	});

	it("orders lines of one day by id, so the steps never depend on the order read", () => {
		const one = { ...line("AAA SHOP #1", "2026-12-01"), id: "a-1" };
		const two = { ...line("AAA SHOP #2", "2026-12-01"), id: "a-2" };
		const read = (order: WizardLine[]) =>
			cleanupWizardSnapshot({ snapshot: base, lines: order })
				.groups.at(0)
				?.examples.map((e) => e.text);
		expect(read([two, one])).toEqual(["AAA SHOP #1", "AAA SHOP #2"]);
		expect(read([one, two])).toEqual(["AAA SHOP #1", "AAA SHOP #2"]);
	});

	it("review with nothing skipped goes to the end", () => {
		expect(wizardMove(snap, WIZARD_START, { kind: "review" }).at).toBe(3);
	});

	it("a position past the end is the end, and back from it is the last step", () => {
		expect(wizardMove(snap, { at: 99, marks: {} }, { kind: "back" }).at).toBe(2);
		expect(wizardMove(snap, { at: 99, marks: {} }, { kind: "skip" }).at).toBe(3);
		expect(wizardMove(snap, { at: 99, marks: {} }, { kind: "saved", as: "x" }).at).toBe(3);
	});

	it("never goes before the first group", () => {
		expect(wizardMove(snap, WIZARD_START, { kind: "back" }).at).toBe(0);
	});

	it("ends with a summary, then back goes to the last group", () => {
		let s = wizardMove(snap, WIZARD_START, { kind: "saved", as: "Cobweb" });
		s = wizardMove(snap, s, { kind: "skip" });
		s = wizardMove(snap, s, { kind: "skip" });
		const v = view(s);
		expect(v).toMatchObject({ kind: "done", savedCount: 1, skippedCount: 2, canReview: true });
		expect(v.summary).toBe("You named 1 place and skipped 2.");
		expect(wizardMove(snap, s, { kind: "back" }).at).toBe(2);
		expect(wizardMove(snap, s, { kind: "skip" }).at).toBe(3);
	});

	it("review jumps to the first skipped group and passes over saved ones", () => {
		let s = wizardMove(snap, WIZARD_START, { kind: "skip" });
		s = wizardMove(snap, s, { kind: "saved", as: "Ravens Roost" });
		s = wizardMove(snap, s, { kind: "skip" });
		const review = wizardMove(snap, s, { kind: "review" });
		expect(review.at).toBe(0);
		const next = wizardMove(snap, review, { kind: "skip" });
		expect(next.at).toBe(2);
	});

	it("says a lone saved summary in the singular and none in plain words", () => {
		let s = wizardMove(snap, WIZARD_START, { kind: "saved", as: "A" });
		s = wizardMove(snap, s, { kind: "saved", as: "B" });
		s = wizardMove(snap, s, { kind: "saved", as: "C" });
		expect(view(s)).toMatchObject({ summary: "You named 3 places.", canReview: false });
		let t = wizardMove(snap, WIZARD_START, { kind: "skip" });
		t = wizardMove(snap, t, { kind: "skip" });
		t = wizardMove(snap, t, { kind: "skip" });
		expect(view(t).summary).toBe("You skipped 3.");
	});

	it("clamps a position that is out of range", () => {
		expect(view({ at: 99, marks: {} }).kind).toBe("done");
		expect(view({ at: -4, marks: {} }).position).toBe(1);
	});

	it("is empty with nothing to fix, in plain words", () => {
		const none = cleanupWizardSnapshot({ snapshot: base, lines: [] });
		expect(cleanupWizardView(none, WIZARD_START)).toMatchObject({
			kind: "empty",
			emptyTitle: "Nothing to clean up",
		});
		const onlyElsewhere = cleanupWizardSnapshot({ snapshot: base, lines: [line("Card", "2026-12-01")] });
		expect(cleanupWizardView(onlyElsewhere, WIZARD_START)).toMatchObject({
			kind: "empty",
			emptyTitle: "Nothing to name here",
		});
	});

	it("lists the names it can't fix, with a count", () => {
		expect(view().elsewhereTitle).toBe("2 names this wizard can't fix");
		expect(
			cleanupWizardView(make({ lines: lines.filter((l) => l.text !== "Card") }), WIZARD_START).elsewhereTitle,
		).toBe("1 name this wizard can't fix");
		expect(
			cleanupWizardView(cleanupWizardSnapshot({ snapshot: base, lines: [] }), WIZARD_START).elsewhereTitle,
		).toBe("");
	});
});

describe("cleanupWizardPlan", () => {
	const snap = make();
	const cobweb = snap.groups.at(0);
	if (cobweb === undefined) throw new Error("no group");
	const full: AliasesSnapshot = { ...base, lines: [] };

	it("makes one new alias from the words and a new name", () => {
		const plan = cleanupWizardPlan(full, cobweb, { kind: "new", name: "  Cobweb Subscription Box " });
		expect(plan).toMatchObject({ ok: true, created: true });
		if (!plan.ok) return;
		expect(plan.request).toMatchObject({
			match: "COBWEB SUBSCRIPTION BOX",
			merchant: "Cobweb Subscription Box",
			cardPayment: false,
		});
		expect(plan.request.id).toBeUndefined();
	});

	it("adds the words to an existing place as another spelling (one alias per place)", () => {
		const plan = cleanupWizardPlan(full, cobweb, { kind: "existing", aliasId: "a2" });
		expect(plan).toMatchObject({ ok: true, created: false });
		if (!plan.ok) return;
		expect(plan.request).toMatchObject({
			id: "a2",
			match: "Hemlock & Co | COBWEB SUBSCRIPTION BOX",
			merchant: "Hemlock & Co.",
		});
	});

	it("a typed name that is already a place adds to that place, and says so", () => {
		const plan = cleanupWizardPlan(full, cobweb, { kind: "new", name: "hemlock and co" });
		expect(plan).toMatchObject({ ok: true, created: false });
		if (!plan.ok) return;
		expect(plan.request.id).toBe("a2");
		expect(plan.request.merchant).toBe("Hemlock & Co.");
		expect(plan.note).toBe('There is already a place called "Hemlock & Co.": these words are added to it.');
	});

	it("keeps the envelope and owner of the existing alias", () => {
		const plan = cleanupWizardPlan(full, cobweb, { kind: "existing", aliasId: "a1" });
		expect(plan.ok && plan.request.envelopeId).toBe("groceries");
	});

	it("asks for words when they were cleared, and refuses a bar in them", () => {
		expect(cleanupWizardPlan(full, { ...cobweb, match: "  " }, { kind: "new", name: "Cobweb" })).toEqual({
			ok: false,
			field: "match",
			reason: "Type the bank words to look for.",
		});
		expect(
			cleanupWizardPlan(full, { ...cobweb, match: "A | B" }, { kind: "new", name: "Cobweb" }),
		).toMatchObject({
			ok: false,
			field: "match",
		});
	});

	it("asks for a name when none is typed", () => {
		expect(cleanupWizardPlan(full, cobweb, { kind: "new", name: "  " })).toEqual({
			ok: false,
			field: "name",
			reason: "Type a name for this place.",
		});
	});

	it("refuses a name that can't name a place, with the Aliases page's own words", () => {
		const plan = cleanupWizardPlan(full, cobweb, { kind: "new", name: "and" });
		expect(plan.ok).toBe(false);
		expect(plan.ok ? "" : plan.field).toBe("name");
	});

	it("asks to pick a place when the one picked is gone", () => {
		expect(cleanupWizardPlan(full, cobweb, { kind: "existing", aliasId: "nope" })).toEqual({
			ok: false,
			field: "choice",
			reason: "Pick a place from the list.",
		});
	});

	it("uses the words as the admin edited them, and refuses ones that name nothing", () => {
		const edited = cleanupWizardPlan(
			full,
			{ ...cobweb, match: "COBWEB SUBSCRIPTION" },
			{ kind: "new", name: "Cobweb" },
		);
		expect(edited.ok && edited.request.match).toBe("COBWEB SUBSCRIPTION");
		const bad = cleanupWizardPlan(full, { ...cobweb, match: "and" }, { kind: "new", name: "Cobweb" });
		expect(bad.ok).toBe(false);
		expect(bad.ok ? "" : bad.field).toBe("match");
	});

	it("says when the place already catches the words", () => {
		const plan = cleanupWizardPlan(
			full,
			{ ...cobweb, match: "graveside" },
			{ kind: "existing", aliasId: "a1" },
		);
		expect(plan).toEqual({
			ok: false,
			field: "choice",
			reason: "Graveside Grocer already catches those words. Pick another place, or skip this one.",
		});
	});
});

describe("bobNameFor", () => {
	const snap = make();
	const cobweb = snap.groups.at(0);
	if (cobweb === undefined) throw new Error("no group");
	const proposal = (name: string, bankNames: string[]): TidyGroup => ({
		id: "g1",
		name,
		aliasIds: [],
		bankNames,
	});

	it("takes the name of the proposal whose bank names hold the group's words", () => {
		expect(bobNameFor(cobweb, [proposal("Cobweb Box", ["cobweb subscription box #12"])])).toBe("Cobweb Box");
	});
	it("ignores proposals about other names", () => {
		expect(bobNameFor(cobweb, [proposal("Ravens", ["RAVENS ROOST"])])).toBeUndefined();
		expect(bobNameFor(cobweb, [])).toBeUndefined();
	});
	it("takes the first proposal when several fit", () => {
		expect(
			bobNameFor(cobweb, [
				proposal("One", ["COBWEB SUBSCRIPTION BOX"]),
				proposal("Two", ["COBWEB SUBSCRIPTION BOX"]),
			]),
		).toBe("One");
	});
});
