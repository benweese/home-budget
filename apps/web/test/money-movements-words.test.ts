import { describe, expect, it } from "vitest";
import { MOVEMENTS_WORDS, sentence } from "../src/pages/money-movements/money-movements-words.ts";

/** Every string the words file can say, with sample names and numbers put into the ones that take them. */
function allWords(): [string, string][] {
	const out: [string, string][] = [];
	for (const [key, value] of Object.entries(MOVEMENTS_WORDS)) {
		if (typeof value === "string") out.push([key, value]);
	}
	const W = MOVEMENTS_WORDS;
	out.push(
		["editLabel", W.editLabel("to trust")],
		["removeLabel", W.removeLabel("to trust")],
		["removeQuestion", W.removeQuestion("to trust")],
		["removeGroup", W.removeGroup("to trust")],
		["saved", W.saved("to trust")],
		["removed", W.removed("to trust")],
		["catchesToday", W.catchesToday("money movement: Hobby transfer")],
		["catchesMore", W.catchesMore(25, 30)],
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

	it("the words that name a button are short, and the two-step question's buttons match the other editors", () => {
		expect(MOVEMENTS_WORDS.yesRemove).toBe("Yes, remove it");
		expect(MOVEMENTS_WORDS.noKeep).toBe("No, keep it");
		for (const key of ["edit", "remove", "cancel", "tryButton", "tryAgain", "clearFilter"] as const) {
			expect(MOVEMENTS_WORDS[key].split(" ").length, key).toBeLessThanOrEqual(3);
		}
	});

	it("a visible button name is the start of its longer accessible name", () => {
		expect(MOVEMENTS_WORDS.editLabel("to trust").startsWith(MOVEMENTS_WORDS.edit)).toBe(true);
		expect(MOVEMENTS_WORDS.removeLabel("to trust").startsWith(MOVEMENTS_WORDS.remove)).toBe(true);
		expect(MOVEMENTS_WORDS.savingLabel.startsWith("Saving")).toBe(true);
		expect(MOVEMENTS_WORDS.saving.startsWith("Saving")).toBe(true);
	});

	it("says plainly that a removal stops matching and keeps the row, and that a money movement beats an alias", () => {
		const question = MOVEMENTS_WORDS.removeQuestion("to trust");
		expect(question).toContain("stops matching");
		expect(question).toContain("kept in the history, not deleted");
		expect(MOVEMENTS_WORDS.removedBody).toBe("It no longer matches anything.");
		expect(MOVEMENTS_WORDS.howRead).toContain("a money movement always beats an alias");
		expect(MOVEMENTS_WORDS.howRead).toContain("longest Match");
	});
});

describe("sentence", () => {
	it("starts with a capital and ends with a full stop, and leaves one that already does alone", () => {
		expect(sentence("an allowance needs the person it's for")).toBe(
			"An allowance needs the person it's for.",
		);
		expect(sentence('same words as "to trust"')).toBe('Same words as "to trust".');
		expect(sentence("Already a sentence.")).toBe("Already a sentence.");
		expect(sentence("Really?")).toBe("Really?");
		expect(sentence("done!")).toBe("Done!");
		expect(sentence("  padded  ")).toBe("Padded.");
		expect(sentence("")).toBe("");
		expect(sentence("   ")).toBe("");
	});
});
