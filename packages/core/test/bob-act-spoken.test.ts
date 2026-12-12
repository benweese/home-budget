import { describe, expect, it } from "vitest";
import {
	bobActSpoken,
	isPlainSpendQuestion,
	parseBobAct,
	parseActPick,
	parseIsoDate,
	type BobAct,
} from "../src/index.ts";

const TODAY = parseIsoDate("2026-12-10");
const act = (q: string): BobAct | string | undefined => {
	const r = parseBobAct(q, TODAY);
	return r === undefined ? undefined : r.ok ? r.act : r.words;
};
const options = (q: string) => {
	const a = act(q);
	return typeof a === "object" && a.kind === "plan-options" ? a : undefined;
};

describe("amounts said in words", () => {
	it.each([
		["I want to buy a laptop for four hundred dollars", "I want to buy a laptop for $400"],
		["four hundred", "$400"],
		["four hundred and fifty bucks", "$450"],
		["twelve hundred", "$1200"],
		["fifteen hundred dollars", "$1500"],
		["a thousand", "$1000"],
		["a grand", "$1000"],
		["two grand", "$2000"],
		["one thousand two hundred dollars", "$1200"],
		["twenty-five dollars", "$25"],
		["twenty five bucks", "$25"],
		["a hundred bucks", "$100"],
		["three thousand five hundred and sixty", "$3560"],
		["a hundred of them", "$100 of them"],
		["two thousand and five hundred dollars", "$2500"],
		["I want four hundred and a laptop", "I want $400 and a laptop"],
	])("%s", (said, written) => {
		expect(bobActSpoken(said)).toBe(written);
	});

	it.each([
		"two laptops",
		"Five Guys",
		"hundred",
		"twenty thirty",
		"five six dollars",
		"fifteen five hundred",
		"and",
		"a laptop",
		"one",
		"I want a laptop for $400 in two weeks",
		"the thousand island",
		"one hundred fifty hundred dollars",
		"twelve hundred thousand dollars",
		"twenty ten hundred dollars",
		"twenty thirty hundred dollars",
		"five and six hundred dollars",
		"three, hundred dollars",
	])("leaves %s alone", (text) => {
		expect(bobActSpoken(text)).toBe(text);
	});

	it("reads each as the one amount of a request", () => {
		expect(options("I want to buy a laptop for four hundred dollars by June 30")).toMatchObject({
			costCents: 40_000,
			item: "laptop",
			day: "2027-06-30",
		});
		expect(options("Can I save for a washer, six hundred and fifty dollars?")).toMatchObject({
			costCents: 65_000,
			item: "washer",
		});
	});

	it("reads digits as before, and two amounts are refused", () => {
		expect(options("I want to buy a laptop for $400 in two weeks")?.costCents).toBe(40_000);
		expect(typeof act("I want to buy a laptop for $400 or five hundred dollars")).toBe("string");
		expect(typeof act("I want to buy a laptop for four hundred or five hundred dollars")).toBe("string");
	});
});

describe("end of a month", () => {
	it.each([
		["end of June", "2027-06-30"],
		["the end of the month", "2026-12-31"],
		["by end of next month", "2027-01-31"],
		["end of the year", "2026-12-31"],
		["end of December", "2026-12-31"],
		["end of February", "2027-02-28"],
		["end of Nov", "2027-11-30"],
	])("%s", (words, day) => {
		expect(options(`I want to buy a laptop for $400 by ${words}`)?.day).toBe(day);
	});

	it("is today when today is that last day", () => {
		const r = parseBobAct("I want to buy a laptop for $400 by end of December", parseIsoDate("2026-12-31"));
		expect(r?.ok && r.act.kind === "plan-options" ? r.act.day : undefined).toBe("2026-12-31");
	});

	it("is a leap year's own last day", () => {
		const r = parseBobAct("I want to buy a laptop for $400 by end of February", parseIsoDate("2027-12-10"));
		expect(r?.ok && r.act.kind === "plan-options" ? r.act.day : undefined).toBe("2028-02-29");
	});

	it("is refused beside another day", () => {
		expect(typeof act("I want to buy a laptop for $400 by end of June or June 15")).toBe("string");
	});
});

describe("a savings request, in the ways people ask", () => {
	it.each([
		"I want to buy a laptop for $400",
		"I want to put away $400 for a laptop",
		"We want to set aside $400 for a laptop",
		"I'd like to put aside $400 for a laptop",
		"I'm trying to save $400 for a laptop",
		"We're hoping to save up $400 for a laptop",
		"I need to start saving $400 for a laptop",
		"Help me save $400 for a laptop",
		"Let's set aside $400 for a laptop",
		"Can I save for a laptop, $400?",
		"Could we save up $400 for a laptop?",
		"Should I start saving for a laptop at $400?",
		"How can I save for a laptop, $400?",
		"How do we go about saving $400 for a laptop?",
		"How long to save $400 for a laptop?",
		"How long would it take to save $400 for a laptop?",
		"How long will it take us to save up $400 for a laptop?",
		"How many paychecks to save $400 for a laptop?",
		"How much should I save each paycheck for a laptop, $400?",
		"How much do we need to set aside for a laptop at $400?",
	])("%s", (question) => {
		expect(options(question), question).toMatchObject({ costCents: 40_000, item: "laptop" });
		// The spend check and this request never read the same words.
		expect(isPlainSpendQuestion(question)).toBe(false);
	});

	it("keeps the period, day and private word", () => {
		expect(options("How much should I save each week for a surprise gift, $200 by Dec 25?")).toMatchObject({
			period: "week",
			private: true,
			day: "2026-12-25",
		});
	});

	it("says what is missing for a wish with no cost", () => {
		expect(act("I want to put away money for a laptop")).toMatch(/How much does it cost/);
	});

	it.each([
		"Can I save?",
		"How can I save money?",
		"How can I save for a laptop?",
		"Can I save for retirement?",
		"How long to save?",
		"Should I put away $400 for a laptop?",
		"Can I put away $400 for a laptop?",
		"What should I save for a laptop, $400?",
		"I want to set aside $50 for the trip plan",
		"Set aside $50 for the trip plan",
		"I saved $50 toward the trip",
	])("does not start a plan from %s", (question) => {
		expect(options(question), question).toBeUndefined();
	});
});

describe("the model's pick, checked against the question's own words", () => {
	const pick = (args: object, question: string) =>
		parseActPick(JSON.stringify({ tool: "propose_plan_options", args }), question, TODAY);

	it("takes a figure and a day the code reads out of the words", () => {
		const q = "somewhere around four hundred dollars would do it, i'm hoping for a laptop by the end of june";
		expect(pick({ amount: "400", item: "laptop", date: "2027-06-30" }, q)).toMatchObject({
			kind: "plan-options",
			costCents: 40_000,
			day: "2027-06-30",
		});
		expect(pick({ amount: "four hundred", item: "laptop" }, q)).toMatchObject({ costCents: 40_000 });
	});

	it("drops a figure or day the words do not hold", () => {
		const q = "somewhere around four hundred dollars would do it, i'm hoping for a laptop by the end of june";
		expect(pick({ amount: "500", item: "laptop" }, q)).toBeUndefined();
		expect(pick({ amount: "400", item: "laptop", date: "2027-06-29" }, q)).toBeUndefined();
		expect(pick({ amount: "400", item: "laptop", date: "2027-07-31" }, q)).toBeUndefined();
		expect(pick({ amount: "4000", item: "laptop" }, q)).toBeUndefined();
		expect(pick({ amount: "four thousand", item: "laptop" }, q)).toBeUndefined();
	});

	it("takes any one of the figures the question holds (the card shows it back before Confirm)", () => {
		const q = "i want a laptop, four hundred dollars, maybe five hundred";
		expect(pick({ amount: "400", item: "laptop" }, q)).toMatchObject({ costCents: 40_000 });
		expect(pick({ amount: "600", item: "laptop" }, q)).toBeUndefined();
	});

	it("never puts a figure, a number word or out-of-order words in an item name", () => {
		const q = "a laptop for $250, or maybe 400, it is for school";
		expect(pick({ amount: "250", item: "laptop for 250" }, q)).toBeUndefined();
		expect(pick({ amount: "250", item: "laptop 400" }, q)).toBeUndefined();
		expect(
			pick({ amount: "250", item: "laptop four hundred" }, "a laptop, four hundred or $250"),
		).toBeUndefined();
		expect(pick({ amount: "250", item: "laptop for for to" }, q)).toBeUndefined();
		expect(pick({ amount: "250", item: "school laptop" }, q)).toBeUndefined();
		expect(pick({ amount: "250", item: "laptop for school" }, q)).toMatchObject({
			item: "laptop for school",
		});
	});

	it("takes an item name made only of the question's words", () => {
		const q = "a laptop would be nice, it is for school, about $400";
		expect(pick({ amount: "400", item: "laptop for school" }, q)).toMatchObject({
			item: "laptop for school",
		});
		expect(pick({ amount: "400", item: "gaming laptop" }, q)).toBeUndefined();
		expect(pick({ amount: "400", item: "school" }, q)).toMatchObject({ item: "school" });
		// Only small words is no name.
		expect(pick({ amount: "400", item: "for a" }, q)).toBeUndefined();
	});
});

describe("near misses and hostile words", () => {
	it.each([
		"I want to save $400 a month",
		"I want to save 10 percent",
		"I want to save $20 on groceries",
		"I want to put away $50 toward the trip",
		"Can we save $50 for the trip plan?",
		"How much should I save each paycheck to reach $400?",
		"Should I save $400 or invest it?",
		"I want to set aside $50 for the trip plan",
		"How can I save $400?",
	])("does not start a new plan from %s", (question) => {
		expect(options(question), question).toBeUndefined();
	});

	it.each([
		[
			"I want to buy a laptop for four hundred ninety nine dollars and ninety nine cents",
			"four hundred ninety nine dollars and ninety nine cents",
		],
		["Add a charge of twelve dollars fifty at the Pizza Place", "twelve dollars fifty"],
		["Add a charge of five hundred at Ten Thousand Villages", "Ten Thousand Villages"],
		["I want to buy a grand piano for $4000", "grand piano"],
		["Add a charge of $5 at Five Guys", "Five Guys"],
	])("leaves the cents and the names in %s alone", (question) => {
		const text = bobActSpoken(question);
		expect(text.includes("$12") && text.includes("fifty"), text).toBe(false);
		expect(text).not.toMatch(/\$10000|\$1000 piano|\$499 and/);
	});

	it("reads the same sentence once the cents are in digits", () => {
		expect(options("I want to buy a laptop for $499.99")).toMatchObject({
			costCents: 49_999,
			item: "laptop",
		});
	});

	it("takes a grand or a thousand when a money word or a small word follows", () => {
		expect(bobActSpoken("a grand for a laptop")).toBe("$1000 for a laptop");
		expect(bobActSpoken("two thousand dollars Toward")).toBe("$2000 Toward");
	});

	it("reads end of the month, this month and the year, and cuts them from the item", () => {
		expect(options("I want to buy a laptop for $400 by end of the year")).toMatchObject({
			day: "2026-12-31",
			item: "laptop",
		});
		expect(options("I want to buy a laptop for $400 by the end of this month")).toMatchObject({
			day: "2026-12-31",
			item: "laptop",
		});
		expect(options("I want to buy a laptop for 400 dollars by the end of the month")).toMatchObject({
			day: "2026-12-31",
			item: "laptop",
		});
	});

	it("reads a very long run of number words quickly and never throws", () => {
		const long = `${"four hundred ".repeat(20_000)}dollars`;
		const started = Date.now();
		expect(typeof bobActSpoken(long)).toBe("string");
		expect(typeof bobActSpoken("and ".repeat(50_000))).toBe("string");
		expect(typeof bobActSpoken(`${"a ".repeat(50_000)}hundred`)).toBe("string");
		expect(Date.now() - started).toBeLessThan(3_000);
		expect(act(`I want to buy ${"x".repeat(5_000)} for four hundred dollars`)).toBeDefined();
	});
});
