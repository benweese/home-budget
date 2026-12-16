import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

// "What are my insights?", "any flags?" and "why is there a flag on Dec 3?" typed in the demo: core's read questions on the Addams
// household's own Insights and Flags views, worded from facts with no AI, the same masking as the pages.

const ask = (as: "admin" | "member", question: string) => createMockDataSource({ as }).askBob(question);

describe("what are my insights", () => {
	it("is answered from the Insights view for either person, ending with the month by month line", async () => {
		for (const as of ["admin", "member"] as const) {
			const answer = await ask(as, "What are my insights?");
			expect(answer.kind, as).toBe("answer");
			expect(answer.text, as).toContain("Month by month:");
		}
	});

	it("shows the member another person's private envelope as Private, never by name", async () => {
		const member = (await ask("member", "What are my insights?")).text;
		expect(member).not.toMatch(/train set/i);
		expect(member).toContain("A private envelope is down $129.00");
		expect((await ask("admin", "What are my insights?")).text).toMatch(/train set/i);
	});
});

describe("any flags", () => {
	it("lists the open flags, highest first, for either person", async () => {
		for (const as of ["admin", "member"] as const) {
			const answer = await ask(as, "Any flags?");
			expect(answer.kind, as).toBe("answer");
			expect(answer.text, as).toMatch(/flags? (is|are) open/i);
		}
	});

	it("never carries the admin's private envelope name to the member, and keeps each flag's day and words", async () => {
		const member = (await ask("member", "Any flags?")).text;
		expect(member).not.toMatch(/train set/i);
		expect(member).toContain("Check soon: Bigger than usual on Wed, Dec 2.");
		expect(member).toContain("Just so you know: Looks like a new subscription on Thu, Dec 3.");
	});
});

describe("explain this flag", () => {
	it("explains the highest open flag from its rule: the money rule, the numbers and what clears it", async () => {
		const text = (await ask("admin", "Explain this flag")).text;
		expect(text).toMatch(/from money rule MR-24\d/);
		expect(text).toContain("It clears if");
	});

	it("explains a flag by its day, and says plainly when no flag matches", async () => {
		const day = (await ask("admin", "Why is there a flag on Dec 3?")).text;
		expect(day).toMatch(/from money rule MR-24\d/);
		const none = (await ask("admin", "Why is there a flag on Dec 28?")).text;
		expect(none).toContain("No open flag matches that.");
	});

	it("does not name the admin's private envelope to the member", async () => {
		const text = (await ask("member", "Why is there a flag on Dec 3?")).text;
		expect(text).not.toMatch(/train set/i);
	});
});

describe("a question that is not a read question", () => {
	it("still gets the demo's no-model refusal", async () => {
		const answer = await ask("admin", "Flag this charge as odd");
		expect(answer.kind).not.toBe("answer");
	});
});
