import { describe, expect, it } from "vitest";
import {
	BOB_ACT_AMOUNT_WORDS,
	BOB_ACT_DATE_WORDS,
	BOB_ACT_MAX_CENTS,
	BOB_ACT_NAME_MAX,
	parseActPick,
	parseBobAct,
	parseIsoDate,
	type BobAct,
	type IsoDate,
} from "../src/index.ts";

// The edges the main parser tests don't reach: every date shape and where a year is read, the limits of an amount and a name, and a
// model's pick with each argument checked against the question. (Found by breaking the parser one comparison at a time.)

const d = parseIsoDate;
const TODAY = d("2026-12-10");
const read = (q: string, today: IsoDate = TODAY): BobAct | string | undefined => {
	const r = parseBobAct(q, today);
	return r === undefined ? undefined : r.ok ? r.act : r.words;
};
const dayOf = (q: string, today: IsoDate = TODAY): IsoDate | string | undefined => {
	const a = read(q, today);
	return typeof a === "object" && "day" in a && a.day !== undefined
		? a.day
		: typeof a === "string"
			? a
			: undefined;
};

describe("days, in every shape a person writes them", () => {
	it.each([
		["save for a $400 laptop by June 30, 2027", "2027-06-30"],
		["save for a $400 laptop by 30 June 2027", "2027-06-30"],
		["save for a $400 laptop by the 30th of June 2027", "2027-06-30"],
		["save for a $400 laptop by 6/30/2027", "2027-06-30"],
		["save for a $400 laptop by 2027-06-30", "2027-06-30"],
		["save for a $400 laptop by Sept 5, 2027", "2027-09-05"],
		["save for a $400 laptop by Mar 2, 2027", "2027-03-02"],
	] as const)("reads %s", (q, day) => {
		expect(dayOf(q)).toBe(d(day));
	});

	it("a day with no year is the next one for a goal, including today itself", () => {
		expect(dayOf("save for a $400 laptop by June 30")).toBe(d("2027-06-30"));
		expect(dayOf("save for a $400 laptop by 30 June")).toBe(d("2027-06-30"));
		expect(dayOf("save for a $400 laptop by 6/30")).toBe(d("2027-06-30"));
		expect(dayOf("save for a $400 laptop by Dec 10")).toBe(d("2026-12-10"));
		expect(dayOf("save for a $400 laptop by Dec 9")).toBe(d("2027-12-09"));
	});

	it("a day with no year is the nearest one for a charge or a deposit: last year's late December in early January", () => {
		const jan = d("2027-01-02");
		expect(dayOf("add a charge of $5 at Cafe on Dec 30", jan)).toBe(d("2026-12-30"));
		expect(dayOf("add a charge of $5 at Cafe on 12/30", jan)).toBe(d("2026-12-30"));
		expect(dayOf("add a charge of $5 at Cafe on Jan 3", jan)).toBe(d("2027-01-03"));
		expect(dayOf("add a charge of $5 at Cafe on Dec 3", jan)).toBe(d("2026-12-03"));
	});

	it("today, yesterday and tomorrow are one day each", () => {
		expect(dayOf("add a charge of $5 at Cafe today")).toBe(d("2026-12-10"));
		expect(dayOf("add a charge of $5 at Cafe yesterday")).toBe(d("2026-12-09"));
		expect(dayOf("save for a $400 laptop by tomorrow")).toBe(d("2026-12-11"));
	});

	it("a day that isn't one, or leaves words over, is said in words", () => {
		for (const q of [
			"add a charge of $5 at Cafe on Feb 30",
			"add a charge of $5 at Cafe on 13/40",
			"save for a $400 laptop by June 31, 2027",
			"save for a $400 laptop by June 99",
		]) {
			expect(read(q), q).toBe(BOB_ACT_DATE_WORDS);
		}
	});

	it("the words for a bad day show real examples", () => {
		expect(BOB_ACT_DATE_WORDS).toBe(
			"I couldn't read that day. Write it like June 30, 6/30 or 2027-06-30, and make it a real day.",
		);
	});
});

describe("amounts and names at their limits", () => {
	it("one cent is an amount; zero, a minus, a fraction of a cent and two amounts are not", () => {
		expect(read("add a charge of $0.01 at Cafe")).toMatchObject({ kind: "charge", amountCents: 1 });
		for (const q of [
			"add a charge of $0 at Cafe",
			"add a charge of $-5 at Cafe",
			"add a charge of -$5 at Cafe",
			"add a charge of minus 5 dollars at Cafe",
			"add a charge of $1.234 at Cafe",
			"add a charge of $5 and $6 at Cafe",
			"add a charge at Cafe",
		]) {
			expect(read(q), q).toBe(BOB_ACT_AMOUNT_WORDS);
		}
	});

	it("a figure whose commas are not thousands is refused, never read as a bigger amount (review finding)", () => {
		// "$5,00" is how some people write five dollars: it must not become $500.00.
		for (const q of [
			"add a charge of $5,00 at Cafe",
			"add a charge of $1,00 at Cafe",
			"add a charge of $12,5 at Cafe",
			"add a charge of $1,2,3 at Cafe",
			"add a charge of $1,0000 at Cafe",
			"add a charge of $0,500 at Cafe",
			"add a charge of $1000,000 at Cafe",
			"add a charge of $1,23,456 at Cafe",
			"add a charge of 5,00 at Cafe",
			"add a charge of $1_000 at Cafe",
			"add a charge of _5 at Cafe",
			"add a charge of 5% at Cafe",
			"I want to buy a loom for 4,00",
			"put $5,00 toward the greenhouse plan",
			"change my greenhouse plan to $3,50 each week",
		]) {
			expect(read(q), q).toBe(BOB_ACT_AMOUNT_WORDS);
		}
		// Real thousands, a trailing comma and cents still read.
		expect(read("add a charge of $1,234.56 at Cafe")).toMatchObject({ amountCents: 123_456 });
		expect(read("add a charge of $12,345 at Cafe")).toMatchObject({ amountCents: 1_234_500 });
		expect(read("add a charge of $5, at Cafe")).toMatchObject({ amountCents: 500 });
	});

	it("the biggest amount is $1,000,000.00; a cent more is refused", () => {
		expect(BOB_ACT_MAX_CENTS).toBe(100_000_000);
		expect(read("add a charge of $1,000,000.00 at Cafe")).toMatchObject({ amountCents: 100_000_000 });
		expect(read("add a charge of $1,000,000.01 at Cafe")).toBe(BOB_ACT_AMOUNT_WORDS);
	});

	it("a store name may be 60 characters, not 61", () => {
		expect(BOB_ACT_NAME_MAX).toBe(60);
		const ok = read(`add a charge of $5 at ${"A".repeat(60)}`);
		expect(ok).toMatchObject({ kind: "charge", store: "A".repeat(60) });
		const long = read(`add a charge of $5 at ${"A".repeat(61)}`);
		expect(typeof long === "object" && long.kind === "charge" ? long.store : undefined).toBeUndefined();
	});

	it("a change reads its amount and its period, and refuses a second amount or leftover words", () => {
		expect(read("change my greenhouse plan to $350 a week")).toMatchObject({
			kind: "plan-set",
			set: { field: "amount", cents: 35_000, period: "week" },
		});
		expect(read("change my greenhouse plan to $350 each paycheck")).toMatchObject({
			set: { field: "amount", cents: 35_000, period: "paycheck" },
		});
		expect(read("change my greenhouse plan to $350")).toMatchObject({
			set: { field: "amount", cents: 35_000, period: undefined },
		});
		for (const q of [
			"change my greenhouse plan to $350 and $20",
			"change my greenhouse plan to $350 sometime soon",
			"change my greenhouse plan to $0",
		]) {
			expect(read(q), q).toBe(BOB_ACT_AMOUNT_WORDS);
		}
	});
});

describe("a model's pick, argument by argument", () => {
	const q = "put $50 toward the greenhouse plan on 2026-12-02";
	const pick = (tool: string, args: Record<string, unknown>): string => JSON.stringify({ tool, args });
	const deposit = (args: Record<string, unknown>, question = q) =>
		parseActPick(pick("propose_plan_deposit", args), question, TODAY);

	it("takes a number as well as a string for an amount, and a trailing full stop after the object", () => {
		expect(deposit({ plan: "greenhouse", amount: 50 })).toMatchObject({ cents: 5000 });
		expect(
			parseActPick(`${pick("propose_plan_deposit", { plan: "greenhouse", amount: "50" })}.`, q, TODAY),
		).toMatchObject({ cents: 5000 });
	});

	it("an amount of zero or one cent is read by the same rules (zero never, one cent when the question says it)", () => {
		expect(deposit({ plan: "greenhouse", amount: "0" }, "put $0 toward the greenhouse plan")).toBeUndefined();
		expect(
			deposit({ plan: "greenhouse", amount: "0.01" }, "put $0.01 toward the greenhouse plan"),
		).toMatchObject({ cents: 1 });
	});

	it("a figure written with a minus is never read as a plain amount (the sign can't be lost on the way)", () => {
		for (const text of [
			"put -$50 toward the greenhouse plan",
			"put $-50 toward the greenhouse plan",
			"put minus 50 toward the greenhouse plan",
		]) {
			expect(deposit({ plan: "greenhouse", amount: "50" }, text), text).toBeUndefined();
		}
		// A day with dashes in it is not a minus.
		expect(deposit({ plan: "greenhouse", amount: "50" })).toMatchObject({ cents: 5000 });
	});

	it("a model can't pick a figure the question wrote loosely, a day's number, or a figure when dollar figures are there (review finding)", () => {
		// "$5,00" in the question: the model's "500" (or "5") is never accepted.
		for (const amount of ["500", "5", "5.00", "500.00"]) {
			expect(
				deposit({ plan: "greenhouse", amount }, "put $5,00 toward the greenhouse plan"),
				amount,
			).toBeUndefined();
		}
		// The day's own number is not an amount: with no dollar sign, "30" in "June 30" is a day.
		expect(
			deposit({ plan: "greenhouse", amount: "30" }, "I put fifty toward the greenhouse plan on June 30"),
		).toBeUndefined();
		// With a dollar figure in the question, a plain number beside it is not what the person meant.
		expect(
			deposit({ plan: "greenhouse", amount: "3" }, "I put $50 toward the greenhouse plan, 3 times"),
		).toBeUndefined();
		expect(
			deposit({ plan: "greenhouse", amount: "50" }, "I put $50 toward the greenhouse plan, 3 times"),
		).toMatchObject({ cents: 5000 });
	});

	it("a charge needs both its amount and its store, and a date or envelope it names must be in the question", () => {
		const text = "log $12.50 at corner market groceries";
		const c = (args: Record<string, unknown>) => parseActPick(pick("propose_charge", args), text, TODAY);
		expect(c({ amount: "12.50", store: "corner market" })).toMatchObject({ kind: "charge" });
		expect(c({ amount: "12.50" })).toBeUndefined();
		expect(c({ store: "corner market" })).toBeUndefined();
		expect(c({ amount: "12.50", store: "corner market", envelope: "the vault" })).toBeUndefined();
		expect(c({ amount: "12.50", store: "corner market", date: "2026-12-01" })).toBeUndefined();
	});

	it("plan options keep their date, and a period must be one of two and said in the question", () => {
		const text = "get a laptop for $400 by 2027-06-30";
		const o = (args: Record<string, unknown>, question = text) =>
			parseActPick(pick("propose_plan_options", args), question, TODAY);
		expect(o({ amount: "400", item: "laptop", date: "2027-06-30" })).toEqual({
			kind: "plan-options",
			costCents: 40_000,
			item: "laptop",
			day: "2027-06-30",
			period: "paycheck",
			private: false,
		});
		expect(o({ amount: "400", item: "laptop", date: "2027-07-01" })).toBeUndefined();
		expect(o({ amount: "400", item: "laptop", period: "daily" }, `${text} daily`)).toBeUndefined();
		expect(o({ amount: "400", item: "laptop", period: "paycheck" }, `${text} each paycheck`)).toMatchObject({
			period: "paycheck",
		});
		expect(o({ item: "laptop" })).toBeUndefined();
		expect(o({ amount: "400" })).toBeUndefined();
	});

	it("a change names its plan and exactly one thing to change, and the question must say that thing", () => {
		const text = "change the greenhouse plan to $350";
		const s = (args: Record<string, unknown>, question = text) =>
			parseActPick(pick("propose_plan_set", args), question, TODAY);
		expect(s({ plan: "greenhouse", amount: "350" })).toMatchObject({
			set: { field: "amount", cents: 35_000 },
		});
		expect(s({ amount: "350" })).toBeUndefined();
		expect(s({ plan: "greenhouse" })).toBeUndefined();
		expect(s({ plan: "greenhouse", amount: "350", cost: "350" })).toBeUndefined();
		expect(s({ plan: "greenhouse", amount: "999" })).toBeUndefined();
		expect(s({ plan: "greenhouse", cost: "999" })).toBeUndefined();
		expect(s({ plan: "greenhouse", cost: "350" })).toMatchObject({ set: { field: "cost", cents: 35_000 } });
		expect(s({ plan: "greenhouse", date: "2027-07-04" })).toBeUndefined();
		expect(
			s({ plan: "greenhouse", date: "2027-07-04" }, "move the greenhouse plan to 2027-07-04"),
		).toMatchObject({
			set: { field: "date", day: "2027-07-04" },
		});
		expect(s({ plan: "the vault", amount: "350" })).toBeUndefined();
	});

	it("a close names a plan the question names", () => {
		const c = (plan: string) =>
			parseActPick(pick("propose_plan_close", { plan }), "pause the telescope plan", TODAY);
		expect(c("telescope")).toMatchObject({ kind: "plan-close", plan: "telescope", planWord: true });
		expect(c("greenhouse")).toBeUndefined();
	});
});
