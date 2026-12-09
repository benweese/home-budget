import { MAX_REQUEST_CENTS } from "@home-budget/core/wire";
import { describe, expect, test } from "vitest";
import { MAX_REPLY_CHARS } from "../../src/discord/ask-bob.ts";
import { MAX_SPEND_DOLLARS } from "../../src/discord/definitions.ts";
import {
	BAD_AMOUNT,
	ECHO_MAX,
	TOO_BIG_AMOUNT,
	ZERO_AMOUNT,
	couldntFind,
	echo,
	listReply,
	money,
	parseDollars,
	plain,
} from "../../src/discord/format.ts";

describe("money", () => {
	test("out wears the minus sign, in and zero none", () => {
		expect(money(1234)).toBe("$12.34");
		expect(money(-1234)).toBe("−$12.34");
		expect(money(0)).toBe("$0.00");
		expect(money(-0)).toBe("$0.00");
		expect(money(-5)).toBe("−$0.05");
		expect(money(123456789)).toBe("$1,234,567.89");
		expect(money(-100000)).toBe("−$1,000.00");
	});
});

describe("parseDollars", () => {
	test.each([
		[12, 1200],
		[12.5, 1250],
		[12.34, 1234],
		[0.01, 1],
		[19.99, 1999],
		[1.1, 110],
		[0.07, 7],
		[4.35, 435],
		[8.2, 820],
		["12", 1200],
		["12.5", 1250],
		["12.50", 1250],
		[" 12.50 ", 1250],
		["$1,200", 120000],
		["$1,200.00", 120000],
		["1,000.50", 100050],
		["1,000,000", 100000000],
		["999", 99900],
		["$12,345.6", 1234560],
		[".5", 50],
		[MAX_SPEND_DOLLARS, MAX_REQUEST_CENTS],
		["10000000.00", MAX_REQUEST_CENTS],
	])("%j is %i cents", (typed, cents) => {
		expect(parseDollars(typed)).toEqual({ cents });
	});

	test.each([
		-5,
		-0.01,
		"-5",
		"-0.01",
		12.345,
		"12.345",
		"1.005",
		"1e3",
		1e21,
		5e-7,
		"1E3",
		Number.NaN,
		"NaN",
		Number.POSITIVE_INFINITY,
		Number.NEGATIVE_INFINITY,
		"Infinity",
		"",
		"  ",
		".",
		"$",
		"12.",
		"1.2.3",
		"1 2",
		"twelve",
		"12abc",
		"0x10",
		"+5",
		"12,50",
		"1,0,0",
		"1,00",
		"1,0000",
		",500",
		"1,",
		"1,,000",
		"10$0",
		"1,0$00",
		"$$5",
		"5$",
		"1000,000",
		"1234,567",
		"0,500",
		"$,500",
		"1,000,00",
		"-1,000",
		"1.000,50",
		"1,000.5,0",
		true,
		null,
		undefined,
		{},
		[],
	])("%j is not an amount", (typed) => {
		expect(parseDollars(typed)).toEqual({ problem: BAD_AMOUNT });
	});

	test("zero is its own plain line", () => {
		for (const typed of [0, -0, "0", "0.00", ".00", "$0"]) {
			expect(parseDollars(typed), String(typed)).toEqual({ problem: ZERO_AMOUNT });
		}
	});

	test("one cent over the ceiling is too big; the ceiling itself is fine", () => {
		expect(parseDollars(MAX_SPEND_DOLLARS + 0.01)).toEqual({ problem: TOO_BIG_AMOUNT });
		expect(parseDollars("10000000.01")).toEqual({ problem: TOO_BIG_AMOUNT });
		expect(parseDollars(99999999999)).toEqual({ problem: TOO_BIG_AMOUNT });
		expect(parseDollars("9".repeat(20))).toEqual({ problem: TOO_BIG_AMOUNT });
		expect(parseDollars(Number.MAX_SAFE_INTEGER)).toEqual({ problem: TOO_BIG_AMOUNT });
		expect(TOO_BIG_AMOUNT).toContain("$10,000,000.00");
	});

	test("the bot's dollar ceiling is the Worker's request ceiling", () => {
		expect(MAX_SPEND_DOLLARS * 100).toBe(MAX_REQUEST_CENTS);
	});
});

describe("listReply", () => {
	const rows = (n: number, width = 10) => Array.from({ length: n }, (_, i) => String(i).padEnd(width, "x"));

	test("a short list is the heading, the rows and the footer", () => {
		expect(listReply(["Head"], ["a", "b"], ["Foot"])).toBe("Head\na\nb\nFoot");
		expect(listReply(["Head"], [])).toBe("Head");
	});

	test("a long list is cut with '…and N more', keeping the heading and footer, under the limit", () => {
		const text = listReply(["Head"], rows(500), ["Foot"]);
		expect(text.length).toBeLessThanOrEqual(MAX_REPLY_CHARS);
		expect(text.startsWith("Head\n0xxxxxxxxx\n")).toBe(true);
		expect(text.endsWith("Foot")).toBe(true);
		const shown = text.split("\n").filter((l) => l.endsWith("x")).length;
		expect(text).toContain(`…and ${String(500 - shown)} more\nFoot`);
		// As many rows as fit: one more row would not.
		const one = listReply(["Head"], rows(500), ["Foot"], MAX_REPLY_CHARS + 12);
		expect(one.split("\n").filter((l) => l.endsWith("x")).length).toBeGreaterThan(shown - 1);
	});

	test("exactly at the limit is whole; one over is cut", () => {
		const exact = ["a".repeat(MAX_REPLY_CHARS)];
		expect(listReply([], exact)).toBe(exact[0]);
		const over = listReply([], ["a".repeat(MAX_REPLY_CHARS + 1)]);
		expect(over.length).toBeLessThanOrEqual(MAX_REPLY_CHARS);
		expect(over).toBe("…and 1 more");
	});

	test("a heading too long on its own is cut to the limit", () => {
		const text = listReply(["h".repeat(3000)], ["a"]);
		expect(text).toHaveLength(MAX_REPLY_CHARS);
		expect(text.endsWith("…")).toBe(true);
	});
});

describe("plain", () => {
	test.each([
		["*bold*", "\\*bold\\*"],
		["_it_", "\\_it\\_"],
		["`code`", "\\`code\\`"],
		["~~gone~~", "\\~\\~gone\\~\\~"],
		["a|b", "a\\|b"],
		["> quote", "\\> quote"],
		["[link](https://example.test)", "\\[link\\]\\(https://example.test\\)"],
		["<@123>", "\\<\\@123\\>"],
		["@everyone", "\\@everyone"],
		["# heading", "\\# heading"],
		["back\\slash", "back\\\\slash"],
		["Uncle Fester's gift", "Uncle Fester's gift"],
		["Groceries & more, 50%.", "Groceries & more, 50%."],
	])("%j becomes %j", (text, escaped) => {
		expect(plain(text)).toBe(escaped);
	});

	test("every special character is escaped, wherever it is, and nothing else", () => {
		for (const char of "\\*_`~|>[]()<@#") {
			expect(plain(`a${char}b${char}`), char).toBe(`a\\${char}b\\${char}`);
		}
		expect(plain("")).toBe("");
		expect(plain("a.b-c!d?e,f:g;h'i\"j/k$l%m&n+o=p^q{r}s")).toBe("a.b-c!d?e,f:g;h'i\"j/k$l%m&n+o=p^q{r}s");
	});
});

describe("echo", () => {
	test("typed words come back escaped, on one line", () => {
		expect(echo("  *Fester*\n gift ")).toBe("\\*Fester\\* gift");
	});

	test("at most 60 characters of it come back, then an ellipsis", () => {
		expect(ECHO_MAX).toBe(60);
		expect(echo("a".repeat(60))).toBe("a".repeat(60));
		expect(echo("a".repeat(61))).toBe(`${"a".repeat(60)}…`);
		// The cut comes before the escaping, so a special character at the edge is whole.
		expect(echo(`${"a".repeat(58)}*b`)).toBe(`${"a".repeat(58)}\\*b`);
		expect(echo(`${"a".repeat(59)}*bc`)).toBe(`${"a".repeat(59)}\\*…`);
		// A character made of two code units is not split.
		expect(echo(`${"a".repeat(59)}😀😀`)).toBe(`${"a".repeat(59)}😀…`);
		// Nor is a family emoji (several characters joined) cut into its parts.
		expect(echo(`${"a".repeat(59)}👨‍👩‍👧‍👦👨‍👩‍👧‍👦`)).toBe(`${"a".repeat(59)}👨‍👩‍👧‍👦…`);
	});
});

describe("couldntFind", () => {
	test("echoes what was typed and lists the names to pick, one per line, escaped", () => {
		expect(couldntFind("nope", ["Eating out", "Groceries"])).toBe(
			'I couldn\'t find an envelope called "nope".\nYou can pick:\n• Eating out\n• Groceries',
		);
		expect(couldntFind("@everyone [x](y)", ["*Big* one"])).toBe(
			'I couldn\'t find an envelope called "\\@everyone \\[x\\]\\(y\\)".\nYou can pick:\n• \\*Big\\* one',
		);
	});

	test("with nothing to pick it only says it couldn't find it", () => {
		expect(couldntFind("nope", [])).toBe('I couldn\'t find an envelope called "nope".');
	});

	test("a long list is cut to fit one message with '…and N more'", () => {
		const names = Array.from({ length: 300 }, (_, i) => `Envelope number ${String(i)}`);
		const text = couldntFind("x".repeat(500), names);
		expect(text.length).toBeLessThanOrEqual(MAX_REPLY_CHARS);
		expect(text).toMatch(/\n…and \d+ more$/);
		expect(
			text.startsWith(
				`I couldn't find an envelope called "${"x".repeat(60)}…".\nYou can pick:\n• Envelope number 0\n`,
			),
		).toBe(true);
	});
});
