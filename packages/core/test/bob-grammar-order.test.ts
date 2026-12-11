import { describe, expect, it } from "vitest";
import { isPlainSpendQuestion, parseBobAct, parseIsoDate, parseSpendQuestion } from "../src/index.ts";

/**
 * Bob reads a typed question with two no-model grammars: the spend check ("Can I spend $12.50?") and a request to write ("I want to
 * buy a laptop for $400"). The Worker and the demo try the spend check first, so the two must never both read the same words:
 * a question one of them reads is not read by the other, whichever goes first.
 */

const TODAY = parseIsoDate("2026-12-10");
const asSpend = (q: string): boolean => parseSpendQuestion(q, { today: TODAY }) !== undefined;
const asAct = (q: string): boolean => parseBobAct(q, TODAY) !== undefined;

describe("a plain spend question is only a spend check", () => {
	it.each([
		"Can I spend $12.50?",
		"can we afford $400 for a laptop",
		"Should I buy a laptop for $400?",
		"Is it ok to buy a laptop for $400",
		"Could we spend $40 no tax",
		"Do we have room for $60 on groceries",
		"Am I ok to spend $25 tomorrow",
		"Hey Bob, can I spend $12.50?",
	])("%s", (question) => {
		expect(asSpend(question)).toBe(true);
		expect(isPlainSpendQuestion(question)).toBe(true);
		expect(asAct(question)).toBe(false);
	});
});

describe("a request to write is only a request", () => {
	it.each([
		"I want to buy a laptop for $400",
		"We need to buy a washer for $650 by June 30",
		"Save up for a trip, it costs $900",
		"Make a plan to buy a bike for $300",
		"Add a charge of $12.50 at Corner Market on Groceries",
		"Change my trip plan to $350 each week",
		"Close the trip plan",
		"I put $50 toward the trip plan",
	])("%s", (question) => {
		expect(asAct(question)).toBe(true);
		expect(asSpend(question)).toBe(false);
	});
});

describe("no phrasing is read by both", () => {
	it.each([
		"Can I buy a laptop for $400 or save up for it?",
		"I want to know if I can spend $40",
		"Can I spend $12.50 on the trip plan?",
		"Spend $12.50 at Corner Market",
		"Buy a laptop for $400",
	])("%s", (question) => {
		expect(asSpend(question) && asAct(question)).toBe(false);
	});
});
