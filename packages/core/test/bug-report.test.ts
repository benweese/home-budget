import { describe, expect, it } from "vitest";
import {
	BUG_REPORT_LABELS,
	BUG_REPORT_LIMITS,
	bugLoggedLine,
	bugNoticeLine,
	checkBugReport,
	cutTo,
	formatBugIssue,
	REPORT_PAGES,
	scrubReportPage,
	scrubReportText,
} from "../src/bug-report.ts";
import { bugReportBodySchema, bugReportLoggedSchema, bugReportStatusSchema } from "../src/bug-report-wire.ts";

// Digit runs are built from parts: nothing here is a real phone, card or account number.
const digits = (...parts: string[]): string => parts.join("");
const CARD_SPACED = [digits("4111"), digits("1111"), digits("1111"), digits("1111")].join(" ");
const PHONE_DASHED = ["555", "010", "4567"].join("-");
const PHONE_BRACKETS = ["(555)", " ", "010-4567"].join("");
/** Digits written in another script: full-width (U+FF10) and Arabic-Indic (U+0660). */
const inScript = (zero: number, ascii: string): string =>
	ascii.replace(/\d/gu, (d) => String.fromCodePoint(zero + Number(d)));
const wide = (ascii: string): string => inScript(0xff10, ascii);
const arabic = (ascii: string): string => inScript(0x0660, ascii);
const FULL_WIDTH_DOLLAR = String.fromCodePoint(0xff04);
const circled = [1, 2, 3, 4, 5, 6].map((n) => String.fromCodePoint(0x245f + n)).join("");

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

describe("scrubReportText: digits and symbols in other scripts", () => {
	const cases: readonly (readonly [string, string, string])[] = [
		["full-width digit run", `Ref ${wide(digits("1234", "56789"))} failed`, "Ref [number] failed"],
		[
			"full-width dollar sign",
			`It showed ${FULL_WIDTH_DOLLAR}${wide("12")} twice`,
			"It showed [amount] twice",
		],
		["Arabic-Indic digit run", `Ref ${arabic(digits("123", "456"))} failed`, "Ref [number] failed"],
		["Arabic-Indic digit run with spaces", `Ref ${arabic("123")} ${arabic("456")}`, "Ref [number]"],
		["Arabic-Indic amount after a symbol", `It showed $${arabic("12")} twice`, "It showed [amount] twice"],
		["Arabic-Indic amount in words", `Paid ${arabic("20")} dollars`, "Paid [amount]"],
		[
			"Arabic-Indic grouped thousands",
			`Balance ${arabic("1")},${arabic("250")} wrong`,
			"Balance [amount] wrong",
		],
		["Arabic-Indic decimal", `Shows ${arabic("12")}.${arabic("50")} left`, "Shows [amount] left"],
		["a circled digit run folds to digits", `Ref ${circled} failed`, "Ref [number] failed"],
	];
	it.each(cases)("%s", (_name, input, expected) => {
		expect(scrubReportText(input)).toBe(expected);
	});
	it("a few short digits in another script stay, like short digits do", () => {
		expect(scrubReportText(`Page ${arabic("2")} of ${wide("3")}`)).toBe(`Page ${arabic("2")} of 3`);
	});
});

describe("scrubReportText: trailing currency", () => {
	it.each([
		["a trailing dollar sign", "It cost 12$ twice", "It cost [amount] twice"],
		["a trailing euro with a space", "It cost 12 € twice", "It cost [amount] twice"],
		["a trailing pound with cents", "It cost 9.99£ twice", "It cost [amount] twice"],
		["a trailing yen", "It cost 1500¥ twice", "It cost [amount] twice"],
		["a trailing dollar after grouped thousands", "It cost 1,250 $ twice", "It cost [amount] twice"],
		["a letter before the figure is not a figure", "Model A12$ stays odd", "Model A12$ stays odd"],
	] as const)("%s", (_name, input, expected) => {
		expect(scrubReportText(input)).toBe(expected);
	});
});

describe("scrubReportText: card and account endings", () => {
	it.each([
		["card ending", "Card ending 4321 declined", "Card ending [number] declined"],
		["ending in", "Card ending in 4321 declined", "Card ending in [number] declined"],
		["last digits", "The last 4 digits: 4321 were wrong", "The last 4 digits: [number] were wrong"],
		["last four digits", "The last four digits are 4321", "The last four digits are [number]"],
		["a card word and four digits", "My card 4321 failed", "My card [number] failed"],
		["an account word and five digits", "Account 98765 is blank", "Account [number] is blank"],
		["a routing word and four digits", "Routing 1234 failed", "Routing [number] failed"],
		["three digits stay", "My account 123 failed", "My account 123 failed"],
		["no card word, four digits stay", "Code 4321 shown", "Code 4321 shown"],
		["an account word with no figure", "The account page shows 12 items", "The account page shows 12 items"],
	] as const)("%s", (_name, input, expected) => {
		expect(scrubReportText(input)).toBe(expected);
	});
});

describe("scrubReportText: bare links and addresses", () => {
	it.each([
		["a bare domain with a path and a query", "Open bank.example.com/login?x=1 now", "Open [link] now"],
		["a bare domain", "Go to example.com now", "Go to [link] now"],
		["a bare domain then a full stop", "I went to example.com.", "I went to [link]."],
		["a bare domain with a port", "Try app.example.test:8787/x", "Try [link]"],
		["a bare domain in capitals", "See Example.COM/Login", "See [link]"],
		["an IPv4 address", "Host 192.168.1.10 is down", "Host [link] is down"],
		["an IPv4 address with a port and path", "Host 10.0.0.1:8787/x is down", "Host [link] is down"],
		["a file name is not a link", "Open notes.txt and index.html", "Open notes.txt and index.html"],
		["a version is not an address", "Version 1.2.3 and 1.2.3.4x", "Version 1.2.3 and 1.2.3.4x"],
		["e.g. is not a link", "Some words, e.g. this one", "Some words, e.g. this one"],
		["Node.js is not a link", "Built with Node.js here", "Built with Node.js here"],
	] as const)("%s", (_name, input, expected) => {
		expect(scrubReportText(input)).toBe(expected);
	});
});

describe("scrubReportText: secrets with filler words", () => {
	it.each([
		["password is", "my password is hunter2", "my [secret]"],
		["password was", "the password was hunter2 earlier", "the [secret] earlier"],
		["password then a colon", "password: hunter2", "[secret]"],
		["password then an equals sign", "password = hunter2", "[secret]"],
		["password is then a colon", "password is: hunter2", "[secret]"],
		["token is", "My token is abc123 and more", "My [secret] and more"],
		["authorization with bearer", "Authorization: Bearer abc.def.ghi", "[secret]"],
		["authorization with bearer, no colon", "Authorization Bearer abc.def.ghi sent", "[secret] sent"],
		["bearer alone", "bearer abc.def.ghi", "[secret]"],
		["bearer with a colon", "Sent bearer: abc.def.ghi", "Sent [secret]"],
		["a key with is", "apikey is abc123", "[secret]"],
	] as const)("%s", (_name, input, expected) => {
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
	it("folds compatibility forms (NFKC): full-width letters become plain ones", () => {
		expect(scrubReportText(String.fromCodePoint(0xff28) + "i")).toBe("Hi");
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

describe("scrubReportText: every label, host ending and edge", () => {
	it.each([
		"token",
		"secret",
		"password",
		"passwd",
		"pwd",
		"api_key",
		"api-key",
		"apikey",
		"auth",
		"bearer",
		"authorization",
	])("takes the word after the label %s", (label) => {
		expect(scrubReportText(`x ${label} abc123 y`)).toBe("x [secret] y");
	});
	it("a label inside another word is not a label", () => {
		expect(scrubReportText("The oauth page and tokens list")).toBe("The oauth page and tokens list");
	});
	it("takes the label's capitals too", () => {
		expect(scrubReportText("PASSWORD IS Hunter2")).toBe("[secret]");
	});
	it.each([
		"com",
		"net",
		"org",
		"io",
		"dev",
		"app",
		"co",
		"us",
		"uk",
		"ca",
		"biz",
		"info",
		"me",
		"xyz",
		"edu",
		"gov",
		"test",
		"example",
		"local",
		"internal",
	])("a host ending in .%s is a link", (ending) => {
		expect(scrubReportText(`Go to host.${ending} now`)).toBe("Go to [link] now");
	});
	it("a host ending that only starts like one is not a link", () => {
		expect(scrubReportText("Open example.community and host.commentary")).toBe(
			"Open example.community and host.commentary",
		);
	});
	it("a host after other text with no space is still a link", () => {
		expect(scrubReportText("see/example.com and file_name.example.com and @example.com")).toBe(
			"see/[link] and file_[link] and @[link]",
		);
	});
	it("a host's port may have five digits, and its path, query or hash is part of the link", () => {
		expect(scrubReportText("Try host.example.test:18787/x now")).toBe("Try [link] now");
		expect(scrubReportText("Try host.example.test/ now")).toBe("Try [link] now");
		expect(scrubReportText("Try host.example.test?x=1 now")).toBe("Try [link] now");
		expect(scrubReportText("Try host.example.test#top now")).toBe("Try [link] now");
		expect(scrubReportText("(see host.example.test/x) now")).toBe("(see [link] now");
		expect(scrubReportText("Try host.example.test, then")).toBe("Try [link], then");
	});
	it("an address may have a five digit port and a path; five groups or a letter on the end is not an address", () => {
		expect(scrubReportText("Host 10.0.0.1:18787/x down")).toBe("Host [link] down");
		expect(scrubReportText("Host 10.0.0.1/ down")).toBe("Host [link] down");
		expect(scrubReportText("Host 10.0.0.1, down")).toBe("Host [link], down");
		expect(scrubReportText("Host 10.0.0.1. Down")).toBe("Host [link]. Down");
		expect(scrubReportText("Build 1.2.3.4.5 done")).toBe("Build 1.2.3.4.5 done");
		expect(scrubReportText("Host 192.168.100.200 down")).toBe("Host [link] down");
		expect(scrubReportText("Host 1.2.3.4 down")).toBe("Host [link] down");
		expect(scrubReportText("Host 1.2.3 down")).toBe("Host 1.2.3 down");
	});
	it.each([
		["a letter", "A"],
		["a lower case letter", "z"],
		["an underscore", "_"],
	])("a figure after %s is part of a word or number, not an amount", (_name, before) => {
		expect(scrubReportText(`${before}12.50`)).toBe(`${before}12.50`);
		expect(scrubReportText(`${before}1,250`)).toBe(`${before}1,250`);
		expect(scrubReportText(`${before}12$`)).toBe(`${before}12$`);
		expect(scrubReportText(`${before}20 dollars`)).toBe(`${before}20 dollars`);
	});
	it.each([
		["a letter", "x"],
		["an underscore", "_"],
	])("a figure before %s is part of a word, not an amount", (_name, after) => {
		expect(scrubReportText(`12.50${after}`)).toBe(`12.50${after}`);
		expect(scrubReportText(`1,250${after}`)).toBe(`1,250${after}`);
		expect(scrubReportText(`card 4321${after}`)).toBe(`card 4321${after}`);
	});
	it("a figure in the middle of a longer number is not an amount", () => {
		expect(scrubReportText("1234,567 and 1234.50")).toBe("1234,567 and [amount]");
	});
	it("a word after a figure is not an amount unless it names money", () => {
		expect(scrubReportText("20 dollarsign and 20 centsx")).toBe("20 dollarsign and 20 centsx");
	});
	it.each([
		"card",
		"account",
		"acct",
		"routing",
		"checking",
		"savings",
		"ending",
		"ends",
		"last",
		"digit",
		"digits",
		"pin",
		"ssn",
	])("%s then four digits: the digits go", (label) => {
		expect(scrubReportText(`a ${label} 4321 b`)).toBe(`a ${label} [number] b`);
	});
	it("the card word may be in capitals, and may not be part of another word", () => {
		expect(scrubReportText("CARD 4321")).toBe("CARD [number]");
		expect(scrubReportText("Cardinal 4321 and discard 4321")).toBe("Cardinal 4321 and discard 4321");
	});
	it("the figure may be up to 25 characters after the card word, and no further", () => {
		expect(scrubReportText(`card${"!".repeat(25)}4321`)).toBe(`card${"!".repeat(25)}[number]`);
		expect(scrubReportText(`card${"!".repeat(26)}4321`)).toBe(`card${"!".repeat(26)}4321`);
	});
	it("the figure stays on its own line", () => {
		expect(scrubReportText("card\n4321")).toBe("card\n4321");
	});
	it("four and five digits go, three stay, and only the figure goes", () => {
		expect(scrubReportText("card 4321 and card 54321 and card 321")).toBe(
			"card [number] and card [number] and card 321",
		);
	});
	it("the first figure after the word goes, not part of a longer run", () => {
		expect(scrubReportText("account 9 x 98765 y")).toBe("account 9 x [number] y");
	});
	it("text is cut again after folding, so folding can't grow it past what is cleaned", () => {
		expect(scrubReportText(`${" ".repeat(3999)}${String.fromCodePoint(0x2026)}`)).toBe(".");
	});
});

describe("formatBugIssue: references in the title", () => {
	const base = {
		page: "/ledger",
		version: "1.2.3",
		role: "member",
		source: "app",
		at: "2026-12-03T15:00:00.000Z",
	} as const;
	it("takes out a reference with an underscore, dot or digit in the owner or repo", () => {
		expect(formatBugIssue({ ...base, text: "See a_b2/c.d3#45 now" }).title).toBe(
			"Problem reported: See [ref] now",
		);
	});
	it("takes out a reference stuck to a word", () => {
		expect(formatBugIssue({ ...base, text: "dup#12" }).title).toBe("Problem reported: dup[ref]");
	});
	it("takes out the longest owner (39) and repository (100) names GitHub allows, whole", () => {
		const owner = "o".repeat(39);
		const repo = "r".repeat(100);
		expect(formatBugIssue({ ...base, text: `See ${owner}/${repo}#9 now` }).title).toBe(
			"Problem reported: See [ref] now",
		);
	});
	it("leaves what is past the limits as plain words, and a long run of dashes is not slow or lost", () => {
		// A 41-character owner: the part GitHub could not have named stays, the rest is the reference.
		expect(formatBugIssue({ ...base, text: `${"o".repeat(41)}/x#9` }).title).toBe(
			`Problem reported: ${"o".repeat(2)}[ref]`,
		);
		// A 101-character repository is longer than GitHub allows: the owner and slash stay, only the number is a reference.
		expect(formatBugIssue({ ...base, text: `a/${"r".repeat(101)}#9` }).title).toMatch(
			/^Problem reported: a\/r+/u,
		);
		const dashes = "-".repeat(3900);
		const started = Date.now();
		const title = formatBugIssue({ ...base, text: dashes }).title;
		expect(title.startsWith("Problem reported: ---")).toBe(true);
		expect(Date.now() - started).toBeLessThan(1000);
	});
});

describe("scrubReportText: links", () => {
	it.each(["http", "https", "ftp", "ws", "wss"])("takes a %s:// link", (scheme) => {
		expect(scrubReportText(`Open ${scheme}://x.test/a now`)).toBe("Open [link] now");
	});
	it("takes a link in capitals and one with no path", () => {
		expect(scrubReportText("Open HTTPS://X.TEST now")).toBe("Open [link] now");
	});
	it("a scheme inside a word is not a scheme, and the host after it is still a link", () => {
		expect(scrubReportText("Open ahttp://x.test/a now")).toBe("Open ahttp://[link] now");
	});
	it("a www inside a word is not www, but it is still a host", () => {
		expect(scrubReportText("Open awww.example.com now")).toBe("Open [link] now");
	});
	it.each(["<", ">", '"', "'"])("a link ends at %s", (mark) => {
		expect(scrubReportText(`Open https://x.test/a${mark}b now`)).toBe(`Open [link]${mark}b now`);
		expect(scrubReportText(`Open www.x.test/a${mark}b now`)).toBe(`Open [link]${mark}b now`);
	});
	it.each([".", ",", ";", ":", "!", "?", ")", "]"])(
		"a link doesn't take a %s that ends the sentence",
		(mark) => {
			expect(scrubReportText(`Open https://x.test/a${mark} now`)).toBe(`Open [link]${mark} now`);
			expect(scrubReportText(`Open www.x.test/a${mark} now`)).toBe(`Open [link]${mark} now`);
		},
	);
});

describe("scrubReportText: emails", () => {
	it("takes an address made of every kind of character", () => {
		expect(scrubReportText("Mail first.last_n%a+b'c-d9@sub-d.example9.test now")).toBe("Mail [email] now");
	});
	it("takes an address with letters from other scripts", () => {
		expect(scrubReportText("Mail zoé@café.fr now")).toBe("Mail [email] now");
	});
	it("an address needs a name, a host and a two letter ending", () => {
		expect(scrubReportText("a@b.c and a@.com and @b.com")).toBe("a@b.c and a@.com and @[link]");
		expect(scrubReportText("a@b.co")).toBe("[email]");
	});
});

describe("scrubReportText: secrets by their look", () => {
	it("a long token may hold underscores and hyphens, and stops at its own edges", () => {
		expect(scrubReportText("x abcdefghijkl_mnopqrstuvwx-yzabcd y")).toBe("x [secret] y");
		expect(scrubReportText("x -abcdefghijklmnopqrstuvwxy y")).toBe("x -[secret] y");
		expect(scrubReportText("x abcdefghijklmnopqrstuvwxy- y")).toBe("x [secret]- y");
	});
	it.each(["ghp", "gho", "ghu", "ghs", "ghr", "github_pat", "sk", "pk", "xoxa", "xoxb", "xoxp", "xoxr"])(
		"a key starting %s is a secret, with _ or - after it",
		(prefix) => {
			expect(scrubReportText(`x ${prefix}_abcdefgh y`)).toBe("x [secret] y");
			expect(scrubReportText(`x ${prefix}-abcdefgh y`)).toBe("x [secret] y");
		},
	);
	it("a key's tail may hold capitals, underscores and hyphens, and is at least eight long", () => {
		expect(scrubReportText("x ghp_ABCD_ef-gh y")).toBe("x [secret] y");
		expect(scrubReportText("x ghp_abcdefg y")).toBe("x ghp_abcdefg y");
		expect(scrubReportText("x xghp_abcdefgh y")).toBe("x xghp_abcdefgh y");
		expect(scrubReportText("x xoxz_abcdefgh y")).toBe("x xoxz_abcdefgh y");
	});
	it("a label alone, or with room around it, is handled", () => {
		expect(scrubReportText("Forgot my password")).toBe("Forgot my password");
		expect(scrubReportText("password   is   hunter2")).toBe("[secret]");
		expect(scrubReportText("password-is x")).toBe("[secret] x");
		expect(scrubReportText("password-: x")).toBe("[secret] x");
		expect(scrubReportText("password : x")).toBe("[secret]");
		expect(scrubReportText("password was: x")).toBe("[secret]");
		expect(scrubReportText("bearer   x")).toBe("[secret]");
		expect(scrubReportText("Authorization: Bearer   x.y")).toBe("[secret]");
		expect(scrubReportText("token: bearer")).toBe("[secret]");
		expect(scrubReportText("a token?")).toBe("a [secret]");
	});
});

describe("scrubReportText: amounts, numbers and their edges", () => {
	it.each([
		["a pound sign", "Paid £12 now", "Paid [amount] now"],
		["a yen sign", "Paid ¥1500 now", "Paid [amount] now"],
		["USD stuck to a word is not USD", "Paid SUSD 15 now", "Paid SUSD 15 now"],
		["US$ stuck to a word is still a dollar sign", "Paid BUS$12 now", "Paid BUS[amount] now"],
		["a symbol then something that is not a figure", "Paid $x12 and $x.50", "Paid $x12 and $x.50"],
		["a full stop after an amount stays", "Paid $12. Then", "Paid [amount]. Then"],
		["a dollar sign and a full stop alone", "Paid $. then", "Paid $. then"],
		["a figure, a letter, then a symbol", "Paid 12x$ then", "Paid 12x$ then"],
		["a figure, a letter, then a word of money", "Paid 12xdollars then", "Paid 12xdollars then"],
		["a figure with no space before the money word", "Paid 20dollars then", "Paid [amount] then"],
		["a figure and a money word with a decimal", "Paid 1.5 dollars then", "Paid [amount] then"],
		["a figure with grouped thousands and a money word", "Paid 1,250 dollars then", "Paid [amount] then"],
		["a symbol then dots only", "Paid 9.$", "Paid [amount]"],
		["a decimal with a bare start is not an amount", "Paid .50 then", "Paid .50 then"],
		["a decimal then more digits is not an amount", "Paid 12.505 then", "Paid 12.505 then"],
		["a decimal then a capital is not an amount", "Paid 12.50X then", "Paid 12.50X then"],
		["a decimal then an underscore is not an amount", "Paid 12.50_ then", "Paid 12.50_ then"],
		["a decimal after an underscore is not an amount", "Paid _12.50 then", "Paid _12.50 then"],
		["grouped thousands of three", "Paid 250,000 then", "Paid [amount] then"],
		["grouped thousands twice", "Paid 1,250,000 then", "Paid [amount] then"],
		["grouped thousands then a full stop", "Paid 1,250. Then", "Paid [amount]. Then"],
		["grouped thousands then a decimal and a full stop", "Paid 1,250.75. Then", "Paid [amount]. Then"],
		["grouped thousands with no start", "Paid ,250 then", "Paid ,250 then"],
		["grouped thousands then more digits", "Paid 1,2501 then", "Paid 1,2501 then"],
		["grouped thousands then a capital", "Paid 1,250X then", "Paid 1,250X then"],
	] as const)("%s", (_name, input, expected) => {
		expect(scrubReportText(input)).toBe(expected);
	});
	it.each(["dollar", "dollars", "bucks", "usd", "cent", "cents", "Dollars", "USD"])(
		"%s after a figure is money",
		(word) => {
			expect(scrubReportText(`Paid 12 ${word} then`)).toBe("Paid [amount] then");
		},
	);
	it("a phone, an id or a date has up to two separators between digits, not three", () => {
		expect(scrubReportText("Ref 123.456")).toBe("Ref [number]");
		expect(scrubReportText("Ref 123–456")).toBe("Ref [number]");
		expect(scrubReportText("Ref 123/456")).toBe("Ref [number]");
		expect(scrubReportText(`Ref 1(${digits("234", "567")}`)).toBe("Ref [number]");
		expect(scrubReportText("Ref 123 - 456")).toBe("Ref 123 - 456");
	});
	it("an ending after a card word is only taken with four digits or more, whatever follows it", () => {
		expect(scrubReportText("card 98765x and card 4321_ and card 98765")).toBe(
			"card 98765x and card 4321_ and card [number]",
		);
		expect(scrubReportText("Ref 12 and card 321")).toBe("Ref 12 and card 321");
	});
});

describe("scrubReportText: addresses in detail", () => {
	it("a host may have digits and hyphens, and a one letter part", () => {
		expect(scrubReportText("Go to host2.example.com and 2host.example.com and my-bank.example.com")).toBe(
			"Go to [link] and [link] and [link]",
		);
		expect(scrubReportText("Go to x.example.com and a-b.c-d.test9x")).toBe("Go to [link] and a-b.c-d.test9x");
	});
	it("a host's port is any run of digits, and it needs them", () => {
		expect(scrubReportText(`Try host.example.test:8 and host.example.test:${digits("123", "456")} now`)).toBe(
			"Try [link] and [link] now",
		);
		expect(scrubReportText("Try host.example.test: now")).toBe("Try [link]: now");
	});
	it("an address has four groups of one to three digits", () => {
		expect(scrubReportText("a 1.2.3.4567 b")).toBe("a [number] b");
		expect(scrubReportText("a 1234.1.2.3 b")).toBe("a [number] b");
		expect(scrubReportText("a 1.2.3. b")).toBe("a 1.2.3. b");
		expect(scrubReportText("a .2.3.4 b")).toBe("a .2.3.4 b");
		expect(scrubReportText("a 1.2.3.4.5 b")).toBe("a 1.2.3.4.5 b");
		expect(scrubReportText("a 1.2.3.4 b")).toBe("a [link] b");
	});
	it("an address after a port, ?, # or / is taken to the next space", () => {
		expect(scrubReportText("a 1.2.3.4:80 b")).toBe("a [link] b");
		expect(scrubReportText("a 1.2.3.4/x?y#z b")).toBe("a [link] b");
		expect(scrubReportText("a 1.2.3.4?x b")).toBe("a [link] b");
		expect(scrubReportText("a 1.2.3.4#x b")).toBe("a [link] b");
		expect(scrubReportText("a 1.2.3.4: b")).toBe("a [link]: b");
	});
	it("a host's path may start with ? or #", () => {
		expect(scrubReportText("a host.example.com?x b")).toBe("a [link] b");
		expect(scrubReportText("a host.example.com#x b")).toBe("a [link] b");
		expect(scrubReportText("a host.example.com/ b")).toBe("a [link] b");
	});
});

describe("formatBugIssue: title references, in detail", () => {
	const base = {
		page: "/ledger",
		version: "1.2.3",
		role: "member",
		source: "app",
		at: "2026-12-03T15:00:00.000Z",
	} as const;
	it("takes out references with dots, underscores and digits in either part, and a reference with no owner", () => {
		expect(formatBugIssue({ ...base, text: "See a.b/c#5 and a/b_c#6 and x /c#7 y" }).title).toBe(
			"Problem reported: See [ref] and [ref] and x /c[ref] y",
		);
		expect(formatBugIssue({ ...base, text: "x a/#5 y" }).title).toBe("Problem reported: x a/[ref] y");
	});
});

describe("scrubReportText: whitespace and order", () => {
	it("takes blank lines off both ends", () => {
		expect(scrubReportText("\n\n  Hello  \n\n")).toBe("Hello");
	});
	it("a long token with a host after it is a link, not a secret and a host", () => {
		expect(scrubReportText("Open abcdefghijklmnopqrstuvwxyz.example.com now")).toBe("Open [link] now");
	});
});

describe("scrubReportPage", () => {
	it("ignores spaces around the page", () => {
		expect(scrubReportPage("  /ledger  ")).toBe("/ledger");
	});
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
	it.each([
		["a letter then a card number", "/a" + digits("4111", "1111", "1111", "1111")],
		["a name made of words", "/maria-gonzalez-checking"],
		["a known page with a digit on the end", "/ledger2"],
		["a known page with a hyphen name on the end", "/ledger-maria"],
		["a known page's first letters only", "/led"],
		["a known page's letters then more", "/ledgers"],
		["digits only", "/" + digits("4111", "1111")],
		["a known page after an unknown one", "/maria/ledger"],
		["a known page in capitals", "/LEDGER"],
		["a known page with a space", "/ledger account"],
		["a unicode look-alike", "/l" + String.fromCodePoint(0x0435) + "dger"],
	])("%s is unknown", (_name, input) => {
		expect(scrubReportPage(input)).toBe("unknown");
	});
	it("keeps every known page, with or without more after it", () => {
		for (const name of REPORT_PAGES) {
			expect(scrubReportPage(`/${name}`)).toBe(`/${name}`);
			expect(scrubReportPage(`/${name}/anything-1234`)).toBe(`/${name}`);
			expect(scrubReportPage(`/${name}?q=1`)).toBe(`/${name}`);
		}
	});
	it("holds no digit and no capital in any known page, so no page can carry one", () => {
		for (const name of REPORT_PAGES) {
			expect(name).toMatch(/^[a-z-]+$/u);
			expect(name.split("-").every((part) => part !== "")).toBe(true);
		}
	});
});

describe("checkBugReport", () => {
	it("refuses nothing at all", () => {
		expect(checkBugReport({ text: "  \n " })).toEqual({ ok: false, problem: "empty" });
	});
	it("refuses words that are only marks and punctuation once the numbers are gone", () => {
		expect(checkBugReport({ text: "!!! ??? 12" })).toEqual({ ok: false, problem: "nothing-left" });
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
	it.each([
		["1.2.3", true],
		["10.20.30", true],
		["1.2.3-a", true],
		["1.2.3-rc.1", true],
		["1.2.3-0aZ.-9", true],
		["1.2.3-" + "a".repeat(20), true],
		["1.2.3-" + "a".repeat(21), false],
		["1.2.3-", false],
		["1.2.3-a_b", false],
		["1.2", false],
		[".2.3", false],
		["1..3", false],
		["1.2.", false],
		["1.2.3.4", false],
		["v1.2.3", false],
		["1.2.3 ", false],
		["", false],
	])("the version %j is shown as itself: %s", (version, shown) => {
		expect(formatBugIssue({ ...base, version }).body).toContain(
			`**App version:** ${shown ? version : "unknown"}\n`,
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
	it("title takes out #12 and owner/repo#5 style references, which GitHub would link", () => {
		const out = formatBugIssue({ ...base, text: "Dup of #12 and some-owner/some-repo#5 again" });
		expect(out.title).toBe("Problem reported: Dup of [ref] and [ref] again");
		expect(out.title).not.toContain("#");
	});
	it("title keeps a # that isn't a reference", () => {
		expect(formatBugIssue({ ...base, text: "C# and #hashtag broke" }).title).toBe(
			"Problem reported: C# and #hashtag broke",
		);
	});
	it("the body keeps the references, fenced", () => {
		const body = formatBugIssue({ ...base, text: "Dup of #12" }).body;
		expect(body.split("```")[1]).toContain("#12");
	});
	it("fences the words with more backticks than any run inside them, and with three when there are none", () => {
		expect(
			formatBugIssue({ ...base, text: "a ```` b" })
				.body.split("\n")
				.slice(-3),
		).toEqual(["`````", "a ```` b", "`````"]);
		expect(
			formatBugIssue({ ...base, text: "a ` b `` c" })
				.body.split("\n")
				.slice(-3),
		).toEqual(["```", "a ` b `` c", "```"]);
		expect(
			formatBugIssue({ ...base, text: "a `` b" })
				.body.split("\n")
				.slice(-3),
		).toEqual(["```", "a `` b", "```"]);
		expect(
			formatBugIssue({ ...base, text: "a ``` b" })
				.body.split("\n")
				.slice(-3),
		).toEqual(["````", "a ``` b", "````"]);
		expect(
			formatBugIssue({ ...base, text: "a b" })
				.body.split("\n")
				.slice(-3),
		).toEqual(["```", "a b", "```"]);
	});
	it("the title is the first line that has words, or nothing", () => {
		expect(formatBugIssue({ ...base, text: "\n  \nSecond line\nThird" }).title).toBe(
			"Problem reported: Second line",
		);
		expect(formatBugIssue({ ...base, text: "" }).title).toBe("Problem reported: ");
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
	it("cutTo keeps at least the ellipsis, even for a limit of one or none", () => {
		expect(cutTo("abc", 1)).toBe("…");
		expect(cutTo("abc", 0)).toBe("…");
	});
});
