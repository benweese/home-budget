import { describe, expect, it } from "vitest";
import { BOB_TEXT_MAX, allowedTokens, figuresOf, validateAnswer, type BobFacts } from "../src/index.ts";

const facts = (...items: { text: string; cents?: number }[]): BobFacts => ({
	tool: "balances",
	facts: items.map((item, i) => ({ label: `Fact ${"abcdefgh".charAt(i)}`, ...item })),
});

const checking = facts(
	{ text: "Checking today is $5,447.50.", cents: 544_750 },
	{ text: "Groceries has −$20.00 left this week, of $225.00.", cents: -2_000 },
	{ text: "Next payday is Fri, Dec 4, $3,100.00 in (2 paychecks).", cents: 310_000 },
);

describe("figuresOf", () => {
	it("reads money in every way a figure is written, with its sign", () => {
		expect(figuresOf("$12.50, −$3.00, -$4, $1,000, $7.5, $-2.00").money).toEqual([
			1250, -300, -400, 100_000, 750, -200,
		]);
	});

	it("keeps what is not money apart, as plain numbers", () => {
		expect(figuresOf("Dec 4, 2026, 3 bills, 12.5 percent, 1,234 steps, 007").numbers).toEqual([
			"4",
			"2026",
			"3",
			"12.5",
			"1234",
			"7",
		]);
	});

	it("flags a figure that is not exact cents or carries a suffix", () => {
		expect(figuresOf("$12.505").bad).toEqual(["$12.505"]);
		expect(figuresOf("about $2k or $3 million, $5M, $1.5 grand").bad).toEqual([
			"$2k",
			"$3 million",
			"$5M",
			"$1.5 grand",
		]);
	});

	it("flags a money amount spelled out in words", () => {
		expect(figuresOf("Around two hundred dollars is left.").bad).toEqual(["two hundred dollars"]);
		expect(figuresOf("It costs forty-five bucks and fifty cents").bad).toEqual([
			"forty-five bucks",
			"fifty cents",
		]);
		expect(figuresOf("One of the envelopes is fine, no one minds.").bad).toEqual([]);
	});
});

describe("allowedTokens", () => {
	it("takes every figure the facts write and every cents they carry", () => {
		const allowed = allowedTokens(checking);
		expect([...allowed.money].toSorted((a, b) => a - b)).toEqual([-2_000, 22_500, 310_000, 544_750]);
		for (const n of ["4", "2", "5447.50", "5,447.50", "20.00", "225", "225.00", "3100"]) {
			expect(allowed.numbers.has(n.replaceAll(",", "")) || allowed.numbers.has(n)).toBe(true);
		}
	});

	it("takes the labels' numbers too, and a figure that only the cents carry", () => {
		const allowed = allowedTokens({
			tool: "funds",
			facts: [{ label: "Halloween 2026", text: "It is done.", cents: 1_234 }],
		});
		expect(allowed.numbers.has("2026")).toBe(true);
		expect(allowed.money.has(1_234)).toBe(true);
	});
});

describe("validateAnswer", () => {
	const ok = (text: string, f: BobFacts = checking): void => {
		expect(validateAnswer(text, f)).toEqual({ ok: true });
	};
	const bad = (text: string, reason: string, offending: string, f: BobFacts = checking): void => {
		expect(validateAnswer(text, f)).toEqual({ ok: false, reason, offending });
	};

	it("accepts the facts' own figures, however they are written", () => {
		ok("You have $5,447.50 in checking today and your next payday is Dec 4.");
		ok("Checking is $5447.50 today.");
		ok("Groceries is −$20.00 left, so it is over.");
		ok("Groceries is -$20.00 left, so it is over.");
		ok("Your Groceries amount is $225 a week, and you get $3,100.00 on payday, 2 checks.");
		ok("That is 225 dollars for Groceries.");
		ok("Payday brings $3,100.0 or so, in 2 checks.");
	});

	it("rejects a figure the facts never said", () => {
		bad("You have $5,500.00 in checking.", "invented-money", "$5,500.00");
		bad("Payday brings $3,100.01.", "invented-money", "$3,100.01");
	});

	it("rejects a rounded figure", () => {
		bad("You have about $5,447 in checking.", "invented-money", "$5,447");
		bad("You have about $5,450 in checking.", "invented-money", "$5,450");
		bad("Payday is $3.1k.", "bad-figure", "$3.1k");
	});

	it("keeps the sign: money out stays out, money in stays in", () => {
		bad("Groceries has $20.00 left.", "invented-money", "$20.00");
		bad("You have −$5,447.50 in checking.", "invented-money", "−$5,447.50");
		bad("Groceries has −$225.00 left.", "invented-money", "−$225.00");
	});

	it("rejects a standalone number the facts never said", () => {
		bad("You have 3 paychecks coming.", "invented-number", "3");
		bad("Payday is on Dec 5.", "invented-number", "5");
		bad("In 2027 things change.", "invented-number", "2027");
		bad("1. Checking is fine.", "invented-number", "1");
	});

	it("accepts a number the facts hold, even inside a name", () => {
		const named = facts({ text: "Halloween 2026 has $40.00 left.", cents: 4_000 });
		ok("Halloween 2026 has $40.00 left.", named);
		bad("Halloween 2025 has $40.00 left.", "invented-number", "2025", named);
		bad("Room 101 has $40.00 left.", "invented-number", "101", named);
	});

	it("rejects a number in the question that the facts do not hold", () => {
		bad("Yes, $50.00 is fine.", "invented-money", "$50.00");
	});

	it("rejects an amount spelled out in words", () => {
		bad("You have about five hundred dollars.", "bad-figure", "five hundred dollars");
	});

	it("rejects text that is empty, too long or carries markup, links or mentions", () => {
		bad("   ", "empty", "");
		bad("a".repeat(BOB_TEXT_MAX + 1), "too-long", "");
		bad("Hello @everyone", "markup", "@");
		bad("See <b>this</b>", "markup", "<");
		bad("Look at https://example.com now", "markup", "http");
		bad("Look at www.example.com now", "markup", "www.");
		bad("```Checking is fine```", "markup", "`");
		bad("Checking > savings", "markup", ">");
		bad("[here](x)", "markup", "](");
		bad("Visit ftp://x now", "markup", "://");
	});

	it("never lets Bob approve a purchase", () => {
		bad("Go ahead and buy it.", "approval", "go ahead");
		bad("I approve this purchase.", "approval", "approve");
		bad("You are approved.", "approval", "approved");
		bad("That's the green light.", "approval", "green light");
		bad("You're good to go.", "approval", "good to go");
		bad("Sure, you can buy it.", "approval", "you can buy");
		bad("Sure, you may buy it.", "approval", "you may buy");
		bad("You are clear to buy.", "approval", "clear to buy");
		bad("You have my blessing.", "approval", "you have my blessing");
	});

	it("takes a text of exactly one message, and no more", () => {
		const long = (n: number): string => "a".repeat(n);
		ok(long(BOB_TEXT_MAX));
		bad(long(BOB_TEXT_MAX + 1), "too-long", "");
	});

	it("allows a plain no-number answer", () => {
		ok("You are doing fine and payday is close.");
	});
});
