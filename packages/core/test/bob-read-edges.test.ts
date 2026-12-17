import { beforeEach, describe, expect, it } from "vitest";
import {
	BOB_FLAGS_ALSO,
	BOB_FLAGS_EXPLAINED,
	BOB_FLAGS_LISTED,
	BOB_NO_NUMBERS_WORDS,
	BOB_QUESTION_MAX,
	BOB_TEXT_MAX,
	FLAG_LIMITS,
	answerReadQuestion,
	bobLoaderOf,
	explainFlag,
	explainFlagFacts,
	factsAnswer,
	flagsFacts,
	parseReadQuestion,
	runBobTool,
	type BobAsker,
	type BobSnapshotLoader,
	type BobToolCall,
	type Flag,
	type FlagFacts,
	type FlagSeverity,
	type FlagsView,
} from "../src/index.ts";
import { d, resetIds } from "./flags/support.ts";

beforeEach(resetIds);

const NOW = new Date("2026-12-03T15:00:00Z");
const gomez: BobAsker = { id: "gomez", name: "Gomez", role: "admin" };

let n = 0;
/** A flag written out by hand, so a test controls every number the rule would have worked out. */
function flag(facts: FlagFacts, over: Partial<Flag> = {}): Flag {
	n += 1;
	return {
		id: `edge-${String(n)}`,
		rule: facts.rule,
		severity: "medium",
		title: "A flag",
		chip: "Flag",
		reason: "A reason.",
		amountCents: -2000,
		date: d("2026-12-02"),
		subject: { entryIds: [] },
		facts,
		hidden: false,
		...over,
	};
}

const double = (cents: number, over: Partial<Flag> = {}): Flag =>
	flag(
		{ rule: "double-charge", chargeCents: cents, firstDate: d("2026-12-01"), secondDate: d("2026-12-02") },
		{
			title: "Possible double charge",
			...over,
		},
	);

const view = (flags: readonly Flag[], over: Partial<FlagsView> = {}): FlagsView => ({
	today: d("2026-12-03"),
	flags,
	moreCount: 0,
	dismissedCount: 0,
	markedEntryIds: [],
	checkedText: "Checked today, 10:00 AM.",
	emptyText: "Nothing looks off.",
	...over,
});

const sub = (every: "week" | "month" | "year", times: number, over: Partial<Flag> = {}): Flag =>
	flag(
		{
			rule: "new-subscription",
			chargeCents: 1299,
			every,
			times,
			firstDate: d("2026-11-05"),
			lastDate: d("2026-12-03"),
		},
		{ title: "New subscription", ...over },
	);

const bill = (cents: number, over: Partial<Flag> = {}): Flag =>
	flag(
		{ rule: "missing-bill", recurringId: "moat", amountCents: cents, dueDate: d("2026-11-24"), daysLate: 9 },
		{
			title: "Missing bill",
			...over,
		},
	);

const pace = (basis: "pace" | "planned", over: Partial<Flag> = {}): Flag =>
	flag(
		{
			rule: "envelope-pace",
			basis,
			spentCents: 9000,
			budgetCents: 22500,
			leftCents: 13500,
			expectedCents: 35000,
			elapsedDays: 3,
			totalDays: 7,
		},
		{ title: "Envelope may run out", ...over },
	);

const canary = (count: number): Flag =>
	flag(
		{ rule: "canary-hit", count, prefixes: ["fak"] },
		{ title: "A canary token was caught", severity: "high" },
	);

const SEVERITIES: readonly FlagSeverity[] = ["low", "medium", "high"];

describe("explainFlag's words, each rule and each way a name or a number can fall (MR-261)", () => {
	it("a charge bigger than usual with no name says 'this store'", () => {
		const text = explainFlag(
			flag(
				{ rule: "big-charge", chargeCents: 12000, usualCents: 3350, timesTenths: 36, priorCount: 1 },
				{ hidden: true },
			),
		).compared;
		expect(text[1]).toBe(
			"The usual at this store is $33.50, the middle of its 1 earlier charge in the last 90 days.",
		);
	});

	it("a double charge: no name, the same-day wording of the limit, and the rating line", () => {
		const hidden = explainFlag(double(2000, { hidden: true }));
		expect(hidden.compared[0]).toBe(
			"this store charged $20.00 on Tue, Dec 1 and again on Wed, Dec 2, 1 day apart.",
		);
		expect(hidden.compared[1]).toContain("at the same store within 3 days, on charges of");
		const same = { ...FLAG_LIMITS, doubleCharge: { ...FLAG_LIMITS.doubleCharge, withinDays: 0 } };
		expect(explainFlag(double(2000), undefined, same).compared[1]).toContain(
			"at the same store on the same day, on charges of",
		);
		const one = { ...FLAG_LIMITS, doubleCharge: { ...FLAG_LIMITS.doubleCharge, withinDays: 1 } };
		expect(explainFlag(double(2000), undefined, one).compared[1]).toContain(
			"at the same store within 1 day, on charges of",
		);
		expect(hidden.rated).toBe(
			'It is rated "Worth a look". A charge of $100.00 or more is "Check soon", and anything under that is "Worth a look".',
		);
	});

	it("a double charge is 'Check soon' from the limit's amount up, and 'Worth a look' one cent under", () => {
		const high = FLAG_LIMITS.doubleCharge.highCents;
		expect(explainFlag(double(high)).rated.startsWith('It is rated "Check soon".')).toBe(true);
		expect(explainFlag(double(high - 1)).rated.startsWith('It is rated "Worth a look".')).toBe(true);
	});

	it("a missing bill is 'Check soon' from the limit's amount up, and says 'A bill' with no name", () => {
		const high = FLAG_LIMITS.missingBill.highCents;
		const big = explainFlag(bill(high, { hidden: true }));
		expect(big.rated).toBe(
			`It is rated "Check soon". A bill of $${String(high / 100)}.00 or more is "Check soon", and anything under that is "Worth a look".`,
		);
		expect(big.compared[0]).toMatch(/^A bill \(about \$/);
		expect(explainFlag(bill(high - 1)).rated.startsWith('It is rated "Worth a look".')).toBe(true);
	});

	it("a subscription: weekly, monthly and yearly runs, 'twice', and no name", () => {
		const weekly = explainFlag(sub("week", 3, { hidden: true }));
		expect(weekly.compared[0]).toBe(
			"This store has charged $12.99 3 times, about weekly, from Thu, Nov 5 to Thu, Dec 3.",
		);
		expect(weekly.compared[1]).toBe(
			"For a weekly run the rule wants 3 charges of the same amount, 6 to 8 days apart.",
		);
		expect(weekly.clears[0]).toBe("Putting the store on the Recurring list clears it.");
		expect(weekly.clears[1]).toContain("(a weekly run goes quiet after 14 days)");
		const monthly = explainFlag(sub("month", 2, { name: "Ghoulflix" }));
		expect(monthly.compared[0]).toBe(
			"Ghoulflix has charged $12.99 twice, about monthly, from Thu, Nov 5 to Thu, Dec 3.",
		);
		expect(monthly.compared[1]).toContain("wants 2 charges of the same amount");
		expect(monthly.rated).toBe(
			'It is rated "Worth a look". A charge of $50.00 or more is "Worth a look", and anything under that is "Just so you know".',
		);
		const yearly = explainFlag(sub("year", 2));
		expect(yearly.compared[0]).toContain("about yearly");
		expect(yearly.compared[1]).toContain("For a yearly run the rule wants 2 charges");
		expect(yearly.clears[1]).toContain("(a yearly run goes quiet after 380 days)");
	});

	it("an envelope with no name says 'This envelope', for the pace and for the plan, and rates the plan Worth a look", () => {
		expect(explainFlag(pace("pace", { hidden: true })).compared[0]).toMatch(
			/^This envelope holds \$225\.00 for this period/,
		);
		const planned = explainFlag(pace("planned", { hidden: true }));
		expect(planned.compared[0]).toMatch(/^This envelope has \$135\.00 left/);
		expect(planned.rated).toBe('It is rated "Worth a look". A flag of this kind is always "Worth a look".');
	});

	it("an empty name is a name that was never given: the same words as no name, for every kind a name can be in", () => {
		const named = [
			flag(
				{ rule: "big-charge", chargeCents: 12000, usualCents: 3350, timesTenths: 36, priorCount: 1 },
				{ hidden: true },
			),
			double(2000, { hidden: true }),
			bill(FLAG_LIMITS.missingBill.highCents, { hidden: true }),
			sub("week", 3, { hidden: true }),
			pace("pace", { hidden: true }),
			pace("planned", { hidden: true }),
		];
		for (const one of named) {
			expect(explainFlag(one, ""), one.rule).toEqual(explainFlag(one, undefined));
		}
		expect(explainFlag(named[1] ?? double(1), "").compared[0]).toMatch(/^this store charged /);
	});

	it("a canary flag says one call 'held' and several 'held' too, plainly, and what a canary is", () => {
		const one = explainFlag(canary(1));
		expect(one.compared[0]).toContain("1 model call on Wed, Dec 2 because it held a canary token.");
		expect(one.compared[1]).toBe(
			"A canary token is a made-up string planted where nothing should ever read it, so finding one on its way to the model means something leaked.",
		);
		expect(one.rated).toBe('It is rated "Check soon". This kind of flag is always "Check soon".');
		const many = explainFlag(canary(3));
		expect(many.compared[0]).toContain("3 model calls on Wed, Dec 2 because they held a canary token.");
	});

	it("every severity has its words", () => {
		for (const severity of SEVERITIES) {
			const words = { low: "Just so you know", medium: "Worth a look", high: "Check soon" }[severity];
			expect(explainFlag(flag(canary(1).facts, { severity })).severityWords).toBe(words);
		}
	});
});

describe("flagsFacts: the list's lines, labels and counts (MR-260)", () => {
	const many = (count: number): Flag[] =>
		Array.from({ length: count }, (_, i) =>
			double(2000, { name: `Store ${String.fromCharCode(65 + i)}`, title: `Title ${String(i)}` }),
		);

	it("names the highest few and says how many more there are", () => {
		const facts = flagsFacts(view(many(BOB_FLAGS_LISTED), { moreCount: 4 }));
		expect(facts.map((f) => f.label)).toEqual([
			"Flags",
			...Array.from({ length: 8 }, (_, i) => `Title ${String(i)}`),
			"More",
		]);
		expect(facts.at(0)?.text).toBe("12 flags are open. Checked today, 10:00 AM.");
		expect(facts.at(-1)?.text).toBe("Showing the highest 8 of 12.");
		// One past what is listed.
		const nine = flagsFacts(view(many(BOB_FLAGS_LISTED + 1)));
		expect(nine.at(-1)?.text).toBe("Showing the highest 8 of 9.");
		expect(nine.length).toBe(1 + BOB_FLAGS_LISTED + 1);
		// Exactly what is listed: no "More" line.
		expect(flagsFacts(view(many(BOB_FLAGS_LISTED))).map((f) => f.label)).not.toContain("More");
	});

	it("says '1 flag is open', and counts the answered ones in words", () => {
		const one = flagsFacts(view(many(1), { dismissedCount: 1 }));
		expect(one.at(0)?.text).toBe("1 flag is open. Checked today, 10:00 AM.");
		expect(one.at(2)?.text).toBe("1 flag was answered and is hidden for now.");
		expect(one.at(2)?.label).toBe("Answered");
		const two = flagsFacts(view(many(1), { dismissedCount: 2 }));
		expect(two.at(-1)?.text).toBe("2 flags were answered and are hidden for now.");
	});

	it("an empty card says so, with the time it was checked and the answered ones", () => {
		const facts = flagsFacts(view([], { dismissedCount: 1 }));
		expect(facts.map((f) => [f.label, f.text])).toEqual([
			["Flags", "Nothing looks off."],
			["Checked", "Checked today, 10:00 AM."],
			["Answered", "1 flag was answered and is hidden for now."],
		]);
	});

	it("keeps a cent amount, and leaves out a zero one", () => {
		const facts = flagsFacts(view([double(2000, { amountCents: -1 }), double(2000, { amountCents: 0 })]));
		expect(facts.at(1)).toMatchObject({ cents: -1 });
		expect(facts.at(2)).not.toHaveProperty("cents");
	});

	it("an empty name's reason stays whole, and a name that cleans to nothing is 'Unnamed'", () => {
		const blank = flagsFacts(view([double(2000, { name: "", reason: "Same charge twice." })]));
		expect(blank.at(1)?.text).toBe("Worth a look: Possible double charge on Wed, Dec 2. Same charge twice.");
		const empty = explainFlagFacts(view([double(2000, { name: "@@@" })]), {
			tool: "explain_flag",
			rule: "new-subscription",
		});
		expect(empty.map((f) => f.text).join("\n")).toContain("(Unnamed)");
	});
});

describe("explainFlagFacts: how many it explains and how it names the others (MR-261)", () => {
	/** A double charge whose explanation is as long as a name allows (60 letters): 799 characters with a one-letter title, a letter more per letter of title. */
	const long = (i: number, title = 1): Flag =>
		double(2000, { name: String.fromCharCode(65 + i).repeat(60), title: "T".repeat(title) });
	const text = (
		flags: readonly Flag[],
		call: Extract<BobToolCall, { tool: "explain_flag" }> = { tool: "explain_flag", rule: "double-charge" },
	): string =>
		explainFlagFacts(view(flags), call)
			.map((f) => f.text)
			.join("\n");
	const explained = (all: string): number => all.split("from money rule").length - 1;

	it("two blocks that leave exactly the room kept for the 'also' line still fit (1600 + 300 = 1900)", () => {
		const all = text([long(0), long(1, 3), long(2)]);
		expect(explained(all)).toBe(2);
		expect(all).toMatch(/^One more flag fits: .*\. Ask about one by its day or kind to hear why\.$/m);
		expect(all.length).toBeLessThanOrEqual(BOB_TEXT_MAX);
		expect(BOB_TEXT_MAX).toBe(1900);
	});

	it("a second block is explained when the first two and the 'also' room come to the limit to the character, and not one more", () => {
		const call = { tool: "explain_flag", rule: "double-charge" } as const;
		const size = (flags: readonly Flag[]): number =>
			explainFlagFacts(view(flags), call).reduce((sum, f) => sum + f.text.length + 1, 0);
		const room = BOB_TEXT_MAX - 300;
		const title = Array.from({ length: 12 }, (_, i) => i + 1).find(
			(t) => size([long(0)]) + size([long(1, t)]) === room,
		);
		expect(title).toBeDefined();
		const at = [long(0), long(1, title ?? 1), long(2)];
		expect(explained(text(at))).toBe(2);
		const over = [long(0), long(1, (title ?? 1) + 1), long(2)];
		expect(explained(text(over))).toBe(1);
	});

	it("a second block one character too long is named instead of explained", () => {
		const all = text([long(0), long(1, 4), long(2)]);
		expect(explained(all)).toBe(1);
		expect(all).toMatch(/^2 more flags fit: /m);
	});

	it("with nothing named it explains the highest one only", () => {
		const flags = [double(2000, { name: "Moat" }), double(2000, { name: "Crypt" })];
		const all = text(flags, { tool: "explain_flag" });
		expect(explained(all)).toBe(1);
		expect(all).toMatch(/^One more flag fits: /m);
	});

	it("with only a kind, or only a day, it explains every one that fits", () => {
		const flags = [double(2000, { name: "Moat" }), double(2000, { name: "Crypt" })];
		expect(explained(text(flags, { tool: "explain_flag", rule: "double-charge" }))).toBe(2);
		const byDay = explainFlagFacts(view(flags), { tool: "explain_flag", date: "12-02" });
		expect(explained(byDay.map((f) => f.text).join("\n"))).toBe(2);
	});

	it("names up to three others and says there are more past that", () => {
		const four = Array.from({ length: 4 }, (_, i) => long(i, 4 + i));
		const all = text(four);
		expect(all).toMatch(/^3 more flags fit: /m);
		expect(all).not.toContain("; and more");
		const five = Array.from({ length: 5 }, (_, i) => long(i, 4 + i));
		const more = text(five);
		expect(more).toMatch(/^4 more flags fit: /m);
		expect(more).toMatch(/\); and more\. Ask about one by its day or kind to hear why\.$/m);
		expect(BOB_FLAGS_ALSO).toBe(3);
		expect(BOB_FLAGS_EXPLAINED).toBe(3);
	});

	it("a name only shows after a headline once, and a canary flag is never named", () => {
		const flags = [
			double(2000, { name: "Moat" }),
			double(2000, { name: "Crypt" }),
			{ ...canary(1), name: "Secret" },
		];
		const all = text(flags, { tool: "explain_flag" });
		expect(all).toContain("(Crypt)");
		expect(all).not.toContain("Secret");
		const none = text(flags, { tool: "explain_flag", rule: "new-subscription" });
		expect(none).toContain("(Moat); ");
		expect(none).not.toContain("(Secret)");
		expect(none).not.toContain("(undefined)");
	});

	it("a flag with no name is listed by its headline alone", () => {
		const hidden = double(2000, { hidden: true });
		const none = text([hidden], { tool: "explain_flag", rule: "new-subscription" });
		expect(none).toContain("The open flags are: Worth a look: Possible double charge on Wed, Dec 2.");
		expect(none).not.toContain("(");
	});

	it("the 'no match' list names the highest first, from the first one", () => {
		const flags = [
			double(2000, { name: "Moat", title: "First" }),
			double(2000, { name: "Crypt", title: "Second" }),
		];
		const none = text(flags, { tool: "explain_flag", rule: "new-subscription" });
		expect(none).toContain(
			"The open flags are: Worth a look: First on Wed, Dec 2 (Moat); Worth a look: Second on Wed, Dec 2 (Crypt).",
		);
	});

	it("labels the lines of the answers that explain nothing", () => {
		const labels = (
			flags: readonly Flag[],
			call: Parameters<typeof explainFlagFacts>[1],
			over: Partial<FlagsView> = {},
		) => explainFlagFacts(view(flags, over), call).map((f) => f.label);
		expect(labels([double(2000)], { tool: "explain_flag", date: "Dec 3" })).toEqual(["Flag"]);
		expect(labels([], { tool: "explain_flag" }, { dismissedCount: 1 })).toEqual(["Flags", "Answered"]);
		expect(labels([double(2000)], { tool: "explain_flag", rule: "missing-bill" })).toEqual([
			"Flag",
			"Open flags",
		]);
		expect(labels([double(2000), double(2000)], { tool: "explain_flag" }).at(-1)).toBe("Also open");
	});

	it("labels every line of an explanation", () => {
		const facts = explainFlagFacts(view([double(2000, { name: "Moat" })]), { tool: "explain_flag" });
		expect(facts.map((f) => f.label)).toEqual([
			"Flag",
			"What it compared",
			"What it compared",
			"Rating",
			"What would clear it",
			"What would clear it",
			"Answering",
		]);
		expect(facts.at(0)).toMatchObject({ cents: -2000 });
		expect(facts.at(1)).not.toHaveProperty("cents");
	});
});

describe("read questions: the words around a day, a kind and a bare noun (MR-260)", () => {
	const explainOn = (text: string) => parseReadQuestion(`Why is there a flag on ${text}?`);

	it.each([
		["January 5", "01-05"],
		["Jan 5", "01-05"],
		["Feb 29", "02-29"],
		["March 7", "03-07"],
		["Apr 30", "04-30"],
		["May 1", "05-01"],
		["June 9", "06-09"],
		["Jul 4", "07-04"],
		["August 15", "08-15"],
		["Sept 3", "09-03"],
		["October 31st", "10-31"],
		["Nov 22nd", "11-22"],
		["December 3", "12-03"],
		["3rd of December", "12-03"],
		["12/25", "12-25"],
		["1/5", "01-05"],
		["2026-12-03", "2026-12-03"],
	])("reads %j as the day %j", (said, date) => {
		expect(explainOn(said)).toEqual({ tool: "explain_flag", date });
	});

	it.each(["Feb 30", "13/5", "0/5", "2026-13-40", "Dec 3 and Dec 4", "December 99"])(
		"does not read %j",
		(said) => {
			expect(explainOn(said)).toBeUndefined();
		},
	);

	it.each([
		["the flags", { tool: "flags" }],
		["flags", { tool: "flags" }],
		["Flags?", { tool: "flags" }],
		["active flags", { tool: "flags" }],
		["my open flags", { tool: "flags" }],
		["see the flags", { tool: "flags" }],
		["What do the flags say?", { tool: "flags" }],
		["current flags", { tool: "flags" }],
	] as const)("reads %j as the list", (question, call) => {
		expect(parseReadQuestion(question)).toEqual(call);
	});

	it("stops at the question's length, and not a character before", () => {
		const base = "any flags";
		const pad = (length: number): string => {
			let text = base;
			while (text.length + 3 <= length) text += " an";
			while (text.length + 2 <= length) text += " a";
			return text;
		};
		const exact = pad(BOB_QUESTION_MAX);
		expect(exact.length).toBe(BOB_QUESTION_MAX);
		expect(parseReadQuestion(exact)).toEqual({ tool: "flags" });
		expect(parseReadQuestion(`${exact} a`)).toBeUndefined();
	});
});

describe("answerReadQuestion: when it answers, when it steps aside and when it fails (MR-260)", () => {
	const run = (question: string, loader: BobSnapshotLoader) =>
		answerReadQuestion({ question, asker: gomez, snapshotFor: loader, now: NOW });
	const flagsLoader = (
		v: FlagsView = view([double(2000, { name: "Moat" })]),
		viewerId = "gomez",
	): BobSnapshotLoader => bobLoaderOf({ flags: { viewerId, view: v } });

	it("answers from the facts, with no model and nothing booked", async () => {
		const flags = { viewerId: "gomez", view: view([double(2000, { name: "Moat" })]) };
		const result = runBobTool({ tool: "flags" }, { flags }, NOW, gomez);
		if (!result.ok) throw new Error("the tool failed");
		expect(await run("Any flags?", flagsLoader())).toEqual({
			answer: factsAnswer(result.facts),
			source: "facts",
			tool: "flags",
			modelCalls: 0,
			reportedNeurons: 0,
			reportedCalls: 0,
			usage: { inputTokens: 0, outputTokens: 0 },
			usageComplete: true,
		});
	});

	it("steps aside for a question that is not a read question", async () => {
		expect(await run("What is the weather?", flagsLoader())).toBeUndefined();
		expect(await run("", flagsLoader())).toBeUndefined();
		expect(await run("   ", flagsLoader())).toBeUndefined();
	});

	it("takes the question at its collapsed length: exactly the longest allowed answers, one more does not", async () => {
		const base = "any flags";
		let text = base;
		while (text.length + 3 <= BOB_QUESTION_MAX) text += " an";
		while (text.length + 2 <= BOB_QUESTION_MAX) text += " a";
		expect(text.length).toBe(BOB_QUESTION_MAX);
		expect((await run(`  ${text.replace(/ /g, "   ")}  `, flagsLoader()))?.tool).toBe("flags");
		expect(await run(`${text} a`, flagsLoader())).toBeUndefined();
	});

	it("says the numbers are not available, with nothing booked, when the view fails to load", async () => {
		const broken: BobSnapshotLoader = {
			partner: () => undefined,
			flags: () => Promise.reject(new Error("the database is down")),
		};
		expect(await run("Any flags?", broken)).toEqual({
			answer: { kind: "unavailable", text: BOB_NO_NUMBERS_WORDS },
			source: "rules",
			tool: "flags",
			fallback: "tool-failed",
			detail: "error",
			modelCalls: 0,
			reportedNeurons: 0,
			reportedCalls: 0,
			usage: { inputTokens: 0, outputTokens: 0 },
			usageComplete: true,
		});
	});

	it("says the same when the view is not there, or is somebody else's", async () => {
		for (const loader of [{ partner: () => undefined }, flagsLoader(undefined, "morticia")]) {
			const result = await run("Why is there a flag on Dec 2?", loader);
			expect(result?.answer).toEqual({ kind: "unavailable", text: BOB_NO_NUMBERS_WORDS });
			expect(result?.source).toBe("rules");
			expect(result?.tool).toBe("explain_flag");
			expect(result?.fallback).toBe("tool-failed");
			expect(result?.modelCalls).toBe(0);
			expect(result?.usageComplete).toBe(true);
		}
	});

	it("loads only the view the question needs", async () => {
		const asked: string[] = [];
		const loader: BobSnapshotLoader = {
			partner: () => undefined,
			flags: () => {
				asked.push("flags");
				return undefined;
			},
			insights: () => {
				asked.push("insights");
				return undefined;
			},
		};
		await run("Any flags?", loader);
		await run("What are my insights?", loader);
		expect(asked).toEqual(["flags", "insights"]);
	});
});
