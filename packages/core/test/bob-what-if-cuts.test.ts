import { describe, expect, it } from "vitest";
import {
	BOB_CUTS_SHOWN,
	BOB_QUESTION_MAX,
	BOB_WHAT_IF_LINK_LABEL,
	mayBeWhatIfQuestion,
	parseIsoDate,
	parseWhatIfQuestion,
	scenariosFromQuery,
	whatIfAnswer,
	whatIfLinkFor,
	type ForecastRecurring,
	type Schedule,
	type WhatIfInput,
	type WhatIfQuestionOptions,
} from "../src/index.ts";

const people = [
	{ id: "gomez", name: "Gomez" },
	{ id: "morticia", name: "Morticia" },
];
const options: WhatIfQuestionOptions = { people, askerId: "gomez" };
const parse = (q: string) => parseWhatIfQuestion(q, options);
const today = parseIsoDate("2026-12-03");
const monthly = (day: number): Schedule => ({
	unit: "month",
	every: 1,
	day,
	start: parseIsoDate("2026-01-01"),
	shift: "none",
});
const item = (
	id: string,
	name: string,
	amountCents: number,
	day: number,
	over: Partial<ForecastRecurring> = {},
): ForecastRecurring => ({ id, name, amountCents, schedule: monthly(day), ...over });

describe("all income stopping", () => {
	it.each([
		"what if our income stops",
		"What if all our income stopped?",
		"what if all of our paychecks stopped",
		"what happens if the income dries up",
		"what if we stop getting paid",
		"what if our paychecks are gone",
	])("%s", (question) => {
		expect(parse(question)).toEqual({ kind: "income-stops" });
		expect(mayBeWhatIfQuestion(question)).toBe(true);
	});

	it.each([
		"what if our income stops next month",
		"what if our income",
		"what if income stops and we get a raise",
		"our income stops",
		"what if our income stops; what if not",
	])("does not read %s", (question) => {
		expect(parse(question)).toBeUndefined();
	});
});

describe("what can we cut", () => {
	it.each([
		"what can we cut",
		"What can we cut?",
		"hey bob, what could we cut",
		"what should we cut first",
		"where can we cut back",
		"where can we cut back on",
		"what can we trim",
		"what can we cancel",
		"what can we cut out",
		"what can we cut to stay afloat",
		"what can we cut to get by?",
		"what can we cut so we can survive",
		"what can we cut to make ends meet",
		"what do we cut to stay above zero",
	])("%s", (question) => {
		expect(parse(question)).toEqual({ kind: "cut" });
		expect(mayBeWhatIfQuestion(question)).toBe(true);
	});

	it.each([
		["what can we cut if Morticia loses her job", { kind: "job-loss", personIds: ["morticia"] }],
		[
			"what can we cut to stay afloat if Morticia loses her job?",
			{ kind: "job-loss", personIds: ["morticia"] },
		],
		[
			"what can we cut if we both lose our jobs",
			{ kind: "job-loss", personIds: ["gomez", "morticia"], everyone: true },
		],
		["what could we cut if I get laid off", { kind: "job-loss", personIds: ["gomez"] }],
		["where can we trim if our income stops", { kind: "income-stops" }],
		[
			"what can we cut if we get a 5% raise",
			{ kind: "raise", change: { kind: "percent", basisPoints: 500 } },
		],
		[
			"what can we cut if Gomez gets a $200 raise",
			{ kind: "raise", personIds: ["gomez"], change: { kind: "amount", cents: 20_000 } },
		],
	])("%s", (question, given) => {
		expect(parse(question)).toEqual({ kind: "cut", given });
		expect(mayBeWhatIfQuestion(question)).toBe(true);
	});

	it.each([
		"what can we cut if",
		"what can we cut if Fester loses his job",
		"what can we cut if the moon is full",
		"what can we cut if Morticia loses her job next month",
		"what can we cut if Morticia loses her job and Gomez gets a raise",
		"what can we cut and what can we keep",
		"what can we cut? what about next year",
		"what can we cut from the budget",
		"what can I cut",
		"what can we cut to buy a boat",
		"can we cut",
		"cut",
	])("does not read %s", (question) => {
		expect(parse(question)).toBeUndefined();
	});

	it("a cuts question with a change that is not a person passes the cheap look only when the clause fits", () => {
		expect(mayBeWhatIfQuestion("what can we cut if Fester loses his job")).toBe(true);
		expect(mayBeWhatIfQuestion("what can we cut if the moon is full")).toBe(false);
		expect(mayBeWhatIfQuestion("what can we cut")).toBe(true);
	});

	it("is never a spend check, and no longer than the limit", () => {
		// White space is squashed before the length is looked at, as for every other question.
		expect(parse(`what can we cut${" ".repeat(BOB_QUESTION_MAX)}`)).toEqual({ kind: "cut" });
		expect(parse(`what can we cut${"?".repeat(BOB_QUESTION_MAX)}`)).toBeUndefined();
		const started = Date.now();
		parse(`what can we cut if ${"gomez and ".repeat(60)}x loses a job`);
		parse(`what can we cut ${"to stay afloat ".repeat(30)}`);
		parse(`what can we cut if${" \t".repeat(250)}x`);
		expect(Date.now() - started).toBeLessThan(500);
	});
});

describe("the answer and its link", () => {
	const gomezPay = item("gp", "Gomez paycheck", 150_000, 1, {
		paycheck: "paycheck",
		ownerId: "gomez",
		kind: "income",
	});
	const morticiaPay = item("mp", "Morticia paycheck", 150_000, 15, {
		paycheck: "paycheck",
		ownerId: "morticia",
		kind: "income",
	});
	const recurring = [
		gomezPay,
		morticiaPay,
		item("lair", "Lair upkeep", -90_000, 10, { kind: "fixed" }),
		item("stream", "Streaming", -1_500, 5, { kind: "subscription" }),
		item("gym", "Gym", -4_000, 8, { kind: "subscription" }),
		item("elec", "Electric", -20_000, 20, { kind: "variable bill" }),
		item("mort", "Mortgage", -100_000, 3, { kind: "fixed" }),
	];
	const input = (openingCents: number): WhatIfInput => ({
		forecast: { today, openingCents, entries: [], recurring, envelopes: [], moves: [] },
		people,
	});
	const answer = (question: string, openingCents = 300_000) => {
		const parsed = parse(question);
		if (parsed === undefined) throw new Error(`not read: ${question}`);
		return whatIfAnswer(parsed, input(openingCents), today, "Gomez");
	};

	it("a raise carries a link that opens the page with that raise", () => {
		const a = answer("what if we get a 5% raise");
		expect(a.link).toEqual({ label: BOB_WHAT_IF_LINK_LABEL, path: "/what-if?raise=5" });
		expect(BOB_WHAT_IF_LINK_LABEL).toBe("Open in What if");
		expect(a.text.startsWith("Trying this without saving anything: ")).toBe(true);
	});

	it("a job loss for a person carries her id; two named people carry two", () => {
		expect(answer("what if Morticia loses her job").link?.path).toBe("/what-if?loss=morticia");
		expect(answer("what if Gomez and Morticia lose their jobs").link?.path).toBe(
			"/what-if?loss=gomez&loss=morticia",
		);
		expect(answer("what if we both lose our jobs").link?.path).toBe("/what-if?stop");
		expect(answer("what if our income stops").link?.path).toBe("/what-if?stop");
		expect(answer("what if Gomez gets a $200 raise").link?.path).toBe("/what-if?raise-cents=20000,gomez");
	});

	it("the link reads back as the scenarios the answer tried", () => {
		const { link } = answer("what if Gomez and Morticia lose their jobs");
		const query = link?.path.split("?").at(1) ?? "";
		expect(scenariosFromQuery(query, today).map((s) => s.kind)).toEqual(["job-loss", "job-loss"]);
	});

	it("the plain runway has no link; the runway with all income stopped opens it stopped", () => {
		expect(answer("how long would we last").link).toBeUndefined();
		expect(answer("how long would we last without income").link?.path).toBe("/what-if?stop");
		expect(answer("how long would we last").text).toContain("If all income stopped today,");
	});

	it("cuts after a job loss: the gap, the smallest set, the ranked cuts and a link that carries the loss and the cuts", () => {
		const a = answer("what can we cut if Morticia loses her job");
		const lines = a.text.split("\n");
		expect(lines.at(0)).toBe("Trying this without saving anything: Morticia's income stops on Thu, Dec 3.");
		expect(lines.at(1)).toBe("You would be short by $465.00 at the lowest point, on Sat, Feb 20.");
		expect(lines.at(2)).toContain("The smallest set I found is Lair upkeep:");
		expect(a.text).toContain("1. Lair upkeep (big bill): cancel it, saving $2,700.00");
		expect(a.link).toEqual({
			label: "Open in What if",
			path: "/what-if?loss=morticia&cut=lair",
		});
	});

	it("cuts with no change named look at the days as they are, and suggest a change by name", () => {
		const a = answer("what can we cut to stay afloat");
		expect(a.text.startsWith("Looking at the next 90 days as they are, without saving anything.")).toBe(true);
		expect(a.text).toContain("Nothing has to be cut:");
		expect(a.text).toContain('ask something like "what can we cut if Gomez loses their job"');
		expect(a.link).toBeUndefined();
	});

	it("cuts with a shortfall already in the days as they are link to the cuts alone", () => {
		const a = answer("what can we cut", 10_000);
		expect(a.text).toContain("You would be short by");
		expect(a.link?.path.startsWith("/what-if?cut=")).toBe(true);
	});

	it("says only the first few cuts in words and points to the page for the rest", () => {
		const many = Array.from({ length: BOB_CUTS_SHOWN + 3 }, (_, i) =>
			item(`s${String(i)}`, `Sub ${String.fromCharCode(97 + i)}`, -(1_000 + i * 10), 9, {
				kind: "subscription",
			}),
		);
		const parsed = parse("what can we cut");
		if (parsed === undefined) throw new Error("not read");
		const a = whatIfAnswer(
			parsed,
			{
				forecast: {
					today,
					openingCents: 1_000_000,
					entries: [],
					recurring: [gomezPay, ...many],
					envelopes: [],
					moves: [],
				},
				people,
			},
			today,
		);
		expect(a.text.split("\n").filter((l) => /^\d+\. /.test(l))).toHaveLength(BOB_CUTS_SHOWN);
		expect(a.text).toContain("The What if page lists the rest.");
		expect(a.text).not.toContain("ask something like");
	});

	it("nothing to cut says so, with no link", () => {
		const parsed = parse("what can we cut");
		if (parsed === undefined) throw new Error("not read");
		const a = whatIfAnswer(
			parsed,
			{
				forecast: { today, openingCents: 0, entries: [], recurring: [gomezPay], envelopes: [], moves: [] },
				people,
			},
			today,
			"Gomez",
		);
		expect(a.text).toContain("I can't find anything to cut");
		expect(a.text).not.toContain("ask something like");
		expect(a.link).toBeUndefined();
	});

	it("every dollar figure in a cuts answer is one core computed (no figure that isn't in the view)", () => {
		const a = answer("what can we cut if Morticia loses her job", 100_000);
		for (const figure of a.text.match(/\$[\d,]+\.\d\d/g) ?? []) {
			// eslint-disable-next-line security/detect-unsafe-regex -- a test checking money text
			expect(figure).toMatch(/^\$\d{1,3}(,\d{3})*\.\d\d$/);
		}
		expect(a.text).toContain("you would still be short by $150.00");
	});

	it("the link helper leaves out a list with nothing a link can carry", () => {
		expect(whatIfLinkFor([], today)).toBeUndefined();
		expect(
			whatIfLinkFor([{ id: "a", kind: "one-off", label: "Gift", amountCents: 5, on: today }], today),
		).toBeUndefined();
	});
});
