import { describe, expect, it } from "vitest";
import { BOB_CHIPS, bobChipsFor } from "@home-budget/core";
import { DataSourceError } from "../src/data/data-source.ts";
import { DEMO_FREE_TEXT_WORDS } from "../src/data/mock-bob.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

// Bob on the mock household: the demo's suggested questions and their answers come from core on the Addams facts, with no AI.

describe("the suggested questions", () => {
	it("are core's chips for the admin, in order, as id and words", async () => {
		const chips = await createMockDataSource({ as: "admin" }).bobChips();
		expect(chips).toEqual(bobChipsFor("admin").map((chip) => ({ id: chip.id, text: chip.label })));
		expect(chips.length).toBe(BOB_CHIPS.length);
	});

	it("are the shorter list for the member", async () => {
		const chips = await createMockDataSource({ as: "member" }).bobChips();
		expect(chips.map((chip) => chip.id)).toEqual(["next-payday", "left-this-week"]);
	});
});

describe("asking a suggested question", () => {
	it("answers the admin from the dashboard's facts, in core's words", async () => {
		const answer = await createMockDataSource({ as: "admin" }).askBob("How much is in checking today?");
		expect(answer.kind).toBe("answer");
		expect(answer.text.split("\n")[0]).toBe("Checking today is $5,447.50.");
	});

	it("answers the member from Partner's page", async () => {
		const answer = await createMockDataSource({ as: "member" }).askBob("When is the next payday?");
		expect(answer).toEqual({ kind: "answer", text: "Next payday is Fri, Dec 4, with $3,100.00 coming in." });
	});

	it("answers the coming bills from the recurring items (admin)", async () => {
		const answer = await createMockDataSource({ as: "admin" }).askBob("What bills are coming up?");
		expect(answer.kind).toBe("answer");
		expect(answer.text.length).toBeGreaterThan(20);
	});

	it("takes the words as they are shown, whatever the case or spacing", async () => {
		const source = createMockDataSource({ as: "member" });
		const exact = await source.askBob("When is the next payday?");
		expect(await source.askBob("  when IS the   next payday? ")).toEqual(exact);
	});

	it("does not answer a member an admin-only chip: it's a typed question to the demo", async () => {
		const answer = await createMockDataSource({ as: "member" }).askBob("How much is in checking today?");
		expect(answer).toEqual({ kind: "refused", text: DEMO_FREE_TEXT_WORDS });
	});
});

describe("a question typed in your own words", () => {
	it("is refused in Bob's voice: the demo has no model, and says so", async () => {
		const answer = await createMockDataSource({ as: "admin" }).askBob("Can I afford a vacation?");
		expect(answer).toEqual({ kind: "refused", text: DEMO_FREE_TEXT_WORDS });
		expect(DEMO_FREE_TEXT_WORDS).toMatch(/real app/);
		expect(DEMO_FREE_TEXT_WORDS).toMatch(/suggested questions/);
	});
});

describe("a mock that can't be reached", () => {
	it("rejects both reads, as every other read of the error scenario does", async () => {
		const source = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(source.bobChips()).rejects.toBeInstanceOf(DataSourceError);
		await expect(source.askBob("When is the next payday?")).rejects.toBeInstanceOf(DataSourceError);
	});
});
