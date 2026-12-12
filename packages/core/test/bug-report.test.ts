import { describe, expect, it } from "vitest";
import {
	BUG_REPORT_LABELS,
	BUG_REPORT_LIMITS,
	bugLoggedLine,
	bugNoticeLine,
	checkBugReport,
	cutTo,
	formatBugIssue,
	scrubReportPage,
	scrubReportText,
} from "../src/bug-report.ts";
import { bugReportBodySchema, bugReportLoggedSchema, bugReportStatusSchema } from "../src/bug-report-wire.ts";

// Digit runs are built from parts: nothing here is a real phone, card or account number.
const digits = (...parts: string[]): string => parts.join("");
const CARD_SPACED = [digits("4111"), digits("1111"), digits("1111"), digits("1111")].join(" ");
const PHONE_DASHED = ["555", "010", "4567"].join("-");
const PHONE_BRACKETS = ["(555)", " ", "010-4567"].join("");

describe("scrubReportText: golden cases", () => {
	const cases: readonly (readonly [string, string, string])[] = [
		["plain words are untouched", "The Save button does nothing.", "The Save button does nothing."],
		["digit run of six", `Account ${digits("123", "456")} failed`, "Account [number] failed"],
		["digit run of five stays", `Code ${digits("12", "345")} shown`, "Code 12345 shown"],
		["digit run of seven", `Ref ${digits("1234", "567")}.`, "Ref [number]."],
		["a card with spaces", `Card ${CARD_SPACED} declined`, "Card [number] declined"],
		["a phone with dashes", `Call ${PHONE_DASHED} now`, "Call [number] now"],
		["a phone with brackets", `Call ${PHONE_BRACKETS} now`, "Call ([number] now"],
		["a dollar amount", "It showed $12 twice", "It showed [amount] twice"],
		["a dollar amount with cents", "It showed $1,250.75 twice", "It showed [amount] twice"],
		["a dollar sign then a space", "It showed $ 40 twice", "It showed [amount] twice"],
		["a dollar sign and a bare decimal", "It showed $.50 twice", "It showed [amount] twice"],
		["a euro amount", "Charged €9.99 again", "Charged [amount] again"],
		["USD prefix", "Charged USD 15 again", "Charged [amount] again"],
		["amount in words", "I paid 20 dollars and 5 bucks", "I paid [amount] and [amount]"],
		["cents in words", "Off by 50 cents", "Off by [amount]"],
		["grouped thousands", "Balance 1,250 looked wrong", "Balance [amount] looked wrong"],
		["a decimal with two places", "Shows 12.50 left", "Shows [amount] left"],
		["small whole numbers stay", "Page 2 of 3 is blank", "Page 2 of 3 is blank"],
		["an email", "Mail sent to morticia@example.test failed", "Mail sent to [email] failed"],
		["an email in angle brackets", "From <gomez@example.test> bounced", "From <[email]> bounced"],
		["a link", "Opened https://app.example.test/ledger?token=abc and it broke", "Opened [link] and it broke"],
		["a link then a comma", "Go to https://app.example.test/x, then stop", "Go to [link], then stop"],
		["a link in brackets", "(see https://app.example.test/x) now", "(see [link]) now"],
		["an email then a full stop", "Write to a@example.test.", "Write to [email]."],
		["a www link", "See www.example.test/x for it", "See [link] for it"],
		["a labelled secret", "My token: abc123 was refused", "My [secret] was refused"],
		["a key with a known prefix", "I pasted ghp_abcdefgh12 by mistake", "I pasted [secret] by mistake"],
		["a long unbroken token", `Pasted ${"a1B2".repeat(7)} by mistake`, "Pasted [secret] by mistake"],
		["a backtick becomes an apostrophe", "The `Save` button", "The 'Save' button"],
		["blank lines are squeezed", "One\n\n\n\n\nTwo", "One\n\nTwo"],
		["windows line ends", "One\r\nTwo", "One\nTwo"],
		["spaces are squeezed and lines trimmed", "  One   two  \n   three  ", "One two\nthree"],
		["control characters become spaces", "One\u0007two", "One two"],
		["invisible characters go", "On\u200Be\u202E two", "One two"],
	];
	it.each(cases)("%s", (_name, input, expected) => {
		expect(scrubReportText(input)).toBe(expected);
	});
});

describe("scrubReportText: unicode and length", () => {
	it("keeps accented letters, other scripts and emoji", () => {
		expect(scrubReportText("Café ça marche pas 猫 😀")).toBe("Café ça marche pas 猫 😀");
	});
	it("puts decomposed letters together (NFC)", () => {
		expect(scrubReportText("Cafe\u0301")).toBe("Caf\u00E9");
	});
	it("cuts long text to the limit with an ellipsis, never in the middle of an emoji", () => {
		const long = "😀".repeat(BUG_REPORT_LIMITS.maxChars + 50);
		const out = scrubReportText(long);
		expect(Array.from(out)).toHaveLength(BUG_REPORT_LIMITS.maxChars);
		expect(out.endsWith("…")).toBe(true);
		expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
	});
	it("text exactly at the limit is not cut", () => {
		const exact = "word ".repeat(BUG_REPORT_LIMITS.maxChars / 5).trim();
		expect(scrubReportText(exact)).toBe(exact);
	});
	it("a huge paste is cut before cleaning, and is still bounded", () => {
		const out = scrubReportText("x ".repeat(100_000));
		expect(Array.from(out).length).toBeLessThanOrEqual(BUG_REPORT_LIMITS.maxChars);
	});
	it("is the same on a second pass", () => {
		const once = scrubReportText(`Paid $12.50 to a@example.test, ref ${digits("9876", "54")}`);
		expect(scrubReportText(once)).toBe(once);
	});
});

describe("scrubReportText: edges", () => {
	it("fixes the limits people are told about", () => {
		expect(BUG_REPORT_LIMITS).toEqual({
			maxChars: 1000,
			perPerson: 5,
			windowMinutes: 60,
			maxPageChars: 40,
			maxTitleChars: 70,
		});
	});
	it("keeps exactly the limit and cuts one character more", () => {
		const exact = `${"word ".repeat(199)}wordx`;
		expect(Array.from(exact)).toHaveLength(BUG_REPORT_LIMITS.maxChars);
		expect(scrubReportText(exact)).toBe(exact);
		const over = scrubReportText(`${exact}y`);
		expect(Array.from(over)).toHaveLength(BUG_REPORT_LIMITS.maxChars);
		expect(over.endsWith("…")).toBe(true);
	});
	it("takes a run of 24 letters for a secret but not 23", () => {
		const letters = "abcdefghijklmnopqrstuvwxyz";
		expect(scrubReportText(`id ${letters.slice(0, 23)} end`)).toBe(`id ${letters.slice(0, 23)} end`);
		expect(scrubReportText(`id ${letters.slice(0, 24)} end`)).toBe("id [secret] end");
		expect(scrubReportText(`id ${letters.slice(0, 25)} end`)).toBe("id [secret] end");
	});
	it("ignores what comes after four times the limit", () => {
		expect(scrubReportText(`${" ".repeat(BUG_REPORT_LIMITS.maxChars * 4)}hello`)).toBe("");
	});
	it("squeezes three line breaks to a blank line, and keeps two", () => {
		expect(scrubReportText("a\n\n\nb")).toBe("a\n\nb");
		expect(scrubReportText("a\n\nb")).toBe("a\n\nb");
	});
	it("reads a Windows line end as a line break and a lone carriage return as a space", () => {
		expect(scrubReportText("a\rb")).toBe("a b");
		expect(scrubReportText("a\r\nb")).toBe("a\nb");
	});
	it("takes US$ and USD amounts", () => {
		expect(scrubReportText("cost US$12 total")).toBe("cost [amount] total");
		expect(scrubReportText("cost USD 12 total")).toBe("cost [amount] total");
	});
});

describe("scrubReportPage", () => {
	it.each([
		["/ledger", "/ledger"],
		["/envelopes/groceries", "/envelopes"],
		["/ledger/search?q=milk", "/ledger"],
		["/spend#top", "/spend"],
		["/money-movements", "/money-movements"],
		["", "unknown"],
		[undefined, "unknown"],
		["ledger", "unknown"],
		["/", "unknown"],
		["https://app.example.test/ledger", "unknown"],
		["/Ledger", "unknown"],
		["/" + "a".repeat(40), "unknown"],
	] as const)("%s -> %s", (input, expected) => {
		expect(scrubReportPage(input)).toBe(expected);
	});
});

describe("checkBugReport", () => {
	it("refuses nothing at all", () => {
		expect(checkBugReport({ text: "  \n " })).toEqual({ ok: false, problem: "empty" });
	});
	it("refuses words that were all cleaned away", () => {
		expect(checkBugReport({ text: `${digits("123", "456")} $12.50` })).toEqual({
			ok: false,
			problem: "nothing-left",
		});
	});
	it("keeps a report that still has words", () => {
		expect(checkBugReport({ text: "Broken at $12", page: "/ledger/search" })).toEqual({
			ok: true,
			text: "Broken at [amount]",
			page: "/ledger",
		});
	});
	it("reduces a missing page to unknown", () => {
		expect(checkBugReport({ text: "It broke" })).toMatchObject({ ok: true, page: "unknown" });
	});
});

describe("formatBugIssue", () => {
	const base = {
		text: "The Save button does nothing.",
		page: "/ledger",
		version: "1.2.3",
		role: "member",
		source: "app",
		at: "2026-12-03T15:00:00.000Z",
	} as const;
	it("makes a golden issue", () => {
		expect(formatBugIssue(base)).toEqual({
			title: "Problem reported: The Save button does nothing.",
			labels: ["bug", "from-app"],
			body: [
				"A problem reported from the app. The words below were cleaned of numbers, amounts, emails and links before sending.",
				"",
				"- **Page:** /ledger",
				"- **App version:** 1.2.3",
				"- **Role:** member",
				"- **Sent from:** the app's Report a problem page",
				"- **Sent at:** 2026-12-03T15:00:00.000Z",
				"",
				"**What went wrong**",
				"",
				"```",
				"The Save button does nothing.",
				"```",
			].join("\n"),
		});
	});
	it("always carries the two labels", () => {
		expect(formatBugIssue(base).labels).toEqual([...BUG_REPORT_LABELS]);
	});
	it("shows Discord as the source", () => {
		expect(formatBugIssue({ ...base, source: "discord", role: "discord" }).body).toContain(
			"- **Sent from:** Discord /bug",
		);
	});
	it("shows an odd version as unknown", () => {
		expect(formatBugIssue({ ...base, version: "latest; rm" }).body).toContain("**App version:** unknown");
	});
	it("title uses the first line only, drops @ and is cut", () => {
		const issue = formatBugIssue({ ...base, text: `@someone ${"long ".repeat(40)}\nsecond line` });
		expect(issue.title).not.toContain("@");
		expect(issue.title).not.toContain("second");
		expect(Array.from(issue.title).length).toBeLessThanOrEqual(BUG_REPORT_LIMITS.maxTitleChars);
		expect(issue.title.endsWith("…")).toBe(true);
	});
	it("fences the words with more backticks than any run inside them", () => {
		const issue = formatBugIssue({ ...base, text: "a ```` b" });
		expect(issue.body).toContain("`````\na ```` b\n`````");
	});
	it("a mention in the words stays inside the fence", () => {
		const body = formatBugIssue({ ...base, text: "ping @someone about #12" }).body;
		expect(body.split("```")[1]).toContain("@someone");
	});
});

describe("formatBugIssue: title length", () => {
	const title = (text: string): string =>
		formatBugIssue({
			text,
			page: "/ledger",
			version: "1.2.3",
			role: "member",
			source: "app",
			at: "2026-12-03T15:00:00.000Z",
		}).title;
	const prefix = "Problem reported: ";
	it("keeps a title exactly at the limit", () => {
		const words = "w".repeat(BUG_REPORT_LIMITS.maxTitleChars - prefix.length);
		expect(title(words)).toBe(`${prefix}${words}`);
	});
	it("cuts a title one character over the limit", () => {
		const out = title("w".repeat(BUG_REPORT_LIMITS.maxTitleChars - prefix.length + 1));
		expect(Array.from(out)).toHaveLength(BUG_REPORT_LIMITS.maxTitleChars);
		expect(out.endsWith("…")).toBe(true);
	});
});

describe("words and the wire", () => {
	it("says the number and nothing about the report", () => {
		expect(bugNoticeLine(12, "app")).toBe("Problem report #12 logged (from the app).");
		expect(bugNoticeLine(7, "discord")).toBe("Problem report #7 logged (from Discord).");
		expect(bugLoggedLine(12)).toContain("#12");
	});
	it("the body is strict, bounded and has no person", () => {
		expect(bugReportBodySchema.safeParse({ text: "x", page: "/ledger" }).success).toBe(true);
		expect(bugReportBodySchema.safeParse({ text: "x" }).success).toBe(true);
		expect(bugReportBodySchema.safeParse({ text: "x", role: "admin" }).success).toBe(false);
		expect(bugReportBodySchema.safeParse({ text: "x".repeat(BUG_REPORT_LIMITS.maxChars) }).success).toBe(
			true,
		);
		expect(bugReportBodySchema.safeParse({ text: "x".repeat(BUG_REPORT_LIMITS.maxChars + 1) }).success).toBe(
			false,
		);
		expect(bugReportBodySchema.safeParse({}).success).toBe(false);
	});
	it("the status and the logged answer are strict", () => {
		expect(bugReportStatusSchema.safeParse({ on: true }).success).toBe(true);
		expect(bugReportStatusSchema.safeParse({ on: "yes" }).success).toBe(false);
		expect(bugReportLoggedSchema.safeParse({ number: 12 }).success).toBe(true);
		expect(bugReportLoggedSchema.safeParse({ number: 0 }).success).toBe(false);
		expect(bugReportLoggedSchema.safeParse({ number: 1.5 }).success).toBe(false);
	});
	it("cutTo leaves short text alone", () => {
		expect(cutTo("abc", 3)).toBe("abc");
		expect(cutTo("abcd", 3)).toBe("ab…");
	});
});
