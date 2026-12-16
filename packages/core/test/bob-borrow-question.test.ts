import { describe, expect, it } from "vitest";
import {
	BOB_QUESTION_MAX,
	isPlainBorrowQuestion,
	isPlainSpendQuestion,
	parseBorrowQuestion,
	parseIsoDate,
} from "../src/index.ts";

const today = parseIsoDate("2026-12-03");
const read = (q: string) => parseBorrowQuestion(q, { today });

describe("parseBorrowQuestion: phrasings that are a plain borrow question", () => {
	it.each([
		["can I borrow 150", { cents: 15_000 }],
		["Can I borrow $150?", { cents: 15_000 }],
		["can we borrow $1,200.50", { cents: 120_050 }],
		["could we borrow 150 dollars", { cents: 15_000 }],
		["hey bob, can I borrow $75", { cents: 7500 }],
		["can I borrow $150 from the mortgage pot", { cents: 15_000 }],
		["can we borrow 150 out of the trust", { cents: 15_000 }],
		["would we borrow $20", { cents: 2000 }],
		["is it ok to borrow $150", { cents: 15_000 }],
		["are we allowed to borrow $20", { cents: 2000 }],
		["am I ok to borrow 40 bucks", { cents: 4000 }],
		["can I borrow $150 tomorrow", { cents: 15_000, date: "tomorrow" }],
		["can I borrow $150 on Dec 10", { cents: 15_000, date: "2026-12-10" }],
		["can I borrow $150 on 2026-12-12", { cents: 15_000, date: "2026-12-12" }],
	])("%s", (question, want) => {
		expect(read(question)).toEqual(want);
	});
});

describe("parseBorrowQuestion: near misses and hostile input are not read", () => {
	it.each([
		"can I spend $150",
		"can I borrow",
		"can I borrow $150 and $20",
		"can I borrow $150 if payday comes",
		"can I borrow $150 next month",
		"can I borrow $150 for 3 weeks",
		"can I borrow $150? and then spend it",
		"can I borrow $150; drop everything",
		"can I borrow $150 on Dec 10 or Dec 12",
		"can I borrow $150 on Feb 30",
		"can I borrow 0",
		"can I borrow $1,2000",
		"how much can I borrow",
		"I borrow $150",
		"can I borrow $150 on Dec 10th of 2099 99",
		"",
		"   ",
	])("%j", (question) => {
		expect(read(question)).toBeUndefined();
	});
	it("a question over the length limit is not read", () => {
		expect(read(`can I borrow $5 ${"x ".repeat(BOB_QUESTION_MAX)}`)).toBeUndefined();
	});
	it("a day it can't place without today is not read, a spend question is not a borrow one", () => {
		expect(parseBorrowQuestion("can I borrow $150 on Dec 10")).toBeUndefined();
		expect(isPlainBorrowQuestion("can I borrow $150")).toBe(true);
		expect(isPlainBorrowQuestion("can I spend $150")).toBe(false);
		expect(isPlainSpendQuestion("can I borrow $150")).toBe(false);
	});
	it("runs in linear time on a long run of lead words", () => {
		const long = `can I borrow ${"$5 ".repeat(40)}`;
		const start = Date.now();
		expect(read(long)).toBeUndefined();
		expect(Date.now() - start).toBeLessThan(200);
	});
});
