/**
 * Bob's Insights and flags tools on the Addams household (Gomez is the admin, Morticia the member, Thu Dec 3 at 10:00): the words
 * each tool and each plain question give, who sees what, and the model's pick of the three tools. The numbers come from
 * `buildInsights` and `computeFlags` (the views the dashboard cards read), so a figure that moves there moves here.
 */

import {
	answerQuestion,
	answerReadQuestion,
	bobLoaderOf,
	factsAnswer,
	runBobTool,
	validateAnswer,
	type BobAsker,
	type BobModel,
	type BobSnapshotLoader,
	type BobToolCall,
} from "@home-budget/core";
import { describe, expect, it } from "vitest";
import { demoNow, partnerSnapshot } from "../src/index.ts";
import { flagsOf, flagsView, insightsOf, insightsView } from "./bob-views.ts";

const gomez: BobAsker = { id: "gomez", name: "Gomez", role: "admin" };
const morticia: BobAsker = { id: "morticia", name: "Morticia", role: "member" };
const guest: BobAsker = { id: "guest", name: "Household", role: "member" };

const loaderFor = (asker: BobAsker): BobSnapshotLoader => {
	const who = asker.id === "gomez" ? "gomez" : "morticia";
	// The Discord guest is a Member with no private envelopes of their own: the flags are made for the viewer "guest", so nothing
	// private is theirs (Insights is only built for the two people here).
	return {
		...bobLoaderOf({}),
		insights: () => ({ viewerId: asker.id, view: insightsView(who) }),
		flags: () => ({ viewerId: asker.id, view: flagsView(asker.id) }),
	};
};

const answer = async (question: string, asker: BobAsker): Promise<string> => {
	const run = await answerReadQuestion({ question, asker, snapshotFor: loaderFor(asker), now: demoNow });
	if (run === undefined) throw new Error(`not read: ${question}`);
	expect(run.source).toBe("facts");
	expect(run.modelCalls).toBe(0);
	return run.answer.text;
};

const lines = (text: string): string[] => text.split("\n");

describe("insights (MR-260)", () => {
	it("says where the money is going, from the Insights widgets' own numbers", async () => {
		expect(lines(await answer("What are my insights?", gomez))).toEqual([
			"You have spent $113.00 so far this month, 40% less than the same days last month ($188.00).",
			"Gomez's train set is down $129.00 (100%) on last month.",
			"Graveside Grocer is where the most went this month: $81.00 in 1 purchase, 72% of everything spent.",
			"Groceries took the most this month: $81.00, 72% of everything spent.",
			"Over the last 3 full months you spent about $1,404.67 a month.",
			"Dec 1 to 3, against Nov 1 to 3: −$113.00 this month against −$188.00 last month. Down $75.00 (40%) on last month. All of November 2026 came to −$1,506.00.",
			"Groceries took −$81.00 this month, 72% of everything spent. New this month.",
			"Eating out took −$32.00 this month, 28% of everything spent. Up $6.00 (23%) on last month.",
			"Graveside Grocer: −$81.00 this month in 1 purchase.",
			"The Raven's Roost: −$32.00 this month in 1 purchase.",
			"Month by month: Sep −$1,321.00, Oct −$1,387.00, Nov −$1,506.00, Dec −$113.00 so far.",
		]);
	});

	it("is the same for the Member, except that Gomez's train set is a private envelope to her", async () => {
		const his = lines(await answer("what are my insights", gomez));
		const hers = lines(await answer("what are my insights", morticia));
		expect(hers).toHaveLength(his.length);
		const differing = hers.flatMap((line, i) => (line === his[i] ? [] : [line]));
		expect(differing).toEqual(["A private envelope is down $129.00 (100%) on last month."]);
		expect(hers.join("\n")).not.toMatch(/train|Model Rail/i);
	});

	it("keeps another person's private envelope and purchases to their amounts, late in the month", async () => {
		const day = "2026-12-31";
		const now = new Date("2026-12-31T17:00:00Z");
		const read = async (who: "gomez" | "morticia", asker: BobAsker): Promise<string[]> => {
			const run = await answerReadQuestion({
				question: "What are my insights?",
				asker,
				snapshotFor: {
					...bobLoaderOf({}),
					insights: () => ({ viewerId: asker.id, view: insightsView(who, "history", day, now) }),
				},
				now,
			});
			return lines(run?.answer.text ?? "");
		};
		const his = await read("gomez", gomez);
		expect(his).toContain(
			"Gomez's train set took −$258.00 this month, 17% of everything spent. Up $129.00 (100%) on last month.",
		);
		expect(his).toContain("Private purchases, names hidden: −$169.00.");
		const hers = await read("morticia", morticia);
		expect(hers).toContain(
			"Private took −$258.00 this month, 17% of everything spent. Up $129.00 (100%) on last month.",
		);
		expect(hers.join("\n")).not.toMatch(/train set|Model Rail/i);
		expect(hers).toContain("Private purchases, names hidden: −$258.00.");
	});

	it("says so when there is too little history, and never makes up a comparison", async () => {
		const read = async (scenario: "one-month" | "partial" | "empty"): Promise<string> => {
			const run = await answerReadQuestion({
				question: "What are my insights?",
				asker: gomez,
				snapshotFor: {
					...bobLoaderOf({}),
					insights: () => ({ viewerId: "gomez", view: insightsView("gomez", scenario) }),
				},
				now: demoNow,
			});
			return run?.answer.text ?? "";
		};
		const one = await read("one-month");
		expect(lines(one)[0]).toBe(
			"There is only this month on record so far, so there is nothing to compare it with yet. The comparisons start once a month has gone by.",
		);
		expect(one).not.toContain("against");
		expect(one).toContain("Month by month: Dec −$113.00 so far.");
		const partial = await read("partial");
		expect(lines(partial)[0]).toMatch(/^Last month's history started part-way through it/);
		expect(partial).toContain("Month by month: Nov −$760.00 (part of the month), Dec −$113.00 so far.");
		expect(await read("empty")).toBe(
			"Nothing has been spent in the last 6 months, so there is nothing to show yet.",
		);
	});

	it("only says what the view holds: every figure is the view's own", () => {
		const view = insightsView("gomez");
		const text = factsAnswer(
			(() => {
				const result = runBobTool({ tool: "insights" }, { insights: insightsOf("gomez") }, demoNow, gomez);
				if (!result.ok) throw new Error(result.reason);
				return result.facts;
			})(),
		).text;
		expect(text).toContain(`${view.compare.rangeText}: `);
		expect(text).toContain(view.highlights.map((h) => h.text).join("\n"));
	});
});

describe("flags (MR-260)", () => {
	it("lists the open flags, as the Flags card does", async () => {
		expect(lines(await answer("Any flags?", gomez))).toEqual([
			"11 flags are open. Checked today, 10:00 AM.",
			"Check soon: Envelope may run out on Thu, Dec 3. Eating out has used $46.00 of $75.00 in 3 of 7 days. At that pace it ends near $107.33.",
			"Check soon: Envelope may run out on Thu, Dec 3. Shopping has used $74.10 of $90.00 in 3 of 7 days. At that pace it ends near $172.90.",
			"Check soon: Bigger than usual on Wed, Dec 2. This is 5.1x the usual at this store: $210.00, where the usual is $41.00.",
			"Worth a look: Possible double charge on Wed, Dec 2. Crypt Coffee Cart charged $23.50 twice, on Tue, Dec 1 and Wed, Dec 2.",
			"Worth a look: Marked to look at later on Wed, Dec 2. Morticia marked Nevermore Pharmacy to look at later.",
			"Worth a look: The price went up on Wed, Dec 2. Gargoyle Gazette went from $9.99 to $12.99 (up $3.00, 30%), compared with the charge on Mon, Nov 2.",
			"Worth a look: A bill hasn't shown up on Tue, Nov 24. Moat cleaning (about $155.00) should have landed Tue, Nov 24 and hasn't shown up: it is 9 days late.",
			"Just so you know: Looks like a new subscription on Thu, Dec 3. Ghoulflix has charged $12.99 3 times, about monthly, since Mon, Oct 5, and it is not on your Recurring list.",
			"Showing the highest 8 of 11.",
		]);
	});

	it("shows Morticia her own private charge by name, and Gomez and the guest its amount only", async () => {
		const hers = await answer("Any flags?", morticia);
		expect(hers).toContain("This is 5.1x the usual at Hemlock & Co.: $210.00, where the usual is $41.00.");
		for (const asker of [gomez, guest]) {
			const text = await answer("what flags are open", asker);
			expect(text).toContain("$210.00");
			expect(text).not.toContain("Hemlock");
		}
	});

	it("says how many were answered, and nothing looks off with none open", async () => {
		const raised = flagsView("gomez").flags.map((f) => f.id);
		const run = await answerReadQuestion({
			question: "any flags",
			asker: gomez,
			snapshotFor: {
				...bobLoaderOf({}),
				flags: () => ({ viewerId: "gomez", view: flagsView("gomez", new Set(raised)) }),
			},
			now: demoNow,
		});
		expect(lines(run?.answer.text ?? "")).toEqual([
			"Nothing looks off.",
			"Checked today, 10:00 AM.",
			"11 flags were answered and are hidden for now.",
		]);
	});
});

describe("explain a flag (MR-261)", () => {
	it("explains the flag on a day from the rule's own numbers, for both people", async () => {
		const expected = [
			"Check soon: Envelope may run out on Thu, Dec 3, from money rule MR-244.",
			"Eating out holds $75.00 for this period and has used $46.00 in 3 of 7 days.",
			"Carried on at that pace it ends near $107.33, which is $32.33 over what it holds.",
			"The rule flags a pace more than 10% over, after at least 3 days of the period, on an envelope of at least $20.00.",
			'It is rated "Check soon". A pace 25% or more over is "Check soon", and one more than 10% over is "Worth a look".',
			"It clears if the envelope held at least $97.58 for this period (it holds $75.00), for example when money is moved in.",
			"It is checked again each time the flags are read, so it goes by itself when the pace falls inside the margin, or when the period ends, 4 days from now.",
			"Someone can also answer it on the Flags card, which hides it for both people.",
		];
		for (const asker of [gomez, morticia]) {
			const text = lines(await answer("Why is there a flag on Dec 3?", asker));
			expect(text.slice(0, expected.length)).toEqual(expected);
			expect(text.at(-1)).toBe(
				"2 more flags fit: Check soon: Envelope may run out on Thu, Dec 3 (Shopping); Just so you know: Looks like a new subscription on Thu, Dec 3 (Ghoulflix). Ask about one by its day or kind to hear why.",
			);
		}
	});

	it("explains a double charge, with the day it stops being raised", async () => {
		expect(lines(await answer("Explain the double charge flag", gomez))).toEqual([
			"Worth a look: Possible double charge on Wed, Dec 2, from money rule MR-241.",
			"Crypt Coffee Cart charged $23.50 on Tue, Dec 1 and again on Wed, Dec 2, 1 day apart.",
			"The rule flags the same amount at the same store within 3 days, on charges of $10.00 or more, when the second one is from the last 14 days. It leaves out a purchase split across envelopes and a bill posting on its own schedule.",
			'It is rated "Worth a look". A charge of $100.00 or more is "Check soon", and anything under that is "Worth a look".',
			"The second charge is only checked for 14 days, so this flag stops being raised after Wed, Dec 16.",
			"It also goes if either charge is changed or removed, or the purchase is split across envelopes.",
			"Someone can also answer it on the Flags card, which hides it for both people.",
		]);
	});

	it("gives a private charge's numbers and no name to the other person", async () => {
		const text = await answer("Explain the bigger than usual flag on Dec 2", gomez);
		expect(text).toContain("The charge is $210.00 on Wed, Dec 2.");
		expect(text).toContain(
			"The usual at this store is $41.00, the middle of its 4 earlier charges in the last 90 days.",
		);
		expect(text).not.toContain("Hemlock");
		const hers = await answer("Explain the bigger than usual flag on Dec 2", morticia);
		expect(hers).toContain("The usual at Hemlock & Co. is $41.00");
	});

	it("explains the highest flag when nothing is named", async () => {
		const text = lines(await answer("explain this flag", gomez));
		expect(text[0]).toBe("Check soon: Envelope may run out on Thu, Dec 3, from money rule MR-244.");
		expect(text.at(-1)).toMatch(/^10 more flags fit: /);
	});
});

describe("the model's pick of the three tools", () => {
	const scripted = (...replies: string[]): BobModel & { readonly calls: () => number } => {
		let n = 0;
		return {
			calls: () => n,
			complete: () => {
				const text = replies.at(n);
				n += 1;
				return text === undefined ? Promise.reject(new Error("ran out")) : Promise.resolve({ text });
			},
		};
	};
	const ask = (question: string, asker: BobAsker, model: BobModel) =>
		answerQuestion({
			question,
			asker,
			now: demoNow,
			model,
			snapshotFor: {
				...loaderFor(asker),
				partner: () => partnerSnapshot(asker.id === "gomez" ? "gomez" : "morticia"),
			},
		});

	it("answers with the facts' own words, and never asks the model to reword a name from a bank line", async () => {
		const model = scripted('{"tool":"explain_flag","args":{"rule":"double-charge"}}', "SHOULD NOT BE ASKED");
		const run = await ask("I'm worried about the double charge flag, what is going on?", gomez, model);
		expect(run).toMatchObject({ source: "facts", tool: "explain_flag", modelCalls: 1 });
		expect(run.answer.text).toContain("from money rule MR-241");
		expect(model.calls()).toBe(1);
		const insights = await ask("Where did the money go lately?", morticia, scripted('{"tool":"insights"}'));
		expect(insights).toMatchObject({ source: "facts", tool: "insights", modelCalls: 1 });
		expect(insights.answer.text).toContain("Month by month: Sep");
	});

	it("drops a day or a kind the question never said, and answers from a guess", async () => {
		const model = scripted('{"tool":"explain_flag","args":{"date":"2026-12-02","rule":"double-charge"}}');
		const run = await ask("Why is there a flag?", gomez, model);
		expect(run).toMatchObject({
			source: "facts",
			tool: "explain_flag",
			fallback: "bad-tool-call",
			detail: "date-not-in-question",
		});
		expect(run.answer.text.split("\n")[0]).toBe(
			"Check soon: Envelope may run out on Thu, Dec 3, from money rule MR-244.",
		);
		const kind = await ask(
			"Why is there a flag on Dec 2?",
			gomez,
			scripted('{"tool":"explain_flag","args":{"date":"12-02","rule":"missing-bill"}}'),
		);
		expect(kind).toMatchObject({ fallback: "bad-tool-call", detail: "rule-not-in-question" });
	});

	it("lists the flags, not the top one, when the model is down and the question names a day or a kind", async () => {
		for (const question of [
			"Why is the Dec 2 flag so odd?",
			"Why is there a flag on 12/2?",
			"Why is there a flag today?",
			"Why is the double charge flag there?",
			"Why is there a flag on Dec 2 or Dec 3?",
		]) {
			const run = await ask(question, gomez, scripted());
			expect(run, question).toMatchObject({ source: "facts", tool: "flags" });
			expect(run.answer.text, question).not.toContain("from money rule");
		}
		// Another tool's guess is left alone, whatever day the question says.
		const low = await ask("Why is the tightest day on Dec 2 so low?", gomez, scripted());
		expect(low.tool).toBe("explain_low_point");
		// With neither, the guess is still the top flag explained.
		const top = await ask("Why is there a flag so odd?", gomez, scripted());
		expect(top).toMatchObject({ source: "facts", tool: "explain_flag" });
	});

	it("turns away extra arguments and a made-up flag id", async () => {
		for (const reply of [
			'{"tool":"explain_flag","args":{"flagId":"flag-big-charge-abcd"}}',
			'{"tool":"insights","args":{"months":12}}',
			'{"tool":"flags","args":{"includeDismissed":true}}',
		]) {
			const run = await ask("Anything on the flags today?", gomez, scripted(reply));
			expect(run.fallback).toBe("bad-tool-call");
			expect(run.detail).toBe("bad-args");
		}
	});

	it("never lets either tool answer for a view that is not the asker's", () => {
		const theirs = { insights: insightsOf("gomez"), flags: flagsOf("gomez") };
		for (const call of [{ tool: "insights" }, { tool: "flags" }, { tool: "explain_flag" }] as const) {
			expect(runBobTool(call, theirs, demoNow, morticia)).toEqual({ ok: false, reason: "wrong-viewer" });
			expect(runBobTool(call, theirs, demoNow, gomez).ok).toBe(true);
		}
	});

	it("words every answer so that its own facts pass the validator", () => {
		const snapshots = { insights: insightsOf("gomez"), flags: flagsOf("gomez") };
		for (const call of [
			{ tool: "insights" },
			{ tool: "flags" },
			{ tool: "explain_flag", date: "12-02", rule: "double-charge" },
		] as const satisfies readonly BobToolCall[]) {
			const result = runBobTool(call, snapshots, demoNow, gomez);
			if (!result.ok) throw new Error(result.reason);
			expect(validateAnswer(factsAnswer(result.facts).text, result.facts), call.tool).toEqual({ ok: true });
		}
	});
});
