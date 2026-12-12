import { describe, expect, it } from "vitest";
import {
	BOB_ACT_AMOUNT_WORDS,
	BOB_ACT_DATE_WORDS,
	BOB_ACT_PLAN_WORDS,
	BOB_ACT_STORE_WORDS,
	bobLooksLikeAct,
	parseBobAct,
	parseIsoDate,
	type BobAct,
} from "../src/index.ts";

const TODAY = parseIsoDate("2026-12-10");
const d = parseIsoDate;
const act = (q: string): BobAct | string | undefined => {
	const r = parseBobAct(q, TODAY);
	return r === undefined ? undefined : r.ok ? r.act : r.words;
};

describe("a charge", () => {
	it.each([
		["add a charge of $12.50 at Corner Market on Groceries", 1250, "Corner Market", "Groceries", undefined],
		[
			"Add a charge of $12.50 at Corner Market on groceries on Dec 8",
			1250,
			"Corner Market",
			"groceries",
			d("2026-12-08"),
		],
		[
			"please log a purchase of 40 at the Pizza Place to Eating out yesterday",
			4000,
			"Pizza Place",
			"Eating out",
			d("2026-12-09"),
		],
		[
			"Hey Bob, can you add an expense of $1,200.05 at Hardware & Co on the Home envelope",
			120_005,
			"Hardware & Co",
			"Home",
			undefined,
		],
		[
			"record a transaction of $3 at 7-Eleven under Snacks on 12/5",
			300,
			"7-Eleven",
			"Snacks",
			d("2026-12-05"),
		],
		["add a charge of $9.99 at Bakery on 2026-12-09.", 999, "Bakery", undefined, d("2026-12-09")],
		["add a charge of $20 at the Pet Shop for Pets", 2000, "Pet Shop", "Pets", undefined],
	] as const)("reads %s", (q, amountCents, store, envelope, day) => {
		expect(act(q)).toEqual({ kind: "charge", amountCents, store, envelope, day });
	});

	it("takes the day nearest to today for a day written with no year", () => {
		expect(act("add a charge of $5 at Cafe on Jan 2")).toMatchObject({ day: d("2027-01-02") });
		expect(act("add a charge of $5 at Cafe on Nov 30")).toMatchObject({ day: d("2026-11-30") });
	});

	it("has no store when none is said", () => {
		expect(act("add a charge of $12.50")).toEqual({
			kind: "charge",
			amountCents: 1250,
			store: undefined,
			envelope: undefined,
			day: undefined,
		});
	});

	it.each([
		["add a charge of -$5 at Cafe", BOB_ACT_AMOUNT_WORDS],
		["add a charge of minus 5 at Cafe", BOB_ACT_AMOUNT_WORDS],
		["add a charge of $0 at Cafe", BOB_ACT_AMOUNT_WORDS],
		["add a charge of $0.00 at Cafe", BOB_ACT_AMOUNT_WORDS],
		["add a charge of $12.505 at Cafe", BOB_ACT_AMOUNT_WORDS],
		["add a charge of $2k at Cafe", BOB_ACT_AMOUNT_WORDS],
		["add a charge at Cafe", BOB_ACT_AMOUNT_WORDS],
		["add a charge of $5 and $6 at Cafe", BOB_ACT_AMOUNT_WORDS],
		["add a charge of $99999999999 at Cafe", BOB_ACT_AMOUNT_WORDS],
		["add a charge of $5 at Cafe on 2026-02-30", BOB_ACT_DATE_WORDS],
		["add a charge of $5 at Cafe on Dec 8 and Dec 9", BOB_ACT_DATE_WORDS],
		["add a charge of $5 at #private on Groceries", BOB_ACT_STORE_WORDS],
		["add a charge of $5 at @gomez on Groceries", BOB_ACT_STORE_WORDS],
		["add a charge of $5 at evil.com on Groceries", BOB_ACT_STORE_WORDS],
		["add a charge of $5 at <b>x</b>", BOB_ACT_STORE_WORDS],
		[`add a charge of $5 at ${"x".repeat(80)}`, BOB_ACT_STORE_WORDS],
	])("refuses to read %s", (q, words) => {
		expect(act(q)).toBe(words);
	});
});

describe("buying or saving for something", () => {
	it.each([
		["I want to buy a laptop for $400", 40_000, "laptop", undefined, "paycheck"],
		["save for a $1,200 trip by June 30", 120_000, "trip", d("2027-06-30"), "paycheck"],
		["I want to save for a trip that costs $1,200 by June 30", 120_000, "trip", d("2027-06-30"), "paycheck"],
		["build a savings plan for a $900 couch every week", 90_000, "couch", undefined, "week"],
		["we need to get new tires for $640 before Mar 1", 64_000, "new tires", d("2027-03-01"), "paycheck"],
		["Help me save up for a $2,500 piano weekly", 250_000, "piano", undefined, "week"],
		["start a plan to buy a kiln costing $600 each paycheck", 60_000, "kiln", undefined, "paycheck"],
	] as const)("reads %s", (q, costCents, item, day, period) => {
		expect(act(q)).toEqual({ kind: "plan-options", costCents, item, day, period, private: false });
	});

	it("marks a private plan", () => {
		expect(act("I want to buy a surprise watch for $300, keep it private")).toMatchObject({
			kind: "plan-options",
			private: true,
		});
	});

	it("reads a question about saving for a thing with a cost as the same request", () => {
		expect(act("should I save for a $400 laptop?")).toMatchObject({
			kind: "plan-options",
			costCents: 40_000,
		});
		expect(act("how much do I need to save for a $400 laptop")).toMatchObject({
			kind: "plan-options",
			costCents: 40_000,
		});
	});

	it("asks for the cost when there is none", () => {
		expect(act("I want to buy a laptop")).toBe(
			"How much does it cost? Say it like: I want to buy a laptop for $400.",
		);
	});

	it.each([
		["plan a trip"],
		["save time"],
		["can I spend $400 on a laptop?"],
		["can we buy a laptop for $400"],
		["should I save for a laptop?"],
		["how much do I need to save for a laptop"],
		["what is left in each envelope?"],
		["I saved time on the $400 laptop"],
		[""],
	])("is not a request: %s", (q) => {
		expect(act(q)).toBeUndefined();
	});

	it("refuses an amount it can't read, a date that isn't one, or two costs", () => {
		expect(act("I want to buy a laptop for $0")).toBe(BOB_ACT_AMOUNT_WORDS);
		expect(act("I want to buy a laptop for -$400")).toBe(BOB_ACT_AMOUNT_WORDS);
		expect(act("I want to buy a laptop for $400 or $500")).toBe(BOB_ACT_AMOUNT_WORDS);
		expect(act("save for a $400 laptop by Feb 30")).toBe(BOB_ACT_DATE_WORDS);
	});
});

describe("changing a plan", () => {
	it.each([
		["change my trip to $350", { field: "amount", cents: 35_000, period: undefined }, "trip"],
		["change my trip plan to $350 each week", { field: "amount", cents: 35_000, period: "week" }, "trip"],
		[
			"lower the Trip plan to $20.50 per paycheck",
			{ field: "amount", cents: 2050, period: "paycheck" },
			"Trip",
		],
		["set the cost of the trip to $2,000", { field: "cost", cents: 200_000 }, "trip"],
		["the trip now costs $2,000", { field: "cost", cents: 200_000 }, "trip"],
		["move the trip plan to July 4", { field: "date", day: d("2027-07-04") }, "trip"],
		["move the date of my trip plan to 2027-01-15", { field: "date", day: d("2027-01-15") }, "trip"],
		["remove the date from the trip plan", { field: "date", day: null }, "trip"],
	] as const)("reads %s", (q, set, plan) => {
		expect(act(q)).toMatchObject({ kind: "plan-set", plan, set });
	});

	it("takes 'move the date' with no plan named", () => {
		expect(act("move the date to June 30")).toEqual({
			kind: "plan-set",
			plan: undefined,
			planWord: false,
			set: { field: "date", day: d("2027-06-30") },
		});
	});

	it("knows whether the question said plan", () => {
		expect(act("change my trip to $350")).toMatchObject({ planWord: false });
		expect(act("change my trip plan to $350")).toMatchObject({ planWord: true });
	});

	it("closes or pauses", () => {
		expect(act("close the trip plan")).toEqual({ kind: "plan-close", plan: "trip", planWord: true });
		expect(act("Pause my Trip plan please")).toMatchObject({ kind: "plan-close", plan: "Trip" });
		expect(act("cancel the greenhouse plan")).toMatchObject({ kind: "plan-close", plan: "greenhouse" });
		// A bare name is let through with no plan word: only a plan that has the name is closed.
		expect(act("stop the car")).toEqual({ kind: "plan-close", plan: "car", planWord: false });
	});

	it("records money put toward a plan", () => {
		expect(act("I put $50 toward the trip")).toEqual({
			kind: "plan-deposit",
			plan: "trip",
			planWord: false,
			cents: 5000,
			day: undefined,
		});
		expect(act("put $50 toward the Trip plan on Dec 8")).toMatchObject({
			plan: "Trip",
			planWord: true,
			day: d("2026-12-08"),
		});
		expect(act("we set aside $75.25 for the greenhouse yesterday")).toMatchObject({
			kind: "plan-deposit",
			plan: "greenhouse",
			cents: 7525,
			day: d("2026-12-09"),
		});
	});

	it.each([
		["change my trip to $0", BOB_ACT_AMOUNT_WORDS],
		["change my trip to -$5", BOB_ACT_AMOUNT_WORDS],
		["change my trip plan to $5 or $6", BOB_ACT_AMOUNT_WORDS],
		["move the trip plan to Feb 30", BOB_ACT_DATE_WORDS],
		["I put $0 toward the trip", BOB_ACT_AMOUNT_WORDS],
		["I put -$50 toward the trip", BOB_ACT_AMOUNT_WORDS],
		["remove the date from it", BOB_ACT_PLAN_WORDS],
	])("refuses to read %s", (q, words) => {
		expect(act(q)).toBe(words);
	});

	it.each([
		["change the theme to dark"],
		["set the cushion to dark mode"],
		["what is my plan?"],
		["how do I close a plan?"],
		["tell me about the trip plan"],
	])("is not a request: %s", (q) => {
		expect(act(q)).toBeUndefined();
	});
});

describe("looks like a request", () => {
	it("is a cheap guess for the one model call that only picks a tool", () => {
		expect(bobLooksLikeAct("could you stick $50 into the trip fund")).toBe(false);
		expect(bobLooksLikeAct("put fifty bucks toward the trip")).toBe(true);
		expect(bobLooksLikeAct("what is left in each envelope?")).toBe(false);
		expect(bobLooksLikeAct("can I buy this?")).toBe(false);
		expect(bobLooksLikeAct("hello there")).toBe(false);
	});
});

describe("the trailing words and marks it drops", () => {
	it("reads the same with or without a polite ending, extra marks and spaces", () => {
		const plain = act("add a charge of $12.50 at Corner Market on Groceries");
		expect(plain).toBeDefined();
		for (const ending of ["", "!", "?!", " .", ", please", " thanks", ",  pls.", " thank you!"]) {
			expect(act(`add a charge of $12.50 at Corner Market on Groceries${ending}`)).toEqual(plain);
		}
	});

	it("answers a very long run of spaces, commas or tabs at once instead of grinding on it", () => {
		const started = Date.now();
		for (const filler of [" ", ",", "\t", ", ", ".,"]) {
			act("add a charge of $12.50 at Corner Market on Groceries" + filler.repeat(50_000) + "x");
			act("add a charge of $" + "1,".repeat(30_000) + "x at Corner Market on Groceries");
			bobLooksLikeAct("put $5 into" + filler.repeat(50_000));
		}
		expect(Date.now() - started).toBeLessThan(3_000);
	});
});
