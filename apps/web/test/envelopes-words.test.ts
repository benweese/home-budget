import { WEEKLY_LOCKED, weeklyWords } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import { ENVELOPES_WORDS, sentence } from "../src/pages/envelopes/envelopes-words.ts";

/** Every string the words file can say, with a sample name put into the ones that take one. */
function allWords(): [string, string][] {
	const out: [string, string][] = [];
	for (const [key, value] of Object.entries(ENVELOPES_WORDS)) {
		if (typeof value === "string") out.push([key, value]);
	}
	const W = ENVELOPES_WORDS;
	out.push(
		["closeQuestion", W.closeQuestion("Family reunion")],
		["closeGroup", W.closeGroup("Family reunion")],
		["editLabel", W.editLabel("Family reunion")],
		["closeLabel", W.closeLabel("Family reunion")],
		["reopenLabel", W.reopenLabel("Family reunion")],
		["privateLockedHint", W.privateLockedHint("Gomez")],
		["added", W.added("Family reunion")],
		["saved", W.saved("Family reunion")],
		["closed", W.closed("Family reunion")],
		["reopened", W.reopened("Family reunion")],
	);
	return out;
}

describe("the page's words", () => {
	it("every sentence is short, and none holds a link, an address, money or a long number", () => {
		for (const [key, text] of allWords()) {
			expect(text.trim(), key).not.toBe("");
			expect(text, key).not.toMatch(/https?:|www\.|@/);
			expect(text, key).not.toMatch(/\d{4,}/);
			expect(text, key).not.toMatch(/\$\d/);
			for (const part of text.split(/(?<=[.?!])\s+/)) {
				expect(part.split(/\s+/).length, `${key}: ${part}`).toBeLessThanOrEqual(25);
			}
		}
	});

	it("the two-step question's buttons are the ones the brief names, and button words are short", () => {
		expect(ENVELOPES_WORDS.yesClose).toBe("Yes, close it");
		expect(ENVELOPES_WORDS.noKeep).toBe("No, keep it open");
		for (const key of ["add", "edit", "close", "reopen", "save", "cancel", "tryAgain"] as const) {
			expect(ENVELOPES_WORDS[key].split(" ").length, key).toBeLessThanOrEqual(3);
		}
	});

	it("a visible button name is the start of its longer accessible name", () => {
		const name = "Family reunion";
		expect(ENVELOPES_WORDS.editLabel(name).startsWith(ENVELOPES_WORDS.edit)).toBe(true);
		expect(ENVELOPES_WORDS.closeLabel(name).startsWith(ENVELOPES_WORDS.close)).toBe(true);
		expect(ENVELOPES_WORDS.reopenLabel(name).startsWith(ENVELOPES_WORDS.reopen)).toBe(true);
		expect(ENVELOPES_WORDS.savingLabel.startsWith("Saving")).toBe(true);
		expect(ENVELOPES_WORDS.saving.startsWith("Saving")).toBe(true);
		expect(ENVELOPES_WORDS.addMoneyLabel(name).startsWith(ENVELOPES_WORDS.addMoney)).toBe(true);
		expect(ENVELOPES_WORDS.giveBackLabel(name).startsWith(ENVELOPES_WORDS.giveBack)).toBe(true);
	});

	it("the weekly notes are core's own words and promise no way to set the amounts that the app doesn't have", () => {
		expect(weeklyWords("admin")).toBe(WEEKLY_LOCKED);
		expect(WEEKLY_LOCKED).toBe(
			"The weekly envelopes can't be closed or renamed. Their amounts aren't changed here.",
		);
		// A member is told who changes a weekly amount, and that it is not on this page (there is no Settings editor for it).
		expect(weeklyWords("member")).toBe(
			"The weekly envelopes can't be closed or renamed. Only the admin changes their amounts, and not here.",
		);
		expect(weeklyWords("member")).not.toMatch(/Settings/);
	});

	it("tells a member the admin still sees her private envelope on this page, and says nothing the page doesn't do", () => {
		expect(ENVELOPES_WORDS.privateHintMember).toContain("The admin still sees it on this page");
		expect(ENVELOPES_WORDS.privateHint).not.toContain("admin");
	});

	it("says plainly that a close sends what is left back to cash flow and can be undone, and never promises a delete", () => {
		const question = ENVELOPES_WORDS.closeQuestion("Family reunion");
		expect(question).toContain("goes back to your cash flow");
		expect(question).toContain("reopen it later");
		expect(ENVELOPES_WORDS.closedBody).toBe("What was left goes back to your cash flow.");
		expect(ENVELOPES_WORDS.closed("Family reunion")).toBe("Closed Family reunion.");
		expect(ENVELOPES_WORDS.reopened("Family reunion")).toBe("Reopened Family reunion.");
		for (const [key, text] of allWords()) expect(text.toLowerCase(), key).not.toMatch(/delet/);
	});

	it("says what a fund is where the kind is chosen: money that comes in, and a tally", () => {
		expect(ENVELOPES_WORDS.kindNote).toContain("you add what comes in");
		expect(ENVELOPES_WORDS.kindNote).toContain("tally");
	});
});

describe("sentence", () => {
	it("starts with a capital and ends with a full stop, and leaves one that already does alone", () => {
		expect(sentence("no such envelope")).toBe("No such envelope.");
		expect(sentence("Already a sentence.")).toBe("Already a sentence.");
		expect(sentence("Really?")).toBe("Really?");
		expect(sentence("done!")).toBe("Done!");
		expect(sentence("  padded  ")).toBe("Padded.");
		expect(sentence("")).toBe("");
		expect(sentence("   ")).toBe("");
	});
});
