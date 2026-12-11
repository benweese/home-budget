import { describe, expect, it } from "vitest";
import { BOB_PROPOSAL_GONE_WORDS } from "@home-budget/core";
import type { BobAnswer } from "@home-budget/core";
import { DataSourceError } from "../src/data/data-source.ts";
import { DEMO_FREE_TEXT_WORDS } from "../src/data/mock-bob.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

// What Bob proposes on the demo: the same core reading and checks as the real app, held in memory, no model anywhere.

const proposalOf = (answer: BobAnswer) => {
	if (answer.kind !== "proposal") throw new Error(`not a proposal: ${JSON.stringify(answer)}`);
	return answer;
};
const firstId = (answer: BobAnswer): string => {
	const id = proposalOf(answer).choices[0]?.id;
	if (id === undefined) throw new Error("no choice");
	return id;
};
const deposits = async (source: ReturnType<typeof createMockDataSource>, name: string): Promise<number> => {
	const snapshot = await source.plansSnapshot();
	return snapshot.plans.find((p) => p.name.startsWith(name))?.deposits.length ?? -1;
};

describe("a typed request to write becomes a proposal", () => {
	it("a deposit: nothing changes until Confirm, then it saves once and offers an Undo that takes it back", async () => {
		const source = createMockDataSource({ as: "member" });
		const before = await deposits(source, "Greenhouse");
		const answer = await source.askBob("I put $25 toward the greenhouse");
		expect(proposalOf(answer).choices).toHaveLength(1);
		expect(proposalOf(answer).choices[0]?.text).toContain("$25.00");
		expect(await deposits(source, "Greenhouse")).toBe(before);

		const saved = await source.bobProposalConfirm(firstId(answer));
		expect(saved.result).toBe("saved");
		expect(await deposits(source, "Greenhouse")).toBe(before + 1);
		// A second press answers the same and writes nothing.
		expect(await source.bobProposalConfirm(firstId(answer))).toEqual(saved);
		expect(await deposits(source, "Greenhouse")).toBe(before + 1);

		if (saved.result !== "saved" || saved.undo === undefined) throw new Error("no undo offered");
		expect(saved.undo.label).toBe("Undo");
		const undone = await source.bobProposalConfirm(saved.undo.id);
		expect(undone.result).toBe("saved");
		expect(await deposits(source, "Greenhouse")).toBe(before);
		// An Undo has no Undo.
		expect(undone.result === "saved" ? undone.undo : "x").toBeUndefined();
	});

	it("a charge: the entry appears only on Confirm, and its Undo archives it", async () => {
		const source = createMockDataSource({ as: "member" });
		const before = source.writes().length;
		const answer = await source.askBob("add a charge of $12.50 at Corner Market on Groceries");
		expect(proposalOf(answer).choices[0]?.text).toContain("$12.50");
		expect(source.writes()).toHaveLength(before);
		const saved = await source.bobProposalConfirm(firstId(answer));
		expect(saved.result).toBe("saved");
		expect(source.writes()).toHaveLength(before + 1);
		if (saved.result !== "saved" || saved.undo === undefined) throw new Error("no undo offered");
		const undone = await source.bobProposalConfirm(saved.undo.id);
		expect(undone.result).toBe("saved");
	});

	it("a plan from options: several choices, one is taken, the others are cancelled", async () => {
		const source = createMockDataSource({ as: "member" });
		const answer = proposalOf(await source.askBob("I want to buy a laptop for $400"));
		expect(answer.choices.length).toBeGreaterThanOrEqual(2);
		const [first, second] = answer.choices;
		if (first === undefined || second === undefined) throw new Error("need two");
		const before = (await source.plansSnapshot()).plans.length;
		expect((await source.bobProposalConfirm(second.id)).result).toBe("saved");
		expect((await source.plansSnapshot()).plans).toHaveLength(before + 1);
		expect((await source.bobProposalConfirm(first.id)).result).toBe("cancelled");
		expect((await source.plansSnapshot()).plans).toHaveLength(before + 1);
	});

	it("Cancel saves nothing, and a later Confirm says it was cancelled", async () => {
		const source = createMockDataSource({ as: "member" });
		const before = await deposits(source, "Greenhouse");
		const id = firstId(await source.askBob("I put $26 toward the greenhouse"));
		expect((await source.bobProposalCancel(id)).result).toBe("cancelled");
		expect((await source.bobProposalConfirm(id)).result).toBe("cancelled");
		expect(await deposits(source, "Greenhouse")).toBe(before);
	});

	it("an id that was never held is gone, in words", async () => {
		const source = createMockDataSource({ as: "member" });
		expect(await source.bobProposalConfirm("bp_nothing")).toEqual({
			result: "gone",
			message: BOB_PROPOSAL_GONE_WORDS,
		});
		expect((await source.bobProposalCancel("bp_nothing")).result).toBe("gone");
	});
});

describe("what a typed question can't do on the demo", () => {
	it("a question that is not a request is refused in Bob's voice, as before", async () => {
		const source = createMockDataSource({ as: "member" });
		expect(await source.askBob("Can I afford a vacation?")).toEqual({
			kind: "refused",
			text: DEMO_FREE_TEXT_WORDS,
		});
	});

	it("a request with a problem says so in words and holds nothing", async () => {
		const source = createMockDataSource({ as: "member" });
		const answer = await source.askBob("add a charge of $12.50");
		expect(answer.kind).toBe("refused");
		expect(answer.kind === "refused" ? answer.text : "").toContain("Tell me where it was");
	});

	it("another person's private plan can't be named: a Member is not offered the admin's, nor the reverse", async () => {
		const gomez = createMockDataSource({ as: "admin" });
		const answer = await gomez.askBob("close the anniversary surprise plan");
		expect(answer.kind).toBe("refused");
		const morticia = createMockDataSource({ as: "member" });
		expect((await morticia.askBob("close the anniversary surprise plan")).kind).toBe("proposal");
	});

	it("the error scenario rejects a press like every other call", async () => {
		const source = createMockDataSource({ as: "member", scenario: "error" });
		await expect(source.bobProposalConfirm("bp_x")).rejects.toBeInstanceOf(DataSourceError);
		await expect(source.bobProposalCancel("bp_x")).rejects.toBeInstanceOf(DataSourceError);
	});
});
