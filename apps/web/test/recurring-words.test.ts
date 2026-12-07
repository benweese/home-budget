import { describe, expect, it } from "vitest";
import { RECURRING_WORDS, sentence } from "../src/pages/recurring/recurring-words.ts";

/** Every string the words file can say, with sample names and numbers put into the ones that take them. */
function allWords(): [string, string][] {
	const out: [string, string][] = [];
	for (const [key, value] of Object.entries(RECURRING_WORDS)) {
		if (typeof value === "string") out.push([key, value]);
	}
	const W = RECURRING_WORDS;
	out.push(
		["upcomingIntro", W.upcomingIntro(30)],
		["upcomingCaption", W.upcomingCaption("Within a week")],
		["editOnLabel", W.editOnLabel("Gallery", "Fri, Dec 4")],
		["endGroup", W.endGroup("Gallery")],
		["editLabel", W.editLabel("Gallery")],
		["endLabelFor", W.endLabelFor("Gallery")],
		["endItLabel", W.endItLabel("Gallery")],
		["endingLabel", W.endingLabel("Gallery")],
		["noEndLabel", W.noEndLabel("Gallery")],
		["removeLabel", W.removeLabel("Gallery")],
		["removeQuestion", W.removeQuestion("Gallery")],
		["removeGroup", W.removeGroup("Gallery")],
		["saved", W.saved("Gallery")],
		["removed", W.removed("Gallery")],
		["ended", W.ended("Gallery", "Dec 31, 2026")],
		["endedSame", W.endedSame("Gallery", "Dec 31, 2026")],
		["cleared", W.cleared("Gallery")],
		["clearedSame", W.clearedSame("Gallery")],
		["savedCreated", W.savedCreated("Dec 31, 2026")],
		["savedChanged", W.savedChanged("Dec 30, 2026")],
	);
	return out;
}

describe("the page's words", () => {
	it("every sentence is short, and none holds a link, an address or a long number", () => {
		for (const [key, text] of allWords()) {
			expect(text.trim(), key).not.toBe("");
			expect(text, key).not.toMatch(/https?:|www\.|@/);
			expect(text, key).not.toMatch(/\d{5,}/);
			for (const part of text.split(/(?<=[.?!])\s+/)) {
				expect(part.split(/\s+/).length, `${key}: ${part}`).toBeLessThanOrEqual(25);
			}
		}
	});

	it("the words that name a button are short, and the two-step question's buttons are the ones the brief names", () => {
		expect(RECURRING_WORDS.yesRemove).toBe("Yes, remove it");
		expect(RECURRING_WORDS.noKeep).toBe("No, keep it");
		for (const key of [
			"add",
			"edit",
			"end",
			"noEnd",
			"remove",
			"save",
			"cancel",
			"tryAgain",
			"clearFilter",
		] as const) {
			expect(RECURRING_WORDS[key].split(" ").length, key).toBeLessThanOrEqual(3);
		}
	});

	it("a visible button name is the start of its longer accessible name", () => {
		expect(RECURRING_WORDS.editLabel("Gallery").startsWith(RECURRING_WORDS.edit)).toBe(true);
		expect(RECURRING_WORDS.endLabelFor("Gallery").startsWith(RECURRING_WORDS.end)).toBe(true);
		expect(RECURRING_WORDS.endItLabel("Gallery").startsWith(RECURRING_WORDS.endIt)).toBe(true);
		expect(RECURRING_WORDS.endingLabel("Gallery").startsWith("Ending")).toBe(true);
		expect(RECURRING_WORDS.noEndLabel("Gallery").startsWith(RECURRING_WORDS.noEnd)).toBe(true);
		expect(RECURRING_WORDS.endWorking.startsWith("Ending")).toBe(true);
		expect(RECURRING_WORDS.removeLabel("Gallery").startsWith(RECURRING_WORDS.remove)).toBe(true);
	});

	it("says plainly that a removal keeps the row, and never says deleted without saying not", () => {
		const question = RECURRING_WORDS.removeQuestion("Gallery");
		expect(question).toContain("kept in the history, not deleted");
		expect(RECURRING_WORDS.removedBody).toContain("kept in the history");
		expect(RECURRING_WORDS.removed("Gallery")).toBe("Removed Gallery.");
		expect(RECURRING_WORDS.saved("Gallery")).toBe("Saved Gallery.");
	});

	it("says what a rule change does to the old row and to the days before it", () => {
		expect(RECURRING_WORDS.savedChanged("Dec 30, 2026")).toBe(
			"The old rule ended Dec 30, 2026. The new rule has its own row, so earlier days keep the old rule.",
		);
		expect(RECURRING_WORDS.ended("Gallery", "Dec 31, 2026")).toBe("Gallery now ends Dec 31, 2026.");
		expect(RECURRING_WORDS.endedSame("Gallery", "Dec 31, 2026")).toContain("Nothing changed.");
	});
});

describe("sentence", () => {
	it("starts with a capital and ends with a full stop, and leaves one that already does alone", () => {
		expect(sentence("no such kind")).toBe("No such kind.");
		expect(sentence('same words as "Gallery"')).toBe('Same words as "Gallery".');
		expect(sentence("Already a sentence.")).toBe("Already a sentence.");
		expect(sentence("Really?")).toBe("Really?");
		expect(sentence("done!")).toBe("Done!");
		expect(sentence("  padded  ")).toBe("Padded.");
		expect(sentence("")).toBe("");
		expect(sentence("   ")).toBe("");
	});
});
