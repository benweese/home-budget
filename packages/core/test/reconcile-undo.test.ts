import { describe, expect, it } from "vitest";
import {
	leaveSkippedLines,
	parseIsoDate,
	planUndo,
	pullReconcile,
	skippedBankLines,
	undoDoneWords,
	undoTarget,
	undoView,
	wroteWords,
	type BankItem,
	type PullInput,
	type UndoEntryNow,
	type UndoInput,
	type UndoRunFacts,
} from "../src/index.ts";

const d = parseIsoDate;
const RUN_AT = "2026-12-04T08:00:00.000Z";
const OTHER_AT = "2026-12-04T09:00:00.000Z";

const run = (id: string, startedAt: string, more: Partial<UndoRunFacts> = {}): UndoRunFacts => ({
	id,
	startedAt,
	mode: "live",
	outcome: "ok",
	added: 2,
	updated: 1,
	...more,
});

const base = (more: Partial<UndoInput> = {}): UndoInput => ({
	runs: [run("run-1", RUN_AT)],
	recorded: new Set(["run-1"]),
	undone: new Map(),
	changes: [
		{ runId: "run-1", entryId: "e-add-1", kind: "added", undone: null },
		{ runId: "run-1", entryId: "e-add-2", kind: "added", undone: null },
		{ runId: "run-1", entryId: "e-chg-1", kind: "changed", undone: null },
	],
	entries: new Map<string, UndoEntryNow>([
		["e-add-1", { archived: false, updatedAt: RUN_AT }],
		["e-add-2", { archived: false, updatedAt: RUN_AT }],
		["e-chg-1", { archived: false, updatedAt: RUN_AT }],
	]),
	...more,
});

describe("undoTarget: which run can be taken back", () => {
	it("is the newest live run that worked and wrote something", () => {
		const runs = [
			run("run-1", "2026-12-03T08:00:00.000Z"),
			run("run-2", RUN_AT),
			run("run-3", OTHER_AT, { added: 0, updated: 0 }),
			run("run-4", "2026-12-04T10:00:00.000Z", { mode: "dry-run" }),
			run("run-5", "2026-12-04T11:00:00.000Z", { outcome: "error" }),
		];
		expect(undoTarget(runs)?.id).toBe("run-2");
	});

	it("is none when no run wrote anything", () => {
		expect(
			undoTarget([run("a", RUN_AT, { added: 0, updated: 0 }), run("b", RUN_AT, { mode: "dry-run" })]),
		).toBeUndefined();
		expect(undoTarget([])).toBeUndefined();
	});

	it("breaks a tie on the same moment by id, so the answer is steady", () => {
		expect(undoTarget([run("run-b", RUN_AT), run("run-a", RUN_AT)])?.id).toBe("run-a");
	});

	it("counts a run that only changed lines, and one that only added", () => {
		expect(undoTarget([run("r", RUN_AT, { added: 0, updated: 1 })])?.id).toBe("r");
		expect(undoTarget([run("r", RUN_AT, { added: 1, updated: 0 })])?.id).toBe("r");
	});
});

describe("planUndo: what is taken back and what is left alone", () => {
	it("takes back every line nothing has touched since", () => {
		const plan = planUndo(base());
		expect(plan.offer).toMatchObject({
			kind: "ready",
			revertAdded: 2,
			revertChanged: 1,
			leftEdited: 0,
			leftGone: 0,
		});
		expect(plan.revert.map((r) => r.entryId)).toEqual(["e-add-1", "e-add-2", "e-chg-1"]);
		expect(plan.leave).toEqual([]);
		expect(plan.stamp).toBe(RUN_AT);
	});

	it("leaves a line a person edited since (its updatedAt moved) and says so", () => {
		const entries = new Map(base().entries);
		entries.set("e-add-2", { archived: false, updatedAt: OTHER_AT });
		const plan = planUndo(base({ entries }));
		expect(plan.leave).toEqual([{ entryId: "e-add-2", kind: "added", why: "edited" }]);
		expect(plan.offer).toMatchObject({
			kind: "ready",
			revertAdded: 1,
			revertChanged: 1,
			leftEdited: 1,
			leftGone: 0,
		});
	});

	it("leaves a line that a later run or an unlock touched exactly like an edit", () => {
		const entries = new Map(base().entries);
		entries.set("e-chg-1", { archived: false, updatedAt: "2026-12-04T08:00:00.001Z" });
		expect(planUndo(base({ entries })).leave).toEqual([
			{ entryId: "e-chg-1", kind: "changed", why: "edited" },
		]);
	});

	it("says a line that is archived or missing is already gone", () => {
		const entries = new Map(base().entries);
		entries.set("e-add-1", { archived: true, updatedAt: RUN_AT });
		entries.delete("e-chg-1");
		const plan = planUndo(base({ entries }));
		expect(plan.leave).toEqual([
			{ entryId: "e-add-1", kind: "added", why: "gone" },
			{ entryId: "e-chg-1", kind: "changed", why: "gone" },
		]);
		expect(plan.offer).toMatchObject({
			kind: "ready",
			revertAdded: 1,
			revertChanged: 0,
			leftEdited: 0,
			leftGone: 2,
		});
	});

	it("offers nothing when every line was edited or removed since", () => {
		const entries = new Map<string, UndoEntryNow>([
			["e-add-1", { archived: false, updatedAt: OTHER_AT }],
			["e-add-2", { archived: true, updatedAt: RUN_AT }],
			["e-chg-1", { archived: false, updatedAt: OTHER_AT }],
		]);
		const plan = planUndo(base({ entries }));
		expect(plan.offer).toMatchObject({ kind: "none", reason: "nothing-left" });
		expect(plan.revert).toEqual([]);
	});

	it("counts the lines of the target run only", () => {
		const input = base({
			runs: [run("run-0", "2026-12-03T08:00:00.000Z"), run("run-1", RUN_AT)],
			recorded: new Set(["run-0", "run-1"]),
			changes: [...base().changes, { runId: "run-0", entryId: "e-old", kind: "added", undone: null }],
		});
		const plan = planUndo(input);
		expect(plan.runId).toBe("run-1");
		expect(plan.revert).toHaveLength(3);
		expect(plan.offer).toMatchObject({ kind: "ready", run: { runId: "run-1", added: 2, changed: 1 } });
	});

	it("says there is nothing to undo when no run wrote anything", () => {
		expect(planUndo(base({ runs: [run("r", RUN_AT, { added: 0, updated: 0 })] })).offer).toEqual({
			kind: "none",
			reason: "never",
		});
	});

	it("says a run made before change rows existed can't be taken back", () => {
		expect(planUndo(base({ recorded: new Set() })).offer).toMatchObject({
			kind: "none",
			reason: "not-recorded",
		});
		expect(planUndo(base({ changes: [] })).offer).toMatchObject({ kind: "none", reason: "not-recorded" });
	});

	it("answers 'undone' for a run that already was, and plans nothing, once", () => {
		const undone = new Map([["run-1", { at: OTHER_AT, reverted: 2, leftAlone: 1 }]]);
		const plan = planUndo(base({ undone }));
		expect(plan.offer).toMatchObject({ kind: "undone", at: OTHER_AT, reverted: 2, leftAlone: 1 });
		expect(plan.revert).toEqual([]);
		expect(plan.leave).toEqual([]);
	});

	it("does not fall back to an older run once the newest has been undone", () => {
		const input = base({
			runs: [run("run-0", "2026-12-03T08:00:00.000Z"), run("run-1", RUN_AT)],
			recorded: new Set(["run-0", "run-1"]),
			undone: new Map([["run-1", { at: OTHER_AT, reverted: 3, leftAlone: 0 }]]),
		});
		expect(planUndo(input).runId).toBe("run-1");
		expect(planUndo(input).offer.kind).toBe("undone");
	});
});

describe("bank lines an undo took back are never added again (MR-251)", () => {
	it("lists only the added lines whose entry was really taken back", () => {
		const ids = skippedBankLines([
			{ kind: "added", undone: "reverted", bankLineId: "b-1" },
			{ kind: "added", undone: "edited", bankLineId: "b-2" },
			{ kind: "added", undone: "gone", bankLineId: "b-3" },
			{ kind: "added", undone: null, bankLineId: "b-4" },
			{ kind: "changed", undone: "reverted", bankLineId: null },
			{ kind: "changed", undone: "reverted", bankLineId: "b-5" },
		]);
		expect([...ids]).toEqual(["b-1"]);
	});

	const items: BankItem[] = [
		{ id: "b-1", amountCents: -1_000, description: "A", pending: false, posted: d("2026-12-04") },
		{ id: "b-2", amountCents: -2_000, description: "B", pending: false, posted: d("2026-12-04") },
	];

	it("leaves the listed ids out and keeps the rest in order", () => {
		expect(leaveSkippedLines(items, new Set(["b-1"])).map((i) => i.id)).toEqual(["b-2"]);
		expect(leaveSkippedLines(items, new Set()).map((i) => i.id)).toEqual(["b-1", "b-2"]);
		expect(leaveSkippedLines(items, undefined)).toBe(items);
	});

	it("keeps a pull from adding the line again, and from counting it", () => {
		const input: PullInput = {
			bankItems: items,
			entries: [],
			aliases: [],
			movements: [],
			words: {
				virtualCard: { start: "VCX", marker: "VCARDCO" },
				debitLeads: [],
				cardWord: "Card",
				placeCodes: [],
				transferWords: [],
			},
			accounts: [],
			cards: [],
			mortgageWords: [],
			paycheckWords: [],
			virtualCardOwner: "gomez",
			today: d("2026-12-08"),
			windowFrom: d("2026-11-25"),
			rollState: new Map(),
			rollCapDays: 3,
		};
		expect(pullReconcile(input).adds.map((a) => a.bank.id)).toEqual(["b-1", "b-2"]);
		const skipping = pullReconcile({ ...input, skippedBankLines: new Set(["b-1"]) });
		expect(skipping.adds.map((a) => a.bank.id)).toEqual(["b-2"]);
		expect(skipping.counts.missing).toBe(1);
	});
});

describe("the words", () => {
	it("says what a run wrote", () => {
		expect(wroteWords(3, 2)).toBe("added 3 lines and changed 2 lines");
		expect(wroteWords(1, 0)).toBe("added 1 line");
		expect(wroteWords(0, 1)).toBe("changed 1 line");
		expect(wroteWords(0, 0)).toBe("wrote nothing");
	});

	it("says what an undo did, one and many", () => {
		expect(undoDoneWords(3, 0, 0)).toBe("Undone. 3 lines taken back.");
		expect(undoDoneWords(1, 1, 0)).toBe(
			"Undone. 1 line taken back. 1 line was edited since, so it was left alone.",
		);
		expect(undoDoneWords(2, 2, 1)).toBe(
			"Undone. 2 lines taken back. 2 lines were edited since, so they were left alone. 1 line was already removed.",
		);
	});

	const today = d("2026-12-05");
	it("words nothing to undo, ready (with a confirm step), and undone", () => {
		expect(undoView(undefined, "America/New_York", today)).toMatchObject({ kind: "none" });
		const ready = undoView(planUndo(base()).offer, "America/New_York", today);
		expect(ready.kind).toBe("ready");
		expect(ready.buttonLabel).toBe("Undo the last reconcile");
		expect(ready.confirm?.yes).toBe("Yes, undo it");
		expect(ready.confirm?.no).toBe("No, keep it");
		expect(ready.summary).toBe(
			"The last run that wrote anything was yesterday, 3:00 AM: it added 2 lines and changed 1 line.",
		);
		expect(ready.confirm?.details).toContain(
			"The bank lines it added will not be added again by the next pull.",
		);
		expect(ready.confirm?.details).toContain(
			"A line it changed may be changed again by the next pull if the bank still shows it the same way.",
		);
		// Nothing was edited or removed, so it says nothing about either.
		expect(ready.confirm?.details.join(" ")).not.toMatch(/edited since|already removed/);
	});

	it("makes no promise about changed lines when none of them can be taken back", () => {
		const entries = new Map(base().entries);
		entries.set("e-chg-1", { archived: false, updatedAt: OTHER_AT });
		const view = undoView(planUndo(base({ entries })).offer, "America/New_York", today);
		expect(view.confirm?.details.join(" ")).not.toContain("may be changed again");
		expect(view.confirm?.details).toContain(
			"The bank lines it added will not be added again by the next pull.",
		);
	});

	it("tells the admin what will be left alone before they confirm", () => {
		const entries = new Map(base().entries);
		entries.set("e-add-1", { archived: false, updatedAt: OTHER_AT });
		entries.set("e-add-2", { archived: true, updatedAt: RUN_AT });
		const view = undoView(planUndo(base({ entries })).offer, "America/New_York", today);
		expect(view.confirm?.details).toContain("1 line was edited since, so it will be left alone.");
		expect(view.confirm?.details).toContain("1 line is already removed, so there is nothing to take back.");
		// Nothing added is taken back here, so it makes no promise about added lines.
		expect(view.confirm?.details.join(" ")).not.toContain("will not be added again");
	});

	it("says when it was undone, and what it left alone", () => {
		const undone = new Map([["run-1", { at: "2026-12-05T14:30:00.000Z", reverted: 2, leftAlone: 1 }]]);
		const view = undoView(planUndo(base({ undone })).offer, "America/New_York", today);
		expect(view.kind).toBe("undone");
		expect(view.summary).toBe(
			"Undone today, 9:30 AM: the run from yesterday, 3:00 AM added 2 lines and changed 1 line. 2 lines taken back, 1 line left alone.",
		);
		expect(view.confirm).toBeUndefined();
		const clean = new Map([["run-1", { at: "2026-12-05T14:30:00.000Z", reverted: 3, leftAlone: 0 }]]);
		expect(undoView(planUndo(base({ undone: clean })).offer, "America/New_York", today).summary).toBe(
			"Undone today, 9:30 AM: the run from yesterday, 3:00 AM added 2 lines and changed 1 line. 3 lines taken back.",
		);
	});

	it("words each reason for nothing to undo differently", () => {
		const words = (reason: "never" | "not-recorded" | "nothing-left") =>
			undoView({ kind: "none", reason }, "America/New_York", today).summary;
		expect(new Set([words("never"), words("not-recorded"), words("nothing-left")]).size).toBe(3);
	});
});
