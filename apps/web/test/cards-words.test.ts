import { describe, expect, it } from "vitest";
import { CARDS_WORDS, sentence } from "../src/pages/cards/cards-words.ts";

/** Every string the words file can say, with sample names put into the ones that take them. */
function allWords(): [string, string][] {
	const out: [string, string][] = [];
	for (const [key, value] of Object.entries(CARDS_WORDS)) {
		if (typeof value === "string") out.push([key, value]);
	}
	const W = CARDS_WORDS;
	const card = "Card ending 1031";
	const days = "From Oct 1, 2026, still in use";
	out.push(
		["editLabel", W.editLabel(card, days)],
		["endLabel", W.endLabel(card, days)],
		["removeLabel", W.removeLabel(card, days)],
		["removeQuestion", W.removeQuestion(card)],
		["removeGroup", W.removeGroup(card)],
		["endGroup", W.endGroup(card)],
		["saved", W.saved(card)],
		["ended", W.ended(card, "Through Dec 31, 2026")],
		["endedSame", W.endedSame(card)],
		["cleared", W.cleared(card)],
		["clearedSame", W.clearedSame(card)],
		["removed", W.removed(card)],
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
		expect(CARDS_WORDS.yesRemove).toBe("Yes, remove it");
		expect(CARDS_WORDS.noKeep).toBe("No, keep it");
		for (const key of [
			"add",
			"edit",
			"end",
			"remove",
			"save",
			"cancel",
			"lookButton",
			"tryAgain",
			"endClear",
		] as const) {
			expect(CARDS_WORDS[key].split(" ").length, key).toBeLessThanOrEqual(3);
		}
	});

	it("a visible button name is the start of its longer accessible name", () => {
		const card = "Card ending 1031";
		expect(CARDS_WORDS.editLabel(card, "Every day").startsWith(CARDS_WORDS.edit)).toBe(true);
		expect(CARDS_WORDS.endLabel(card, "Every day").startsWith(CARDS_WORDS.end)).toBe(true);
		expect(CARDS_WORDS.removeLabel(card, "Every day").startsWith(CARDS_WORDS.remove)).toBe(true);
		expect(CARDS_WORDS.savingLabel.startsWith("Saving")).toBe(true);
		expect(CARDS_WORDS.saving.startsWith("Saving")).toBe(true);
		expect(CARDS_WORDS.endingLabel.startsWith("Ending")).toBe(true);
		expect(CARDS_WORDS.ending.startsWith("Ending")).toBe(true);
	});

	it("the End / Remove hint says they leave the form, so a change is saved first", () => {
		expect(CARDS_WORDS.moreHint).toContain("save any change first");
	});

	it("says plainly that a removal keeps the row and the placed entries, and that the look-up keeps nothing", () => {
		const question = CARDS_WORDS.removeQuestion("Card ending 1031");
		expect(question).toContain("kept in the history, not deleted");
		expect(CARDS_WORDS.removedBody).toContain("Entries already placed keep their owner");
		expect(CARDS_WORDS.lookIntro).toContain("never saved");
		expect(CARDS_WORDS.removed("Card ending 1031")).toBe("Removed Card ending 1031.");
		expect(CARDS_WORDS.cleared("Card ending 1031")).toBe("Card ending 1031 has no last day now.");
	});
});

describe("sentence", () => {
	it("starts with a capital and ends with a full stop, and leaves one that already does alone", () => {
		expect(sentence("card must be the last 4 digits")).toBe("Card must be the last 4 digits.");
		expect(sentence("Already a sentence.")).toBe("Already a sentence.");
		expect(sentence("Really?")).toBe("Really?");
		expect(sentence("  padded  ")).toBe("Padded.");
		expect(sentence("")).toBe("");
		expect(sentence("   ")).toBe("");
	});
});
