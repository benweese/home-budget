import { describe, expect, it } from "vitest";
import { BOB_QUESTION_MAX } from "@home-budget/core";
import { answerLines, backWhen, charactersLeft } from "../src/pages/bob/bob-lines.ts";
import { BOB_COUNTER_FROM } from "../src/pages/bob/bob-words.ts";

describe("answerLines", () => {
	it("keeps each line of an answer, in order, as its own line", () => {
		expect(answerLines("First line.\nSecond line.\nThird line.")).toEqual([
			"First line.",
			"Second line.",
			"Third line.",
		]);
	});

	it("reads every kind of line break, and drops blank lines and stray spaces", () => {
		expect(answerLines("  One.  \r\n\r\nTwo.\rThree.\n\n   \nFour.\n")).toEqual([
			"One.",
			"Two.",
			"Three.",
			"Four.",
		]);
	});

	it("returns plain text for markup: the words are never read as HTML", () => {
		expect(answerLines("<b>Hi</b> & <script>x</script>")).toEqual(["<b>Hi</b> & <script>x</script>"]);
	});

	it("is empty for no words", () => {
		expect(answerLines("")).toEqual([]);
		expect(answerLines(" \n \n")).toEqual([]);
	});
});

describe("charactersLeft", () => {
	it("says nothing until the text is within the counter's distance of the limit", () => {
		expect(charactersLeft(0, BOB_QUESTION_MAX)).toBeUndefined();
		expect(charactersLeft(BOB_QUESTION_MAX - BOB_COUNTER_FROM - 1, BOB_QUESTION_MAX)).toBeUndefined();
	});

	it("counts down from exactly the counter's distance", () => {
		expect(charactersLeft(BOB_QUESTION_MAX - BOB_COUNTER_FROM, BOB_QUESTION_MAX)).toBe(BOB_COUNTER_FROM);
		expect(charactersLeft(BOB_QUESTION_MAX - 1, BOB_QUESTION_MAX)).toBe(1);
		expect(charactersLeft(BOB_QUESTION_MAX, BOB_QUESTION_MAX)).toBe(0);
	});

	it("never goes below zero", () => {
		expect(charactersLeft(BOB_QUESTION_MAX + 7, BOB_QUESTION_MAX)).toBe(0);
	});
});

describe("backWhen", () => {
	// Thu Dec 3 2026, 10:00 in New York.
	const now = new Date("2026-12-03T15:00:00Z");
	const zone = "America/New_York";

	it("says today, with the time on the household's clock", () => {
		expect(backWhen("2026-12-03T23:30:00Z", now, zone)).toEqual({
			kind: "at",
			text: "today at 6:30 PM",
			time: "6:30 PM",
			tomorrow: false,
		});
	});

	it("says tomorrow", () => {
		expect(backWhen("2026-12-04T14:00:00Z", now, zone)).toEqual({
			kind: "at",
			text: "tomorrow at 9:00 AM",
			time: "9:00 AM",
			tomorrow: true,
		});
	});

	it("says the day for a later one", () => {
		expect(backWhen("2026-12-06T14:05:00Z", now, zone)).toEqual({
			kind: "at",
			text: "Sun, Dec 6 at 9:05 AM",
			time: "9:05 AM",
			tomorrow: false,
		});
	});

	it("uses the household's day, not UTC's: 11 PM there is already the next day in UTC", () => {
		expect(backWhen("2026-12-04T04:30:00Z", now, zone)).toEqual({
			kind: "at",
			text: "today at 11:30 PM",
			time: "11:30 PM",
			tomorrow: false,
		});
		expect(backWhen("2026-12-04T05:30:00Z", now, zone)).toEqual({
			kind: "at",
			text: "tomorrow at 12:30 AM",
			time: "12:30 AM",
			tomorrow: true,
		});
	});

	it("counts days on the household's calendar, not UTC's: 10 PM Thursday there is already Friday in UTC", () => {
		const lateThursday = new Date("2026-12-04T03:00:00Z");
		expect(backWhen("2026-12-04T14:00:00Z", lateThursday, zone)).toEqual({
			kind: "at",
			text: "tomorrow at 9:00 AM",
			time: "9:00 AM",
			tomorrow: true,
		});
	});

	it("says now when the moment has passed (or is this very moment)", () => {
		expect(backWhen("2026-12-03T14:59:59Z", now, zone)).toEqual({ kind: "passed" });
		expect(backWhen("2026-12-03T15:00:00Z", now, zone)).toEqual({ kind: "passed" });
	});

	it("has no words for something that isn't a moment or a zone", () => {
		expect(backWhen("soon", now, zone)).toBeUndefined();
		expect(backWhen("2026-12-04T14:00:00Z", now, "Not/AZone")).toBeUndefined();
	});
});
