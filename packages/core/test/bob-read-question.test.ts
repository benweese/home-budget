import { describe, expect, it } from "vitest";
import {
	BOB_QUESTION_MAX,
	bobRefusalFor,
	explainFlagProblem,
	guessToolCall,
	isPlainSpendQuestion,
	parseReadQuestion,
	parseToolCall,
	questionNamesFlagDay,
	questionNamesFlagRule,
	type BobToolCall,
} from "../src/index.ts";

const insights: BobToolCall = { tool: "insights" };
const flags: BobToolCall = { tool: "flags" };

describe("parseReadQuestion: insights (MR-260)", () => {
	it.each([
		"What are my insights?",
		"what are our insights",
		"What are the insights?",
		"Show me my insights",
		"Show insights",
		"insights",
		"Hey Bob, what are my insights this month?",
		"Can you show me the insights please",
		"What's the insights?",
		"Where is the money going?",
		"where is our money going this month",
		"How is our spending doing this month?",
		"How does this month compare to last month?",
	])("reads %j as the insights", (question) => {
		expect(parseReadQuestion(question)).toEqual(insights);
	});

	it.each([
		"What insights do you have about groceries?",
		"Delete my insights",
		"Show me insights and flags",
		"insights for Graveside Grocer",
		"What are my insights if I spend $40?",
		"Where is the money going to be next year?",
		"How is our spending compared to the Joneses?",
		"",
		"   ",
	])("leaves %j to the model", (question) => {
		expect(parseReadQuestion(question)).toBeUndefined();
	});
});

describe("parseReadQuestion: flags and why (MR-260, MR-261)", () => {
	it.each([
		["Any flags?", flags],
		["What flags are open?", flags],
		["Are there any flags", flags],
		["Show me my flags", flags],
		["Do I have any warning flags?", flags],
		["What are the warnings flags right now", flags],
		["Can you list the flags please", flags],
		["Explain this flag", { tool: "explain_flag" }],
		["explain the flags", { tool: "explain_flag" }],
		["Why is there a flag?", { tool: "explain_flag" }],
		["Why was this charge flagged?", { tool: "explain_flag" }],
		["Why is there a flag on Dec 3?", { tool: "explain_flag", date: "12-03" }],
		["why is there a flag on December 3rd", { tool: "explain_flag", date: "12-03" }],
		["Why is there a flag on 3 Dec?", { tool: "explain_flag", date: "12-03" }],
		["Why is there a flag on 12/3?", { tool: "explain_flag", date: "12-03" }],
		["Explain the flag from 2026-12-03", { tool: "explain_flag", date: "2026-12-03" }],
		["Why is there a flag today?", { tool: "explain_flag", date: "today" }],
		["why is there a flag yesterday", { tool: "explain_flag", date: "yesterday" }],
		["Explain the double charge flag", { tool: "explain_flag", rule: "double-charge" }],
		["Why is the bigger than usual flag there?", { tool: "explain_flag", rule: "big-charge" }],
		[
			"Why is there an envelope may run out flag on Dec 3?",
			{ tool: "explain_flag", date: "12-03", rule: "envelope-pace" },
		],
		["What flags are on Dec 3?", { tool: "explain_flag", date: "12-03" }],
		["Explain the new subscription flag", { tool: "explain_flag", rule: "new-subscription" }],
		["Why is there a missing bill flag", { tool: "explain_flag", rule: "missing-bill" }],
		["Why is there a canary flag", { tool: "explain_flag", rule: "canary-hit" }],
		["Why is there a price went up flag", { tool: "explain_flag", rule: "price-up" }],
		["Explain the price increase flag", { tool: "explain_flag", rule: "price-up" }],
		["Explain the look at this later flag", { tool: "explain_flag", rule: "look-later" }],
		["Explain the look at later flag", { tool: "explain_flag", rule: "look-later" }],
		["Explain the flag on Feb 29", { tool: "explain_flag", date: "02-29" }],
		["Explain the bill flag", { tool: "explain_flag", rule: "missing-bill" }],
		["Any flags on my bills?", { tool: "explain_flag", rule: "missing-bill" }],
		["Why is there a bill flag on Dec 3?", { tool: "explain_flag", date: "12-03", rule: "missing-bill" }],
		// "flag" as a noun next to the same words is still a question.
		["Why is the big charge flag there?", { tool: "explain_flag", rule: "big-charge" }],
		["Is there a flag on the double charge?", { tool: "explain_flag", rule: "double-charge" }],
		["Any subscription flag on Dec 3?", { tool: "explain_flag", date: "12-03", rule: "new-subscription" }],
		["Explain the envelope flag", { tool: "explain_flag", rule: "envelope-pace" }],
	] as const)("reads %j", (question, call) => {
		expect(parseReadQuestion(question)).toEqual(call);
	});

	it.each([
		// Asking Bob to do something is not a read.
		"Flag this charge",
		"Please flag the Graveside Grocer charge",
		"Can you flag this for me",
		"flag the big charge",
		"flag the double charge",
		"flag the subscription",
		"please flag the envelope",
		"Bob, flag the big charge on Dec 3",
		"now flag the missing bill",
		"flag big charge",
		"flag any double charge",
		"Please flag all the subscriptions",
		"flag my envelope",
		"I flag any double charge",
		"do I flag any new subscription",
		"Explain the bill flag and the double charge flag",
		"flag it",
		"Dismiss the flag on Dec 3",
		"Why is there a flag on Dec 3 and Dec 4?",
		"Explain the flag on Dec 32",
		"Explain the flag on Feb 30",
		"Why is there a flag on 2026-13-01?",
		"Why is there a flag at Graveside Grocer?",
		"Explain the double charge and bigger than usual flags",
		"Why is the tightest day so low?",
		"Is it flagged if I spend $40?",
		"Why is there a flag? Also what is my balance?",
		"Explain flags in detail about my payday",
	])("leaves %j to the model", (question) => {
		expect(parseReadQuestion(question)).toBeUndefined();
	});

	it("never reads a spend check, a refusal or a question past the limit as one of these", () => {
		for (const spend of ["Can I spend $12.50?", "Can I spend $40 no tax?"]) {
			expect(parseReadQuestion(spend)).toBeUndefined();
			expect(isPlainSpendQuestion(spend)).toBe(true);
		}
		expect(parseReadQuestion(`Why is there a flag ${"on Dec 3 ".repeat(BOB_QUESTION_MAX)}`)).toBeUndefined();
		expect(bobRefusalFor("What are my insights?")).toBeUndefined();
		expect(bobRefusalFor("Why is there a flag on Dec 3?")).toBeUndefined();
	});

	it("is the same whatever the case, spacing and marks", () => {
		expect(parseReadQuestion("  WHY   IS THERE A FLAG ON  dec 3 ???")).toEqual({
			tool: "explain_flag",
			date: "12-03",
		});
		expect(parseReadQuestion("Why’s there a flag on Dec 3?")).toBeUndefined();
	});
});

describe("a model's pick has to be what the question says", () => {
	it("takes a day or a kind only when the question names it", () => {
		expect(questionNamesFlagDay("why is there a flag on Dec 3", "12-03")).toBe(true);
		expect(questionNamesFlagDay("why is there a flag on Dec 3", "2026-12-03")).toBe(true);
		expect(questionNamesFlagDay("why is there a flag on Dec 3", "12-04")).toBe(false);
		// A full date is the same day in the same month and day only: another day is not named, in this year or any.
		expect(questionNamesFlagDay("why is there a flag on Dec 3", "2026-12-04")).toBe(false);
		expect(questionNamesFlagDay("why is there a flag on Dec 4", "2026-12-03")).toBe(false);
		expect(questionNamesFlagDay("why is there a flag on Dec 3", "2025-12-03")).toBe(true);
		expect(questionNamesFlagDay("any flags?", "2026-12-03")).toBe(false);
		expect(questionNamesFlagDay("why is there a flag today", "today")).toBe(true);
		expect(questionNamesFlagDay("why is there a flag today", "yesterday")).toBe(false);
		expect(questionNamesFlagDay("why is there a flag", "12-03")).toBe(false);
		expect(questionNamesFlagDay("flags on Dec 3 and Dec 4", "12-03")).toBe(false);
		expect(questionNamesFlagRule("explain the double charge flag", "double-charge")).toBe(true);
		expect(questionNamesFlagRule("explain the double charge flag", "big-charge")).toBe(false);
		expect(questionNamesFlagRule("explain a flag", "big-charge")).toBe(false);
	});

	it("flags a pick that makes up a day or a kind, and ignores every other tool", () => {
		expect(
			explainFlagProblem({ tool: "explain_flag", date: "12-03" }, "why is the flag there on Dec 3"),
		).toBeUndefined();
		expect(explainFlagProblem({ tool: "explain_flag", date: "12-05" }, "why is there a flag on Dec 3")).toBe(
			"date-not-in-question",
		);
		expect(explainFlagProblem({ tool: "explain_flag", rule: "missing-bill" }, "why is there a flag")).toBe(
			"rule-not-in-question",
		);
		expect(explainFlagProblem({ tool: "explain_flag" }, "why is there a flag")).toBeUndefined();
		expect(explainFlagProblem({ tool: "flags" }, "anything")).toBeUndefined();
	});
});

describe("the model's tool pick for the three tools", () => {
	it("reads them with exactly their own arguments", () => {
		expect(parseToolCall('{"tool":"insights"}', "member")).toEqual({ ok: true, call: insights });
		expect(parseToolCall('{"tool":"flags","args":{}}', "admin")).toEqual({ ok: true, call: flags });
		expect(parseToolCall('{"tool":"explain_flag","args":{"date":"2026-12-03","rule":"big-charge"}}')).toEqual(
			{
				ok: true,
				call: { tool: "explain_flag", date: "2026-12-03", rule: "big-charge" },
			},
		);
		expect(parseToolCall('{"tool":"explain_flag"}')).toEqual({ ok: true, call: { tool: "explain_flag" } });
		for (const date of ["today", "yesterday", "12-03"]) {
			expect(parseToolCall(`{"tool":"explain_flag","args":{"date":"${date}"}}`)).toEqual({
				ok: true,
				call: { tool: "explain_flag", date },
			});
		}
	});

	it.each([
		'{"tool":"insights","args":{"months":6}}',
		'{"tool":"flags","args":{"all":true}}',
		'{"tool":"explain_flag","args":{"date":"Dec 3"}}',
		'{"tool":"explain_flag","args":{"date":"2026-02-30"}}',
		'{"tool":"explain_flag","args":{"date":"13-01"}}',
		'{"tool":"explain_flag","args":{"rule":"make-it-up"}}',
		'{"tool":"explain_flag","args":{"flagId":"flag-big-charge-abc"}}',
		'{"tool":"explain_flag","args":{"date":5}}',
	])("turns away %s", (reply) => {
		expect(parseToolCall(reply)).toMatchObject({ ok: false, reason: "bad-args" });
	});

	it("guesses them from keywords when the model can't be read", () => {
		expect(guessToolCall("what are my insights", "member")).toEqual(insights);
		expect(guessToolCall("any flags open", "admin")).toEqual(flags);
		expect(guessToolCall("why was this flagged", "member")).toEqual({ tool: "explain_flag" });
		expect(guessToolCall("where does the money go", "member")).toEqual(insights);
		// The year in review wins over the words it shares with Insights.
		expect(guessToolCall("show my year in review insights", "member")).toEqual({ tool: "year_review" });
		expect(guessToolCall("why is the tightest day low", "member")).toEqual({ tool: "explain_low_point" });
	});
});
