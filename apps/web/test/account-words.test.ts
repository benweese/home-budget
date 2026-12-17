import { describe, expect, it } from "vitest";
import { ACCOUNT_WORDS as W } from "../src/pages/account/account-words.ts";

/** Every string the words file can say, with sample names and letters put into the ones that take them. */
function allWords(): [string, string][] {
	const out: [string, string][] = [];
	for (const [key, value] of Object.entries(W)) if (typeof value === "string") out.push([key, value]);
	// Letters stand in for digits: no sentence in the file may hold a run of digits, even a sample.
	out.push(
		["nameSaved", W.nameSaved("Morticia Addams")],
		["previewNote", W.previewNote("Morticia Addams")],
		["phoneEnds", W.phoneEnds("WXYZ")],
		["phoneSaved", W.phoneSaved("WXYZ")],
		["cardEnding", W.cardEnding("WXYZ")],
		["cardAdded", W.cardAdded("WXYZ")],
		["cardRemoveLabel", W.cardRemoveLabel("WXYZ")],
		["cardRemoveQuestion", W.cardRemoveQuestion("WXYZ")],
		["cardRemoveGroup", W.cardRemoveGroup("WXYZ")],
		["cardRemoved", W.cardRemoved("WXYZ")],
	);
	return out;
}

describe("the page's words", () => {
	it("every sentence is short, and none holds a link, an address or a run of digits", () => {
		for (const [key, text] of allWords()) {
			expect(text.trim(), key).not.toBe("");
			expect(text, key).not.toMatch(/https?:|www\.|@/);
			expect(text, key).not.toMatch(/\d{4,}/);
			for (const part of text.split(/(?<=[.?!])\s+/)) {
				expect(part.split(/\s+/).length, `${key}: ${part}`).toBeLessThanOrEqual(25);
			}
		}
	});

	it("masks the phone and the card the way the brief says", () => {
		expect(W.phoneEnds("4567")).toBe("Ends in 4567");
		expect(W.cardEnding("1234")).toBe("Card ending 1234");
		expect(W.phoneNone).toBe("No phone number saved.");
	});

	it("the phone field is write-only and says so: a new number, never the old one", () => {
		expect(W.phoneLabel).toBe("New phone number");
		expect(W.phoneIntro).toContain("last four digits");
	});

	it("the two-step questions have the buttons the other editors have", () => {
		expect(W.yesRemove).toBe("Yes, remove it");
		expect(W.noKeep).toBe("No, keep it");
		expect(W.phoneRemove).toBe("Remove my phone");
	});

	it("says plainly that a removed card is kept, not deleted, and that the whole household sees the avatar", () => {
		expect(W.cardRemoveQuestion("WXYZ")).toContain("kept, not deleted");
		expect(W.pictureIntro).toContain("Everyone in the household can see it");
		expect(W.uploadHint).toContain("Where and when it was taken is left out");
	});

	it("a visible button name is the start of its longer accessible name", () => {
		expect(W.cardRemoveLabel("WXYZ").startsWith(W.cardRemove)).toBe(true);
		// The four save buttons need no longer name: each is named for what it saves.
		expect(new Set([W.nameSave, W.pictureSave, W.phoneSave, W.cardAdd]).size).toBe(4);
		for (const key of [
			"nameSave",
			"pictureSave",
			"phoneSave",
			"phoneRemove",
			"cardAdd",
			"cardRemove",
		] as const) {
			expect(W[key].split(" ").length, key).toBeLessThanOrEqual(3);
		}
	});
});
