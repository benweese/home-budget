import { describe, expect, it } from "vitest";
import { bobChipFor, bobLooksLikeAct, parseBobAct, parseIsoDate } from "../src/index.ts";

/**
 * The request patterns in `act-parse.ts` are long, so the ESLint security rule that counts quantifiers flags them. This is the
 * check that matters: a question as long as Bob takes (500 characters) built to make a pattern backtrack as much as it can must
 * still be read in a blink. A pattern that starts to backtrack badly fails here.
 */

const TODAY = parseIsoDate("2026-12-10");
const MAX_QUESTION = 500;
/** Far above what a 500-character question takes (a few milliseconds); well below a stall. */
const WORST_MS = 250;

const fill = (unit: string): string => unit.repeat(Math.ceil(MAX_QUESTION / unit.length));

const HEADS = [
	"",
	"hey bob can you please ",
	"add a charge of ",
	"i want to buy ",
	"save for ",
	"make a plan for ",
	"pause ",
	"i put ",
	"change the cost of ",
	"set the cost of x to ",
	"move the date to ",
	"take off the date from ",
	"change x to ",
	"put the date at ",
	"make it due ",
	"we want to save for a trip, ",
	"how can we save ",
	"i would like to put away ",
];
const PUMPS = [
	"a ",
	"   ",
	"1 ",
	"on ",
	"at ",
	"to ",
	"to 1 ",
	"$1,",
	"jan 1 ",
	"1/1 ",
	"for ",
	"the ",
	"-",
	"1,1,",
	"of 1 ",
	"plan ",
	"amount ",
	"costs ",
	"envelope ",
	"using ",
	"from ",
	"of jan ",
	"of december ",
	"end of ",
	"by the end of ",
	"end of next ",
	"the end of this ",
	"four hundred and ",
	"one hundred ",
	"and a ",
	"we are trying to ",
	"help me ",
	"put away ",
	"set aside money ",
];
const TAILS = ["", "!", " $", " to", " at", "#"];

describe("worst-case questions", () => {
	it("are read in well under a second, every phrase against every pump", () => {
		let worst = 0;
		for (const head of HEADS) {
			for (const pump of PUMPS) {
				for (const tail of TAILS) {
					const question = (head + fill(pump)).slice(0, MAX_QUESTION - tail.length) + tail;
					const started = performance.now();
					parseBobAct(question, TODAY);
					bobLooksLikeAct(question);
					worst = Math.max(worst, performance.now() - started);
				}
			}
		}
		expect(worst).toBeLessThan(WORST_MS);
	});

	it("a chip is looked up in well under a second however much politeness is piled on", () => {
		const unit = ["please ", "thanks ", "for me ", "hey ", "bob ", "can you ", "tell me ", "so ", "a ", "1 "];
		let worst = 0;
		for (const pump of unit) {
			for (const tail of ["", "!", " x", " please", " thank you"]) {
				const question = fill(pump).slice(0, MAX_QUESTION - tail.length) + tail;
				const started = performance.now();
				bobChipFor(question, "admin");
				worst = Math.max(worst, performance.now() - started);
			}
		}
		expect(worst).toBeLessThan(WORST_MS);
	});

	it("still reads a normal request right after the long ones", () => {
		const read = parseBobAct("add a charge of $12.50 at Corner Market on Groceries", TODAY);
		expect(read?.ok).toBe(true);
	});
});
