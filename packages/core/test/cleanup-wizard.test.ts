import { describe, expect, it } from "vitest";
import {
	WIZARD_DAYS,
	WIZARD_EXAMPLES,
	WIZARD_ID_MAX,
	WIZARD_LINE_LIMIT,
	WIZARD_PLACE_MAX,
	WIZARD_TEXT_MAX,
	WIZARD_WHY_MAX,
	addDays,
	clipWords,
	cleanupCommonMatch,
	wizardMerchantsAfter,
	wizardReadNote,
	wizardWindow,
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
import { cleanupWizardSnapshotSchema } from "../src/cleanup-wizard-wire.ts";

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
const READ = { since: d("2025-12-04"), truncated: false };
const make = (over: Partial<Parameters<typeof cleanupWizardSnapshot>[0]> = {}): CleanupWizardSnapshot =>
	cleanupWizardSnapshot({ read: READ, snapshot: base, lines, ...over });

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
			read: READ,
			snapshot: base,
			lines: [line("GRAVESIDE GROCER #1", "2026-12-01")],
		});
		expect(none.groups).toEqual([]);
		expect(none.elsewhere).toEqual([]);
	});

	it("is the same whatever order the lines come in", () => {
		const shuffled = cleanupWizardSnapshot({ read: READ, snapshot: base, lines: [...lines].reverse() });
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
			cleanupWizardSnapshot({ read: READ, snapshot: base, lines: order })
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
		const none = cleanupWizardSnapshot({ read: READ, snapshot: base, lines: [] });
		expect(cleanupWizardView(none, WIZARD_START)).toMatchObject({
			kind: "empty",
			emptyTitle: "Nothing to clean up",
		});
		const onlyElsewhere = cleanupWizardSnapshot({
			read: READ,
			snapshot: base,
			lines: [line("Card", "2026-12-01")],
		});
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
			cleanupWizardView(cleanupWizardSnapshot({ read: READ, snapshot: base, lines: [] }), WIZARD_START)
				.elsewhereTitle,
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

describe("the bank words (S1): the longest words every line starts with", () => {
	const words = (...texts: string[]): string | undefined =>
		cleanupWizardSnapshot({
			read: READ,
			snapshot: base,
			lines: texts.map((t, i) => line(t, `2026-12-0${String(i + 1)}`)),
		}).groups.at(0)?.match;

	it("two lines whose runs are as long as each other still share one set of words", () => {
		expect(words("SPRING VALLEY COFFEE ROASTERS 1", "SPRING VALLEY COFFEE CART 2")).toBe(
			"SPRING VALLEY COFFEE",
		);
	});
	it("every line of the name is caught by the words", () => {
		const texts = [
			"SPRING VALLEY COFFEE ROASTERS 1",
			"SPRING VALLEY COFFEE CART 2",
			"SPRING VALLEY COFFEE 3",
		];
		const match = words(...texts) ?? "";
		for (const text of texts) expect(text.toUpperCase().startsWith(match)).toBe(true);
	});
	it("reads case and punctuation as the same word, and spells it as the newest line does", () => {
		expect(words("Spring Valley Coffee Roasters 1", "SPRING, VALLEY COFFEE Cart 2")).toBe(
			"SPRING, VALLEY COFFEE",
		);
		expect(words("Spring Valley Coffee Roasters 1", "SPRING VALLEY COFFEE Cart 2")).toBe(
			"SPRING VALLEY COFFEE",
		);
	});
	it("keeps four words when the lines agree on four", () => {
		expect(words("ONE TWO THREE FOUR FIVE 1", "ONE TWO THREE FOUR SIX 2")).toBe("ONE TWO THREE FOUR");
	});
	it("a name that starts with a number falls back to the whole name", () => {
		expect(words("7 ELEVEN 12", "7 ELEVEN 13")).toBe("7 ELEVEN 13");
	});
});

describe("cleanupCommonMatch", () => {
	it("is the words every line starts with, spelled as the first line spells them", () => {
		expect(cleanupCommonMatch(["Ravens Roost 1", "RAVENS ROOST 2"])).toBe("Ravens Roost");
		expect(cleanupCommonMatch(["Ravens Roost Cafe 1", "Ravens Roost 2", "Ravens Roost Gift 3"])).toBe(
			"Ravens Roost",
		);
	});
	it("is nothing when the lines share no first word, or one has no words to lead with", () => {
		expect(cleanupCommonMatch(["MOONLIT-MARKET 1", "MOONLIT MARKET 2"])).toBeUndefined();
		expect(cleanupCommonMatch(["Ravens Roost 1", "7 Ravens"])).toBeUndefined();
		expect(cleanupCommonMatch(["12 Ravens", "Ravens 2"])).toBeUndefined();
		expect(cleanupCommonMatch([])).toBeUndefined();
	});
	it("is one line's own words when there is one line", () => {
		expect(cleanupCommonMatch(["Ravens Roost 1"])).toBe("Ravens Roost");
	});
});

describe("one odd line can't break the page (M2)", () => {
	const long = (c: string) => c.repeat(30);
	const odd = `${long("A")} ${long("B")} ${long("C")} ${long("D")} #1`;
	const huge = `${"Z".repeat(600)} #1`;
	const big = make({
		lines: [
			line(odd, "2026-12-01"),
			line(odd, "2026-11-01"),
			line(huge, "2026-12-02"),
			line(huge, "2026-11-02"),
		],
	});

	it("cuts the bank words at a word boundary, never over an alias Match", () => {
		const match = big.groups.find((g) => g.name.startsWith("AAAA"))?.match;
		expect(match).toBe(`${long("A")} ${long("B")}`);
		expect(match?.length).toBeLessThanOrEqual(80);
	});
	it("cuts a single word longer than the limit mid-word", () => {
		expect(big.groups.find((g) => g.name.startsWith("ZZZZ"))?.match).toBe("Z".repeat(80));
	});
	it("holds a name, a line, an id and a reason to the wire's limits", () => {
		for (const g of big.groups) {
			expect(g.name.length).toBeLessThanOrEqual(WIZARD_TEXT_MAX);
			expect(g.id.length).toBeLessThanOrEqual(WIZARD_ID_MAX);
			for (const e of g.examples) expect(e.text.length).toBeLessThanOrEqual(WIZARD_TEXT_MAX);
		}
		expect(big.groups.some((g) => g.name.length === WIZARD_TEXT_MAX)).toBe(true);
	});
	it("so the answer always fits its own schema", () => {
		expect(cleanupWizardSnapshotSchema.safeParse(big).success).toBe(true);
	});
	it("a name and a reason that run long are held too, and the ids stay apart", () => {
		const longName = "X".repeat(500);
		const tied: AliasRecord[] = [
			{ id: "t1", match: "Hemlock", merchant: longName, notes: "" },
			{ id: "t2", match: "Company", merchant: `${longName}Y`, notes: "" },
			{ id: "t3", match: "Mystery", merchant: "and", notes: "" },
		];
		const snap = cleanupWizardSnapshot({
			read: READ,
			snapshot: { ...base, aliases: tied },
			lines: [
				line(`HEMLOCK COMPANY ${"W".repeat(500)}`, "2026-12-01"),
				line(`MYSTERY ${"V".repeat(500)} 2`, "2026-12-02"),
			],
		});
		expect(snap.elsewhere.length).toBeGreaterThan(0);
		for (const e of snap.elsewhere) {
			expect(e.why.length).toBeLessThanOrEqual(WIZARD_WHY_MAX);
			expect(e.name.length).toBeLessThanOrEqual(WIZARD_TEXT_MAX);
		}
		expect(cleanupWizardSnapshotSchema.safeParse(snap).success).toBe(true);
		const ids = [...snap.groups, ...snap.elsewhere].map((g) => g.id);
		expect(new Set(ids).size).toBe(ids.length);
	});
	it("two groups whose ids clip to the same text still get different ids", () => {
		const a = `${"Q".repeat(250)} ONE`;
		const b = `${"Q".repeat(250)} TWO`;
		const snap = make({
			lines: [line(a, "2026-12-01"), line(b, "2026-12-02")],
		});
		const ids = snap.groups.map((g) => g.id);
		expect(ids).toHaveLength(2);
		expect(new Set(ids).size).toBe(2);
		for (const id of ids) expect(id.length).toBeLessThanOrEqual(WIZARD_ID_MAX);
	});
	it("three ids that clip alike are told apart too", () => {
		const names = ["ONE", "TWO", "THREE"].map((w) => `${"Q".repeat(250)} ${w}`);
		const snap = make({ lines: names.map((t, i) => line(t, `2026-12-0${String(i + 1)}`)) });
		const ids = snap.groups.map((g) => g.id);
		expect(new Set(ids).size).toBe(3);
		expect(ids.filter((id) => id.endsWith("~3"))).toHaveLength(1);
	});
	it("a place name past the limit is cut", () => {
		const snap = make({
			snapshot: { ...base, aliases: [{ id: "p1", match: "Plaza", merchant: "P".repeat(300), notes: "" }] },
			lines: [],
		});
		expect(snap.merchants.at(0)?.name.length).toBe(WIZARD_PLACE_MAX);
	});
});

describe("the wire's limits", () => {
	it("are the numbers the schema and the page rely on", () => {
		expect([WIZARD_ID_MAX, WIZARD_TEXT_MAX, WIZARD_WHY_MAX, WIZARD_PLACE_MAX]).toEqual([
			200, 400, 1_000, 200,
		]);
		expect([WIZARD_DAYS, WIZARD_LINE_LIMIT]).toEqual([365, 3_000]);
	});
});

describe("clipWords", () => {
	it("leaves a short text alone and cuts at the last word that fits", () => {
		expect(clipWords("one two", 10)).toBe("one two");
		expect(clipWords("one two three", 9)).toBe("one two");
		expect(clipWords("one two three", 7)).toBe("one two");
		expect(clipWords("one two three", 8)).toBe("one two");
	});
	it("keeps a word that ends exactly at the limit", () => {
		expect(clipWords("one two three", 3)).toBe("one");
		expect(clipWords("abcd efgh", 4)).toBe("abcd");
	});
	it("cuts a single long word where it stands", () => {
		expect(clipWords("abcdefgh", 4)).toBe("abcd");
		expect(clipWords(" abcdefgh", 4)).toBe(" abc");
	});
	it("keeps a text exactly as long as the limit, spaces and all", () => {
		expect(clipWords("one two", 7)).toBe("one two");
	});
	it("never ends on a space, even after a double space", () => {
		expect(clipWords("one two  three", 8)).toBe("one two");
		expect(clipWords("one  twothree", 6)).toBe("one");
	});
});

describe("a private alias's name never leaks through the reasons (M3)", () => {
	const phantom: AliasRecord[] = [
		...aliases,
		{ id: "h1", match: "Phantom", merchant: "Card", envelopeId: "secret", notes: "" },
		{ id: "h2", match: "Crow", merchant: "Secret Crow Cafe", envelopeId: "secret", notes: "" },
		{ id: "h3", match: "Cafe", merchant: "Corner Cafe", notes: "" },
	];
	const input = {
		snapshot: {
			...base,
			aliases: phantom,
			envelopes: [...base.envelopes, { value: "secret", label: "Secret" }],
		},
		lines: [line("PHANTOM SHOP", "2026-12-01"), line("CROW CAFE", "2026-12-02")],
	};

	it("says plainly that a hidden alias gave the suspect name, without the name", () => {
		const snap = make({ ...input, hiddenEnvelopeIds: new Set(["secret"]) });
		const why = snap.elsewhere.find((e) => e.name.startsWith("PHANTOM"))?.why ?? "";
		expect(why).toContain("An alias (name hidden)");
		expect(why).not.toContain('"Card"');
	});
	it("hides a tied alias's name but still names the visible one", () => {
		const snap = make({ ...input, hiddenEnvelopeIds: new Set(["secret"]) });
		const why = snap.elsewhere.find((e) => e.name.startsWith("CROW"))?.why ?? "";
		expect(why).toContain("an alias (name hidden)");
		expect(why).toContain("Corner Cafe");
		expect(JSON.stringify(snap)).not.toContain("Secret Crow");
	});
	it("shows the names when the viewer may see the envelope", () => {
		const snap = make(input);
		expect(JSON.stringify(snap)).toContain("Secret Crow Cafe");
		expect(JSON.stringify(snap)).toContain('\\"Card\\"');
	});
});

describe("how far back the read went (M4)", () => {
	const today = d("2026-12-03");
	const at = (day: string, n: number): WizardLine => ({
		id: `w${String(n).padStart(5, "0")}`,
		date: d(day),
		text: "SOME SHOP",
		amountCents: -100,
		hidden: false,
	});

	it("reads exactly 365 days back and not the day before", () => {
		expect(WIZARD_DAYS).toBe(365);
		const from = addDays(today, -365);
		const win = wizardWindow(
			[at(from, 1), at(addDays(today, -366), 2), at("2026-12-03", 3), at("2026-12-04", 4)],
			today,
		);
		expect(win.lines.map((l) => l.id)).toEqual(["w00003", "w00001"]);
		expect(win).toMatchObject({ since: from, truncated: false });
	});
	it("keeps all 3000 lines and does not call that cut", () => {
		const many = Array.from({ length: WIZARD_LINE_LIMIT }, (_, i) => at("2026-11-01", i));
		expect(wizardWindow(many, today)).toMatchObject({ truncated: false, since: addDays(today, -365) });
		expect(wizardWindow(many, today).lines).toHaveLength(WIZARD_LINE_LIMIT);
	});
	it("with 3001 lines keeps the newest 3000, starts at the oldest kept day and says it was cut", () => {
		const many = [
			at("2026-01-15", 0),
			...Array.from({ length: WIZARD_LINE_LIMIT }, (_, i) =>
				at(i < 1_500 ? "2026-11-05" : "2026-11-01", i + 1),
			),
		];
		const win = wizardWindow(many, today);
		expect(win.lines).toHaveLength(WIZARD_LINE_LIMIT);
		expect(win.lines.some((l) => l.id === "w00000")).toBe(false);
		expect(win).toMatchObject({ truncated: true, since: "2026-11-01" });
	});
	it("is the same whatever order the lines come in", () => {
		const a = [at("2026-11-02", 1), at("2026-11-03", 2), at("2026-11-04", 3)];
		expect(wizardWindow([...a].reverse(), today)).toEqual(wizardWindow(a, today));
	});
	it("an empty read still says where it started", () => {
		expect(wizardWindow([], today)).toEqual({ lines: [], since: addDays(today, -365), truncated: false });
	});

	it("says it in one sentence, with the year, and says so when the limit cut it", () => {
		expect(wizardReadNote({ since: d("2025-12-03"), truncated: false })).toBe(
			"Read the lines back to Wed, Dec 3, 2025. Older lines are not checked.",
		);
		expect(wizardReadNote({ since: d("2026-02-01"), truncated: true })).toBe(
			"Read the newest 3000 lines, back to Sun, Feb 1, 2026. Older lines are not checked.",
		);
	});
	it("the view carries it on every state, and an empty page that was cut does not claim it read everything", () => {
		const note = (snap: CleanupWizardSnapshot) => cleanupWizardView(snap, WIZARD_START).readNote;
		expect(note(make())).toBe(wizardReadNote(READ));
		const cut = cleanupWizardSnapshot({
			read: { since: d("2026-02-01"), truncated: true },
			snapshot: base,
			lines: [],
		});
		const view = cleanupWizardView(cut, WIZARD_START);
		expect(view).toMatchObject({ kind: "empty", emptyTitle: "Nothing to clean up" });
		expect(view.emptyText).toBe(
			"Every bank name in the lines it read already reads as a place. Older lines were not read.",
		);
		expect(view.readNote).toContain("newest 3000 lines");
		const whole = cleanupWizardView(
			cleanupWizardSnapshot({ read: READ, snapshot: base, lines: [] }),
			WIZARD_START,
		);
		expect(whole.emptyText).toContain("in your recent entries");
	});
	it("the snapshot carries the read's start and cut", () => {
		const snap = cleanupWizardSnapshot({
			read: { since: d("2026-02-01"), truncated: true },
			snapshot: base,
			lines,
		});
		expect(snap).toMatchObject({ since: "2026-02-01", truncated: true });
		expect(cleanupWizardSnapshotSchema.safeParse(snap).success).toBe(true);
	});
});

describe("wizardMerchantsAfter", () => {
	const list = [
		{ aliasId: "a", name: "Alpha" },
		{ aliasId: "c", name: "Charlie" },
	];
	it("adds a place in order, once per name", () => {
		expect(wizardMerchantsAfter(list, { add: { aliasId: "b", name: "Bravo" } }).map((m) => m.name)).toEqual([
			"Alpha",
			"Bravo",
			"Charlie",
		]);
		expect(wizardMerchantsAfter(list, { add: { aliasId: "x", name: "alpha" } })).toEqual(list);
	});
	it("cuts a long name it adds, and orders names that differ only by an accent the same way either time", () => {
		const long = wizardMerchantsAfter([], { add: { aliasId: "z", name: "Z".repeat(300) } });
		expect(long.at(0)?.name).toHaveLength(WIZARD_PLACE_MAX);
		const forward = wizardMerchantsAfter([{ aliasId: "b", name: "Café Noir" }], {
			add: { aliasId: "a", name: "Cafe Noir" },
		});
		const backward = wizardMerchantsAfter([{ aliasId: "a", name: "Cafe Noir" }], {
			add: { aliasId: "b", name: "Café Noir" },
		});
		expect(forward.map((m) => m.name)).toEqual(["Cafe Noir", "Café Noir"]);
		expect(backward).toEqual(forward);
	});
	it("takes a place away by its alias id, and leaves the list as it was otherwise", () => {
		expect(wizardMerchantsAfter(list, { remove: "a" })).toEqual([{ aliasId: "c", name: "Charlie" }]);
		expect(wizardMerchantsAfter(list, {})).toEqual(list);
		expect(list).toHaveLength(2);
	});
});
