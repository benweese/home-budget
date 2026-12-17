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

	it("are the same list for the member: she has every question", async () => {
		const chips = await createMockDataSource({ as: "member" }).bobChips();
		expect(chips).toEqual(bobChipsFor("member").map((chip) => ({ id: chip.id, text: chip.label })));
		expect(chips.map((chip) => chip.id)).toEqual(
			(await createMockDataSource({ as: "admin" }).bobChips()).map((chip) => chip.id),
		);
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

	it("answers the week ahead for either person, from the forecast, by the chip's label or any of its wordings", async () => {
		for (const as of ["admin", "member"] as const) {
			const source = createMockDataSource({ as });
			const label = await source.askBob("What's coming up this week?");
			expect(label.kind).toBe("answer");
			expect(label.text.split("\n").at(0)).toBe(
				"3 bills due this week, $770.00 in all; lowest balance is $5,447.50 on Thu, Dec 3, above the $500.00 cushion.",
			);
			for (const wording of [
				"any bills this week?",
				"what's due this week",
				"What is coming up this week?",
			]) {
				expect(await source.askBob(wording), `${as}: ${wording}`).toEqual(label);
			}
		}
	});

	it("takes the words as they are shown, whatever the case or spacing", async () => {
		const source = createMockDataSource({ as: "member" });
		const exact = await source.askBob("When is the next payday?");
		expect(await source.askBob("  when IS the   next payday? ")).toEqual(exact);
	});

	it("answers the member every chip too, from her own snapshots (what the admin used to have alone)", async () => {
		const source = createMockDataSource({ as: "member" });
		for (const chip of await source.bobChips()) {
			const answer = await source.askBob(chip.text);
			expect(answer.kind, chip.id).toBe("answer");
		}
		const checking = await source.askBob("How much is in checking today?");
		expect(checking.text.split("\n")[0]).toBe("Checking today is $5,447.50.");
		const bills = await source.askBob("What bills are coming up?");
		expect(bills.text).toContain("Gomez's dividends, $3,100.00");
	});

	it("shows the member another person's private envelope as Private, with its amounts", async () => {
		const text = (await createMockDataSource({ as: "member" }).askBob("What is left in each envelope?")).text;
		expect(text).not.toMatch(/train/i);
		expect(text).toMatch(/^Private.*\$/m);
		const admin = (await createMockDataSource({ as: "admin" }).askBob("What is left in each envelope?")).text;
		expect(admin).toMatch(/train/i);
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

describe("a plain Can I spend question typed in the demo (no model, with the household's sales tax)", () => {
	it("is answered from the spend check with the tax added, for either person", async () => {
		for (const as of ["member", "admin"] as const) {
			const answer = await createMockDataSource({ as }).askBob("Can I spend $12.50?");
			expect(answer.kind).toBe("answer");
			expect(answer.text).toContain("$12.50 purchase plus $0.91 sales tax (7.25%), $13.41 in all");
		}
	});

	it("works the tax at the place the question names, and names it when it is not the household's default", async () => {
		const omaha = await createMockDataSource({ as: "member" }).askBob("Can I spend $12.50 in Omaha?");
		expect(omaha.text).toContain("$12.50 purchase plus $0.88 sales tax (7%) in Omaha, NE, $13.38 in all");
		// A household whose default place is Omaha does not need it said.
		const home = await createMockDataSource({ as: "member", place: "omaha-ne" }).askBob(
			"Can I spend $12.50 in Omaha?",
		);
		expect(home.text).toContain("$12.50 purchase plus $0.88 sales tax (7%), $13.38 in all");
	});

	it("takes 'no tax' as the person typing it says it, and a household with no tax adds none", async () => {
		const exempt = await createMockDataSource({ as: "member" }).askBob(
			"Can I spend $12.50 on groceries, no tax?",
		);
		expect(exempt.text).toContain("$12.50 purchase with no sales tax");
		const none = await createMockDataSource({ as: "member", tax: "off" }).askBob("Can I spend $12.50?");
		expect(none.text).not.toMatch(/sales tax/);
		expect(none.text).toContain("$12.50 purchase");
	});

	it("leaves a question that is not plainly a spend check to the refusal", async () => {
		const answer = await createMockDataSource({ as: "member" }).askBob(
			"Can I spend my savings on a vacation?",
		);
		expect(answer).toEqual({ kind: "refused", text: DEMO_FREE_TEXT_WORDS });
		expect(DEMO_FREE_TEXT_WORDS).toMatch(/Can I spend/);
	});
});

describe("a mock that can't be reached", () => {
	it("rejects both reads, as every other read of the error scenario does", async () => {
		const source = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(source.bobChips()).rejects.toBeInstanceOf(DataSourceError);
		await expect(source.askBob("When is the next payday?")).rejects.toBeInstanceOf(DataSourceError);
	});
});
