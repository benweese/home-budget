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
			"On Tue, Mar 2 you would have $21,541.43 instead of $20,238.93: $1,302.50 more.",
			"Counting the income that still arrives, the money would not run out: what comes in covers what goes out.",
		]);
		expect(run).toMatchObject({ modelCalls: 0, source: "facts", answer: { kind: "answer" } });
		// The answer opens the What if page with the same raise already on its list.
		expect(run?.answer.kind === "answer" ? run.answer.link : undefined).toEqual({
			label: "Open in What if",
			path: "/what-if?raise=5",
		});
	});

	it("a job loss, for a person by name and for the asker", async () => {
		const named = await ask("what if Morticia loses her job");
		expect(named?.answer.text.split("\n").at(0)).toBe(
			"Trying this without saving anything: Morticia's income stops on Thu, Dec 3.",
		);
		expect(named?.answer.text).toContain("$15,888.93 instead of $20,238.93: $4,350.00 less.");
		const self = await ask("what if I lose my job");
		expect(self?.answer.text).toBe(named?.answer.text);
		const both = await ask("what if we both lose our jobs");
		// Everyone losing their jobs is all income stopping, so paychecks nobody owns go too.
		expect(both?.answer.text.split("\n").at(0)).toBe(
			"Trying this without saving anything: All income stops on Thu, Dec 3.",
		);
		expect(both?.answer.text).toContain("the money would last about 6 weeks (no end now).");
		expect(both?.answer.kind === "answer" ? both.answer.link?.path : undefined).toBe("/what-if?stop");
		expect(named?.answer.kind === "answer" ? named.answer.link?.path : undefined).toBe(
			"/what-if?loss=morticia",
		);
	});

	it("'I' is nobody for a asker who is not one of the household's people", async () => {
		const run = await ask("what if I lose my job", guest);
		expect(run).toBeUndefined();
	});

	it("how long would we last", async () => {
		const run = await ask("how long would we last");
		expect(run?.answer.text.split("\n")).toEqual([
			"As things stand, the money would not run out: what comes in covers what goes out.",
			"If all income stopped today, the money would last about 6 weeks.",
			"That counts today's bank balance of $5,874.00 against everything the forecast takes out in the next 90 days (bills, planned charges and envelope money) and the income it expects.",
		]);
		expect(run?.answer.kind === "answer" ? run.answer.link : "none").toBeUndefined();
		const without = await ask("how long would we last without income");
		expect(without?.answer.text.split("\n")).toEqual([
			"If all income stopped today, the money would last about 6 weeks.",
			"That counts today's bank balance of $5,874.00 against everything the forecast takes out in the next 90 days (bills, planned charges and envelope money), with no income at all.",
		]);
		expect(without?.answer.kind === "answer" ? without.answer.link?.path : undefined).toBe("/what-if?stop");
	});

	it("a flat raise for one person", async () => {
		const run = await ask("what if Gomez gets a $5 raise");
		expect(run?.answer.text.split("\n").at(0)).toBe(
			"Trying this without saving anything: A raise of $5.00 on each of Gomez's paychecks, from Thu, Dec 3.",
		);
		expect(run?.answer.text.split("\n")).toHaveLength(5);
	});

	it("what can we cut, after everyone's income stops: the gap, the set that still leaves a gap, the ranked cuts, the link", async () => {
		const run = await ask("what can we cut if we both lose our jobs");
		expect(run?.answer.text.split("\n")).toEqual([
			"Trying this without saving anything: All income stops on Thu, Dec 3.",
			"You would be short by $5,811.07 at the lowest point, on Tue, Mar 2.",
			"Even with every cut that helps (Groceries, Shopping, Eating out, Electric (Fester's light bulbs), Thing's manicure and Gargoyle Gazette), which saves $1,462.39 over the 90 days, you would still be short by $4,348.68 at the lowest point.",
			"Biggest cuts first:",
			"1. Groceries (envelope): trim a quarter, saving $706.90 over the 90 days (about $235.63 a month). Runway: about 6 weeks.",
			"2. Shopping (envelope): trim a quarter, saving $284.50 over the 90 days (about $94.83 a month). Runway: about 6 weeks.",
			"3. Eating out (envelope): trim a quarter, saving $237.13 over the 90 days (about $79.04 a month). Runway: about 6 weeks.",
			"4. Electric (Fester's light bulbs) (variable bill): trim a quarter, saving $160.14 over the 90 days (about $53.38 a month). Runway: about 6 weeks.",
			"5. Thing's manicure (flex spending): trim a quarter, saving $43.75 over the 90 days (about $14.58 a month). Runway: about 6 weeks.",
			"6. Gargoyle Gazette (subscription): cancel it, saving $29.97 over the 90 days (about $9.99 a month). Runway: about 6 weeks.",
		]);
		expect(run).toMatchObject({ modelCalls: 0, source: "facts" });
		expect(run?.answer.kind === "answer" ? run.answer.link : undefined).toEqual({
			label: "Open in What if",
			path: "/what-if?stop&cut-env=groceries,2500&cut-env=shopping,2500&cut-env=eatingout,2500&cut=electric-fester-s-light-bulbs,2500&cut=thing-s-manicure,2500&cut=gargoyle-gazette",
		});
	});

	it("what can we cut with no change named: nothing has to be cut, and it says how to ask with one", async () => {
		const plain = await ask("what can we cut to stay afloat");
		const lines = plain?.answer.text.split("\n") ?? [];
		expect(lines.slice(0, 3)).toEqual([
			"Looking at the next 90 days as they are, without saving anything.",
			"Nothing has to be cut: you stay above zero for all 90 days, with your lowest balance $5,447.50 on Thu, Dec 3.",
			"These are the biggest cuts if you want more room:",
		]);
		expect(lines.at(-1)).toBe(
			'To see this with a change, ask something like "what can we cut if Gomez loses their job".',
		);
		expect(plain?.answer.kind === "answer" ? plain.answer.link : "none").toBeUndefined();
	});

	it("never offers the mortgage, the Escrow transfer or Pugsley's allowance", async () => {
		const run = await ask("what can we cut if we both lose our jobs");
		for (const never of [
			"Mortgage",
			"mortgage",
			"Escrow",
			"trust",
			"allowance",
			"dividends",
			"gallery",
			"Crypt",
		]) {
			expect(run?.answer.text).not.toContain(never);
		}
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
