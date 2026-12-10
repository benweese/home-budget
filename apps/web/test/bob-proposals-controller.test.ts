import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createBobController } from "../src/pages/bob/bob-controller.ts";

const stateOf = (ctrl: ReturnType<typeof createBobController>, turnId: number) =>
	ctrl.proposals.states.value.get(turnId);

async function asked(question: string, wrap: (s: DataSource) => DataSource = (s) => s) {
	const mock = createMockDataSource({ as: "member" });
	const ctrl = createBobController(wrap(mock));
	ctrl.setDraft(question);
	await ctrl.submit();
	return { ctrl, mock };
}

describe("a proposal arriving", () => {
	it("opens its state, moves focus to the card, and takes a lone suggestion as picked", async () => {
		const { ctrl } = await asked("I put $25 toward the greenhouse");
		const turn = ctrl.turns.value.at(-1);
		expect(turn?.answer.kind).toBe("proposal");
		const state = stateOf(ctrl, turn?.id ?? -1);
		expect(state?.picked).toBeDefined();
		expect(state?.outcome).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe(`proposal:${String(turn?.id)}`);
	});

	it("with several choices, none is picked until one is, and only a real choice can be picked", async () => {
		const { ctrl } = await asked("I want to buy a laptop for $400");
		const id = ctrl.turns.value.at(-1)?.id ?? -1;
		expect(stateOf(ctrl, id)?.picked).toBeUndefined();
		await ctrl.proposals.confirm(id);
		expect(stateOf(ctrl, id)?.outcome).toBeUndefined();
		ctrl.proposals.pick(id, "not-a-choice");
		expect(stateOf(ctrl, id)?.picked).toBeUndefined();
		const answer = ctrl.turns.value.at(-1)?.answer;
		const second = answer?.kind === "proposal" ? answer.choices[1]?.id : undefined;
		ctrl.proposals.pick(id, second ?? "");
		expect(stateOf(ctrl, id)?.picked).toBe(second);
	});

	it("a question that isn't a request opens no proposal state", async () => {
		const { ctrl } = await asked("Can I afford a vacation?");
		expect(ctrl.proposals.states.value.size).toBe(0);
	});
});

describe("the presses", () => {
	it("Confirm saves, keeps the answer, moves focus to the result, offers Undo, and a second press changes nothing", async () => {
		const { ctrl } = await asked("I put $25 toward the greenhouse");
		const id = ctrl.turns.value.at(-1)?.id ?? -1;
		await ctrl.proposals.confirm(id);
		const state = stateOf(ctrl, id);
		expect(state?.outcome?.result).toBe("saved");
		expect(state?.working).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe(`result:${String(id)}`);
		const first = state?.outcome;
		await ctrl.proposals.confirm(id);
		expect(stateOf(ctrl, id)?.outcome).toBe(first);
	});

	it("Undo runs once and keeps its answer; it only exists after a saved result", async () => {
		const { ctrl } = await asked("I put $25 toward the greenhouse");
		const id = ctrl.turns.value.at(-1)?.id ?? -1;
		await ctrl.proposals.undo(id);
		expect(stateOf(ctrl, id)?.undone).toBeUndefined();
		await ctrl.proposals.confirm(id);
		await ctrl.proposals.undo(id);
		expect(stateOf(ctrl, id)?.undone?.result).toBe("saved");
	});

	it("Cancel keeps the answer and nothing is saved; Confirm after it does nothing more", async () => {
		const { ctrl, mock } = await asked("add a charge of $12.50 at Corner Market on Groceries");
		const writes = mock.writes().length;
		const id = ctrl.turns.value.at(-1)?.id ?? -1;
		await ctrl.proposals.cancel(id);
		expect(stateOf(ctrl, id)?.outcome?.result).toBe("cancelled");
		await ctrl.proposals.confirm(id);
		expect(mock.writes()).toHaveLength(writes);
	});

	it("a lost connection is not an outcome: nothing changed and the same press can be tried again", async () => {
		let calls = 0;
		const { ctrl } = await asked("add a charge of $12.50 at Corner Market on Groceries", (s) => ({
			...s,
			bobProposalConfirm: (id) => {
				calls += 1;
				return calls === 1 ? Promise.reject(new DataSourceError("down")) : s.bobProposalConfirm(id);
			},
		}));
		const id = ctrl.turns.value.at(-1)?.id ?? -1;
		await ctrl.proposals.confirm(id);
		expect(stateOf(ctrl, id)?.unreachable).toBe(true);
		expect(stateOf(ctrl, id)?.outcome).toBeUndefined();
		await ctrl.proposals.confirm(id);
		expect(stateOf(ctrl, id)?.unreachable).toBe(false);
		expect(stateOf(ctrl, id)?.outcome?.result).toBe("saved");
	});

	it("while one press is on its way a second is ignored", async () => {
		let calls = 0;
		const { ctrl } = await asked("add a charge of $12.50 at Corner Market on Groceries", (s) => ({
			...s,
			bobProposalConfirm: (id) => {
				calls += 1;
				return s.bobProposalConfirm(id);
			},
		}));
		const id = ctrl.turns.value.at(-1)?.id ?? -1;
		const one = ctrl.proposals.confirm(id);
		const two = ctrl.proposals.confirm(id);
		await Promise.all([one, two]);
		expect(calls).toBe(1);
	});
});
