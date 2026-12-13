/**
 * Bob's what-if answers on the Addams household (Thu Dec 3): the three plain questions, answered with no model, in the words the
 * what-if view gives. Nothing is saved by any of them.
 */

import { describe, expect, it } from "vitest";
import {
	answerQuestion,
	answerWhatIfQuestion,
	bobLoaderOf,
	type BobAsker,
	type BobModel,
} from "@home-budget/core";
import { demoNow, partnerSnapshot } from "../src/index.ts";

const morticia: BobAsker = { id: "morticia", name: "Morticia", role: "member" };
const guest: BobAsker = { id: "discord-household", name: "Household", role: "member" };

const ask = (question: string, asker: BobAsker = morticia) =>
	answerWhatIfQuestion({
		question,
		asker,
		now: demoNow,
		snapshotFor: bobLoaderOf({ partner: partnerSnapshot("morticia") }),
	});

describe("Bob answers what-ifs without a model", () => {
	it("a raise", async () => {
		const run = await ask("what if we get a 5% raise");
		expect(run?.answer.text.split("\n")).toEqual([
			"Trying this without saving anything: A 5% raise for everyone's pay, from Thu, Dec 3.",
			"Your lowest balance stays at $5,447.50 on Thu, Dec 3.",
			"You stay above zero for all 90 days, as you do today.",
			"On Tue, Mar 2 you would have $21,571.40 instead of $20,268.90: $1,302.50 more.",
			"If income stopped today you would last about 6 weeks.",
		]);
		expect(run).toMatchObject({ modelCalls: 0, source: "facts", answer: { kind: "answer" } });
	});

	it("a job loss, for a person by name and for the asker", async () => {
		const named = await ask("what if Morticia loses her job");
		expect(named?.answer.text.split("\n").at(0)).toBe(
			"Trying this without saving anything: Morticia's income stops on Thu, Dec 3.",
		);
		expect(named?.answer.text).toContain("$15,918.90 instead of $20,268.90: $4,350.00 less.");
		const self = await ask("what if I lose my job");
		expect(self?.answer.text).toBe(named?.answer.text);
		const both = await ask("what if we both lose our jobs");
		expect(both?.answer.text).toContain("Gomez's income stops");
	});

	it("'I' is nobody for a asker who is not one of the household's people", async () => {
		const run = await ask("what if I lose my job", guest);
		expect(run).toBeUndefined();
	});

	it("how long would we last", async () => {
		const run = await ask("how long would we last");
		expect(run?.answer.text.split("\n")).toEqual([
			"If income stopped today, you would last about 6 weeks.",
			"That counts today's bank balance of $5,874.00 against everything the forecast takes out in the next 90 days (bills, planned charges and envelope money), with no income at all.",
		]);
	});

	it("a flat raise for one person", async () => {
		const run = await ask("what if Gomez gets a $5 raise");
		expect(run?.answer.text.split("\n").at(0)).toBe(
			"Trying this without saving anything: A raise of $5.00 on each of Gomez's paychecks, from Thu, Dec 3.",
		);
		expect(run?.answer.text.split("\n")).toHaveLength(5);
	});

	it("leaves other questions alone, and a refused one is refused", async () => {
		expect(await ask("can I spend $12.50")).toBeUndefined();
		expect(await ask("what is my balance")).toBeUndefined();
		expect(await ask("what if we invest in bitcoin")).toBeUndefined();
		expect(await ask("what if we get a 5% raise and file taxes")).toBeUndefined();
		expect(await ask("")).toBeUndefined();
		expect(await ask("what if we get a raise".repeat(40))).toBeUndefined();
	});

	it("says it can't read the numbers when there is no snapshot", async () => {
		const run = await answerWhatIfQuestion({
			question: "how long would we last",
			asker: morticia,
			now: demoNow,
			snapshotFor: { partner: () => undefined },
		});
		expect(run?.answer.kind).toBe("unavailable");
		const boom = await answerWhatIfQuestion({
			question: "how long would we last",
			asker: morticia,
			now: demoNow,
			snapshotFor: {
				partner: () => {
					throw new Error("no");
				},
			},
		});
		expect(boom?.answer.kind).toBe("unavailable");
	});

	it("the typed-question route answers them before it would ask a model", async () => {
		const model: BobModel = {
			complete: () => {
				throw new Error("the model must not be called");
			},
		};
		const run = await answerQuestion({
			question: "What if we get a 5% raise?",
			asker: morticia,
			now: demoNow,
			snapshotFor: bobLoaderOf({ partner: partnerSnapshot("morticia") }),
			model,
		});
		expect(run.modelCalls).toBe(0);
		expect(run.answer.text).toContain("A 5% raise for everyone's pay");
	});

	it("answers the same for the admin", async () => {
		const gomez: BobAsker = { id: "gomez", name: "Gomez", role: "admin" };
		const run = await answerWhatIfQuestion({
			question: "what if I lose my job",
			asker: gomez,
			now: demoNow,
			snapshotFor: bobLoaderOf({ partner: partnerSnapshot("gomez") }),
		});
		expect(run?.answer.text.split("\n").at(0)).toBe(
			"Trying this without saving anything: Gomez's income stops on Thu, Dec 3.",
		);
	});
});
