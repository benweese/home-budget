import { movementFormCheck } from "@home-budget/core";
import type { MovementSaveBody, MovementSaveResult } from "@home-budget/core/wire";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import {
	BLANK_FORM,
	createMovementsController,
} from "../src/pages/money-movements/money-movements-controller.ts";
import { MOVEMENTS_WORDS as W } from "../src/pages/money-movements/money-movements-words.ts";
import { changeToasts, clearToasts, pressUndo } from "../src/toast/toasts.ts";

const ids = (): (() => string) => {
	let n = 0;
	return () => `request-${String((n += 1)).padStart(4, "0")}`;
};

async function ready(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	const source = wrap(createMockDataSource({ as: "admin", ...options }));
	const ctrl = createMovementsController(source, ids());
	await ctrl.start();
	return { ctrl, source };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const snapshotOf = (ctrl: Ctrl) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error(`not ready: ${state.kind}`);
	return state.snapshot;
};
const fill = (ctrl: Ctrl, match: string, moneyOut = "savings out"): void => {
	ctrl.setField("match", match);
	ctrl.setField("moneyOut", moneyOut);
};
const matches = (ctrl: Ctrl): string[] => ctrl.page()?.rows.map((r) => r.match) ?? [];

describe("loading", () => {
	it("starts loading, then ready; an unreadable source is an error with its words, and a retry can recover", async () => {
		const ctrl = createMovementsController(createMockDataSource({ as: "admin" }));
		expect(ctrl.load.value.kind).toBe("loading");
		expect(ctrl.page()).toBeUndefined();
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
		const down = await ready({ scenario: "error" });
		expect(down.ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource({ as: "admin" });
		let calls = 0;
		const flaky: DataSource = {
			...good,
			movementsSnapshot: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.movementsSnapshot()),
		};
		const ctrl2 = createMovementsController(flaky);
		await ctrl2.start();
		expect(ctrl2.load.value).toEqual({ kind: "error", message: W.unreadable });
		await ctrl2.start();
		expect(ctrl2.load.value.kind).toBe("ready");
	});

	it("a retry shows Loading… again, and a refresh keeps the page, noting when it couldn't read", async () => {
		const good = createMockDataSource({ as: "admin" });
		let fail = false;
		const ctrl = createMovementsController({
			...good,
			movementsSnapshot: () => (fail ? Promise.reject(new Error("down")) : good.movementsSnapshot()),
		});
		await ctrl.start();
		const first = snapshotOf(ctrl);
		const again = ctrl.start();
		expect(ctrl.load.value.kind).toBe("loading");
		await again;
		fail = true;
		expect(await ctrl.refresh()).toBe(false);
		expect(ctrl.staleList.value).toBe(true);
		expect(ctrl.load.value.kind).toBe("ready");
		expect(snapshotOf(ctrl)).toEqual(first);
		fail = false;
		expect(await ctrl.refresh()).toBe(true);
		expect(ctrl.staleList.value).toBe(false);
	});
});

describe("the list and the filter", () => {
	it("words the list through core, and the filter narrows it without touching the counts of problems", async () => {
		const { ctrl } = await ready({ movements: "problems" });
		expect(matches(ctrl)).toHaveLength(10);
		expect(ctrl.page()?.problemText).toBe("3 need fixing.");
		ctrl.setFilter("pugsley");
		expect(matches(ctrl)).toEqual(["Coffin Cash"]);
		expect(ctrl.page()?.countText).toBe("Showing 1 of 10.");
		expect(ctrl.page()?.problemText).toBe("3 need fixing.");
		ctrl.setFilter("zzzz");
		expect(ctrl.page()?.noneShown).toBe(true);
	});

	it("keeps the words it built while the table and filter are the same, and builds them again when either changes", async () => {
		const { ctrl } = await ready();
		const first = ctrl.page();
		expect(ctrl.page()).toBe(first);
		ctrl.setFilter("trust");
		const filtered = ctrl.page();
		expect(filtered).not.toBe(first);
		expect(ctrl.page()).toBe(filtered);
		ctrl.setFilter("");
		expect(ctrl.page()).not.toBe(filtered);
		const before = ctrl.page();
		await ctrl.refresh();
		expect(ctrl.page()).not.toBe(before);
	});
});

describe("Show and the buttons that vanish", () => {
	it("Show narrows the rows to the ones that need fixing, and the whole-list counts never move", async () => {
		const { ctrl } = await ready({ movements: "problems" });
		expect(ctrl.list()?.rows).toHaveLength(10);
		expect(ctrl.show.value).toBe("all");
		ctrl.setShow("fixing");
		expect(ctrl.list()?.rows.map((row) => row.match)).toEqual(["Graveside", "pocket money", "To Trust"]);
		expect(ctrl.list()?.countText).toBe("Showing 3 of 10.");
		expect(ctrl.page()?.problemText).toBe("3 need fixing.");
		expect(ctrl.page()?.countText).toBe("10 money movements.");
	});

	it("there is no list before the page has loaded", () => {
		const early = createMovementsController(createMockDataSource({ as: "admin" }));
		expect(early.list()).toBeUndefined();
	});

	it("the buttons that vanish when pressed send focus on: 'Show the ones that need fixing' to the Show choice, 'Clear the search' to Find, 'Show all' to the Show choice", async () => {
		const { ctrl } = await ready({ movements: "problems" });
		ctrl.showProblems();
		expect(ctrl.show.value).toBe("fixing");
		expect(ctrl.focusTarget.value).toEqual({ id: "show", seq: 1 });
		ctrl.setFilter("zzzz");
		ctrl.clearSearch();
		expect(ctrl.filter.value).toBe("");
		expect(ctrl.show.value).toBe("all");
		expect(ctrl.focusTarget.value).toEqual({ id: "find", seq: 2 });
		ctrl.setFilter("trust");
		ctrl.setShow("fixing");
		ctrl.showAll();
		expect(ctrl.show.value).toBe("all");
		// The search stays: only Show goes back to All.
		expect(ctrl.filter.value).toBe("trust");
		expect(ctrl.focusTarget.value).toEqual({ id: "show", seq: 3 });
		// Plain presses of the choice or the field move no focus (it is already there).
		ctrl.setShow("fixing");
		ctrl.setFilter("");
		expect(ctrl.focusTarget.value.seq).toBe(3);
	});
});

describe("the form", () => {
	it("Add opens a blank form with focus on the Match, and clears an old notice and mistakes", async () => {
		const { ctrl } = await ready();
		ctrl.notice.value = { kind: "saved", title: "x", lines: [] };
		ctrl.errors.value = { match: "old" };
		ctrl.form.value = { ...BLANK_FORM, match: "old" };
		ctrl.openAdd();
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value).toEqual(BLANK_FORM);
		expect(ctrl.errors.value).toEqual({});
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.focusTarget.value).toEqual({ id: "form", seq: 1 });
	});

	it("Edit fills the form from the row (a missing kind or person is ''), and closes a Remove question", async () => {
		const { ctrl } = await ready();
		ctrl.askRemove("movement-2");
		ctrl.openEdit("movement-5");
		expect(ctrl.editing.value).toEqual({ kind: "edit", id: "movement-5" });
		expect(ctrl.form.value).toEqual({
			match: "overdraft protection",
			moneyIn: "savings in",
			moneyOut: "savings out",
			personId: "",
		});
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("form");
		ctrl.openEdit("movement-7");
		expect(ctrl.form.value).toEqual({
			match: "Coffin Cash",
			moneyIn: "",
			moneyOut: "allowance",
			personId: "pugsley",
		});
	});

	it("Remove's question belongs to the open form: Add, Cancel and a save that closes the form all take it away", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("movement-5");
		ctrl.askRemove("movement-5");
		expect(ctrl.confirmingRemove.value).toBe("movement-5");
		ctrl.openAdd();
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		ctrl.openEdit("movement-5");
		ctrl.askRemove("movement-5");
		ctrl.cancel();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		ctrl.openEdit("movement-5");
		ctrl.askRemove("movement-5");
		await ctrl.save();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.confirmingRemove.value).toBeUndefined();
	});

	it("opening for a row that isn't there, or before the page has loaded, does nothing", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("movement-nope");
		expect(ctrl.editing.value).toBeUndefined();
		const early = createMovementsController(createMockDataSource({ as: "admin" }));
		early.openAdd();
		early.openEdit("movement-1");
		early.askRemove("movement-1");
		early.tryIt();
		expect(early.editing.value).toBeUndefined();
		expect(early.confirmingRemove.value).toBeUndefined();
		expect(early.tried.value).toBeUndefined();
		expect(early.focusTarget.value.seq).toBe(0);
	});

	it("Cancel closes the form and goes back to what opened it: Add, or the row's Edit button", async () => {
		const { ctrl } = await ready();
		ctrl.cancel();
		expect(ctrl.focusTarget.value.seq).toBe(0);
		ctrl.openAdd();
		ctrl.setField("match", "x");
		ctrl.cancel();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.form.value).toEqual(BLANK_FORM);
		expect(ctrl.focusTarget.value.id).toBe("add");
		ctrl.openEdit("movement-3");
		ctrl.cancel();
		expect(ctrl.focusTarget.value.id).toBe("edit:movement-3");
	});

	it("typing clears that field's mistake and no other; the person's mistake is the 'person' field's", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		ctrl.errors.value = { match: "a", moneyIn: "b", moneyOut: "c", person: "d" };
		ctrl.setField("match", "x");
		expect(ctrl.errors.value).toEqual({ moneyIn: "b", moneyOut: "c", person: "d" });
		ctrl.setField("moneyIn", "savings in");
		expect(ctrl.errors.value).toEqual({ moneyOut: "c", person: "d" });
		ctrl.setField("personId", "pugsley");
		expect(ctrl.errors.value).toEqual({ moneyOut: "c" });
		ctrl.setField("moneyOut", "allowance");
		expect(ctrl.errors.value).toEqual({});
	});

	it("money out that stops being an allowance takes the person and the person's mistake with it; an allowance keeps them", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		ctrl.setField("moneyOut", "allowance");
		ctrl.setField("personId", "wednesday");
		ctrl.errors.value = { person: "x", match: "y" };
		ctrl.setField("moneyOut", "allowance");
		expect(ctrl.form.value.personId).toBe("wednesday");
		expect(ctrl.errors.value).toEqual({ person: "x", match: "y" });
		ctrl.setField("moneyOut", "savings out");
		expect(ctrl.form.value).toMatchObject({ moneyOut: "savings out", personId: "" });
		expect(ctrl.errors.value).toEqual({ match: "y" });
		// With no person, a change of kind leaves the form's other values alone.
		ctrl.setField("moneyOut", "hobby transfer");
		expect(ctrl.form.value.moneyOut).toBe("hobby transfer");
	});

	it("what a Match would catch follows the typing, is kept while nothing changes, and is none while the form is closed", async () => {
		const { ctrl } = await ready();
		expect(ctrl.catches()).toBeUndefined();
		ctrl.openAdd();
		expect(ctrl.catches()?.summary).toBe("Type the words to see which recent lines they catch.");
		fill(ctrl, "Graveside");
		const first = ctrl.catches();
		expect(first?.wins).toBe(3);
		expect(ctrl.catches()).toBe(first);
		ctrl.setField("match", "Graveside Fuel");
		expect(ctrl.catches()).not.toBe(first);
		ctrl.cancel();
		expect(ctrl.catches()).toBeUndefined();
	});

	it("what a Match would catch is read again when the table is read again, with the form unchanged", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		fill(ctrl, "Graveside");
		const first = ctrl.catches();
		await ctrl.refresh();
		expect(ctrl.catches()).not.toBe(first);
		expect(ctrl.catches()).toEqual(first);
	});

	it("an edit is read with the row's id, so it replaces that row rather than adding a second", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("movement-2");
		const line = ctrl.catches()?.lines.at(0);
		expect(line).toMatchObject({ outcome: "wins", changes: false });
	});

	it("warnings come from a good form only", async () => {
		const { ctrl } = await ready();
		expect(ctrl.warnings()).toEqual([]);
		ctrl.openAdd();
		ctrl.setField("match", "Graveside");
		expect(ctrl.warnings()).toEqual([]);
		ctrl.setField("moneyOut", "savings out");
		expect(ctrl.warnings()).toHaveLength(2);
		expect(ctrl.warnings().at(0)).toContain("An alias");
	});
});

describe("saving", () => {
	it("with no form open there is nothing to save: nothing is checked, sent or said", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveMovement");
		await ctrl.save();
		expect(send).not.toHaveBeenCalled();
		expect(ctrl.errors.value).toEqual({});
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.focusTarget.value.seq).toBe(0);
	});

	it("a form with two or more mistakes sends nothing, shows core's errors on their fields, clears a notice and goes to the summary; one mistake goes to its field", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveMovement");
		ctrl.openAdd();
		ctrl.notice.value = { kind: "saved", title: "x", lines: [] };
		await ctrl.save();
		const expected = movementFormCheck(snapshotOf(ctrl), { ...BLANK_FORM });
		if (expected.ok) throw new Error("a blank form should have mistakes");
		expect(ctrl.errors.value).toEqual(expected.errors);
		expect(Object.keys(ctrl.errors.value).length).toBeGreaterThanOrEqual(2);
		expect(ctrl.focusTarget.value.id).toBe("summary");
		expect(ctrl.notice.value).toBeUndefined();
		// A link in the summary takes focus to its field.
		ctrl.goToField("moneyIn");
		expect(ctrl.focusTarget.value.id).toBe("field:moneyIn");
		// With one mistake left, focus goes to that field.
		ctrl.setField("match", "Weekly treat");
		await ctrl.save();
		expect(Object.keys(ctrl.errors.value)).toEqual(["moneyIn"]);
		expect(ctrl.focusTarget.value.id).toBe("field:moneyIn");
		expect(send).not.toHaveBeenCalled();
	});

	it("sends the checked request (trimmed, nothing for none) once, reads the table again, closes the form and says Saved in the status box", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveMovement");
		const read = vi.spyOn(source, "movementsSnapshot");
		ctrl.openAdd();
		fill(ctrl, "  Weekly treat  ");
		await ctrl.save();
		expect(send).toHaveBeenCalledTimes(1);
		expect(send).toHaveBeenCalledWith({
			match: "Weekly treat",
			moneyOut: "savings out",
			requestId: "request-0001",
		});
		expect(read).toHaveBeenCalledTimes(1);
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.form.value).toEqual(BLANK_FORM);
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: "Saved Weekly treat.", lines: [] });
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(matches(ctrl)).toContain("Weekly treat");
	});

	it("an allowance sends its person; an edit sends the row's id; the saved notice carries the form's warnings", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveMovement");
		ctrl.openAdd();
		ctrl.setField("match", "Graveside Grocer");
		ctrl.setField("moneyOut", "allowance");
		ctrl.setField("personId", "wednesday");
		await ctrl.save();
		expect(send).toHaveBeenLastCalledWith({
			match: "Graveside Grocer",
			moneyOut: "allowance",
			personId: "wednesday",
			requestId: "request-0001",
		});
		expect(ctrl.notice.value?.lines.at(0)).toContain("named by an alias today");
		ctrl.openEdit("movement-4");
		ctrl.setField("moneyOut", "savings out");
		await ctrl.save();
		expect(send).toHaveBeenLastCalledWith({
			id: "movement-4",
			match: "from trust",
			moneyIn: "trust return",
			moneyOut: "savings out",
			requestId: "request-0002",
		});
	});

	it("while it is on its way: saving is on, the box says so, and a second press does nothing", async () => {
		const good = createMockDataSource({ as: "admin" });
		let release: (result: MovementSaveResult) => void = () => undefined;
		const send = vi.fn(() => new Promise<MovementSaveResult>((resolve) => (release = resolve)));
		const ctrl = createMovementsController({ ...good, saveMovement: send });
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Weekly treat");
		const first = ctrl.save();
		expect(ctrl.saving.value).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "working", title: W.workingSave, lines: [] });
		await ctrl.save();
		expect(send).toHaveBeenCalledTimes(1);
		release({ kind: "saved", id: "movement-new-1" });
		await first;
		expect(ctrl.saving.value).toBe(false);
	});

	it("while a save is on its way, the form can't be cancelled, reopened or edited, and no row can be removed", async () => {
		const good = createMockDataSource({ as: "admin" });
		let release: (result: MovementSaveResult) => void = () => undefined;
		const ctrl = createMovementsController({
			...good,
			saveMovement: () => new Promise<MovementSaveResult>((resolve) => (release = resolve)),
		});
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Weekly treat");
		const pending = ctrl.save();
		ctrl.cancel();
		ctrl.openAdd();
		ctrl.openEdit("movement-1");
		ctrl.askRemove("movement-1");
		ctrl.setField("match", "other");
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value.match).toBe("Weekly treat");
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		release({ kind: "saved", id: "movement-new-1" });
		await pending;
	});

	it("a refusal puts the server's words on its fields (and the form stays), reads the table again, and goes to the field it names", async () => {
		const good = createMockDataSource({ as: "admin" });
		const read = vi.fn(() => good.movementsSnapshot());
		const ctrl = createMovementsController({
			...good,
			movementsSnapshot: read,
			saveMovement: () =>
				Promise.resolve({ kind: "refused", errors: { person: "Server words." }, first: "person" }),
		});
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Weekly treat");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ person: "Server words." });
		expect(ctrl.notice.value).toEqual({ kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] });
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.focusTarget.value.id).toBe("field:person");
		expect(read).toHaveBeenCalledTimes(2);
	});

	it("a press the server refused is answered: the same form pressed again is a new press with its own request id", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: MovementSaveBody[] = [];
		const answers: (() => Promise<MovementSaveResult>)[] = [
			() => Promise.resolve({ kind: "refused", errors: { match: "Server words." }, first: "match" }),
		];
		const ctrl = createMovementsController(
			{
				...good,
				saveMovement: (body) => {
					sent.push(body);
					return answers.shift()?.() ?? good.saveMovement(body);
				},
			},
			ids(),
		);
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Weekly treat");
		await ctrl.save();
		await ctrl.save();
		expect(sent.map((b) => b.requestId)).toEqual(["request-0001", "request-0002"]);
		expect(ctrl.errors.value).toEqual({});
	});

	it("a row that is gone: the form closes, the words are the server's, and the table is read again", async () => {
		const good = createMockDataSource({ as: "admin" });
		const gone = createMovementsController({
			...good,
			saveMovement: () => Promise.resolve({ kind: "gone", message: "Gone words." }),
		});
		await gone.start();
		gone.openEdit("movement-3");
		await gone.save();
		expect(gone.editing.value).toBeUndefined();
		expect(gone.notice.value).toEqual({ kind: "gone", title: W.goneTitle, lines: ["Gone words."] });
		expect(gone.focusTarget.value.id).toBe("status");
	});

	it("a failed call is 'nothing changed' in the error's words (or ours), keeps the form, and a retry after a lost connection reuses the request id, one after the server answered does not", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sentIds: string[] = [];
		const errors = [
			new DataSourceError("The server refused that request.", { status: 400 }),
			new Error("boom"),
			new Error("boom"),
		];
		const ctrl = createMovementsController(
			{
				...good,
				saveMovement: (body: MovementSaveBody) => {
					sentIds.push(body.requestId);
					const error = errors.shift();
					return error === undefined ? good.saveMovement(body) : Promise.reject(error);
				},
			},
			ids(),
		);
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Weekly treat");
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({
			kind: "problem",
			title: W.problemTitle,
			lines: ["The server refused that request."],
		});
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value.match).toBe("Weekly treat");
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(ctrl.saving.value).toBe(false);
		await ctrl.save();
		expect(ctrl.notice.value?.lines).toEqual([W.unreachable]);
		await ctrl.save();
		ctrl.setField("moneyIn", "savings in");
		await ctrl.save();
		expect(sentIds).toEqual(["request-0001", "request-0002", "request-0002", "request-0003"]);
		expect(ctrl.notice.value?.kind).toBe("saved");
	});

	it("changing the form and changing it back is a new press, never the old request id", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sentIds: string[] = [];
		let fail = true;
		const ctrl = createMovementsController(
			{
				...good,
				saveMovement: (body) => {
					sentIds.push(body.requestId);
					return fail ? Promise.reject(new Error("down")) : good.saveMovement(body);
				},
			},
			ids(),
		);
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Weekly treat");
		await ctrl.save();
		ctrl.setField("match", "Weekly treats");
		await ctrl.save();
		ctrl.setField("match", "Weekly treat");
		fail = false;
		await ctrl.save();
		expect(sentIds).toEqual(["request-0001", "request-0002", "request-0003"]);
	});

	it("after an answer the next press of the same form is a new press (a new request id)", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveMovement");
		ctrl.openAdd();
		fill(ctrl, "Weekly treat");
		await ctrl.save();
		ctrl.openAdd();
		fill(ctrl, "Weekly treats");
		await ctrl.save();
		expect(send.mock.calls.map(([body]) => body.requestId)).toEqual(["request-0001", "request-0002"]);
	});

	it("when the table can't be read again after a save, the page keeps its rows and says the list may be out of date", async () => {
		const good = createMockDataSource({ as: "admin" });
		let reads = 0;
		const ctrl = createMovementsController({
			...good,
			movementsSnapshot: () => (reads++ === 0 ? good.movementsSnapshot() : Promise.reject(new Error("down"))),
		});
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Weekly treat");
		await ctrl.save();
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.staleList.value).toBe(true);
		expect(matches(ctrl)).toHaveLength(7);
	});
});

describe("the open row", () => {
	it("keeps the open row in core's words even when Find hides it, for the same table and the same row", async () => {
		const { ctrl } = await ready();
		expect(ctrl.editingRow()).toBeUndefined();
		ctrl.openEdit("movement-3");
		ctrl.setFilter("zzzz");
		expect(matches(ctrl)).toEqual([]);
		const first = ctrl.editingRow();
		expect(first?.id).toBe("movement-3");
		expect(ctrl.editingRow()).toBe(first);
		ctrl.openAdd();
		expect(ctrl.editingRow()).toBeUndefined();
		ctrl.openEdit("movement-1");
		expect(ctrl.editingRow()?.id).toBe("movement-1");
		await ctrl.refresh();
		expect(ctrl.editingRow()).not.toBe(first);
	});
});

describe("removing", () => {
	it("asks first: the question shows and focus goes to 'No, keep it'; Keep puts focus back on Remove and sends nothing", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "removeMovement");
		ctrl.askRemove("movement-3");
		expect(ctrl.confirmingRemove.value).toBe("movement-3");
		expect(ctrl.focusTarget.value.id).toBe("keep:movement-3");
		ctrl.cancelRemove("movement-3");
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("remove:movement-3");
		expect(send).not.toHaveBeenCalled();
	});

	it("'Yes, remove it' archives the row, reads the table again and says it no longer matches anything, with focus in the status box", async () => {
		const { ctrl, source } = await ready();
		ctrl.askRemove("movement-3");
		await ctrl.remove("movement-3");
		expect(matches(ctrl)).not.toContain("to trust");
		expect(ctrl.notice.value).toEqual({
			kind: "removed",
			title: "Removed to trust.",
			lines: [W.removedBody],
		});
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(await source.movementsSnapshot().then((s) => s.movements.map((m) => m.id))).not.toContain(
			"movement-3",
		);
	});

	it("while it is on its way it says so, and a second press does nothing", async () => {
		const good = createMockDataSource({ as: "admin" });
		let release: () => void = () => undefined;
		const send = vi.fn(
			() =>
				new Promise<{ kind: "removed" }>((resolve) => {
					release = () => {
						resolve({ kind: "removed" });
					};
				}),
		);
		const ctrl = createMovementsController({ ...good, removeMovement: send });
		await ctrl.start();
		const first = ctrl.remove("movement-3");
		expect(ctrl.removing.value).toBe("movement-3");
		expect(ctrl.notice.value).toEqual({ kind: "working", title: W.removing, lines: [] });
		await ctrl.remove("movement-3");
		expect(send).toHaveBeenCalledTimes(1);
		release();
		await first;
		expect(ctrl.removing.value).toBeUndefined();
	});

	it("while a save is on its way, Remove does nothing: nothing is sent and the notice stays as it was", async () => {
		const good = createMockDataSource({ as: "admin" });
		let release: (result: MovementSaveResult) => void = () => undefined;
		const send = vi.fn((id: string, requestId: string) => good.removeMovement(id, requestId));
		const ctrl = createMovementsController({
			...good,
			removeMovement: send,
			saveMovement: () => new Promise<MovementSaveResult>((resolve) => (release = resolve)),
		});
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Weekly treat");
		const pending = ctrl.save();
		const before = ctrl.notice.value;
		await ctrl.remove("movement-3");
		expect(send).not.toHaveBeenCalled();
		expect(ctrl.removing.value).toBeUndefined();
		expect(ctrl.notice.value).toBe(before);
		release({ kind: "saved", id: "movement-new-1" });
		await pending;
	});

	it("removing the row being edited closes its form", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("movement-3");
		await ctrl.remove("movement-3");
		expect(ctrl.editing.value).toBeUndefined();
		ctrl.openEdit("movement-4");
		await ctrl.remove("movement-1");
		expect(ctrl.editing.value).toEqual({ kind: "edit", id: "movement-4" });
	});

	it("a row already gone says so in the server's words", async () => {
		const { ctrl } = await ready();
		await ctrl.remove("movement-nope");
		expect(ctrl.notice.value).toMatchObject({ kind: "gone", title: W.goneTitle });
		expect(ctrl.notice.value?.lines.at(0)).toContain("already gone");
	});

	it("a failed call is 'nothing changed', the row stays, focus goes back to its Remove button, and a retry reuses the request id", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sentIds: string[] = [];
		let fail = true;
		const ctrl = createMovementsController(
			{
				...good,
				removeMovement: (id, requestId) => {
					sentIds.push(requestId);
					return fail ? Promise.reject(new Error("down")) : good.removeMovement(id, requestId);
				},
			},
			ids(),
		);
		await ctrl.start();
		await ctrl.remove("movement-3");
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemTitle, lines: [W.unreachable] });
		expect(ctrl.focusTarget.value.id).toBe("remove:movement-3");
		expect(ctrl.removing.value).toBeUndefined();
		expect(matches(ctrl)).toContain("to trust");
		fail = false;
		await ctrl.remove("movement-3");
		expect(sentIds).toEqual(["request-0001", "request-0001"]);
		expect(ctrl.notice.value?.kind).toBe("removed");
	});

	it("a removal the server answered with an error ends the press: the next press is a new request id", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sentIds: string[] = [];
		let fail = true;
		const ctrl = createMovementsController(
			{
				...good,
				removeMovement: (id, requestId) => {
					sentIds.push(requestId);
					return fail
						? Promise.reject(new DataSourceError("That request id was already used.", { status: 409 }))
						: good.removeMovement(id, requestId);
				},
			},
			ids(),
		);
		await ctrl.start();
		await ctrl.remove("movement-3");
		expect(ctrl.notice.value?.kind).toBe("problem");
		fail = false;
		await ctrl.remove("movement-3");
		expect(sentIds).toEqual(["request-0001", "request-0002"]);
		expect(ctrl.notice.value?.kind).toBe("removed");
	});

	it("when the table can't be read again after a removal, the rows stay and the list may be out of date", async () => {
		const good = createMockDataSource({ as: "admin" });
		let reads = 0;
		const ctrl = createMovementsController({
			...good,
			movementsSnapshot: () => (reads++ === 0 ? good.movementsSnapshot() : Promise.reject(new Error("down"))),
		});
		await ctrl.start();
		await ctrl.remove("movement-3");
		expect(ctrl.notice.value?.kind).toBe("removed");
		expect(ctrl.staleList.value).toBe(true);
	});
});

describe("Try a bank line", () => {
	it("asks nothing of the source: it reads the line with core on the table as it is, and only when pressed", async () => {
		const { ctrl, source } = await ready();
		const read = vi.spyOn(source, "movementsSnapshot");
		ctrl.setTryText("Online transfer to mortgage escrow");
		expect(ctrl.tryResult()).toBeUndefined();
		ctrl.tryIt();
		expect(ctrl.tryResult()).toMatchObject({ kind: "movement", movement: "mortgage payback" });
		expect(read).not.toHaveBeenCalled();
		// Typing more doesn't change the answer until it is pressed again.
		ctrl.setTryText("Zzz Unknown Shop");
		expect(ctrl.tryResult()).toMatchObject({ kind: "movement" });
		ctrl.tryIt();
		expect(ctrl.tryResult()).toMatchObject({ kind: "none" });
	});

	it("which way the money went is passed on, and a row saved afterwards changes the answer for the same line", async () => {
		const { ctrl } = await ready();
		ctrl.setTryText("Online transfer to mortgage escrow");
		ctrl.setTryMoneyIn(true);
		ctrl.tryIt();
		expect(ctrl.tryResult()?.kind).toBe("none");
		ctrl.openAdd();
		ctrl.setField("match", "mortgage escrow");
		ctrl.setField("moneyIn", "savings in");
		await ctrl.save();
		expect(ctrl.tryResult()).toMatchObject({ kind: "movement", movement: "savings in" });
	});

	it("a blank line is an answer in words", async () => {
		const { ctrl } = await ready();
		ctrl.tryIt();
		expect(ctrl.tryResult()).toEqual({
			kind: "empty",
			text: "Paste a bank line to see what the money movements make of it.",
		});
	});
});

describe("Undo after a change (the change notice)", () => {
	beforeEach(clearToasts);
	const last = () => changeToasts.value.toasts.at(-1);
	const rowOf = async (source: DataSource, id: string) =>
		(await source.movementsSnapshot()).movements.find((m) => m.id === id);

	it("a changed row: Saved with Undo, and Undo puts the old details back", async () => {
		const { ctrl, source } = await ready();
		const before = await rowOf(source, "movement-5");
		ctrl.openEdit("movement-5");
		ctrl.setField("moneyOut", "hobby transfer");
		await ctrl.save();
		expect(last()).toMatchObject({ phase: "offered", text: "Saved overdraft protection." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneSave("overdraft protection")}`);
		expect(await rowOf(source, "movement-5")).toEqual(before);
	});

	it("a save that changed nothing offers no Undo", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("movement-5");
		await ctrl.save();
		expect(changeToasts.value.toasts).toEqual([]);
	});

	it("a new row: Undo removes it again", async () => {
		const { ctrl, source } = await ready();
		ctrl.openAdd();
		fill(ctrl, "Cousin Itt");
		await ctrl.save();
		expect(last()).toMatchObject({ phase: "offered", text: "Saved Cousin Itt." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneCreate("Cousin Itt")}`);
		expect((await source.movementsSnapshot()).movements.some((m) => m.match === "Cousin Itt")).toBe(false);
	});

	it("Remove says Deleted, and Undo adds the same details again as a new row", async () => {
		const { ctrl, source } = await ready();
		const before = await rowOf(source, "movement-5");
		await ctrl.remove("movement-5");
		expect(last()).toMatchObject({
			kind: "deleted",
			phase: "offered",
			text: "Deleted overdraft protection.",
		});
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneRemove("overdraft protection")}`);
		const back = (await source.movementsSnapshot()).movements.filter(
			(m) => m.match === "overdraft protection",
		);
		expect(back).toHaveLength(1);
		expect(back.at(0)?.moneyOut).toBe(before?.moneyOut);
	});

	it("Undo of a Remove is refused when a new row took the same words meanwhile, and the new id is not the old one", async () => {
		const { ctrl, source } = await ready();
		await ctrl.remove("movement-5");
		const id = last()?.id ?? 0;
		await source.saveMovement({
			requestId: "other-0002",
			match: "overdraft protection",
			moneyOut: "savings out",
		});
		await pressUndo(id);
		expect(last()).toMatchObject({ phase: "failed", canRetry: false });
		const same = (await source.movementsSnapshot()).movements.filter(
			(m) => m.match === "overdraft protection",
		);
		expect(same).toHaveLength(1);
		expect(same.at(0)?.id).not.toBe("movement-5");
	});

	it("Undo after the row was changed since writes nothing and says so", async () => {
		const { ctrl, source } = await ready();
		ctrl.openEdit("movement-5");
		ctrl.setField("moneyOut", "hobby transfer");
		await ctrl.save();
		const id = last()?.id ?? 0;
		await source.saveMovement({
			requestId: "other-0001",
			id: "movement-5",
			match: "overdraft protection",
			moneyOut: "savings out",
		});
		await pressUndo(id);
		expect(last()).toMatchObject({ phase: "failed", canRetry: false });
		expect(last()?.text).toContain("changed again");
	});
});
