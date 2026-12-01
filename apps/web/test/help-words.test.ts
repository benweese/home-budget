import { describe, expect, it } from "vitest";
import {
	answerMeanings,
	breaksSteps,
	buttonMeanings,
	emergencyWords,
	helpSections,
	upperFirst,
	whoToAsk,
} from "../src/pages/help/help-words.ts";

/** Every sentence the pages can say, for a name, so each rule below covers all of them. */
function everySentence(admin: string): string[] {
	const sections = helpSections(admin);
	const emergency = emergencyWords(admin, "The App");
	return [
		sections.intro,
		...answerMeanings(admin).flatMap((a) => [a.heading, ...a.body]),
		...buttonMeanings().flatMap((b) => [b.term, ...b.meaning]),
		...sections.outOfDate.body,
		...sections.needsNote.body,
		...sections.cannot.items,
		...whoToAsk(admin, false, true),
		...whoToAsk(admin, false, false),
		...whoToAsk(admin, true, false),
		emergency.intro,
		...emergency.steps,
		...emergency.why,
		...emergency.cannot,
		...breaksSteps(admin, false).flatMap((s) => [s.title, s.body]),
		...breaksSteps(admin, true).flatMap((s) => [s.title, s.body]),
	];
}

describe("the Help and Emergency words", () => {
	for (const admin of ["Gomez", "the admin"]) {
		describe(`for "${admin}"`, () => {
			const lines = everySentence(admin);

			it("holds no digits, so no amount, phone number or date can be in it", () => {
				for (const line of lines) expect(line).not.toMatch(/\d/);
			});

			it("holds no exclamation marks, emoji, links or product names", () => {
				for (const line of lines) {
					expect(line).not.toMatch(/[!]|\p{Extended_Pictographic}/u);
					expect(line).not.toMatch(/https?:|www\.|\.com|password manager|1password/i);
				}
			});

			it("is short sentences: none runs past 25 words", () => {
				for (const line of lines) {
					for (const sentence of line.split(/(?<=[.?])\s+/)) {
						expect(sentence.split(/\s+/).length, sentence).toBeLessThanOrEqual(25);
					}
				}
			});

			it("never starts a line with a lower-case name", () => {
				for (const line of lines) expect(line).toMatch(/^[A-Z]/);
			});
		});
	}

	it("uses the admin's name wherever it points to them, and no other name", () => {
		const ask = answerMeanings("Ada").find((a) => a.id === "ask");
		expect(ask?.heading).toBe("Ask Ada");
		expect(ask?.body.join(" ")).toContain("Ask Ada first");
		expect(helpSections("Ada").outOfDate.body.join(" ")).toContain("Text Ada");
		expect(emergencyWords("Ada", "The App").intro).toContain("Ada cannot be reached");
		expect(everySentence("Ada").join(" ")).not.toMatch(/Gomez|Morticia|Ben\b|Bob\b/);
	});

	it("the answers are the ones the page gives, in the order a person meets them", () => {
		expect(answerMeanings("Ada").map((a) => a.heading)).toEqual([
			"Yes",
			"Ask Ada",
			"No",
			"Unknown",
			"Over the envelope",
		]);
	});

	it("each answer has the same colour and icon as the page's own answer card", () => {
		expect(answerMeanings("Ada").map((a) => [a.id, a.tone, a.icon])).toEqual([
			["yes", "good", "check"],
			["ask", "tight", "alert"],
			["no", "bad", "cross"],
			["unknown", "neutral", "question"],
			["over", "tight", "alert"],
		]);
	});

	it("the buttons explained are the page's own: Check, Add it, Log it anyway, Undo, Move money", () => {
		expect(buttonMeanings().map((b) => b.term)).toEqual([
			"Check",
			"Add it",
			"Log it anyway",
			"Undo",
			"Move money",
		]);
	});

	it("the emergency words point to the household emergency password vault and carry no name or address for it", () => {
		const text = [...emergencyWords("Ada", "The App").steps, ...emergencyWords("Ada", "The App").why].join(
			" ",
		);
		expect(text).toContain("household emergency password vault");
		expect(text).toContain("household emergency plan");
	});

	it("the Emergency steps are in order: try the admin, open the vault, follow the plan, then do not guess", () => {
		const { steps } = emergencyWords("Ada", "The App");
		expect(steps[0]).toContain("Try Ada again");
		expect(steps[1]).toContain("household emergency password vault");
		expect(steps[2]).toContain("household emergency plan");
		expect(steps[3]).toContain("Do not guess");
		expect(steps[3]).toContain("The App looks wrong");
		expect(steps[3]).toContain("bank");
	});

	it("'If it breaks' has five steps in the same order for everyone; only the text step differs for the admin", () => {
		const member = breaksSteps("Ada", false);
		const admin = breaksSteps("Ada", true);
		expect(member.map((s) => s.id)).toEqual(["reload", "connection", "updated", "text", "plan"]);
		expect(admin.map((s) => s.id)).toEqual(member.map((s) => s.id));
		expect(member.find((s) => s.id === "text")?.title).toBe("Text Ada.");
		expect(admin.find((s) => s.id === "text")?.title).toBe("Check the bank pull line.");
		expect(member.filter((s) => s.id !== "text")).toEqual(admin.filter((s) => s.id !== "text"));
	});

	it("who to ask depends on who is looking, and says so plainly", () => {
		expect(whoToAsk("Ada", false, true).join(" ")).toContain("Ada is the person to ask");
		expect(whoToAsk("Ada", false, true).join(" ")).toContain("opens your messages");
		expect(whoToAsk("Ada", false, false).join(" ")).toContain("Ask in person, or by phone");
		expect(whoToAsk("Ada", true, true).join(" ")).toContain("You are the admin");
	});

	it("upperFirst only changes the first letter", () => {
		expect(upperFirst("the admin")).toBe("The admin");
		expect(upperFirst("Gomez")).toBe("Gomez");
		expect(upperFirst("")).toBe("");
	});
});
