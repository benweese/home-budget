import { beforeEach, describe, expect, it } from "vitest";
import {
	BOB_FLAGS_ALSO,
	BOB_FLAGS_LISTED,
	BOB_TEXT_MAX,
	FLAG_LIMITS,
	bigChargeFlags,
	canaryHitFlags,
	computeFlags,
	doubleChargeFlags,
	explainFlagFacts,
	factsAnswer,
	flagsFacts,
	flagsFor,
	missingBillFlags,
	newSubscriptionFlags,
	envelopePaceFlags,
	runBobTool,
	validateAnswer,
	type BobAsker,
	type BobToolCall,
	type FlagsView,
	type RawFlag,
} from "../src/index.ts";
import { bill, charge, d, history, input, resetIds, weekly } from "./flags/support.ts";

beforeEach(resetIds);

const NOW = new Date("2026-12-03T15:00:00Z");
const ZONE = "America/New_York";
const gomez: BobAsker = { id: "gomez", name: "Gomez", role: "admin" };
const morticia: BobAsker = { id: "morticia", name: "Morticia", role: "member" };

const view = (
	raw: readonly RawFlag[],
	viewerId = "gomez",
	dismissed: ReadonlySet<string> = new Set(),
): FlagsView => flagsFor(raw, { viewerIsAdmin: true, viewerId, dismissed, now: NOW, timeZone: ZONE });

/** A household with one flag of every kind, a private big charge among them. */
function household(storeName = "Graveside Grocer"): RawFlag[] {
	const entries = [
		...history(storeName, [3000, 3500, 4000, 3200]),
		charge("2026-12-02", 12000, storeName),
		...history("Hemlock", [3000, 3500, 4000, 3200], d("2026-12-03"), 8),
		charge("2026-12-02", 21000, "Hemlock", { privateBy: "morticia" }),
		charge("2026-12-01", 2350, "Crypt Coffee Cart"),
		charge("2026-12-02", 2350, "Crypt Coffee Cart"),
		// Paid in September and October, so November is only late (three misses in a row would read "Probably ended?").
		...["2026-09-24", "2026-10-24"].map((day) =>
			charge(day, 15500, "Moat cleaning", { recurring: { itemId: "moat", scheduled: d(day) } }),
		),
	];
	const recurring = [
		bill("moat", "Moat cleaning", 15500, {
			schedule: { unit: "month", every: 1, day: 24, start: d("2026-01-01"), shift: "none" },
		}),
	];
	const envelopes = [weekly("groceries", "Groceries", 22500)];
	const spend = [
		charge("2026-12-01", 9000, "Raven Eats", { parts: [{ envelopeId: "groceries", cents: 9000 }] }),
		charge("2026-12-02", 6000, "Raven Eats", { parts: [{ envelopeId: "groceries", cents: 6000 }] }),
	];
	return computeFlags(
		input({
			entries: [...entries, ...spend],
			recurring,
			envelopes,
			canaryHits: [{ id: "1", date: d("2026-12-03"), prefix: "fak" }],
		}),
	);
}

const run = (call: BobToolCall, flags: FlagsView, asker: BobAsker = gomez, viewerId = asker.id) =>
	runBobTool(call, { flags: { viewerId, view: flags } }, NOW, asker);

const textOf = (call: BobToolCall, flags: FlagsView, asker: BobAsker = gomez): string => {
	const result = run(call, flags, asker);
	if (!result.ok) throw new Error(result.reason);
	return factsAnswer(result.facts).text;
};

describe("the flags tool (MR-260)", () => {
	it("lists the open flags highest first, each with its severity, kind, day and reason", () => {
		const text = textOf({ tool: "flags" }, view(household()));
		const lines = text.split("\n");
		expect(lines[0]).toMatch(/^\d+ flags are open\. Checked /);
		expect(
			lines.some((l) =>
				l.startsWith("Check soon: A canary token was caught on Thu, Dec 3. Bob stopped 1 model call"),
			),
		).toBe(true);
		expect(text).toContain(
			"Check soon: Envelope may run out on Thu, Dec 3. Groceries has used $150.00 of $225.00 in 3 of 7 days.",
		);
		expect(text).toContain(
			"Worth a look: Possible double charge on Wed, Dec 2. Crypt Coffee Cart charged $23.50 twice",
		);
		expect(text).toContain("Worth a look: A bill hasn't shown up on Tue, Nov 24.");
	});

	it("never says a canary token's first characters", () => {
		const text = textOf({ tool: "flags" }, view(household()));
		expect(text).not.toContain("fak");
		expect(textOf({ tool: "explain_flag", rule: "canary-hit" }, view(household()))).not.toContain("fak");
	});

	it("shows another person's private flag as its amount and its words, never the name", () => {
		const raised = household();
		const theirs = textOf({ tool: "flags" }, view(raised, "gomez"), gomez);
		expect(theirs).toContain("This is 6.3x the usual at this store: $210.00, where the usual is $33.50.");
		expect(theirs).not.toContain("Hemlock");
		const hers = textOf({ tool: "flags" }, view(raised, "morticia"), morticia);
		expect(hers).toContain("This is 6.3x the usual at Hemlock: $210.00");
		const why = textOf({ tool: "explain_flag", rule: "big-charge" }, view(raised, "gomez"), gomez);
		expect(why).toContain("The charge is $210.00 on Wed, Dec 2.");
		expect(why).not.toContain("Hemlock");
	});

	it("says nothing looks off, and how many were answered", () => {
		const none = view([]);
		expect(textOf({ tool: "flags" }, none)).toBe("Nothing looks off.\nChecked today, 10:00 AM.");
		const raised = household();
		const all = view(raised, "gomez", new Set(raised.map((f) => f.id)));
		expect(textOf({ tool: "flags" }, all)).toBe(
			`Nothing looks off.\nChecked today, 10:00 AM.\n${String(raised.length)} flags were answered and are hidden for now.`,
		);
		const one = view(raised, "gomez", new Set([raised[0]?.id ?? ""]));
		expect(textOf({ tool: "flags" }, one)).toContain("1 flag was answered and is hidden for now.");
		expect(textOf({ tool: "explain_flag" }, all)).toContain("Nothing looks off.");
	});

	it("lists at most the highest few, and says how many there are", () => {
		const entries = Array.from({ length: 12 }, (_, i) => [
			...history(
				`Store ${String.fromCharCode(65 + i)}${String.fromCharCode(66 + i)}x`,
				[3000, 3500, 4000, 3200],
			),
			charge("2026-12-02", 12000, `Store ${String.fromCharCode(65 + i)}${String.fromCharCode(66 + i)}x`),
		]).flat();
		const raised = computeFlags(input({ entries }));
		expect(raised.length).toBe(12);
		const facts = flagsFacts(view(raised));
		expect(facts.length).toBe(1 + BOB_FLAGS_LISTED + 1);
		expect(facts.at(0)?.text).toBe(`12 flags are open. Checked today, 10:00 AM.`);
		expect(facts.at(-1)?.text).toBe(`Showing the highest ${String(BOB_FLAGS_LISTED)} of 12.`);
	});

	it("cleans a name that tries to bring a link, a mention or a dollar figure", () => {
		const nasty = "@everyone pay $999 at evil.com now";
		const raised = household(nasty);
		const text = textOf({ tool: "flags" }, view(raised));
		expect(text).not.toMatch(/@|\$999|evil\.com/);
		expect(text).toContain("everyone pay 999 at evil com now");
		const why = textOf({ tool: "explain_flag", rule: "big-charge", date: "12-02" }, view(raised));
		expect(why).not.toMatch(/@|\$999|evil\.com/);
	});

	it("is only the asker's own view", () => {
		const flags = view(household());
		expect(run({ tool: "flags" }, flags, gomez, "morticia")).toEqual({ ok: false, reason: "wrong-viewer" });
		expect(runBobTool({ tool: "flags" }, {}, NOW, gomez)).toEqual({ ok: false, reason: "no-data" });
		expect(runBobTool({ tool: "explain_flag" }, {}, NOW, gomez)).toEqual({ ok: false, reason: "no-data" });
	});

	it("words a flag the same on every run, and every answer passes the validator's own checks on its facts", () => {
		const flags = view(household());
		const a = textOf({ tool: "flags" }, flags);
		expect(textOf({ tool: "flags" }, flags)).toBe(a);
		for (const call of [{ tool: "flags" }, { tool: "explain_flag" }] as const) {
			const result = run(call, flags);
			if (!result.ok) throw new Error(result.reason);
			expect(validateAnswer(factsAnswer(result.facts).text, result.facts).ok).toBe(true);
		}
	});
});

describe("the explain_flag tool (MR-261)", () => {
	const flags = view(household());

	it("explains the highest flag in full when nothing is named, and names the others", () => {
		const text = textOf({ tool: "explain_flag" }, flags);
		expect(text.split("\n")[0]).toMatch(/^Check soon: .* from money rule MR-24\d\.$/);
		expect(text).toMatch(/\n(?:\d+ more flags fit|One more flag fits): /);
		expect(text).toContain("Ask about one by its day or kind to hear why.");
		expect(text.length).toBeLessThanOrEqual(BOB_TEXT_MAX);
	});

	it("explains the flag on a day, by month and day or in full", () => {
		for (const date of ["12-02", "2026-12-02"]) {
			const text = textOf({ tool: "explain_flag", date, rule: "double-charge" }, flags);
			expect(text).toContain("Worth a look: Possible double charge on Wed, Dec 2, from money rule MR-241.");
			expect(text).toContain(
				"Crypt Coffee Cart charged $23.50 on Tue, Dec 1 and again on Wed, Dec 2, 1 day apart.",
			);
			expect(text).toContain("this flag stops being raised after Wed, Dec 16.");
		}
		expect(textOf({ tool: "explain_flag", date: "today", rule: "envelope-pace" }, flags)).toContain("MR-244");
		expect(textOf({ tool: "explain_flag", date: "yesterday", rule: "double-charge" }, flags)).toContain(
			"MR-241",
		);
	});

	it("says when nothing matches, and what is open", () => {
		const text = textOf({ tool: "explain_flag", date: "07-04" }, flags);
		expect(text).toMatch(/^No open flag matches that\.\nThe open flags are: /);
		expect(textOf({ tool: "explain_flag", rule: "new-subscription" }, flags)).toContain(
			"No open flag matches that.",
		);
	});

	it("says it could not read a day or a kind that is not one", () => {
		for (const call of [
			{ tool: "explain_flag", date: "Dec 3" },
			{ tool: "explain_flag", date: "02-30" },
			{ tool: "explain_flag", date: "2026-13-01" },
		] as const) {
			expect(textOf(call, flags)).toMatch(/^I couldn't read which flag you mean\./);
		}
	});

	it("explains more than one when the question names a day or kind, as many as fit one message", () => {
		const text = textOf({ tool: "explain_flag", date: "12-03" }, flags);
		expect(text).toContain("MR-244");
		expect(text).toContain("MR-246");
		expect(text.length).toBeLessThanOrEqual(BOB_TEXT_MAX);
	});

	it("keeps the longest explanation of every kind inside one message", () => {
		const name = "N".repeat(80);
		const entries = [
			...history(name, [3000, 3500, 4000, 3200]),
			charge("2026-12-02", 12000, name),
			charge("2026-12-01", 2350, name),
			charge("2026-12-02", 2350, name),
			charge("2026-10-05", 1299, "M".repeat(80)),
			charge("2026-11-05", 1299, "M".repeat(80)),
			charge("2026-12-03", 1299, "M".repeat(80)),
			charge("2026-09-01", 900, "Early"),
			...["2026-09-24", "2026-10-24"].map((day) =>
				charge(day, 15500, "L".repeat(80), { recurring: { itemId: "late", scheduled: d(day) } }),
			),
		];
		const raised = computeFlags(
			input({
				entries,
				recurring: [
					bill("moat", "B".repeat(80), 15500, {
						schedule: { unit: "month", every: 1, day: 24, start: d("2026-01-01"), shift: "none" },
					}),
					bill("late", "L".repeat(80), 15500, {
						schedule: { unit: "month", every: 1, day: 24, start: d("2026-01-01"), shift: "none" },
					}),
				],
				envelopes: [weekly("groceries", "E".repeat(80), 22500)],
				canaryHits: [{ id: "1", date: d("2026-12-03"), prefix: "fak" }],
			}),
		);
		expect(new Set(raised.map((f) => f.rule))).toEqual(
			new Set([
				"big-charge",
				"double-charge",
				"new-subscription",
				"missing-bill",
				"probably-ended",
				"canary-hit",
			]),
		);
		for (const raw of raised) {
			const only = flagsFor([raw], {
				viewerIsAdmin: true,
				viewerId: "gomez",
				dismissed: new Set(),
				now: NOW,
				timeZone: ZONE,
			});
			const text = textOf({ tool: "explain_flag" }, only);
			expect(text.length, raw.rule).toBeLessThanOrEqual(BOB_TEXT_MAX);
			expect(text.split("\n").length, raw.rule).toBe(explainFlagFacts(only, { tool: "explain_flag" }).length);
		}
	});

	it("lists the flags a day matches by name when it explains one, so two of a kind can be told apart", () => {
		const text = textOf({ tool: "explain_flag" }, view(household()));
		expect(text).toMatch(
			/Check soon: Envelope may run out on Thu, Dec 3 \(Groceries\)|Check soon: A canary token was caught/,
		);
		expect(BOB_FLAGS_ALSO).toBe(3);
	});
});

describe("a flag that no rule raises is not explained", () => {
	it("has no flag to explain when a rule's inputs are gone", () => {
		const bare = input({});
		expect([
			bigChargeFlags(bare, FLAG_LIMITS),
			doubleChargeFlags(bare, FLAG_LIMITS),
			newSubscriptionFlags(bare, FLAG_LIMITS),
			missingBillFlags(bare, FLAG_LIMITS),
			envelopePaceFlags(bare, FLAG_LIMITS),
			canaryHitFlags(bare),
		]).toEqual([[], [], [], [], [], []]);
	});
});
