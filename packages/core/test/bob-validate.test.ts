import { describe, expect, it } from "vitest";
import {
	BOB_TEXT_MAX,
	bobAddressIn,
	bobAllowedTokens,
	bobFigures,
	validateAnswer,
	type BobFacts,
} from "../src/index.ts";

const facts = (...items: { text: string; cents?: number }[]): BobFacts => ({
	tool: "balances",
	facts: items.map((item, i) => ({ label: `Fact ${"abcdefgh".charAt(i)}`, ...item })),
});

const checking = facts(
	{ text: "Checking today is $5,447.50.", cents: 544_750 },
	{ text: "Groceries has −$20.00 left this week, of $225.00.", cents: -2_000 },
	{ text: "Next payday is Fri, Dec 4, $3,100.00 in (2 paychecks).", cents: 310_000 },
);

describe("bobFigures", () => {
	it("reads money in every way a figure is written, with its sign", () => {
		expect(bobFigures("$12.50, −$3.00, -$4, $1,000, $7.5, $-2.00").money).toEqual([
			1250, -300, -400, 100_000, 750, -200,
		]);
	});

	it("keeps what is not money apart, as plain numbers", () => {
		expect(bobFigures("Dec 4, 2026, 3 bills, 12.5 steps, 1,234 steps, 007").numbers).toEqual([
			"4",
			"2026",
			"3",
			"12.5",
			"1234",
			"7",
		]);
	});

	it("keeps a count with a unit apart: days, weeks, months, years and percent", () => {
		const figures = bobFigures(
			"In 12 days, 2 weeks, 1 month, 3 Years, 5.5%, 80 percent, 7 per cent and 9 pct.",
		);
		expect(figures.units.map((u) => u.key)).toEqual([
			"12 day",
			"2 week",
			"1 month",
			"3 year",
			"5.5 percent",
			"80 percent",
			"7 percent",
			"9 percent",
		]);
		expect(figures.units.map((u) => u.written).slice(0, 2)).toEqual(["12 days", "2 weeks"]);
		expect(figures.numbers).toEqual([]);
	});

	it("reads a number beside a money word as money, with the sign written before it", () => {
		const figures = bobFigures("40 dollars, minus 5.50 bucks, \u22123 USD, USD 7, usd -8 and 1,000 dollars");
		expect(figures.money).toEqual([4_000, -550, -300, 100_000, 700, -800]);
		expect(figures.written).toEqual([
			"40 dollars",
			"minus 5.50 bucks",
			"\u22123 USD",
			"1,000 dollars",
			"USD 7",
			"usd -8",
		]);
		expect(figures.numbers).toEqual([]);
		// a hyphen inside a range is not a minus
		expect(bobFigures("12-40 dollars").money).toEqual([4_000]);
		expect(bobFigures("12-40 dollars").numbers).toEqual(["12"]);
	});

	it("flags an amount too big to be exact cents", () => {
		expect(bobFigures("$90071992547409920000").bad).toEqual(["$90071992547409920000"]);
		expect(bobFigures("90071992547409920000 dollars").bad).toEqual(["90071992547409920000 dollars"]);
		expect(bobFigures("$90071992547409920000").money).toEqual([]);
	});

	it("flags an amount that can't be checked beside a money word or a foreign sign", () => {
		expect(bobFigures("40.505 dollars").bad).toEqual(["40.505 dollars"]);
		expect(bobFigures("\u20ac225, 50 cents and \u00a31,000.50").bad).toEqual([
			"\u20ac225",
			"50 cents",
			"\u00a31,000.50",
		]);
		expect(bobFigures("USD 225k").bad).toEqual(["225k"]);
		// a foreign amount or a count of cents is flagged, never also read as a plain number
		expect(bobFigures("\u20b9225 and \u20ac3 and 50 cents").numbers).toEqual([]);
		expect(bobFigures("\u20b9225").bad).toEqual(["\u20b9225"]);
		expect(bobFigures("\u00a5225").bad).toEqual(["\u00a5225"]);
	});

	it("reads a fullwidth dollar sign as a dollar sign", () => {
		expect(bobFigures("\uff04225.00").money).toEqual([22_500]);
	});

	it("takes a digit ordinal as a date only after a month", () => {
		expect(bobFigures("Dec 9th, Mar. 1st and December 22nd").numbers).toEqual(["9", "1", "22"]);
		expect(bobFigures("the 9th payday").bad).toEqual(["9th"]);
	});

	it("flags a figure that is not exact cents or carries a suffix", () => {
		expect(bobFigures("$12.505").bad).toEqual(["$12.505"]);
		expect(bobFigures("about $2k or $3 million, $5M, $1.5 grand").bad).toEqual([
			"$2k",
			"$3 million",
			"$5M",
			"$1.5 grand",
		]);
	});

	it("reads minus signs of every kind, and the words minus and negative, as money out", () => {
		expect(bobFigures("minus $5, Negative $6, $-7, \u2014$8, \uff0d$9, \u2013$10").money).toEqual([
			-500, -600, -700, -800, -900, -1_000,
		]);
		expect(bobFigures("$5 - $6 and the minus of it").money).toEqual([500, 600]);
	});

	it("flags a money amount spelled out in words", () => {
		expect(bobFigures("Around two hundred dollars is left.").bad).toEqual(["two hundred dollars"]);
		expect(bobFigures("It costs forty-five bucks and fifty cents").bad).toEqual([
			"forty-five bucks",
			"fifty cents",
		]);
		expect(bobFigures("One of the envelopes is fine, no one minds.").bad).toEqual([]);
	});
});

describe("bobAllowedTokens", () => {
	it("takes every figure the facts write and every cents they carry", () => {
		const allowed = bobAllowedTokens(checking);
		expect([...allowed.money].toSorted((a, b) => a - b)).toEqual([-2_000, 22_500, 310_000, 544_750]);
		expect([...allowed.numbers].toSorted()).toEqual(["2", "4"]);
		expect([...allowed.units]).toEqual([]);
	});

	it("never takes an amount as a plain number: money is checked as money, with its sign", () => {
		const allowed = bobAllowedTokens(checking);
		for (const n of ["5447.50", "20.00", "20", "225", "225.00", "3100"])
			expect(allowed.numbers.has(n)).toBe(false);
	});

	it("takes a count with its unit from the facts", () => {
		const allowed = bobAllowedTokens(
			facts({ text: "Below zero 15 days from today on, and 80% of the week is gone.", cents: 100 }),
		);
		expect([...allowed.units].toSorted()).toEqual(["15 day", "80 percent"]);
		expect(allowed.numbers.has("15")).toBe(false);
	});

	it("takes the labels' numbers too, and a figure that only the cents carry", () => {
		const allowed = bobAllowedTokens({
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
		bad("Sure, you can buy it.", "approval", "can buy");
		bad("Sure, you may buy it.", "approval", "may buy");
		bad("You are clear to buy.", "approval", "clear to buy");
		bad("You have my blessing.", "approval", "you have my blessing");
	});

	it("rejects numerals that are not plain digits, which the figure check would not see", () => {
		bad("You have $\uff15\uff10\uff10.", "bad-figure", "\uff15");
		bad("You have \u0665\u0660\u0660 left.", "bad-figure", "\u0665");
		bad("You have \u00bd of it.", "bad-figure", "\u00bd");
		bad("It is up 5\u00b2 percent.", "bad-figure", "\u00b2");
		bad("It is \u216b of it.", "bad-figure", "\u216b");
		bad("You have 1e3 dollars.", "bad-figure", "1e3");
	});

	it("rejects hidden characters and entities that could hide a figure or a link", () => {
		bad("You have 5\u200b00 left.", "hidden-character", "\u200b");
		bad("You have \u202eleft.", "hidden-character", "\u202e");
		bad("You have \u0007left.", "hidden-character", "\u0007");
		bad("You have &#36;500 left.", "markup", "&#36;");
		bad("You have &amp; left.", "markup", "&amp;");
		ok("First line\nsecond line\tcolumn.");
		ok("Barnes & Noble is fine.");
	});

	it("rejects a number written in words unless the facts use that word", () => {
		bad("You have about five hundred left.", "invented-number", "five");
		bad("There are two envelopes.", "invented-number", "two");
		bad("Twenty-five is next.", "invented-number", "twenty");
		bad("A dozen bills are due.", "invented-number", "dozen");
		const named = facts({ text: "Two Rivers has $40.00 left.", cents: 4_000 });
		ok("Two Rivers has $40.00 left.", named);
		bad("Three Rivers has $40.00 left.", "invented-number", "three", named);
		ok("One of the envelopes is fine, and no one minds.");
	});

	it("keeps the sign when it is written in words", () => {
		const out = facts({ text: "Groceries has \u2212$20.00 left.", cents: -2_000 });
		ok("Groceries has negative $20.00 left.", out);
		ok("Groceries has minus $20.00 left.", out);
		ok("Groceries has \uff0d$20.00 left.", out);
		const inn = facts({ text: "Groceries has $20.00 left.", cents: 2_000 });
		bad("Groceries has minus $20.00 left.", "invented-money", "minus $20.00", inn);
		bad("Groceries has negative $20.00 left.", "invented-money", "negative $20.00", inn);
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

describe("validateAnswer: figures with a unit, a spoken amount or a link", () => {
	const unitFacts = facts(
		{ text: "Groceries has \u2212$40.00 left, of $225.00.", cents: -4_000 },
		{ text: "The next bill is Wed, Dec 9 (in 12 days).", cents: 22_500 },
	);
	const bad = (text: string, reason: string, offending: string, f: BobFacts = unitFacts): void => {
		expect(validateAnswer(text, f)).toEqual({ ok: false, reason, offending });
	};
	const ok = (text: string, f: BobFacts = unitFacts): void => {
		expect(validateAnswer(text, f)).toEqual({ ok: true });
	};

	it("reads a number with a money word as money, with its sign", () => {
		bad("You have 40 dollars left.", "invented-money", "40 dollars");
		bad("Groceries is up 40.00 dollars.", "invented-money", "40.00 dollars");
		bad("That is 40 bucks.", "invented-money", "40 bucks");
		bad("USD 50 left.", "invented-money", "USD 50");
		bad("That is 50 USD.", "invented-money", "50 USD");
		bad("That is 40 USD.", "invented-money", "40 USD");
		bad("That is 50 dollars.", "invented-money", "50 dollars");
		ok("Groceries has negative 40 dollars left, of 225 dollars.");
		ok("Groceries has minus 40.00 dollars left.");
		ok("Groceries has 225 dollars a week, so USD 225, or 225 USD.");
		ok("Groceries has \u221240 dollars left.");
	});

	it("reads a fullwidth dollar sign as a dollar sign", () => {
		bad("You have \uff04225.00 left.", "invented-money", "$225.00", facts({ text: "x $1.00", cents: 100 }));
		ok("Groceries has \uff04225.00 a week.");
		bad("Groceries has \uff0440.00 left.", "invented-money", "$40.00");
	});

	it("does not take a percent, or a currency the app never writes, as a made-up number it can check", () => {
		bad("Groceries is at 225 percent.", "invented-number", "225 percent");
		bad("Groceries is at 225%.", "invented-number", "225%");
		bad("Groceries is at 225 per cent.", "invented-number", "225 per cent");
		bad("That is \u20ac225.", "bad-figure", "\u20ac225");
		bad("That is \u00a3225.", "bad-figure", "\u00a3225");
		bad("That is 50 cents.", "bad-figure", "50 cents");
		const pct = facts({ text: "Groceries is at 80% of its amount.", cents: 100 });
		ok("Groceries is at 80 percent of its amount.", pct);
		bad("Groceries is at 90 percent.", "invented-number", "90 percent", pct);
	});

	it("takes a count of days, weeks or months only from a fact that states that count", () => {
		bad("The next bill is in 9 days.", "invented-number", "9 days");
		bad("The next bill is in 40 days.", "invented-number", "40 days");
		bad("Payday is in 2 weeks.", "invented-number", "2 weeks");
		bad("It is 12 weeks away.", "invented-number", "12 weeks");
		ok("The next bill is Wed, Dec 9, in 12 days.");
		const one = facts({ text: "The next bill is tomorrow (in 1 day).", cents: 100 });
		ok("It is due in 1 day.", one);
		bad("It is due in 1 week.", "invented-number", "1 week", one);
		const plain = facts({ text: "Your 12 envelopes are fine, due Wed, Dec 9.", cents: 100 });
		bad("It is due in 12 days.", "invented-number", "12 days", plain);
	});

	it("rejects spoken fractions, ordinals and loose amounts", () => {
		for (const word of [
			"a third",
			"half",
			"a quarter",
			"thirds",
			"the ninth",
			"twice",
			"thrice",
			"double",
			"hundreds",
			"thousands",
			"millions",
			"dozens",
			"a couple",
			"the fourth bill",
			"the twentieth",
		]) {
			expect(validateAnswer(`You have ${word} of it.`, unitFacts)).toMatchObject({
				ok: false,
				reason: "invented-number",
			});
		}
		bad("Hundreds of dollars are left.", "invented-number", "hundreds");
		ok("The first bill is Wed, Dec 9.");
		ok("Groceries has a second look.");
	});

	it("rejects a digit ordinal unless it follows a month", () => {
		bad("The bill is the 9th.", "bad-figure", "9th");
		bad("It is your 12th payday.", "bad-figure", "12th");
		ok("The bill is Dec 9th.");
		ok("The bill is on December 9th.");
		bad("The bill is Dec 10th.", "invented-number", "10");
	});

	it("takes a fact's own spoken words (a name) even when they sound like a fraction", () => {
		const named = facts({ text: "Half Price Books has $40.00 left.", cents: 4_000 });
		ok("Half Price Books has $40.00 left.", named);
	});

	it("refuses links in every shape, not only http and www", () => {
		bad("Join discord.gg/abc for more.", "markup", "discord.gg");
		bad("Visit evil.com/x now.", "markup", "evil.com");
		bad("Visit evil.com now.", "markup", "evil.com");
		bad("Visit sub.evil.co.uk now.", "markup", "sub.evil.co.uk");
		bad("Visit EVIL.COM now.", "markup", "evil.com");
		bad("See ｅｖｉｌ．ｃｏｍ now.", "markup", "evil.com");
		bad("Mail me at bob@evil.com.", "markup", "@");
		ok("Groceries has \u2212$40.00 left. Payday is Dec 9.");
		ok("Dec. 9 is the day, e.g. Wed.");
	});

	it("approves nothing, in any wording", () => {
		for (const text of [
			"You can afford it.",
			"You're fine to spend it.",
			"It's safe to spend.",
			"Go for it.",
			"Feel free to buy it.",
			"That gets the green-light.",
			"You have permission.",
			"That is authorised.",
			"That is authorized.",
			"It is cleared.",
			"No problem buying that.",
			"You can still spend $225.00 on it.",
			"We could buy that.",
			"It's ok to buy.",
			"You are good to spend.",
			"You should purchase it.",
			"You can get it.",
			"They can get it.",
			"You are free to spend it.",
			"It's ok to splurge.",
			"You could splurge a little.",
			"You are allowed to spend more.",
			"Feel free to ask me.",
			"They can afford it.",
			"You can still get it.",
		]) {
			expect(validateAnswer(text, unitFacts)).toMatchObject({ ok: false, reason: "approval" });
		}
	});

	it("rejects a modal verb about buying, in the tools that only explain", () => {
		bad("Groceries could probably afford a treat.", "approval", "could probably afford");
		bad("Checking might still buy a little.", "approval", "might still buy");
		bad("It ought to spend less.", "approval", "ought to spend");
		bad("You are able to afford more.", "approval", "able to afford");
		ok("Groceries cannot afford much and you can't spend more.");
	});
});

describe("long runs of one character stay fast", () => {
	const quick = (run: () => void): void => {
		const started = performance.now();
		run();
		expect(performance.now() - started).toBeLessThan(1_000);
	};

	it("figures", () => {
		quick(() => bobFigures(`${"0".repeat(2_000)}.`));
		quick(() => bobFigures(`€${"0".repeat(2_000)}x`));
		expect(bobFigures("That is €225 or 50 cents.").bad).toEqual(["€225", "50 cents"]);
	});

	it("addresses", () => {
		quick(() => bobAddressIn("-".repeat(30_000)));
		expect(bobAddressIn("see evil.com now")).toBe("evil.com");
		expect(bobAddressIn("a.a.a.a.a.a.a.a.a.a.a.a.a.evil.com")).toBe("a.a.a.a.a.a.a.a.a.a.a.a.a.evil.com");
		expect(bobAddressIn("Dec. 9, 5.50 and e.g. fine")).toBeUndefined();
		expect(bobAddressIn("a..com and .com")).toBeUndefined();
	});
});
