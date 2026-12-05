import { describe, expect, it } from "vitest";
import { ALIASES_WORDS, sentence } from "../src/pages/aliases/aliases-words.ts";

/** Every string the words file can say, with sample names and numbers put into the ones that take them. */
function allWords(): [string, string][] {
	const out: [string, string][] = [];
	for (const [key, value] of Object.entries(ALIASES_WORDS)) {
		if (typeof value === "string") out.push([key, value]);
	}
	const W = ALIASES_WORDS;
	out.push(
		["editLabel", W.editLabel("Graveside")],
		["removeLabel", W.removeLabel("Graveside")],
		["removeQuestion", W.removeQuestion("Graveside")],
		["removeGroup", W.removeGroup("Graveside")],
		["saved", W.saved("Graveside Grocer")],
		["removed", W.removed("Graveside")],
		["catchesToday", W.catchesToday("Graveside Grocer")],
		["catchesMore", W.catchesMore(25, 30)],
		["tryEnvelopeOwner", W.tryEnvelopeOwner("Groceries", "Household")],
	);
	return out;
}

describe("the page's words", () => {
	it("every sentence is short, and none holds a link, an address or a long number", () => {
		for (const [key, text] of allWords()) {
			expect(text.trim(), key).not.toBe("");
			expect(text, key).not.toMatch(/https?:|www\.|@/);
			expect(text, key).not.toMatch(/\d{4,}/);
			for (const part of text.split(/(?<=[.?!])\s+/)) {
				expect(part.split(/\s+/).length, `${key}: ${part}`).toBeLessThanOrEqual(25);
			}
		}
	});

	it("the words that name a button are short, and the two-step question's buttons are the ones the brief names", () => {
		expect(ALIASES_WORDS.yesRemove).toBe("Yes, remove it");
		expect(ALIASES_WORDS.noKeep).toBe("No, keep it");
		for (const key of [
			"add",
			"edit",
			"remove",
			"save",
			"cancel",
			"tryButton",
			"tryAgain",
			"clearFilter",
		] as const) {
			expect(ALIASES_WORDS[key].split(" ").length, key).toBeLessThanOrEqual(3);
		}
	});

	it("a visible button name is the start of its longer accessible name", () => {
		expect(ALIASES_WORDS.editLabel("Graveside").startsWith(ALIASES_WORDS.edit)).toBe(true);
		expect(ALIASES_WORDS.removeLabel("Graveside").startsWith(ALIASES_WORDS.remove)).toBe(true);
		expect(ALIASES_WORDS.savingLabel.startsWith("Saving")).toBe(true);
		expect(ALIASES_WORDS.saving.startsWith("Saving")).toBe(true);
	});

	it("says plainly that a removal stops matching and keeps the row, and never says deleted without saying not", () => {
		const question = ALIASES_WORDS.removeQuestion("Graveside");
		expect(question).toContain("stops matching");
		expect(question).toContain("kept in the history, not deleted");
		expect(ALIASES_WORDS.removedBody).toBe("It no longer matches anything.");
		expect(ALIASES_WORDS.removed("Graveside")).toBe("Removed Graveside.");
		expect(ALIASES_WORDS.saved("Graveside Grocer")).toBe("Saved Graveside Grocer.");
	});
});

describe("sentence", () => {
	it("starts with a capital and ends with a full stop, and leaves one that already does alone", () => {
		expect(sentence("no such envelope")).toBe("No such envelope.");
		expect(sentence('same words as "Ravens Roost"')).toBe('Same words as "Ravens Roost".');
		expect(sentence("Already a sentence.")).toBe("Already a sentence.");
		expect(sentence("Really?")).toBe("Really?");
		expect(sentence("done!")).toBe("Done!");
		expect(sentence("  padded  ")).toBe("Padded.");
		expect(sentence("")).toBe("");
		expect(sentence("   ")).toBe("");
	});
});
