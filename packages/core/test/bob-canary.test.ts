import { describe, expect, it } from "vitest";
import { CANARY_MIN_LENGTH, canaryPrefix, findCanary, parseCanaries } from "../src/index.ts";

// Every token in this file is made up and obviously fake.
const ONE = "fake-canary-one";
const TWO = "FAKE_CANARY_TWO";

describe("parseCanaries", () => {
	it("reads a comma-separated list, trimming each token", () => {
		expect(parseCanaries(` ${ONE} ,${TWO}  `)).toEqual([ONE, TWO]);
	});

	it("is empty for a missing, empty or blank secret", () => {
		expect(parseCanaries(undefined)).toEqual([]);
		expect(parseCanaries("")).toEqual([]);
		expect(parseCanaries("  ,  , ")).toEqual([]);
	});

	it("ignores entries shorter than 8 characters (a short one would match ordinary words) and keeps ones of exactly 8", () => {
		expect(CANARY_MIN_LENGTH).toBe(8);
		expect(parseCanaries(`short,abcdefg,abcdefgh,${ONE}`)).toEqual(["abcdefgh", ONE]);
	});

	it("keeps each token once", () => {
		expect(parseCanaries(`${ONE},${ONE},${TWO}`)).toEqual([ONE, TWO]);
	});
});

describe("findCanary", () => {
	const canaries = [ONE, TWO];

	it("finds a token anywhere in the text and says which one", () => {
		expect(findCanary(`my note says ${ONE} and more`, canaries)).toBe(ONE);
		expect(findCanary(TWO, canaries)).toBe(TWO);
	});

	it("is a miss for ordinary text, and for no tokens at all", () => {
		expect(findCanary("Can I spend $12.50 on groceries?", canaries)).toBeUndefined();
		expect(findCanary(ONE, [])).toBeUndefined();
	});

	it("matches whatever the letter case: a mangled copy is still a copy", () => {
		expect(findCanary("see FAKE-CANARY-ONE here", canaries)).toBe(ONE);
		expect(findCanary("see fake_canary_two here", canaries)).toBe(TWO);
	});

	it("is not fooled by a token that is only part of what the text says", () => {
		expect(findCanary("fake-canary-on", canaries)).toBeUndefined();
	});

	it("never matches an empty token", () => {
		expect(findCanary("anything", [""])).toBeUndefined();
	});
});

describe("canaryPrefix", () => {
	it("is the first 3 characters and nothing more", () => {
		expect(canaryPrefix(ONE)).toBe("fak");
		expect(canaryPrefix("ab")).toBe("ab");
	});
});
