import { describe, expect, it } from "vitest";
import {
	BOB_CHIPS,
	type BobChip,
	BOB_SAVINGS_EXAMPLE,
	BOB_SAVINGS_WORDS,
	bobChipFor,
	bobChipKey,
	isPlainSpendQuestion,
	parseBobAct,
	parseIsoDate,
	bobChipTool,
	BOB_TEXT_MAX,
	BOB_TOOLS,
	bobQuestionAmounts,
	bobAddressIn,
	bobChipsFor,
	bobMentions,
	bobQuestionSaysDay,
	bobCleanText,
	bobName,
	factsAnswer,
	guessToolCall,
	bobMoney,
	bobRoleMayUse,
	bobSentence,
	bobToolSpec,
	type BobFacts,
} from "../src/index.ts";

describe("bobMoney and bobSentence", () => {
	it("writes figures by the one money rule: out has the minus, in has no sign", () => {
		expect(bobMoney(-2_000)).toBe("−$20.00");
		expect(bobMoney(2_000)).toBe("$20.00");
		expect(bobMoney(0)).toBe("$0.00");
		expect(bobMoney(-123_456)).toBe("−$1,234.56");
	});

	it("ends a sentence once and keeps it on one line", () => {
		expect(bobSentence("Hello")).toBe("Hello.");
		expect(bobSentence("Hello.")).toBe("Hello.");
		expect(bobSentence("Really?")).toBe("Really?");
		expect(bobSentence("  two\n lines  ")).toBe("two lines.");
	});
});

describe("factsAnswer", () => {
	const facts = (...texts: string[]): BobFacts => ({
		tool: "envelopes",
		facts: texts.map((text, i) => ({ label: `L${"abcdef".charAt(i)}`, text })),
	});

	it("is the facts' sentences, one to a line, in order", () => {
		expect(factsAnswer(facts("One", "Two.", "Three"))).toEqual({
			kind: "answer",
			text: "One.\nTwo.\nThree.",
		});
	});

	it("drops what could ping someone or open a link in a chat: a note or a name from the household is not trusted", () => {
		const answer = factsAnswer(facts("Paid @everyone <@123> for `rent` and <b>more</b>"));
		expect(answer.text).toBe("Paid everyone 123 for rent and bmore/b.");
		expect(answer.text).not.toMatch(/[@<>`]/);
	});

	it("leaves no link, markdown or hidden character in what a note or name brought in", () => {
		const evil = [
			"Paid [click](https://evil.example) now",
			"Paid *bold* and _it_ and ~~gone~~ and ||spoiler||",
			"Join discord.gg/abc today",
			"See evil.com/x or www.evil.example",
			"Order #general \\ end",
			"Hidden \u202eevil\u200b text\u0007 here",
			"Fullwidth \uff20everyone and ｅｖｉｌ．ｃｏｍ",
		];
		for (const text of evil) {
			const { text: shown } = factsAnswer(facts(text));
			expect(shown, text).not.toMatch(/[[\]*_~|#\\@<>`]/);
			expect(shown, text).not.toMatch(/[\p{Cc}\p{Cf}]/u);
			expect(shown, text).not.toContain("://");
			expect(bobAddressIn(shown.toLowerCase()), text).toBeUndefined();
		}
		expect(factsAnswer(facts("Paid [click](https://evil.example) now")).text).toBe(
			"Paid click(https evil example) now.",
		);
		expect(factsAnswer(facts("Join discord.gg/abc today")).text).toBe("Join discord gg/abc today.");
		expect(factsAnswer(facts("Paid *bold* and ~~gone~~")).text).toBe("Paid bold and gone.");
	});

	it("keeps what the app writes: money with its minus, parentheses, apostrophes and a full stop", () => {
		const line = "Gomez's train set (through Thu, Dec 31): \u2212$20.00 left, of $400.00. Dec. 9, e.g. soon.";
		expect(factsAnswer(facts(line)).text).toBe(line);
	});

	it("is the same every time", () => {
		const f = facts("A", "B");
		expect(factsAnswer(f)).toEqual(factsAnswer(f));
	});

	it("drops whole facts, never half of one, when they would not fit in a message", () => {
		const long = "x".repeat(900);
		const answer = factsAnswer(facts(long, long, long));
		expect(answer.text).toBe(`${long}.\n${long}.`.slice(0, BOB_TEXT_MAX));
		expect(answer.text.length).toBeLessThanOrEqual(BOB_TEXT_MAX);
		expect(answer.text.split("\n")).toHaveLength(2);
	});

	it("keeps two facts that fit a message exactly, newline and all", () => {
		const first = "a".repeat(949);
		const second = "b".repeat(BOB_TEXT_MAX - 949 - 1 - 2);
		const answer = factsAnswer(facts(first, second));
		expect(answer.text).toBe(`${first}.\n${second}.`);
		expect(answer.text).toHaveLength(BOB_TEXT_MAX);
		const over = factsAnswer(facts(first, `${second}b`));
		expect(over.text).toBe(`${first}.`);
	});

	it("keeps the first fact even when it alone is too long, cut to the limit", () => {
		const answer = factsAnswer(facts("y".repeat(BOB_TEXT_MAX + 50)));
		expect(answer.text).toHaveLength(BOB_TEXT_MAX);
	});

	it("says nothing for no facts", () => {
		expect(factsAnswer(facts()).text).toBe("");
	});
});

describe("bobCleanText and bobName", () => {
	it("drops control and format characters, markdown, mentions and tags, and breaks up an address", () => {
		expect(bobCleanText("a\u202eb\u200bc\u0007d")).toBe("abc d");
		expect(bobCleanText("[x](y) *z* _q_ ~r~ |s| #t \\u @v <w> `x` {y}")).toBe("x(y) z q r s t u v w x y");
		expect(bobCleanText("http://evil.example/x")).toBe("http evil example/x");
		expect(bobCleanText("a.b.example and e.g. and 3.14 and Dec. 9")).toBe(
			"a b example and e.g. and 3.14 and Dec. 9",
		);
		expect(bobCleanText("\uff03tag ＜b＞")).toBe("tag b");
	});

	it("makes a name a short plain label: no dollar sign, no line break, at most 60 characters", () => {
		expect(bobName("Rent ($500) [now]\nplease")).toBe("Rent (500) now please");
		expect(bobName("Electric (Fester's bulbs)")).toBe("Electric (Fester's bulbs)");
		expect(bobName("x".repeat(100))).toHaveLength(60);
		expect(bobName("   ")).toBe("");
		expect(bobName("Gomez's train set")).toBe("Gomez's train set");
	});
});

describe("the tool catalog", () => {
	it("has a spec for every tool, both roles may use each, and every spec has a one-line summary", () => {
		for (const spec of BOB_TOOLS) {
			expect(bobToolSpec(spec.name)).toBe(spec);
			expect(spec.summary).not.toMatch(/\n/);
			expect(bobRoleMayUse("member", spec.name), spec.name).toBe(true);
			expect(bobRoleMayUse("admin", spec.name), spec.name).toBe(true);
		}
	});

	it("keeps a tool the catalog marks for the admin from a member", () => {
		const catalog = BOB_TOOLS.map((s) =>
			s.name === "explain_low_point" ? { ...s, roles: ["admin" as const] } : s,
		);
		expect(bobRoleMayUse("member", "explain_low_point", catalog)).toBe(false);
		expect(bobRoleMayUse("admin", "explain_low_point", catalog)).toBe(true);
		expect(bobRoleMayUse("member", "can_i_spend", catalog)).toBe(true);
		expect(() => bobToolSpec("balances", [])).toThrow(RangeError);
	});

	it("never lets a verdict be reworded, nor the words that carry a store's name from a bank line", () => {
		// The spend check's verdict is never reworded; Insights and the flags name stores from the household's own bank lines, so
		// their own words are the answer and no model reads them.
		expect(BOB_TOOLS.filter((s) => !s.explain).map((s) => s.name)).toEqual([
			"can_i_spend",
			"insights",
			"flags",
			"explain_flag",
			"year_review",
			"taxes",
		]);
	});
});

describe("the chips", () => {
	it("have unique ids, no numbers and only tools their roles may use", () => {
		expect(new Set(BOB_CHIPS.map((c) => c.id)).size).toBe(BOB_CHIPS.length);
		for (const chip of BOB_CHIPS) {
			expect(chip.label).not.toMatch(/\d/);
			for (const other of chip.also) expect(other, chip.id).not.toMatch(/\d/);
			const tool = bobChipTool(chip);
			if (tool !== undefined) for (const role of chip.roles) expect(bobRoleMayUse(role, tool)).toBe(true);
		}
	});

	it("offer both roles every question, in the same order", () => {
		expect(bobChipsFor("member").map((c) => c.id)).toEqual(bobChipsFor("admin").map((c) => c.id));
		expect(bobChipsFor("admin").map((c) => c.id)).toEqual([
			"checking-today",
			"tightest-day",
			"next-payday",
			"left-this-week",
			"funds",
			"subscriptions",
			"bills-coming",
			"week-ahead",
			"year-in-review",
			"year-hours",
			"year-leaks",
			"year-subscriptions",
			"year-runway",
			"year-raise",
			"year-over-budget",
			"year-weeks",
			"taxes-status",
			"taxes-forms",
			"taxes-result",
			"plan-savings",
		]);
	});
});

describe("a chip's other wordings", () => {
	it("are each read as their own chip, for both roles, and none is another chip's", () => {
		const seen = new Map<string, string>();
		for (const chip of BOB_CHIPS) {
			for (const words of [chip.label, ...chip.also]) {
				const key = bobChipKey(words);
				expect(seen.get(key) ?? chip.id, `${words} is also another chip's`).toBe(chip.id);
				seen.set(key, chip.id);
				for (const role of ["admin", "member"] as const)
					expect(bobChipFor(words, role)?.id, words).toBe(chip.id);
			}
		}
	});

	it.each([
		["how much is in checking", "checking-today"],
		["HOW MUCH IS IN CHECKING?!", "checking-today"],
		["  what's my   checking balance  ", "checking-today"],
		["Hey Bob, can you tell me how much money do we have right now, please?", "checking-today"],
		["whats the checking balance", "checking-today"],
		["When's payday?", "next-payday"],
		["could you tell me when do we get paid", "next-payday"],
		["what's left in the envelopes", "left-this-week"],
		["Bob, how are our funds doing?", "funds"],
		["What bills are due soon, thanks", "bills-coming"],
		["Why is the lowest day so low", "tightest-day"],
		["Can you plan savings for something?", "plan-savings"],
		["help me save for something", "plan-savings"],
	])("%s", (question, id) => {
		expect(bobChipFor(question, "member")?.id).toBe(id);
	});

	it.each([
		"",
		"?",
		"please",
		"how much is in savings",
		"how much is in checking tomorrow",
		"when is payday and what is in checking",
		"what is the balance on the mortgage",
		"how much do I owe",
		"Can I spend $12.50?",
		"how much is in checking, and should I move money to a fund",
		"I want to buy a laptop for $400",
	])("is not a chip: %s", (question) => {
		expect(bobChipFor(question, "admin")).toBeUndefined();
	});

	it("reads nothing as a chip once the politeness is cleaned away", () => {
		const odd: readonly BobChip[] = [{ id: "odd", label: "?", also: [], roles: ["admin"], say: "hi" }];
		expect(bobChipFor("please", "admin", odd)).toBeUndefined();
		expect(bobChipFor("?", "admin", odd)).toBeUndefined();
	});

	it("is not offered a role the chip is not for", () => {
		const chips = BOB_CHIPS.map((c) => (c.id === "funds" ? { ...c, roles: ["admin" as const] } : c));
		expect(bobChipFor("how are the funds", "member", chips)).toBeUndefined();
		expect(bobChipFor("how are the funds", "admin", chips)?.id).toBe("funds");
	});

	it("never reads a spend check or a request to write as a chip", () => {
		// The savings chip's own wishes ("help me save for something") are the chip's: it answers first, and says what is missing.
		for (const chip of BOB_CHIPS.filter((c) => "call" in c)) {
			for (const words of [chip.label, ...chip.also]) {
				expect(isPlainSpendQuestion(words), words).toBe(false);
				expect(parseBobAct(words, parseIsoDate("2026-12-10")), words).toBeUndefined();
			}
		}
		for (const words of BOB_CHIPS.flatMap((c) => (!("call" in c) ? [c.label, ...c.also] : []))) {
			expect(isPlainSpendQuestion(words), words).toBe(false);
		}
	});
});

describe("the savings chip", () => {
	it("says how to ask, and its example is read as a request with no model", () => {
		expect(BOB_SAVINGS_WORDS).toContain(BOB_SAVINGS_EXAMPLE);
		const read = parseBobAct(BOB_SAVINGS_EXAMPLE, parseIsoDate("2026-12-10"));
		expect(read?.ok && read.act.kind === "plan-options" ? read.act.costCents : undefined).toBe(40_000);
	});
});

describe("bobQuestionAmounts", () => {
	it("finds each distinct amount as whole cents", () => {
		expect(bobQuestionAmounts("Can I spend $12.50?")).toEqual([1_250]);
		expect(bobQuestionAmounts(`${"0".repeat(5_000)}.`)).toEqual([]);
		expect(bobQuestionAmounts("Is 1,200 and then $40 ok?")).toEqual([120_000, 4_000]);
		expect(bobQuestionAmounts("40 dollars, or $1,200.5, or $40")).toEqual([4_000, 120_050]);
		expect(bobQuestionAmounts("nothing here")).toEqual([]);
		expect(bobQuestionAmounts("$0 or 0.00")).toEqual([]);
		expect(bobQuestionAmounts("$99999999999")).toEqual([]);
		expect(bobQuestionAmounts("$1,000,000.00")).toEqual([100_000_000]);
		expect(bobQuestionAmounts("$1,000,000.01")).toEqual([]);
	});
});

describe("bobQuestionSaysDay", () => {
	it("takes today and tomorrow as words, and a date as it is written", () => {
		expect(bobQuestionSaysDay("Can I spend $5 today?", "today")).toBe(true);
		expect(bobQuestionSaysDay("Can I spend $5 TODAY", "today")).toBe(true);
		expect(bobQuestionSaysDay("Can I spend $5 tomorrow?", "tomorrow")).toBe(true);
		expect(bobQuestionSaysDay("Can I spend $5 tomorrow?", "today")).toBe(false);
		expect(bobQuestionSaysDay("Can I spend $5 today?", "tomorrow")).toBe(false);
		expect(bobQuestionSaysDay("Can I spend $5 todayish", "today")).toBe(false);
		expect(bobQuestionSaysDay("Can I spend $5?", "today")).toBe(false);
		const day = "2026-12-05";
		for (const question of [
			"on 2026-12-05",
			"on Dec 5",
			"on dec. 5th",
			"on December 05",
			"on 5 Dec",
			"on 5th of December",
			"on the 5 december",
			"on 12/5",
			"on 12/05",
		]) {
			expect(bobQuestionSaysDay(question, day), question).toBe(true);
		}
		for (const question of [
			"on Dec 6",
			"on 6 Dec",
			"on Nov 5",
			"on 5 Nov",
			"on 5/12",
			"on the 5th",
			"Dec",
			"on 12/6",
		]) {
			expect(bobQuestionSaysDay(question, day), question).toBe(false);
		}
		expect(bobQuestionSaysDay("on Mar 1", "2026-03-01")).toBe(true);
		expect(bobQuestionSaysDay("on Sept 9", "2026-09-09")).toBe(true);
		expect(bobQuestionSaysDay("Dec 5", "someday")).toBe(false);
	});
});

describe("guessToolCall", () => {
	const g = (q: string, role: "admin" | "member" = "admin", names: string[] = []) =>
		guessToolCall(q, role, names);

	it("reads one amount and a spending word as a spend check, with the envelope and day it names", () => {
		expect(g("Can I spend $40?")).toEqual({ tool: "can_i_spend", amountCents: 4_000 });
		expect(g("Can we afford 25.50 tomorrow", "member")).toEqual({
			tool: "can_i_spend",
			amountCents: 2_550,
			date: "tomorrow",
		});
		expect(g("Can I buy $15 of stuff from eating out?", "admin", ["Groceries", "Eating out"])).toEqual({
			tool: "can_i_spend",
			amountCents: 1_500,
			envelope: "Eating out",
		});
	});

	it("finds an envelope name only as whole words, at the start or the end of the question", () => {
		const names = ["Groceries", "shop", ""];
		expect(g("Groceries: can I spend $15?", "admin", names)).toEqual({
			tool: "can_i_spend",
			amountCents: 1_500,
			envelope: "Groceries",
		});
		expect(g("Can I buy $5 at the workshop", "admin", names)).toEqual({
			tool: "can_i_spend",
			amountCents: 500,
		});
		expect(g("Can I buy $5 at the shop", "admin", names)).toEqual({
			tool: "can_i_spend",
			amountCents: 500,
			envelope: "shop",
		});
		expect(g("Can I buy $5 of anything", "admin", [""])).toEqual({ tool: "can_i_spend", amountCents: 500 });
	});

	it("finds a name at the very start of a question that ends in a letter or a digit", () => {
		// `.at(-1)` at index 0 would read the last character and call it a word character
		for (const question of [
			"Groceries: can I spend $20",
			"Groceries can I spend $20",
			"groceries, can I buy 20 dollars",
		]) {
			expect(g(question, "admin", ["Groceries"]), question).toMatchObject({ envelope: "Groceries" });
		}
		expect(bobMentions("Groceries", "Groceries")).toBe(true);
		expect(bobMentions("xGroceries", "Groceries")).toBe(false);
		expect(bobMentions("Groceriesx", "Groceries")).toBe(false);
		expect(bobMentions("Groceriesx Groceries", "Groceries")).toBe(true);
	});

	it("lets a spending word stand beside a question that has no amount", () => {
		expect(g("Can I see my balance?")).toEqual({ tool: "balances" });
		expect(g("Can we see when payday is?")).toEqual({ tool: "next_payday" });
	});

	it("does not guess a spend check from two amounts, or from an amount with no spending word", () => {
		expect(g("Can I spend $10 or $20?")).toBeUndefined();
		expect(g("What about $40")).toBeUndefined();
	});

	it("goes by keyword for the rest", () => {
		expect(g("why is the lowest day so low")).toEqual({ tool: "explain_low_point" });
		expect(g("what is my balance")).toEqual({ tool: "balances" });
		expect(g("how low does it get")).toEqual({ tool: "balances" });
		expect(g("when do we get paid next")).toEqual({ tool: "next_payday" });
		expect(g("what bills are coming up")).toEqual({ tool: "upcoming" });
		expect(g("how are the funds")).toEqual({ tool: "funds" });
		expect(g("any bills this week?")).toEqual({ tool: "week_ahead" });
		// The week ahead is today and six days: "next week" and "coming week" are another stretch, so they go to the upcoming list.
		expect(g("what bills are due next week")).toEqual({ tool: "upcoming" });
		expect(g("what is coming up the coming week")).toEqual({ tool: "upcoming" });
		expect(g("how much is left in groceries")).toEqual({ tool: "envelopes" });
		expect(g("tell me a joke")).toBeUndefined();
	});

	it("guesses any tool for a member now that she has every tool", () => {
		expect(g("what is my balance", "member")).toEqual({ tool: "balances" });
		expect(g("what bills are coming up", "member")).toEqual({ tool: "upcoming" });
		expect(g("when is payday", "member")).toEqual({ tool: "next_payday" });
	});

	it("never guesses a tool the role may not use when the catalog keeps one for the admin", () => {
		const catalog = BOB_TOOLS.map((s) =>
			s.name === "balances" || s.name === "upcoming" ? { ...s, roles: ["admin" as const] } : s,
		);
		expect(guessToolCall("what is my balance", "member", [], catalog)).toBeUndefined();
		expect(guessToolCall("what bills are coming up", "member", [], catalog)).toBeUndefined();
		expect(guessToolCall("what is my balance", "admin", [], catalog)).toEqual({ tool: "balances" });
		expect(guessToolCall("when is payday", "member", [], catalog)).toEqual({ tool: "next_payday" });
	});
});
