import { describe, expect, it } from "vitest";
import {
	einCheck,
	hasCredentialsInUrl,
	looksLikeSsn,
	SSN_WORDS,
	TAX_TEXT_MAX,
	TAX_WHERE_MAX,
	taxTextCheck,
	whereItLivesCheck,
} from "../../src/index.ts";

/** Built from parts: no number-shaped run sits in this file. */
const nine = ["123", "45", "6789"];
const dashed = nine.join("-");
const plain = nine.join("");

describe("looksLikeSsn (MR-444)", () => {
	it("catches the dashed shape, nine digits, and the shapes a paste can take", () => {
		expect(looksLikeSsn(dashed)).toBe(true);
		expect(looksLikeSsn(plain)).toBe(true);
		expect(looksLikeSsn(nine.join(" "))).toBe(true);
		expect(looksLikeSsn(nine.join("."))).toBe(true);
		expect(looksLikeSsn(nine.join("\u2013"))).toBe(true); // en dash
		expect(looksLikeSsn(nine.join("\u2212"))).toBe(true); // minus sign
		expect(looksLikeSsn(nine.join("\u00a0"))).toBe(true); // non-breaking space
		expect(looksLikeSsn(`Mine is ${dashed}, ok?`)).toBe(true);
		expect(looksLikeSsn(`ssn:${plain}`)).toBe(true);
		expect(
			looksLikeSsn(
				["1", "2", "3", "4", "5", "6", "7", "8", "9"]
					.map((n) => String.fromCharCode(0xff10 + Number(n)))
					.join(""),
			),
		).toBe(true); // full-width digits
		expect(looksLikeSsn(`${plain}0`)).toBe(true); // ten digits in a row
	});

	it("lets ordinary words and numbers through", () => {
		expect(looksLikeSsn("Filen, Taxes 2025 folder")).toBe(false);
		expect(looksLikeSsn("W-2 from Example Works")).toBe(false);
		expect(looksLikeSsn(["12", "3456789"].join("-"))).toBe(false); // an employer number
		expect(looksLikeSsn("12345678")).toBe(false); // eight digits
		expect(looksLikeSsn(["12", "34", "5678"].join("-"))).toBe(false); // 2-2-4
		expect(looksLikeSsn(["1234", "56", "789"].join("-"))).toBe(false); // wrong grouping
		expect(looksLikeSsn("")).toBe(false);
	});

	it("does not count digits that merely touch a longer number on a side", () => {
		// Four digits then a dash-split of 3-2-4 would be 7 + ... only a clean 3-2-4 counts.
		expect(looksLikeSsn(["1234", "45", "6789"].join("-"))).toBe(false);
		expect(looksLikeSsn(["123", "45", "67890"].join("-"))).toBe(false);
	});
});

describe("taxTextCheck (MR-444)", () => {
	it("tidies and accepts plain words", () => {
		expect(taxTextCheck("  Example   Works ", "blank")).toEqual({ ok: true, text: "Example Works" });
		expect(taxTextCheck("x".repeat(TAX_TEXT_MAX), "blank")).toEqual({
			ok: true,
			text: "x".repeat(TAX_TEXT_MAX),
		});
	});

	it("refuses blank, too long, not plain text and number-shaped words, each with its own words", () => {
		expect(taxTextCheck("   ", "Type a name.")).toEqual({ ok: false, error: "Type a name." });
		expect(taxTextCheck("x".repeat(TAX_TEXT_MAX + 1), "blank")).toEqual({
			ok: false,
			error: "Keep it to 60 characters or fewer.",
		});
		expect(taxTextCheck("two\nlines", "blank")).toEqual({
			ok: false,
			error: "Use plain text, with no line breaks.",
		});
		expect(taxTextCheck("zero\u200bwidth", "blank").ok).toBe(false);
		expect(taxTextCheck(`Gomez ${dashed}`, "blank")).toEqual({ ok: false, error: SSN_WORDS });
		expect(taxTextCheck(plain, "blank")).toEqual({ ok: false, error: SSN_WORDS });
	});

	it("counts characters, not UTF-16 units", () => {
		expect(taxTextCheck("\u{1f431}".repeat(TAX_TEXT_MAX), "blank").ok).toBe(true);
		expect(taxTextCheck("\u{1f431}".repeat(TAX_TEXT_MAX + 1), "blank").ok).toBe(false);
	});
});

describe("whereItLivesCheck (MR-446)", () => {
	it("allows empty and plain places", () => {
		expect(whereItLivesCheck("")).toEqual({ ok: true, text: "" });
		expect(whereItLivesCheck("  Filen,  Taxes 2025 ")).toEqual({ ok: true, text: "Filen, Taxes 2025" });
		expect(whereItLivesCheck("https://files.example/taxes/2025")).toEqual({
			ok: true,
			text: "https://files.example/taxes/2025",
		});
		expect(whereItLivesCheck("x".repeat(TAX_WHERE_MAX)).ok).toBe(true);
	});

	it("refuses too long, line breaks, a sign-in or token in an address, and a number-shaped word", () => {
		expect(whereItLivesCheck("x".repeat(TAX_WHERE_MAX + 1))).toEqual({
			ok: false,
			error: "Keep it to 200 characters or fewer.",
		});
		expect(whereItLivesCheck("a\tb").ok).toBe(false);
		expect(whereItLivesCheck("https://user:pw@files.example/x").ok).toBe(false);
		expect(whereItLivesCheck("https://files.example/x?token=abc").ok).toBe(false);
		expect(whereItLivesCheck("https://files.example/x?a=1&password=abc").ok).toBe(false);
		expect(whereItLivesCheck(`folder ${dashed}`)).toEqual({ ok: false, error: SSN_WORDS });
	});
});

describe("hasCredentialsInUrl", () => {
	it("sees a password in the address or a secret in the query, and nothing else", () => {
		expect(hasCredentialsInUrl("ftp://me@files.example/a")).toBe(true);
		expect(hasCredentialsInUrl("https://files.example/a?sig=abc")).toBe(true);
		expect(hasCredentialsInUrl("https://files.example/a?Key=abc")).toBe(true);
		expect(hasCredentialsInUrl("https://files.example/a/b#top")).toBe(false);
		expect(hasCredentialsInUrl("mail me@files.example")).toBe(false);
		expect(hasCredentialsInUrl("https://files.example/a?page=2")).toBe(false);
	});
});

describe("einCheck (MR-445)", () => {
	it("takes NN-NNNNNNN or blank", () => {
		expect(einCheck(["12", "3456789"].join("-"))).toEqual({ ok: true, text: ["12", "3456789"].join("-") });
		expect(einCheck("  ")).toEqual({ ok: true, text: "" });
		expect(einCheck(` ${["12", "3456789"].join("-")} `)).toEqual({
			ok: true,
			text: ["12", "3456789"].join("-"),
		});
	});

	it("refuses the Social Security shapes with the Social Security words, and other shapes with their own", () => {
		expect(einCheck(dashed)).toEqual({ ok: false, error: SSN_WORDS });
		expect(einCheck(plain)).toEqual({ ok: false, error: SSN_WORDS });
		for (const bad of ["12-345678", "1-23456789", "ab-cdefghi", "12 3456789", "12-3456789-0", "12--345678"]) {
			expect(einCheck(bad)).toEqual({
				ok: false,
				error: "Type the 9-digit employer number like 12-3456789, or leave it blank.",
			});
		}
	});
});
