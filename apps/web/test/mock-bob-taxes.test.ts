import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

// "How are our taxes coming along?" in the demo: the chip (and its other wordings) answered from the Taxes mock's own page, for either
// person, with no AI and never a number from a form; tax advice is still turned away.

const ask = (as: "admin" | "member", question: string, taxes?: "done" | "owed" | "none") =>
	createMockDataSource({ as, ...(taxes === undefined ? {} : { taxes }) }).askBob(question);

describe("taxes in the demo's Bob", () => {
	it("says how the year is going to either person, and the Member hears the checklist too", async () => {
		for (const as of ["admin", "member"] as const) {
			const answer = await ask(as, "How are our taxes coming along?");
			expect(answer.kind, as).toBe("answer");
			expect(answer.text, as).toContain("9 forms: 3 expected, 2 received, 4 entered.");
			expect(answer.text, as).not.toMatch(/\d{2},\d{3}\.\d{2}/);
		}
	});

	it("reads another wording of a chip the same way", async () => {
		expect(await ask("member", "Where are we on taxes?")).toEqual(
			await ask("member", "How are our taxes coming along?"),
		);
	});

	it("names the forms not entered yet and says the typed result as the app writes money", async () => {
		expect((await ask("member", "Which tax forms are we still missing?")).text).toContain(
			"Sample Daycare: Expected.",
		);
		expect((await ask("member", "Do we get a tax refund?", "done")).text).toBe(
			"Tax year 2025.\nRefund: $1,425.00.",
		);
		expect((await ask("admin", "Do we get a tax refund?", "owed")).text).toBe(
			"Tax year 2025.\nOwed: −$380.00.",
		);
	});

	it("says so when no year has been started", async () => {
		expect((await ask("member", "How are our taxes coming along?", "none")).text).toBe(
			"No tax year has been started yet.",
		);
	});

	it("still turns away tax advice", async () => {
		expect((await ask("admin", "Which tax deductions can we claim?")).kind).not.toBe("answer");
	});
});
