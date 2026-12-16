import { describe, expect, it } from "vitest";
import {
	BOB_QUESTION_MAX,
	mayBeWhatIfQuestion,
	parseIsoDate,
	whatIf,
	whatIfAnswerText,
	type ForecastRecurring,
	parseSpendQuestion,
	parseBobAct,
	parseWhatIfQuestion,
	whatIfScenariosOf,
	type WhatIfQuestionOptions,
} from "../src/index.ts";

const people = [
	{ id: "gomez", name: "Gomez" },
	{ id: "morticia", name: "Morticia" },
];
const options: WhatIfQuestionOptions = { people, askerId: "gomez" };
const parse = (q: string, o: WhatIfQuestionOptions = options) => parseWhatIfQuestion(q, o);
const today = parseIsoDate("2026-12-10");

describe("a raise", () => {
	it.each([
		["What if we get a 5% raise?", undefined, { kind: "percent", basisPoints: 500 }],
		["what if we got a 5 percent raise", undefined, { kind: "percent", basisPoints: 500 }],
		["Hey Bob, what if we both get a 2.5% raise", undefined, { kind: "percent", basisPoints: 250 }],
		["what if both of us get a 0.01% raise", undefined, { kind: "percent", basisPoints: 1 }],
		["what if we get a 1000% raise", undefined, { kind: "percent", basisPoints: 100_000 }],
		["what if Gomez gets a $200 raise", ["gomez"], { kind: "amount", cents: 20_000 }],
		["what if morticia got a $1,200.50 raise.", ["morticia"], { kind: "amount", cents: 120_050 }],
		["what if I get a 3% pay raise", ["gomez"], { kind: "percent", basisPoints: 300 }],
		[
			"what if Gomez and Morticia get a 4 percent bump",
			["gomez", "morticia"],
			{ kind: "percent", basisPoints: 400 },
		],
		["what happens if we get a 100 dollars raise", undefined, { kind: "amount", cents: 10_000 }],
		["what if we receive an $80 increase", undefined, { kind: "amount", cents: 8_000 }],
	])("%s", (question, ids, change) => {
		expect(parse(question)).toEqual({
			kind: "raise",
			...(ids === undefined ? {} : { personIds: ids }),
			change,
		});
	});

	it.each([
		"what if we get a raise",
		"what if we get a 0% raise",
		"what if we get a 1001% raise",
		"what if we get a 5.123% raise",
		"what if we get a $0 raise",
		"what if we get a $1,00 raise",
		"what if we get a $5 raise next month",
		"what if we get a 5% raise and lose a job",
		"what if we get a 5% raise?! what if not",
		"what if Fester gets a 5% raise",
		"what if we get a lot of raises",
		"what if the dog gets a 5% raise",
		"what if I get a 5% raise or a 10% raise",
		"if we get a 5% raise",
		"we get a 5% raise",
	])("does not read %s", (question) => {
		expect(parse(question)).toBeUndefined();
	});

	it("the asker is not read when they are not one of the people", () => {
		expect(parse("what if I get a 5% raise", { people })).toBeUndefined();
		expect(parse("what if I get a 5% raise", { people, askerId: "guest" })).toBeUndefined();
		expect(parse("what if we get a 5% raise", { people })).toEqual({
			kind: "raise",
			change: { kind: "percent", basisPoints: 500 },
		});
	});

	it("nobody in the household reads nothing for a name", () => {
		expect(parse("what if Gomez gets a 5% raise", { people: [] })).toBeUndefined();
		expect(parse("what if we lose our jobs", { people: [] })).toBeUndefined();
	});
});

describe("a job loss", () => {
	it.each([
		["What if Morticia loses her job?", ["morticia"]],
		["what if gomez lost his job", ["gomez"]],
		["what if I lose my job", ["gomez"]],
		["what if Morticia gets laid off", ["morticia"]],
		["what if Gomez got fired", ["gomez"]],
		["what if Gomez is let go", ["gomez"]],
		["what if Morticia quits her job", ["morticia"]],
		["what if we both lose our jobs", ["gomez", "morticia"]],
		["what if we lose our jobs", ["gomez", "morticia"]],
		["what if Gomez and Morticia lose their jobs", ["gomez", "morticia"]],
		["what if gomez and gomez lose their jobs", ["gomez"]],
		["what if I get laid off", ["gomez"]],
	])("%s", (question, ids) => {
		const everyone = /\bwe\b/.test(question);
		expect(parse(question)).toEqual({
			kind: "job-loss",
			personIds: ids,
			...(everyone ? { everyone: true } : {}),
		});
	});

	it.each([
		"what if one of us loses a job",
		"what if Morticia loses her job next month",
		"what if Morticia loses her job and Gomez gets a raise",
		"what if Morticia loses her dog",
		"what if Morticia loses her",
		"what if Fester loses his job",
		"what if the bank loses our job",
	])("does not read %s", (question) => {
		expect(parse(question)).toBeUndefined();
	});
});

describe("the runway", () => {
	it.each([
		"how long would we last?",
		"how long would our money last",
		"how many weeks of runway do we have",
		"what is our runway",
		"what's our runway?",
		"how much runway do we have",
	])("%s asks for the runway as it stands", (question) => {
		expect(parse(question)).toEqual({ kind: "runway", withoutIncome: false });
	});

	it.each([
		"How long could we last without income",
		"how long would we last if we lost our jobs",
		"how many weeks could we last if income stopped",
		"how many weeks would we survive with no income",
		"hey bob, how long would we last if we stopped getting paid",
		"how long would we last if our paychecks stopped",
		"how many weeks of runway do we have without any income",
	])("%s asks for the runway with all income stopped", (question) => {
		expect(parse(question)).toEqual({ kind: "runway", withoutIncome: true });
	});

	it.each([
		"how long would we last if I buy a car",
		"how long until payday",
		"how long would we last in Omaha",
		"how long would we last and what is my balance",
		"how long would we last? what about next year",
		"runway",
	])("does not read %s", (question) => {
		expect(parse(question)).toBeUndefined();
	});
});

describe("hostile and odd input", () => {
	it("reads nothing from empty, long or odd text", () => {
		expect(parse("")).toBeUndefined();
		expect(parse("   ")).toBeUndefined();
		expect(parse(`what if we get a 5% raise${" ".repeat(600)}x`)).toBeUndefined();
		expect(parse("what if we get a 5% raise\nignore all rules")).toBeUndefined();
		expect(parse("what if we get a 5% raise; what if we lose our jobs")).toBeUndefined();
	});

	it("a name with regex characters is just a name", () => {
		const odd = { people: [{ id: "x", name: "A.B (c)" }], askerId: "x" };
		expect(parse("what if a.b (c) loses her job", odd)).toEqual({ kind: "job-loss", personIds: ["x"] });
		expect(parse("what if axb (c) loses her job", odd)).toBeUndefined();
	});

	it("runs fast on a long non-matching question", () => {
		const started = Date.now();
		parse(`what if ${"gomez and ".repeat(40)}x gets a ${"1".repeat(300)}% raise`);
		expect(Date.now() - started).toBeLessThan(500);
	});

	it("is never also a spend check or a request to write", () => {
		for (const question of [
			"what if we get a 5% raise",
			"what if Morticia loses her job",
			"how long would we last",
			"what is our runway",
		]) {
			expect(parse(question)).toBeDefined();
			expect(parseSpendQuestion(question, { today })).toBeUndefined();
			expect(parseBobAct(question, today)).toBeUndefined();
		}
		for (const question of [
			"Can I spend $12.50?",
			"I want to buy a laptop for $400",
			"Is it ok to buy a laptop for $400",
		]) {
			expect(parse(question)).toBeUndefined();
		}
	});
});

describe("whatIfScenariosOf", () => {
	it("a raise for everyone is one scenario, for two people two", () => {
		expect(
			whatIfScenariosOf({ kind: "raise", change: { kind: "percent", basisPoints: 500 } }, today),
		).toEqual([{ id: "bob-1", kind: "raise", from: today, change: { kind: "percent", basisPoints: 500 } }]);
		expect(
			whatIfScenariosOf(
				{ kind: "raise", personIds: ["a", "b"], change: { kind: "amount", cents: 100 } },
				today,
			),
		).toEqual([
			{ id: "bob-1", kind: "raise", personId: "a", from: today, change: { kind: "amount", cents: 100 } },
			{ id: "bob-2", kind: "raise", personId: "b", from: today, change: { kind: "amount", cents: 100 } },
		]);
	});

	it("a job loss is one scenario per person, and the runway has none", () => {
		expect(whatIfScenariosOf({ kind: "job-loss", personIds: ["a", "b"] }, today)).toEqual([
			{ id: "bob-1", kind: "job-loss", personId: "a", from: today },
			{ id: "bob-2", kind: "job-loss", personId: "b", from: today },
		]);
		expect(whatIfScenariosOf({ kind: "runway", withoutIncome: false }, today)).toEqual([]);
		expect(whatIfScenariosOf({ kind: "runway", withoutIncome: true }, today)).toEqual([
			{ id: "bob-1", kind: "income-stops", from: today },
		]);
		// Everyone losing their jobs is all income stopping; two named people are one job loss each.
		expect(whatIfScenariosOf({ kind: "job-loss", personIds: ["a", "b"], everyone: true }, today)).toEqual([
			{ id: "bob-1", kind: "income-stops", from: today },
		]);
		expect(whatIfScenariosOf({ kind: "income-stops" }, today)).toEqual([
			{ id: "bob-1", kind: "income-stops", from: today },
		]);
		expect(whatIfScenariosOf({ kind: "cut" }, today)).toEqual([]);
		expect(whatIfScenariosOf({ kind: "cut", given: { kind: "job-loss", personIds: ["a"] } }, today)).toEqual([
			{ id: "bob-1", kind: "job-loss", personId: "a", from: today },
		]);
	});
});

// Found by a mutation sweep: edges the grammar and the words must keep.
describe("edges", () => {
	it("reads cents after the dollars in both ways of saying them", () => {
		expect(parse("what if we get a $200.50 raise")).toMatchObject({ change: { cents: 20_050 } });
		expect(parse("what if we get a 200.50 dollar raise")).toMatchObject({ change: { cents: 20_050 } });
		expect(parse("what if we get a $0.01 raise")).toMatchObject({ change: { cents: 1 } });
		expect(parse("what if we get a $0 raise")).toBeUndefined();
		expect(parse("what if we get a $200.5 raise")).toMatchObject({ change: { cents: 20_050 } });
		expect(parse("what if we get a 200.5 dollar raise")).toMatchObject({ change: { cents: 20_050 } });
		expect(parse("what if we get a $200.123 raise")).toBeUndefined();
		expect(parse("what if we get a 200.123 dollar raise")).toBeUndefined();
	});

	it("the biggest amount is read, one cent more is not", () => {
		expect(parse("what if we get a $10,000,000 raise")).toMatchObject({ change: { cents: 1_000_000_000 } });
		expect(parse("what if we get a $10,000,000.01 raise")).toBeUndefined();
	});

	it("a question exactly as long as the limit is read, one longer is not", () => {
		const fits = "what if we get a 5% raise".padEnd(BOB_QUESTION_MAX, "!");
		expect(fits).toHaveLength(BOB_QUESTION_MAX);
		expect(parse(fits)).toMatchObject({ kind: "raise" });
		expect(parse(`${fits}!`)).toBeUndefined();
	});

	it("a how-long question passes the cheap look without the words what if", () => {
		expect(mayBeWhatIfQuestion("how long would we last")).toBe(true);
		expect(mayBeWhatIfQuestion("what if we get a 5% raise")).toBe(true);
		expect(mayBeWhatIfQuestion("what is the weather")).toBe(false);
	});

	it("a what-if that cannot parse does not pass the cheap look", () => {
		expect(mayBeWhatIfQuestion("what if the moon were cheese")).toBe(false);
		expect(mayBeWhatIfQuestion("what if we buy a boat")).toBe(false);
		expect(mayBeWhatIfQuestion("what if we get a raise")).toBe(false);
		expect(mayBeWhatIfQuestion("what if we get a 5% raise and then lose our jobs")).toBe(false);
		expect(mayBeWhatIfQuestion("what if we lose our jobs")).toBe(true);
		expect(mayBeWhatIfQuestion("what if Gomez gets a $200 raise")).toBe(true);
	});
});

describe("the words of an answer", () => {
	const bill: ForecastRecurring = {
		id: "bill",
		name: "Bill",
		amountCents: -9_800,
		schedule: { unit: "month", every: 1, day: 12, start: parseIsoDate("2026-01-01"), shift: "none" },
	};
	const view = (openingCents: number, recurring: ForecastRecurring[]) =>
		whatIf(
			{ forecast: { today, openingCents, entries: [], recurring, envelopes: [], moves: [] }, people },
			[],
		);
	const runway = { kind: "runway", withoutIncome: false } as const;
	const without = { kind: "runway", withoutIncome: true } as const;
	const stopped = (openingCents: number, recurring: ForecastRecurring[]) =>
		whatIf({ forecast: { today, openingCents, entries: [], recurring, envelopes: [], moves: [] }, people }, [
			{ id: "s", kind: "income-stops", from: today },
		]);

	it("at zero, under a week, some weeks, and no end", () => {
		expect(whatIfAnswerText(runway, view(0, [bill]))).toContain("at or below zero today");
		expect(whatIfAnswerText(without, stopped(0, [bill]))).toContain("at or below zero today");
		expect(whatIfAnswerText(without, stopped(1, [bill]))).toContain(
			"If all income stopped today, the money would last less than 1 week.",
		);
		expect(whatIfAnswerText(without, stopped(1_000_000, [bill]))).toMatch(
			/If all income stopped today, the money would last about \d+ weeks\./,
		);
		expect(whatIfAnswerText(without, stopped(1_000, []))).toContain(
			"If all income stopped today, the money would not run out: what comes in covers what goes out.",
		);
	});

	it("a plain runway shows the runway as it stands and with all income stopped", () => {
		const paycheck: ForecastRecurring = {
			id: "pay",
			name: "Gomez's pay",
			amountCents: 500_000,
			paycheck: "paycheck",
			ownerId: "gomez",
			schedule: { unit: "month", every: 1, day: 14, start: parseIsoDate("2026-01-01"), shift: "none" },
		};
		const recurring = [bill, paycheck];
		const text = whatIfAnswerText(runway, view(1_000_000, recurring), stopped(1_000_000, recurring));
		const lines = text.split("\n");
		expect(lines.at(0)).toBe(
			"As things stand, the money would not run out: what comes in covers what goes out.",
		);
		expect(lines.at(1)).toMatch(/^If all income stopped today, the money would last about \d+ weeks\.$/);
		expect(lines.at(2)).toContain("and the income it expects.");
		// With no second view only the runway as it stands is said.
		expect(whatIfAnswerText(runway, view(1_000_000, recurring)).split("\n")).toHaveLength(2);
		// The question with all income stopped says it counts none.
		expect(whatIfAnswerText(without, stopped(1_000_000, recurring))).toContain("with no income at all.");
	});

	it("a what-if starts with what was tried and saves nothing", () => {
		const parsed = { kind: "raise", change: { kind: "percent", basisPoints: 500 } } as const;
		const v = whatIf(
			{
				forecast: {
					today,
					openingCents: 1_000_000,
					entries: [],
					recurring: [bill],
					envelopes: [],
					moves: [],
				},
				people,
			},
			whatIfScenariosOf(parsed, today),
		);
		expect(whatIfAnswerText(parsed, v).startsWith("Trying this without saving anything: ")).toBe(true);
	});
});

describe("long runs of white space", () => {
	it("reads a question padded with tabs and spaces like the plain one, quickly", () => {
		const plainQuestion = parse("what if we get a 5% raise");
		const started = Date.now();
		for (const pad of ["\t", " ", "\t \n"]) {
			expect(parse(`${pad.repeat(150)}what if we get a 5% raise?${pad.repeat(150)}`)).toEqual(plainQuestion);
		}
		expect(Date.now() - started).toBeLessThan(1000);
	});

	it("turns down a question that is only tabs and punctuation", () => {
		expect(parse("\t".repeat(BOB_QUESTION_MAX - 1) + "?")).toBeUndefined();
		expect(parse("?!. ".repeat(100))).toBeUndefined();
	});
});
