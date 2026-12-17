import { AUTO_COLOUR_COUNT, AVATAR_COLOURS, AVATAR_KEYS } from "@home-budget/core";
import { AVATAR_TONES } from "@home-budget/ui-tokens";
import { describe, expect, it } from "vitest";
import { initialsOf, TONE_COUNT, toneOf, toneOfPerson } from "../src/avatar-model.ts";

describe("initialsOf", () => {
	it("is the first letter of the first two words, upper-case", () => {
		expect(initialsOf("Gomez")).toBe("G");
		expect(initialsOf("gomez")).toBe("G");
		expect(initialsOf("Wednesday Addams")).toBe("WA");
		expect(initialsOf("morticia frump addams")).toBe("MF");
	});

	it("ignores extra spaces and keeps a whole letter when it is more than one code unit", () => {
		expect(initialsOf("  Uncle   Fester ")).toBe("UF");
		expect(initialsOf("Émile Zola")).toBe("ÉZ");
		expect(initialsOf("𝓐lice")).toBe("𝓐");
	});

	it("takes the first letter or number of each word, skipping punctuation: (Bob) is B", () => {
		expect(initialsOf("(Bob)")).toBe("B");
		expect(initialsOf("“Bob” -Smith")).toBe("BS");
		expect(initialsOf("2nd Street")).toBe("2S");
	});

	it("upper-cases first, then takes one whole letter: ß is S, not SS", () => {
		expect(initialsOf("ßeta")).toBe("S");
		expect(initialsOf("ßeta ßeta")).toBe("SS");
	});

	it("keeps a letter with its accent together, composed or not", () => {
		expect(initialsOf("e\u0301mile")).toBe("E\u0301");
	});

	it("never splits a flag or a family emoji, which have no letter to prefer", () => {
		expect(initialsOf("🇨🇦")).toBe("🇨🇦");
		expect(initialsOf("👨‍👩‍👧 Bob")).toBe("👨‍👩‍👧B");
		expect(Array.from(initialsOf("🇨🇦")).length).toBe(2);
	});

	it("is a question mark for no name at all, so the badge is never empty", () => {
		expect(initialsOf("")).toBe("?");
		expect(initialsOf("   ")).toBe("?");
	});
});

describe("badge colours", () => {
	it("there is one colour in the palette per token, and the CSS tokens have exactly as many", () => {
		expect(TONE_COUNT).toBe(AVATAR_COLOURS.length);
		expect(TONE_COUNT).toBe(AVATAR_TONES.length);
		expect(TONE_COUNT).toBe(8);
	});

	it("each original icon keeps its own colour, in the key's order", () => {
		expect(AVATAR_KEYS.slice(0, 6).map((avatar) => toneOf({ id: "x", name: "X", avatar }))).toEqual([
			0, 1, 2, 3, 4, 5,
		]);
	});

	it("a person with no icon gets a stable colour from their id, always one of the first six", () => {
		expect(toneOfPerson("gomez")).toBe(toneOfPerson("gomez"));
		// Fixed examples: the sum of the code points, modulo six ("a" is 97, "b" 98, "ab" 195).
		expect(toneOfPerson("a")).toBe(1);
		expect(toneOfPerson("b")).toBe(2);
		expect(toneOfPerson("ab")).toBe(3);
		expect(toneOfPerson("")).toBe(0);
		for (const id of ["gomez", "morticia", "wednesday", "pugsley", "x", "a-very-long-id-1234567890"]) {
			const tone = toneOfPerson(id);
			expect(tone).toBeGreaterThanOrEqual(0);
			expect(tone).toBeLessThan(AUTO_COLOUR_COUNT);
		}
	});

	it("an original icon decides the colour when none is picked, the id only when there is none, and a new icon uses the id", () => {
		expect(toneOf({ id: "a", name: "A", avatar: "badge-4" })).toBe(3);
		expect(toneOf({ id: "a", name: "A", avatar: null })).toBe(1);
		expect(toneOf({ id: "a", name: "A", avatar: "bobcat" })).toBe(1);
	});

	it("a picked colour wins over all of those, and the last two colours are only ever picked", () => {
		expect(toneOf({ id: "a", name: "A", avatar: "badge-4", colour: "silver" })).toBe(7);
		expect(toneOf({ id: "a", name: "A", avatar: null, colour: "green" })).toBe(6);
		expect(toneOf({ id: "a", name: "A", avatar: null, colour: null })).toBe(1);
		expect(toneOf({ id: "a", name: "A", avatar: null }, "pink")).toBe(2);
	});
});
