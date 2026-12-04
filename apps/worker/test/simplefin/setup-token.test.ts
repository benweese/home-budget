import { describe, expect, test } from "vitest";
import {
	isPublicHostName,
	parseSetupToken,
	splitAccessUrl,
	MAX_TOKEN_CHARS,
} from "../../src/simplefin/setup-token.ts";

const CLAIM = "https://bridge.example.com/simplefin/claim/DEMO-123";
const tokenOf = (url: string): string => btoa(url);

describe("parseSetupToken: the claim URL inside a pasted token", () => {
	test("decodes base64 of an https claim URL", () => {
		expect(parseSetupToken(tokenOf(CLAIM))).toEqual({ ok: true, claimUrl: CLAIM });
	});

	test("ignores spaces and line breaks from copying, and accepts URL-safe base64 and missing padding", () => {
		const raw = tokenOf("https://bridge.example.com/simplefin/claim/a~b?c>d");
		expect(parseSetupToken(`  ${raw.slice(0, 10)}\n${raw.slice(10)} \n`).ok).toBe(true);
		const urlSafe = raw.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
		expect(parseSetupToken(urlSafe)).toEqual(parseSetupToken(raw));
	});

	test("the host is lower-cased by the URL rules, nothing else is rewritten", () => {
		expect(parseSetupToken(tokenOf("https://Bridge.Example.COM/simplefin/claim/AbC"))).toEqual({
			ok: true,
			claimUrl: "https://bridge.example.com/simplefin/claim/AbC",
		});
	});

	test.each([
		["empty", ""],
		["only spaces", "   \n "],
		["not base64", "this is not a token!"],
		["base64 of words, not a URL", btoa("hello world")],
		["base64 of a URL with no scheme", btoa("bridge.example.com/simplefin/claim/x")],
		["base64 that isn't UTF-8", toBase64Bytes([0xff, 0xfe, 0xfd, 0xfc])],
		["a pasted URL instead of a token", CLAIM],
		["longer than a token can be", "A".repeat(MAX_TOKEN_CHARS + 1)],
		["base64 with the wrong length", "QUJDRA==" + "A"],
		["a URL the parser can't read (a numeric last label)", btoa("https://bridge.example.123/x")],
	])("is a bad token: %s", (_name, raw) => {
		expect(parseSetupToken(raw)).toEqual({ ok: false, reason: "bad-token" });
	});

	test.each([
		["http (never fetched)", "http://bridge.example.com/simplefin/claim/x"],
		["credentials in the URL", "https://user:pass@bridge.example.com/simplefin/claim/x"],
		["a user name alone", "https://user@bridge.example.com/simplefin/claim/x"],
		["an IPv4 address", "https://203.0.113.9/simplefin/claim/x"],
		["loopback", "https://127.0.0.1/simplefin/claim/x"],
		["a private address", "https://10.0.0.5/simplefin/claim/x"],
		["the metadata address", "https://169.254.169.254/latest/meta-data"],
		["an IPv4 address written as one number", "https://2130706433/x"],
		["an IPv4 address written in hex", "https://0x7f.0.0.1/x"],
		["a short IPv4 address", "https://127.1/x"],
		["an IPv6 address", "https://[::1]/x"],
		["an IPv6 address with an IPv4 tail", "https://[::ffff:127.0.0.1]/x"],
		["localhost", "https://localhost/x"],
		["a name under localhost", "https://bridge.localhost/x"],
		["a one-word name", "https://bridge/x"],
		["a .local name", "https://printer.local/x"],
		["a .internal name", "https://metadata.google.internal/x"],
		["a .lan name", "https://router.lan/x"],
		["a .home.arpa name", "https://nas.home.arpa/x"],
		["a .test name", "https://bridge.test/x"],
		["a .example name", "https://bridge.example/x"],
		["a .localdomain name", "https://box.localdomain/x"],
		["a .svc name", "https://api.default.svc/x"],
		["a .onion name", "https://abcdefghij.onion/x"],
		["a .invalid name", "https://bridge.invalid/x"],
		["a port", "https://bridge.example.com:8443/x"],
		["a trailing dot", "https://bridge.example.com./x"],
		["a wrong-looking name", "https://-bridge.example.com/x"],
		["a name with an underscore", "https://my_bridge.example.com/x"],
		["file", "file:///etc/passwd"],
		["ftp", "ftp://bridge.example.com/x"],
		["javascript", "javascript:alert(1)"],
		["a URL over 2048 characters", `https://bridge.example.com/${"a".repeat(2100)}`],
	])("is a bad host: %s", (_name, url) => {
		const raw = tokenOf(url);
		expect(raw.length <= MAX_TOKEN_CHARS || url.length > 2048).toBe(true);
		expect(parseSetupToken(raw)).toEqual({ ok: false, reason: url.length > 2048 ? "bad-token" : "bad-host" });
	});
});

describe("isPublicHostName", () => {
	test("accepts ordinary public names", () => {
		for (const host of [
			"bridge.example.com",
			"a.bc",
			"beta-bridge.example.org",
			"xn--bcher-kva.com",
			"x.co",
		]) {
			expect(isPublicHostName(host), host).toBe(true);
		}
	});
	test("refuses the rest", () => {
		for (const host of [
			"",
			"localhost",
			"bridge",
			"1.2.3.4",
			"a..b",
			"a.b.",
			"-a.example.com",
			"a-.example.com",
			"a.b1",
			"a.e",
		]) {
			expect(isPublicHostName(host), host).toBe(false);
		}
		expect(isPublicHostName(`${"a".repeat(64)}.example.com`)).toBe(false);
		expect(isPublicHostName(`${"a.".repeat(130)}com`)).toBe(false);
	});
});

describe("splitAccessUrl: credentials leave the URL", () => {
	test("gives the address with no credentials and a Basic header", () => {
		const parts = splitAccessUrl("https://demo-user:demo-pass@bridge.example.com/simplefin");
		expect(parts).toEqual({
			url: "https://bridge.example.com/simplefin",
			authorization: `Basic ${btoa("demo-user:demo-pass")}`,
		});
		expect(parts?.url).not.toMatch(/demo-|@/);
	});

	test("percent-encoded credentials are decoded for the header, and non-ASCII is UTF-8", () => {
		const parts = splitAccessUrl("https://us%40er:p%3Ass%C3%A9@bridge.example.com/simplefin/");
		expect(parts?.authorization).toBe(
			`Basic ${btoa(String.fromCharCode(...new TextEncoder().encode("us@er:p:ssé")))}`,
		);
		expect(parts?.url).toBe("https://bridge.example.com/simplefin");
	});

	test("surrounding whitespace is ignored", () => {
		expect(splitAccessUrl("  https://u:p@bridge.example.com/simplefin\n")?.url).toBe(
			"https://bridge.example.com/simplefin",
		);
	});

	test("an address longer than 2048 characters is not one to fetch", () => {
		const longPath = "a".repeat(2100);
		expect(splitAccessUrl(`https://u:p@bridge.example.com/${longPath}`)).toBeUndefined();
		expect(splitAccessUrl(`https://u:p@bridge.example.com/${"a".repeat(1900)}`)?.url).toContain(
			"bridge.example.com",
		);
	});

	test.each([
		["no credentials", "https://bridge.example.com/simplefin"],
		["no password", "https://user@bridge.example.com/simplefin"],
		["an empty password", "https://user:@bridge.example.com/simplefin"],
		["no user name", "https://:pass@bridge.example.com/simplefin"],
		["http", "http://u:p@bridge.example.com/simplefin"],
		["an IP address", "https://u:p@203.0.113.9/simplefin"],
		["localhost", "https://u:p@localhost/simplefin"],
		["a port", "https://u:p@bridge.example.com:444/simplefin"],
		["a broken escape", "https://u:%E0%A4%A@bridge.example.com/simplefin"],
		["not a URL", "nope"],
		["empty", ""],
	])("is undefined for %s", (_name, text) => {
		expect(splitAccessUrl(text)).toBeUndefined();
	});
});

function toBase64Bytes(bytes: number[]): string {
	return btoa(String.fromCharCode(...bytes));
}
