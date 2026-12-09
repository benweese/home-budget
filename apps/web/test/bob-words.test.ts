import { describe, expect, it } from "vitest";
import { BOB_QUESTION_MAX } from "@home-budget/core";
import { BOB_WORDS as W } from "../src/pages/bob/bob-words.ts";

describe("the question counter's words", () => {
	it("says how many characters are left, in the singular for one", () => {
		expect(W.limit(50)).toBe("50 characters left.");
		expect(W.limit(2)).toBe("2 characters left.");
		expect(W.limit(1)).toBe("1 character left.");
	});

	it("says the limit is reached at none left, with core's own number", () => {
		expect(W.limit(0)).toBe(`You've reached the limit of ${String(BOB_QUESTION_MAX)} characters.`);
	});
});

describe("when Bob is back", () => {
	it("is a sentence about him, ending in a full stop", () => {
		expect(W.backAt("tomorrow at 9:00 AM")).toBe("Bob is back tomorrow at 9:00 AM.");
	});
});

describe("the kind of an answer that isn't an answer", () => {
	it("is a short plain line for each: refused, unavailable and resting (an ordinary answer has none)", () => {
		expect(W.kindLine).toEqual({
			refused: "Bob can't help with that one",
			unavailable: "Bob couldn't answer",
			resting: "Bob is resting",
		});
	});

	it("gives only the time when the day is already said (Bob's own words say tomorrow)", () => {
		expect(W.backTime("9:00 AM")).toBe("Back at 9:00 AM.");
	});
});
