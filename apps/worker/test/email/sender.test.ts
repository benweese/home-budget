import { describe, expect, test } from "vitest";
import { authVerdict, bareAddress, parseAllowlist, senderAllowed } from "../../src/email/sender.ts";

describe("the allowlist", () => {
	test("is lower-cased addresses; blanks, bare words and malformed entries are dropped", () => {
		expect(
			parseAllowlist(
				"Gomez@example.com, morticia@example.com;  ; nonsense, a@b@c, <x@y.example>, two words@z.example",
			),
		).toEqual(["gomez@example.com", "morticia@example.com", "words@z.example"]);
		expect(parseAllowlist("@example.com, gomez@, @")).toEqual([]);
		expect(parseAllowlist(undefined)).toEqual([]);
		expect(parseAllowlist("")).toEqual([]);
	});

	test("matches the whole address only, ignoring case and angle brackets", () => {
		const list = parseAllowlist("gomez@example.com");
		expect(senderAllowed("Gomez@Example.com", list)).toBe(true);
		expect(senderAllowed(" <gomez@example.com> ", list)).toBe(true);
		expect(senderAllowed("evil@example.com", list)).toBe(false);
		expect(senderAllowed("xgomez@example.com", list)).toBe(false);
		expect(senderAllowed("gomez@example.com.evil.example", list)).toBe(false);
		expect(senderAllowed("omez@example.com", list)).toBe(false);
		expect(senderAllowed("", list)).toBe(false);
		expect(senderAllowed("gomez@example.com", [])).toBe(false);
		expect(bareAddress("<A@B.example>")).toBe("a@b.example");
	});
});

describe("Authentication-Results", () => {
	test("absent when there is no header or it is blank", () => {
		expect(authVerdict(null)).toBe("absent");
		expect(authVerdict("   ")).toBe("absent");
	});

	test("pass when a check passed and none failed", () => {
		expect(
			authVerdict("mx.example; spf=pass smtp.mailfrom=example.com; dkim=pass header.d=example.com"),
		).toBe("pass");
		expect(authVerdict("mx.example; dkim=pass; spf=none")).toBe("pass");
		expect(authVerdict("mx.example; DMARC = PASS")).toBe("pass");
	});

	test.each(["fail", "softfail", "permerror", "temperror", "policy"])("%s anywhere is a fail", (bad) => {
		expect(authVerdict(`mx.example; spf=pass; dkim=${bad}`)).toBe("fail");
		expect(authVerdict(`mx.example; dkim=${bad}; spf=pass`)).toBe("fail");
	});

	test("a header with no pass (none, neutral, nothing readable) is a fail", () => {
		expect(authVerdict("mx.example; spf=none; dkim=none")).toBe("fail");
		expect(authVerdict("mx.example; spf=neutral")).toBe("fail");
		expect(authVerdict("mx.example; nothing useful")).toBe("fail");
	});

	test("a failure in a second header (joined by a comma) still fails", () => {
		expect(authVerdict("mx.example; spf=pass, mx2.example; dkim=fail")).toBe("fail");
	});
});
