import { describe, expect, it } from "vitest";
import { reasonSentence, TIDY_WORDS } from "../src/pages/aliases/tidy-words.ts";

/** Every string the words file can say, with sample names and numbers put into the ones that take them. */
function allWords(): [string, string][] {
	const out: [string, string][] = [];
	for (const [key, value] of Object.entries(TIDY_WORDS)) {
		if (typeof value === "string") out.push([key, value]);
	}
	const W = TIDY_WORDS;
	for (const n of [0, 1, 2, 7]) {
		out.push(
			[`proposalsTitle ${String(n)}`, W.proposalsTitle(n)],
			[`batchLine ${String(n)}`, W.batchLine(n, n)],
			[`batchLine last ${String(n)}`, W.batchLine(n, 0)],
			[`dropped ${String(n)}`, W.dropped(n)],
			[`confirmSummary ${String(n)}`, W.confirmSummary(n, n, n)],
			[`confirmCountHeading ${String(n)}`, W.confirmCountHeading(n)],
			[`appliedSummary ${String(n)}`, W.appliedSummary(n, n, n, n)],
		);
	}
	out.push(
		["groupHeading", W.groupHeading(2, 5)],
		["aliasMember", W.aliasMember("Maple Market", "Maple", "Groceries", "Gomez", false)],
		["aliasMember card", W.aliasMember("Maple Market", "Maple", "Groceries", "Not set", true)],
		["disagreeTitle", W.disagreeTitle(["envelope", "owner", "card payment"])],
		["disagreeBody all", W.disagreeBody(["envelope", "owner", "card payment"], "Groceries", "Gomez")],
		["disagreeBody card", W.disagreeBody(["card payment"], "Groceries", "Gomez")],
		["tickAllHeld 1", W.tickAllHeld(1)],
		["tickAllHeld 2", W.tickAllHeld(2)],
		["bankMember", W.bankMember("MPL MKT")],
		["cantApply", W.cantApply("The name is taken.")],
		["skipLabel", W.skipLabel("Maple Market")],
		["applying", W.applying(2, 3)],
		["outcomeDone", W.outcomeDone("Maple Market", 2, 1, true)],
		["outcomeDone none", W.outcomeDone("Maple Market", 0, 0, false)],
		["outcomePartial", W.outcomePartial("Maple Market", "It was refused.", ["MPL MKT 4", "MPL MKT 9"])],
		["outcomePartial name", W.outcomePartial("Maple Market", "It was refused.", [])],
		["outcomeFailed", W.outcomeFailed("Maple Market", "It was refused.")],
		["outcomeNotTried", W.outcomeNotTried("Maple Market")],
	);
	return out;
}

describe("Tidy up with Bob's words", () => {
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

	it("says one and many properly", () => {
		expect(TIDY_WORDS.proposalsTitle(1)).toBe("Bob suggests 1 group");
		expect(TIDY_WORDS.proposalsTitle(3)).toBe("Bob suggests 3 groups");
		expect(TIDY_WORDS.confirmSummary(1, 1, 0)).toBe("This will archive 1 alias, add 1 spelling.");
		expect(TIDY_WORDS.confirmSummary(2, 3, 1)).toBe(
			"This will archive 2 aliases, add 3 spellings, make 1 new alias.",
		);
		expect(TIDY_WORDS.dropped(1)).toContain("it was");
		expect(TIDY_WORDS.dropped(2)).toContain("they were");
	});

	it("says what a group disagrees on, and what the merge would pick", () => {
		expect(TIDY_WORDS.disagreeTitle(["envelope"])).toBe("These disagree on envelope");
		expect(TIDY_WORDS.disagreeTitle(["envelope", "owner", "card payment"])).toBe(
			"These disagree on envelope, owner and card payment",
		);
		const body = TIDY_WORDS.disagreeBody(["envelope", "owner"], "Groceries", "Gomez");
		expect(body).toContain("envelope Groceries and owner Gomez");
		expect(body).toContain("not ticked");
		expect(TIDY_WORDS.disagreeBody(["card payment"], "Groceries", "Gomez")).not.toContain("Groceries");
		expect(TIDY_WORDS.tickAllHeld(1)).toContain("1 group that disagrees is");
		expect(TIDY_WORDS.tickAllHeld(2)).toContain("2 groups that disagree are");
	});

	it("the button words are short, and the names of buttons say what they do", () => {
		for (const key of ["start", "tryAgain", "close", "skip", "back", "tickAll", "untickAll"] as const) {
			expect(TIDY_WORDS[key].split(" ").length, key).toBeLessThanOrEqual(5);
		}
		expect(TIDY_WORDS.apply).toBe("Apply the ticked groups");
		expect(TIDY_WORDS.skip).toBe("Skip this group");
		expect(TIDY_WORDS.merge).toBe("Merge these");
		expect(TIDY_WORDS.skipLabel("Maple")).toContain(TIDY_WORDS.skip);
	});

	it("a reason becomes one sentence with a full stop", () => {
		expect(reasonSentence("")).toBe("It was refused.");
		expect(reasonSentence("  Taken  ")).toBe("Taken.");
		expect(reasonSentence("Taken.")).toBe("Taken.");
		expect(reasonSentence("Taken?")).toBe("Taken?");
	});
});
