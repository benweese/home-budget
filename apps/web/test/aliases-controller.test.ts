import { aliasFormCheck } from "@home-budget/core";
import type { AliasSaveBody, AliasSaveResult } from "@home-budget/core/wire";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { BLANK_FORM, createAliasesController } from "../src/pages/aliases/aliases-controller.ts";
import { ALIASES_WORDS as W } from "../src/pages/aliases/aliases-words.ts";
import { changeToasts, clearToasts, pressUndo } from "../src/toast/toasts.ts";

async function ready(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	const source = wrap(createMockDataSource({ as: "admin", ...options }));
	let n = 0;
	const ctrl = createAliasesController(source, () => `request-${String((n += 1)).padStart(4, "0")}`);
	await ctrl.start();
	return { ctrl, source };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const snapshotOf = (ctrl: Ctrl) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error(`not ready: ${state.kind}`);
	return state.snapshot;
};
const fill = (ctrl: Ctrl, match: string, merchant: string): void => {
	ctrl.setField("match", match);
	ctrl.setField("merchant", merchant);
};
const titles = (ctrl: Ctrl): (string | undefined)[] => ctrl.page()?.rows.map((r) => r.match) ?? [];

describe("loading", () => {
	it("starts loading, then ready; an unreadable source is an error with its words, and a retry can recover", async () => {
		const ctrl = createAliasesController(createMockDataSource({ as: "admin" }));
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
			aliasesSnapshot: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.aliasesSnapshot()),
		};
		const ctrl2 = createAliasesController(flaky);
		await ctrl2.start();
		expect(ctrl2.load.value).toEqual({ kind: "error", message: W.unreadable });
		await ctrl2.start();
		expect(ctrl2.load.value.kind).toBe("ready");
	});

	it("a retry shows Loading… again, and a refresh keeps the page, noting when it couldn't read", async () => {
		const good = createMockDataSource({ as: "admin" });
		let fail = false;
		const ctrl = createAliasesController({
			...good,
			aliasesSnapshot: () => (fail ? Promise.reject(new Error("down")) : good.aliasesSnapshot()),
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
		const { ctrl } = await ready({ aliases: "problems" });
		expect(titles(ctrl)).toHaveLength(10);
		expect(ctrl.page()?.problemText).toBe("3 need fixing.");
		ctrl.setFilter("cobweb");
		expect(titles(ctrl)).toEqual(["Cobweb"]);
		expect(ctrl.page()?.countText).toBe("Showing 1 of 10.");
		expect(ctrl.page()?.problemText).toBe("3 need fixing.");
		ctrl.setFilter("zzzz");
		expect(ctrl.page()?.noneShown).toBe(true);
	});

	it("the buttons that vanish when pressed send focus on: 'Show the ones that need fixing' to the Show choice, 'Clear the search' to Find, 'Show all' to the Show choice", async () => {
		const { ctrl } = await ready({ aliases: "problems" });
		ctrl.showProblems();
		expect(ctrl.show.value).toBe("fixing");
		expect(ctrl.focusTarget.value).toEqual({ id: "show", seq: 1 });
		ctrl.setFilter("zzzz");
		ctrl.clearSearch();
		expect(ctrl.filter.value).toBe("");
		expect(ctrl.show.value).toBe("all");
		expect(ctrl.focusTarget.value).toEqual({ id: "find", seq: 2 });
		ctrl.setFilter("fuel");
		ctrl.setShow("fixing");
		ctrl.showAll();
		expect(ctrl.show.value).toBe("all");
		// The search stays: only Show goes back to All.
		expect(ctrl.filter.value).toBe("fuel");
		expect(ctrl.focusTarget.value).toEqual({ id: "show", seq: 3 });
		// Plain presses of the choice or the field move no focus (it is already there).
		ctrl.setShow("fixing");
		ctrl.setFilter("");
		expect(ctrl.focusTarget.value.seq).toBe(3);
	});

	it("keeps the words it built while the table and filter are the same, and builds them again when either changes", async () => {
		const { ctrl } = await ready();
		const first = ctrl.page();
		expect(ctrl.page()).toBe(first);
		ctrl.setFilter("fuel");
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
		// The page decides where a new form takes focus: the first field in the page, the panel's heading beside the list.
		expect(ctrl.focusTarget.value).toEqual({ id: "form", seq: 1 });
	});

	it("Edit fills the form from the row (a missing envelope or owner is '' and a missing card payment is false), and closes a Remove question", async () => {
		const { ctrl } = await ready();
		ctrl.askRemove("alias-2");
		ctrl.openEdit("alias-1");
		expect(ctrl.editing.value).toEqual({ kind: "edit", id: "alias-1" });
		expect(ctrl.form.value).toEqual({
			match: "Graveside",
			merchant: "Graveside Grocer",
			envelopeId: "groceries",
			owner: "",
			cardPayment: false,
			notes: "The corner grocer, in person and online.",
		});
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("form");
		ctrl.openEdit("alias-6");
		expect(ctrl.form.value).toMatchObject({ owner: "household", cardPayment: true, envelopeId: "" });
		ctrl.openEdit("alias-5");
		expect(ctrl.form.value.owner).toBe("gomez");
	});

	it("opening for a row that isn't there, or before the page has loaded, does nothing", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("alias-404");
		expect(ctrl.editing.value).toBeUndefined();
		const early = createAliasesController(createMockDataSource({ as: "admin" }));
		early.openAdd();
		early.openEdit("alias-1");
		early.askRemove("alias-1");
		early.tryIt();
		expect(early.editing.value).toBeUndefined();
		expect(early.confirmingRemove.value).toBeUndefined();
		expect(early.tried.value).toBeUndefined();
		expect(early.focusTarget.value.seq).toBe(0);
		await early.save();
		await early.remove("alias-1");
		expect(early.notice.value).toBeUndefined();
	});

	it("Cancel closes the form and goes back to what opened it: Add, or the row's Edit button", async () => {
		const { ctrl } = await ready();
		ctrl.cancel();
		expect(ctrl.focusTarget.value.seq).toBe(0);
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Box");
		ctrl.cancel();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.form.value).toEqual(BLANK_FORM);
		expect(ctrl.focusTarget.value.id).toBe("add");
		ctrl.openEdit("alias-3");
		ctrl.cancel();
		expect(ctrl.focusTarget.value.id).toBe("edit:alias-3");
	});

	it("typing clears that field's mistake and no other; the envelope's mistake is the 'envelope' field's; the card checkbox clears nothing", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		ctrl.errors.value = { match: "a", merchant: "b", envelope: "c", owner: "d", notes: "e" };
		ctrl.setField("match", "x");
		expect(Object.keys(ctrl.errors.value)).toEqual(["merchant", "envelope", "owner", "notes"]);
		ctrl.setField("envelopeId", "shopping");
		expect(Object.keys(ctrl.errors.value)).toEqual(["merchant", "owner", "notes"]);
		ctrl.setField("cardPayment", true);
		expect(Object.keys(ctrl.errors.value)).toEqual(["merchant", "owner", "notes"]);
		ctrl.setField("owner", "gomez");
		ctrl.setField("notes", "n");
		ctrl.setField("merchant", "m");
		expect(ctrl.errors.value).toEqual({});
		expect(ctrl.form.value).toEqual({
			match: "x",
			merchant: "m",
			envelopeId: "shopping",
			owner: "gomez",
			cardPayment: true,
			notes: "n",
		});
	});

	it("what a Match would catch follows the typing, is kept while nothing changes, and is none while the form is closed", async () => {
		const { ctrl } = await ready();
		expect(ctrl.catches()).toBeUndefined();
		ctrl.openAdd();
		const blank = ctrl.catches();
		expect(blank?.summary).toBe("Type the words to see which recent lines they catch.");
		expect(ctrl.catches()).toBe(blank);
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		const typed = ctrl.catches();
		expect(typed?.wins).toBe(1);
		expect(ctrl.catches()).toBe(typed);
		ctrl.cancel();
		expect(ctrl.catches()).toBeUndefined();
	});

	it("what a Match would catch is read again when the table is read again, with the form unchanged", async () => {
		const { ctrl, source } = await ready();
		ctrl.openAdd();
		fill(ctrl, "Graveside", "Graveside Anything");
		const before = ctrl.catches();
		expect(before?.lines.map((l) => l.outcome)).toEqual(["tie", "other", "tie"]);
		// Someone removes Graveside Fuel: the fuel line is no longer another alias's.
		await source.removeAlias("alias-2", "someone-else-0001");
		await ctrl.refresh();
		const after = ctrl.catches();
		expect(after).not.toBe(before);
		expect(after?.lines.map((l) => l.outcome)).toEqual(["tie", "tie", "tie"]);
	});

	it("an edit is read with the row's id, so it replaces that row rather than adding a second", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("alias-1");
		// If the edit were read as new, the same words would clash with its own row and tie.
		expect(ctrl.catches()?.lines.map((l) => l.outcome)).toEqual(["wins", "other", "wins"]);
		ctrl.cancel();
		ctrl.openAdd();
		fill(ctrl, "Graveside", "Graveside Anything");
		expect(ctrl.catches()?.lines.map((l) => l.outcome)).toContain("tie");
	});

	it("warnings come from a good form only", async () => {
		const { ctrl } = await ready();
		expect(ctrl.warnings()).toEqual([]);
		ctrl.openAdd();
		fill(ctrl, "to trust", "");
		expect(ctrl.warnings()).toEqual([]);
		ctrl.setField("merchant", "Hobby Trust Fund");
		expect(ctrl.warnings()).toEqual([
			"A money movement uses these same words, so it wins for every line that fits both.",
		]);
		ctrl.setField("match", "Cobweb");
		expect(ctrl.warnings()).toEqual([]);
	});
});

describe("saving", () => {
	it("with no form open there is nothing to save: nothing is checked, sent or said", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveAlias");
		await ctrl.save();
		expect(send).not.toHaveBeenCalled();
		expect(ctrl.errors.value).toEqual({});
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.focusTarget.value.seq).toBe(0);
	});

	it("a press the server refused is answered: the same form pressed again is a new press with its own request id, and its old mistakes are cleared while it is on its way", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: AliasSaveBody[] = [];
		let hold: (result: AliasSaveResult) => void = () => undefined;
		const answers: (() => Promise<AliasSaveResult>)[] = [
			() => Promise.resolve({ kind: "refused", errors: { notes: "Server words." }, first: "notes" }),
			() => new Promise<AliasSaveResult>((resolve) => (hold = resolve)),
		];
		let n = 0;
		const ctrl = createAliasesController(
			{
				...good,
				saveAlias: (body) => {
					sent.push(body);
					return answers.shift()?.() ?? good.saveAlias(body);
				},
			},
			() => `request-${String((n += 1)).padStart(4, "0")}`,
		);
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Hearse", "Hearse Rental");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ notes: "Server words." });
		const second = ctrl.save();
		expect(ctrl.errors.value).toEqual({});
		await vi.waitFor(() => {
			expect(sent).toHaveLength(2);
		});
		hold({ kind: "saved", id: "alias-new-1" });
		await second;
		expect(sent.map((b) => b.requestId)).toEqual(["request-0001", "request-0002"]);
	});

	it("a form with two or more mistakes sends nothing, shows core's errors on their fields, clears a notice and goes to the summary; one mistake goes to its field", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveAlias");
		ctrl.openAdd();
		ctrl.notice.value = { kind: "saved", title: "x", lines: [] };
		await ctrl.save();
		const expected = aliasFormCheck(snapshotOf(ctrl), { ...BLANK_FORM });
		if (expected.ok) throw new Error("a blank form should have mistakes");
		expect(ctrl.errors.value).toEqual(expected.errors);
		expect(ctrl.notice.value).toBeUndefined();
		expect(Object.keys(ctrl.errors.value).length).toBeGreaterThanOrEqual(2);
		expect(ctrl.focusTarget.value.id).toBe("summary");
		// A link in the summary takes focus to its field.
		ctrl.goToField("merchant");
		expect(ctrl.focusTarget.value.id).toBe("field:merchant");
		fill(ctrl, "Hearse", "");
		await ctrl.save();
		expect(ctrl.focusTarget.value.id).toBe("field:merchant");
		expect(Object.keys(ctrl.errors.value)).toEqual(["merchant"]);
		expect(send).not.toHaveBeenCalled();
		expect(ctrl.saving.value).toBe(false);
	});

	it("sends the checked request (trimmed, nothing for none) once, reads the table again, closes the form and says Saved in the status box", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveAlias");
		ctrl.openAdd();
		fill(ctrl, "  Hearse ", " Hearse Rental ");
		await ctrl.save();
		expect(send).toHaveBeenCalledExactlyOnceWith({
			requestId: "request-0001",
			match: "Hearse",
			merchant: "Hearse Rental",
			cardPayment: false,
			notes: "",
		});
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.form.value).toEqual(BLANK_FORM);
		expect(ctrl.notice.value).toEqual({
			kind: "saved",
			title: "Saved Hearse Rental.",
			lines: [W.nothingEarlier],
		});
		expect(ctrl.restOffer.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(ctrl.saving.value).toBe(false);
		expect(titles(ctrl)).toContain("Hearse");
		expect(ctrl.staleList.value).toBe(false);
	});

	it("carries the form's warnings into the saved notice", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		fill(ctrl, "to trust", "Hobby Trust Fund");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({
			kind: "saved",
			lines: [
				"A money movement uses these same words, so it wins for every line that fits both.",
				W.nothingEarlier,
			],
		});
	});

	it("an edit sends the row's id", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveAlias");
		ctrl.openEdit("alias-1");
		ctrl.setField("merchant", "Graveside Grocery");
		await ctrl.save();
		await ctrl.answerNo();
		expect(send.mock.calls.at(0)?.at(0)).toMatchObject({ id: "alias-1", merchant: "Graveside Grocery" });
	});

	it("while it is on its way: saving is on, the box says so, and a second press does nothing", async () => {
		const good = createMockDataSource({ as: "admin" });
		let release: (result: AliasSaveResult) => void = () => undefined;
		const send = vi.fn(() => new Promise<AliasSaveResult>((resolve) => (release = resolve)));
		const ctrl = createAliasesController({ ...good, saveAlias: send });
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Hearse", "Hearse Rental");
		const first = ctrl.save();
		// First the earlier entries are looked at ...
		expect(ctrl.saving.value).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "working", title: W.workingCheck, lines: [] });
		await vi.waitFor(() => {
			expect(send).toHaveBeenCalledTimes(1);
		});
		// ... then the save is on its way, and a second press does nothing.
		expect(ctrl.applying.value).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "working", title: W.workingSave, lines: [] });
		await ctrl.save();
		expect(send).toHaveBeenCalledTimes(1);
		release({ kind: "saved", id: "alias-new-1" });
		await first;
		expect(ctrl.saving.value).toBe(false);
		expect(ctrl.applying.value).toBe(false);
	});

	it("a refusal of two fields puts the server's words on them (and the form stays), reads the table again, and goes to the summary", async () => {
		const good = createMockDataSource({ as: "admin" });
		let reads = 0;
		const ctrl = createAliasesController({
			...good,
			aliasesSnapshot: () => {
				reads += 1;
				return good.aliasesSnapshot();
			},
			saveAlias: () =>
				Promise.resolve({
					kind: "refused",
					errors: { merchant: "Server words.", owner: "More words." },
					first: "owner",
				}),
		});
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Hearse", "Hearse Rental");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ merchant: "Server words.", owner: "More words." });
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value.match).toBe("Hearse");
		expect(ctrl.notice.value).toEqual({ kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] });
		// Two fields refused: the summary, not the first field.
		expect(ctrl.focusTarget.value.id).toBe("summary");
		expect(reads).toBe(2);
	});

	it("a row that is gone: the form closes, the words are the server's, and the table is read again", async () => {
		const { ctrl, source } = await ready();
		ctrl.openEdit("alias-7");
		await source.removeAlias("alias-7", "someone-else-0001");
		await ctrl.save();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "gone", title: W.goneTitle });
		expect(ctrl.notice.value?.lines.at(0)).toContain("already gone");
		expect(titles(ctrl)).not.toContain("ATM");
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("a failed call is 'nothing changed' in the error's words (or ours), keeps the form, and a retry after a lost connection reuses the request id, one after the server answered does not", async () => {
		const good = createMockDataSource({ as: "admin" });
		const ids: string[] = [];
		const errors = [
			new DataSourceError("The server refused that request.", { status: 400 }),
			new Error("boom"),
			new Error("boom"),
		];
		const ctrl = createAliasesController(
			{
				...good,
				saveAlias: (body: AliasSaveBody) => {
					ids.push(body.requestId);
					const error = errors.shift();
					return error === undefined ? good.saveAlias(body) : Promise.reject(error);
				},
			},
			(() => {
				let n = 0;
				return () => `request-${String((n += 1)).padStart(4, "0")}`;
			})(),
		);
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Hearse", "Hearse Rental");
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({
			kind: "problem",
			title: W.problemTitle,
			lines: ["The server refused that request."],
		});
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value.match).toBe("Hearse");
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(ctrl.saving.value).toBe(false);
		await ctrl.save();
		expect(ctrl.notice.value?.lines).toEqual([W.unreachable]);
		// The server's answer ended the first press (new id); the lost connection kept the second (same id reused) ...
		await ctrl.save();
		// ... and changing what is sent is a different press: a new request id. Then it goes through.
		ctrl.setField("notes", "Monthly");
		await ctrl.save();
		expect(ids).toEqual(["request-0001", "request-0002", "request-0002", "request-0003"]);
		expect(ctrl.notice.value?.kind).toBe("saved");
	});

	it("changing the form and changing it back is a new press, never the old request id", async () => {
		const good = createMockDataSource({ as: "admin" });
		const ids: string[] = [];
		const ctrl = createAliasesController(
			{
				...good,
				saveAlias: (body: AliasSaveBody) => {
					ids.push(body.requestId);
					return Promise.reject(new Error("lost"));
				},
			},
			(() => {
				let n = 0;
				return () => `request-${String((n += 1)).padStart(4, "0")}`;
			})(),
		);
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Hearse", "Hearse Rental");
		await ctrl.save();
		ctrl.setField("notes", "Monthly");
		await ctrl.save();
		ctrl.setField("notes", "");
		await ctrl.save();
		expect(ids).toEqual(["request-0001", "request-0002", "request-0003"]);
	});

	it("while a save is on its way, the form can't be cancelled, reopened or edited, and no row can be removed", async () => {
		const good = createMockDataSource({ as: "admin" });
		let release: (result: AliasSaveResult) => void = () => undefined;
		const ctrl = createAliasesController({
			...good,
			saveAlias: () => new Promise<AliasSaveResult>((resolve) => (release = resolve)),
		});
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Hearse", "Hearse Rental");
		const sent = ctrl.save();
		await vi.waitFor(() => {
			expect(ctrl.applying.value).toBe(true);
		});
		ctrl.cancel();
		ctrl.openAdd();
		ctrl.openEdit("alias-1");
		ctrl.setField("merchant", "Changed");
		ctrl.askRemove("alias-1");
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value).toMatchObject({ match: "Hearse", merchant: "Hearse Rental" });
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		release({ kind: "saved", id: "alias-new-1" });
		await sent;
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value?.kind).toBe("saved");
	});

	it("after an answer the next press of the same form is a new press (a new request id)", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveAlias");
		ctrl.openAdd();
		fill(ctrl, "Hearse", "");
		await ctrl.save();
		fill(ctrl, "Hearse", "Hearse Rental");
		await ctrl.save();
		ctrl.openAdd();
		fill(ctrl, "Coffin", "Coffin Rental");
		await ctrl.save();
		expect(send.mock.calls.map((c) => c.at(0)?.requestId)).toEqual(["request-0001", "request-0002"]);
	});

	it("when the table can't be read again after a save, the page keeps its rows and says the list may be out of date", async () => {
		const good = createMockDataSource({ as: "admin" });
		let reads = 0;
		const ctrl = createAliasesController({
			...good,
			aliasesSnapshot: () => (reads++ === 0 ? good.aliasesSnapshot() : Promise.reject(new Error("down"))),
		});
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Hearse", "Hearse Rental");
		await ctrl.save();
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.staleList.value).toBe(true);
		expect(titles(ctrl)).toHaveLength(7);
	});
});

describe("also apply to earlier entries", () => {
	const ids = (): (() => string) => {
		let n = 0;
		return () => `request-${String((n += 1)).padStart(4, "0")}`;
	};
	/** A controller on a mock source we can look inside (its earlier entries). */
	async function mocked() {
		const mock = createMockDataSource({ as: "admin" });
		const ctrl = createAliasesController(mock, ids());
		await ctrl.start();
		return { ctrl, mock };
	}
	const merchants = (mock: ReturnType<typeof createMockDataSource>): (string | undefined)[] =>
		mock.aliasEntries().map((e) => e.merchant);

	it("asks first: nothing is saved, the question has the count, a sample and what is left alone, and focus goes to it", async () => {
		const { ctrl, mock } = await mocked();
		const send = vi.spyOn(mock, "saveAlias");
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		expect(send).not.toHaveBeenCalled();
		const ask = ctrl.ask.value;
		expect(ask?.preview.question).toBe("Also apply to 3 earlier entries?");
		expect(ask?.preview.count).toBe(3);
		expect(ask?.preview.sample).toHaveLength(3);
		expect(ask?.rest).toBe(false);
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.saving.value).toBe(false);
		expect(ctrl.focusTarget.value.id).toBe("ask");
		// What is typed stays, and the form can't change under the question.
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		ctrl.setField("merchant", "Changed");
		ctrl.cancel();
		ctrl.openAdd();
		ctrl.openEdit("alias-1");
		ctrl.askRemove("alias-1");
		await ctrl.save();
		expect(ctrl.form.value.merchant).toBe("Cobweb Subscription Box");
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.ask.value).toBe(ask);
	});

	it("Yes saves the alias and applies it in the same press, and says what was applied", async () => {
		const { ctrl, mock } = await mocked();
		const send = vi.spyOn(mock, "saveAlias");
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		const preview = ctrl.ask.value?.preview;
		const pending = ctrl.answerYes();
		expect(ctrl.applying.value).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "working", title: W.workingApply, lines: [] });
		await pending;
		expect(send).toHaveBeenCalledExactlyOnceWith({
			requestId: "request-0001",
			match: "Cobweb",
			merchant: "Cobweb Subscription Box",
			cardPayment: false,
			notes: "",
			apply: { asOf: preview?.asOf ?? "", count: 3 },
		});
		expect(ctrl.ask.value).toBeUndefined();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.applying.value).toBe(false);
		expect(ctrl.notice.value).toEqual({
			kind: "saved",
			title: "Saved Cobweb Subscription Box.",
			lines: ["Applied to 3 entries."],
		});
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(ctrl.restOffer.value).toBeUndefined();
		expect(merchants(mock).filter((m) => m === "Cobweb Subscription Box")).toHaveLength(3);
	});

	it("No saves only the alias: the entries stay as they were and the status says so", async () => {
		const { ctrl, mock } = await mocked();
		const send = vi.spyOn(mock, "saveAlias");
		const before = mock.aliasEntries();
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		await ctrl.answerNo();
		expect(send.mock.calls.at(0)?.at(0)).not.toHaveProperty("apply");
		expect(ctrl.ask.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({
			kind: "saved",
			title: "Saved Cobweb Subscription Box.",
			lines: [W.savedAlone],
		});
		expect(mock.aliasEntries()).toEqual(before);
		expect(ctrl.restOffer.value).toBeUndefined();
		expect(titles(ctrl)).toContain("Cobweb");
	});

	it("Back to the form closes the question, sends nothing and puts focus on Save with the form as it was", async () => {
		const { ctrl, mock } = await mocked();
		const send = vi.spyOn(mock, "saveAlias");
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		ctrl.cancelAsk();
		expect(ctrl.ask.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("save");
		expect(ctrl.form.value.match).toBe("Cobweb");
		expect(send).not.toHaveBeenCalled();
		// The form can be changed again and asked again.
		ctrl.setField("merchant", "Cobweb Box");
		await ctrl.save();
		expect(ctrl.ask.value?.request.merchant).toBe("Cobweb Box");
	});

	it("with nothing to change it doesn't ask: it saves at once and says no earlier entries needed changing", async () => {
		const { ctrl, mock } = await mocked();
		const send = vi.spyOn(mock, "saveAlias");
		ctrl.openAdd();
		fill(ctrl, "Hearse", "Hearse Rental");
		await ctrl.save();
		expect(ctrl.ask.value).toBeUndefined();
		expect(send).toHaveBeenCalledTimes(1);
		expect(send.mock.calls.at(0)?.at(0)).not.toHaveProperty("apply");
		expect(ctrl.notice.value).toEqual({
			kind: "saved",
			title: "Saved Hearse Rental.",
			lines: [W.nothingEarlier],
		});
	});

	it("an edit that changes nothing an entry keeps doesn't ask either", async () => {
		const { ctrl } = await mocked();
		ctrl.openEdit("alias-1");
		ctrl.setField("notes", "A new note");
		await ctrl.save();
		expect(ctrl.ask.value).toBeUndefined();
		expect(ctrl.notice.value?.kind).toBe("saved");
	});

	it("an entry that changed after the question was asked is skipped, and the status is a caution that says so", async () => {
		const { ctrl, mock } = await mocked();
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		mock.changeAliasEntryMeanwhile("bank-0007");
		await ctrl.answerYes();
		expect(ctrl.notice.value).toEqual({
			kind: "partial",
			title: "Saved Cobweb Subscription Box.",
			lines: ["2 applied, 1 changed meanwhile and was skipped."],
		});
		expect(mock.aliasEntries().find((e) => e.id === "bank-0007")?.merchant).toBeUndefined();
	});

	it("the warnings of the form are kept for the status after the answer", async () => {
		const { ctrl } = await mocked();
		ctrl.openAdd();
		fill(ctrl, "to trust", "Cobweb Subscription Box");
		await ctrl.save();
		await ctrl.answerNo();
		expect(ctrl.notice.value?.lines.at(0)).toBe(
			"A money movement uses these same words, so it wins for every line that fits both.",
		);
	});

	it("the question is checked by the server's words: a refusal goes on the fields, a gone row closes the form", async () => {
		const good = createMockDataSource({ as: "admin" });
		const ctrl = createAliasesController(
			{
				...good,
				previewAliasApply: () =>
					Promise.resolve({ kind: "refused", errors: { owner: "Server words." }, first: "owner" }),
			},
			ids(),
		);
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ owner: "Server words." });
		expect(ctrl.notice.value).toEqual({ kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] });
		expect(ctrl.focusTarget.value.id).toBe("field:owner");
		expect(ctrl.ask.value).toBeUndefined();
		expect(ctrl.saving.value).toBe(false);

		const gone = createAliasesController(
			{ ...good, previewAliasApply: () => Promise.resolve({ kind: "gone", message: "Gone words." }) },
			ids(),
		);
		await gone.start();
		gone.openEdit("alias-1");
		await gone.save();
		expect(gone.editing.value).toBeUndefined();
		expect(gone.notice.value).toMatchObject({ kind: "gone", lines: ["Gone words."] });
	});

	it("a question that can't be asked says nothing changed, keeps the form and lets the same press try again", async () => {
		const good = createMockDataSource({ as: "admin" });
		let down = true;
		const ctrl = createAliasesController(
			{
				...good,
				previewAliasApply: (body) =>
					down ? Promise.reject(new DataSourceError("Words from the server.")) : good.previewAliasApply(body),
			},
			ids(),
		);
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({
			kind: "problem",
			title: W.problemTitle,
			lines: ["Words from the server."],
		});
		expect(ctrl.saving.value).toBe(false);
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.focusTarget.value.id).toBe("status");
		down = false;
		await ctrl.save();
		expect(ctrl.ask.value?.preview.count).toBe(3);
	});

	it("a Yes that is lost keeps the question and its request id for a retry; an answer from the server ends the press", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: string[] = [];
		const failures = [
			new Error("lost"),
			new DataSourceError("Can't reach the server right now."),
			new DataSourceError("Server said no.", { status: 500 }),
		];
		const ctrl = createAliasesController(
			{
				...good,
				saveAlias: (body) => {
					sent.push(body.requestId);
					const failure = failures.shift();
					return failure === undefined ? good.saveAlias(body) : Promise.reject(failure);
				},
			},
			ids(),
		);
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		await ctrl.answerYes();
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemTitle, lines: [W.unreachable] });
		expect(ctrl.ask.value).toBeDefined();
		expect(ctrl.applying.value).toBe(false);
		expect(ctrl.focusTarget.value.id).toBe("status");
		await ctrl.answerYes();
		await ctrl.answerYes();
		await ctrl.answerYes();
		expect(sent).toEqual(["request-0001", "request-0001", "request-0001", "request-0002"]);
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.ask.value).toBeUndefined();
	});

	it("the answers do nothing without a question, and while one is on its way", async () => {
		const { ctrl, mock } = await mocked();
		const send = vi.spyOn(mock, "saveAlias");
		await ctrl.answerYes();
		await ctrl.answerNo();
		ctrl.cancelAsk();
		await ctrl.askRest();
		expect(send).not.toHaveBeenCalled();
		expect(ctrl.focusTarget.value.seq).toBe(0);
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		const first = ctrl.answerYes();
		await ctrl.answerYes();
		await ctrl.answerNo();
		ctrl.cancelAsk();
		await first;
		expect(send).toHaveBeenCalledTimes(1);
	});

	it("a Yes the server refuses puts its words on the fields and closes the question; a row gone meanwhile closes the form", async () => {
		const good = createMockDataSource({ as: "admin" });
		const answers: AliasSaveResult[] = [
			{ kind: "refused", errors: { merchant: "Server words." }, first: "merchant" },
			{ kind: "gone", message: "Gone words." },
		];
		const ctrl = createAliasesController(
			{
				...good,
				saveAlias: (body) => Promise.resolve(answers.shift() ?? { kind: "saved", id: body.id ?? "x" }),
			},
			ids(),
		);
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		await ctrl.answerYes();
		expect(ctrl.ask.value).toBeUndefined();
		expect(ctrl.errors.value).toEqual({ merchant: "Server words." });
		expect(ctrl.focusTarget.value.id).toBe("field:merchant");
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		await ctrl.save();
		await ctrl.answerYes();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "gone", lines: ["Gone words."] });
	});

	describe("Apply the rest", () => {
		const preview = (count: number, rest: number) => ({
			kind: "preview" as const,
			asOf: "2026-12-03T15:00:00.000Z",
			count,
			total: count + rest,
			rest,
			question: `Also apply to ${String(count)} earlier entries?`,
			sample: ["A line."],
			sampleMore: "",
			heldWords: [],
			capWords: rest > 0 ? "Only some." : "",
		});
		/** A source whose first save applied some and left some waiting. */
		async function waiting(options: { second?: AliasSaveResult; again?: ReturnType<typeof preview> } = {}) {
			const good = createMockDataSource({ as: "admin" });
			const questions: unknown[] = [];
			const saves: unknown[] = [];
			const ctrl = createAliasesController(
				{
					...good,
					previewAliasApply: (body) => {
						questions.push(body);
						return Promise.resolve(questions.length === 1 ? preview(2, 3) : (options.again ?? preview(3, 0)));
					},
					saveAlias: (body) => {
						saves.push(body);
						return Promise.resolve(
							saves.length === 1
								? {
										kind: "saved",
										id: "alias-new-1",
										applied: {
											applied: 2,
											skipped: 0,
											rest: 3,
											words: "Applied to 2 entries. 3 more entries are still waiting.",
										},
									}
								: (options.second ?? {
										kind: "saved",
										id: "alias-new-1",
										applied: { applied: 3, skipped: 0, rest: 0, words: "Applied to 3 entries." },
									}),
						);
					},
				},
				ids(),
			);
			await ctrl.start();
			ctrl.openAdd();
			fill(ctrl, "Cobweb", "Cobweb Subscription Box");
			await ctrl.save();
			await ctrl.answerYes();
			return { ctrl, questions, saves };
		}

		it("after a capped apply it offers the rest, with the count", async () => {
			const { ctrl } = await waiting();
			expect(ctrl.notice.value).toEqual({
				kind: "saved",
				title: "Saved Cobweb Subscription Box.",
				lines: ["Applied to 2 entries. 3 more entries are still waiting.", "Only some."],
			});
			expect(ctrl.restOffer.value).toMatchObject({
				count: 3,
				request: { id: "alias-new-1", match: "Cobweb" },
			});
		});

		it("asks again for the saved alias (with no 'No'), and Yes applies the rest under the alias's id", async () => {
			const { ctrl, questions, saves } = await waiting();
			await ctrl.askRest();
			expect(questions.at(1)).toMatchObject({ id: "alias-new-1", again: true });
			expect(ctrl.ask.value?.rest).toBe(true);
			expect(ctrl.focusTarget.value.id).toBe("ask");
			await ctrl.answerNo();
			expect(saves).toHaveLength(1);
			await ctrl.answerYes();
			expect(saves.at(1)).toMatchObject({ id: "alias-new-1", apply: { count: 3 } });
			expect(ctrl.notice.value).toEqual({
				kind: "saved",
				title: "Saved Cobweb Subscription Box.",
				lines: ["Applied to 3 entries."],
			});
			expect(ctrl.restOffer.value).toBeUndefined();
		});

		it("Not now goes back to the button that asked and keeps the offer", async () => {
			const { ctrl } = await waiting();
			await ctrl.askRest();
			ctrl.cancelAsk();
			expect(ctrl.ask.value).toBeUndefined();
			expect(ctrl.focusTarget.value.id).toBe("rest");
			expect(ctrl.restOffer.value?.count).toBe(3);
		});

		it("says there is nothing more when nothing is left, and the offer goes", async () => {
			const { ctrl } = await waiting({ again: preview(0, 0) });
			await ctrl.askRest();
			expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.nothingMoreTitle, lines: [] });
			expect(ctrl.restOffer.value).toBeUndefined();
			expect(ctrl.focusTarget.value.id).toBe("status");
		});

		it("a refused or gone question is said in words, and a lost one keeps the offer", async () => {
			const good = createMockDataSource({ as: "admin" });
			const answers = [
				{ kind: "refused" as const, errors: {}, first: "match" as const },
				{ kind: "gone" as const, message: "Gone words." },
			];
			let first = true;
			let lost = false;
			const ctrl = createAliasesController(
				{
					...good,
					previewAliasApply: () => {
						if (first) {
							first = false;
							return Promise.resolve(preview(1, 1));
						}
						return lost
							? Promise.reject(new Error("lost"))
							: Promise.resolve(answers.shift() ?? preview(0, 0));
					},
					saveAlias: () =>
						Promise.resolve({
							kind: "saved",
							id: "alias-new-1",
							applied: { applied: 1, skipped: 0, rest: 1, words: "x" },
						}),
				},
				ids(),
			);
			await ctrl.start();
			ctrl.openAdd();
			fill(ctrl, "Cobweb", "Cobweb Subscription Box");
			await ctrl.save();
			await ctrl.answerYes();
			lost = true;
			await ctrl.askRest();
			expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemTitle, lines: [W.unreachable] });
			expect(ctrl.restOffer.value).toBeDefined();
			expect(ctrl.focusTarget.value.id).toBe("rest");
			expect(ctrl.saving.value).toBe(false);
			lost = false;
			await ctrl.askRest();
			expect(ctrl.notice.value).toEqual({ kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] });
			ctrl.restOffer.value = {
				request: { match: "Cobweb", merchant: "x", cardPayment: false, notes: "" },
				count: 1,
			};
			await ctrl.askRest();
			expect(ctrl.notice.value).toMatchObject({ kind: "gone", lines: ["Gone words."] });
			expect(ctrl.restOffer.value).toBeUndefined();
		});

		it("a rest that the server then refuses says so in the status (there is no form to show it on)", async () => {
			const { ctrl } = await waiting({
				second: { kind: "refused", errors: { match: "No." }, first: "match" },
			});
			await ctrl.askRest();
			await ctrl.answerYes();
			expect(ctrl.notice.value).toEqual({ kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] });
			expect(ctrl.errors.value).toEqual({});
			expect(ctrl.ask.value).toBeUndefined();
			expect(ctrl.focusTarget.value.id).toBe("status");
		});

		it("starting another form clears the offer", async () => {
			const { ctrl } = await waiting();
			ctrl.openAdd();
			expect(ctrl.restOffer.value).toBeUndefined();
			const again = await waiting();
			again.ctrl.openEdit("alias-1");
			expect(again.ctrl.restOffer.value).toBeUndefined();
		});

		it("the offer can't be used while something else is on its way or asked", async () => {
			const { ctrl, questions } = await waiting();
			await ctrl.askRest();
			await ctrl.askRest();
			expect(questions).toHaveLength(2);
		});
	});
});

describe("removing", () => {
	it("asks first: the question shows and focus goes to 'No, keep it'; Keep puts focus back on Remove and sends nothing", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "removeAlias");
		ctrl.askRemove("alias-2");
		expect(ctrl.confirmingRemove.value).toBe("alias-2");
		expect(ctrl.focusTarget.value.id).toBe("keep:alias-2");
		ctrl.cancelRemove("alias-2");
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("remove:alias-2");
		expect(send).not.toHaveBeenCalled();
	});

	it("'Yes, remove it' archives the row, reads the table again and says it no longer matches anything, with focus in the status box", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "removeAlias");
		ctrl.askRemove("alias-2");
		await ctrl.remove("alias-2");
		expect(send).toHaveBeenCalledExactlyOnceWith("alias-2", "request-0001");
		expect(ctrl.notice.value).toEqual({
			kind: "removed",
			title: "Removed Graveside Fuel.",
			lines: [W.removedBody],
		});
		expect(titles(ctrl)).not.toContain("Graveside Fuel");
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.removing.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("while it is on its way it says so, and a second press does nothing", async () => {
		const good = createMockDataSource({ as: "admin" });
		const send = vi.fn(() => new Promise<never>(() => undefined));
		const ctrl = createAliasesController({ ...good, removeAlias: send });
		await ctrl.start();
		void ctrl.remove("alias-2");
		expect(ctrl.removing.value).toBe("alias-2");
		expect(ctrl.notice.value).toEqual({ kind: "working", title: W.removing, lines: [] });
		await ctrl.remove("alias-3");
		ctrl.askRemove("alias-3");
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(send).toHaveBeenCalledTimes(1);
	});

	it("removing the row being edited closes its form", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("alias-2");
		await ctrl.remove("alias-3");
		expect(ctrl.editing.value).toEqual({ kind: "edit", id: "alias-2" });
		await ctrl.remove("alias-2");
		expect(ctrl.editing.value).toBeUndefined();
	});

	it("a row already gone says so in the server's words", async () => {
		const { ctrl, source } = await ready();
		await source.removeAlias("alias-2", "someone-else-0001");
		await ctrl.remove("alias-2");
		expect(ctrl.notice.value).toMatchObject({ kind: "gone", title: W.goneTitle });
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("a failed call is 'nothing changed', the row stays, focus goes back to its Remove button, and a retry reuses the request id", async () => {
		const good = createMockDataSource({ as: "admin" });
		const ids: string[] = [];
		let fail = true;
		const ctrl = createAliasesController(
			{
				...good,
				removeAlias: (id, requestId) => {
					ids.push(requestId);
					return fail ? Promise.reject(new Error("down")) : good.removeAlias(id, requestId);
				},
			},
			(() => {
				let n = 0;
				return () => `request-${String((n += 1)).padStart(4, "0")}`;
			})(),
		);
		await ctrl.start();
		await ctrl.remove("alias-2");
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemTitle, lines: [W.unreachable] });
		expect(ctrl.focusTarget.value.id).toBe("remove:alias-2");
		expect(ctrl.removing.value).toBeUndefined();
		expect(titles(ctrl)).toContain("Graveside Fuel");
		fail = false;
		await ctrl.remove("alias-2");
		expect(ids).toEqual(["request-0001", "request-0001"]);
		expect(ctrl.notice.value?.kind).toBe("removed");
	});

	it("when the table can't be read again after a removal, the rows stay and the list may be out of date", async () => {
		const good = createMockDataSource({ as: "admin" });
		let reads = 0;
		const ctrl = createAliasesController({
			...good,
			aliasesSnapshot: () => (reads++ === 0 ? good.aliasesSnapshot() : Promise.reject(new Error("down"))),
		});
		await ctrl.start();
		await ctrl.remove("alias-2");
		expect(ctrl.notice.value?.kind).toBe("removed");
		expect(ctrl.staleList.value).toBe(true);
	});
});

describe("Try a bank line", () => {
	it("asks nothing of the source: it reads the line with core on the table as it is, and only when pressed", async () => {
		const { ctrl, source } = await ready();
		const read = vi.spyOn(source, "aliasesSnapshot");
		ctrl.setTryText("Purchase authorized on 12/03 RAVENS ROOST NJ");
		expect(ctrl.tryResult()).toBeUndefined();
		ctrl.tryIt();
		expect(ctrl.tryResult()).toMatchObject({ kind: "alias", merchant: "The Raven's Roost" });
		expect(read).not.toHaveBeenCalled();
		// Typing more doesn't change the answer until it is pressed again.
		ctrl.setTryText("Zzz Unknown Shop");
		expect(ctrl.tryResult()).toMatchObject({ kind: "alias" });
		ctrl.tryIt();
		expect(ctrl.tryResult()).toMatchObject({ kind: "none" });
	});

	it("which way the money went is passed on, and an alias saved afterwards changes the answer for the same line", async () => {
		const { ctrl } = await ready();
		ctrl.setTryText("Online transfer to mortgage escrow");
		ctrl.tryIt();
		expect(ctrl.tryResult()).toMatchObject({ kind: "movement", movement: "mortgage payback" });
		ctrl.setTryMoneyIn(true);
		ctrl.tryIt();
		expect(ctrl.tryResult()?.kind).not.toBe("movement");
		ctrl.setTryText("COBWEB SUBSCRIPTION BOX");
		ctrl.tryIt();
		expect(ctrl.tryResult()?.kind).toBe("none");
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		// The earlier entries are asked about; either answer saves the alias.
		await ctrl.answerNo();
		expect(ctrl.tryResult()).toMatchObject({ kind: "alias", merchant: "Cobweb Subscription Box" });
	});

	it("a blank line is an answer in words", async () => {
		const { ctrl } = await ready();
		ctrl.tryIt();
		expect(ctrl.tryResult()).toEqual({
			kind: "empty",
			text: "Paste a bank line to see what the aliases make of it.",
		});
	});
});

describe("Remove in the form of the row, and the row the form is open on (F62, R46)", () => {
	it("reads the open row from the whole table, so a search that hides it keeps its Saved now and Remove", async () => {
		const { ctrl } = await ready();
		expect(ctrl.editingRow()).toBeUndefined();
		ctrl.openAdd();
		expect(ctrl.editingRow()).toBeUndefined();
		ctrl.cancel();
		ctrl.openEdit("alias-3");
		expect(ctrl.editingRow()?.id).toBe("alias-3");
		expect(ctrl.editingRow()?.match).toBe("Hemlock & Co");
		ctrl.setFilter("atm");
		expect(titles(ctrl)).toEqual(["ATM"]);
		expect(ctrl.editingRow()?.match).toBe("Hemlock & Co");
		// Not for a row that is gone.
		ctrl.cancel();
		ctrl.openEdit("alias-3");
		await ctrl.remove("alias-3");
		expect(ctrl.editingRow()).toBeUndefined();
	});

	it("takes Remove's question away with the form: Cancel, a new alias or another row never carries it over", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("alias-2");
		ctrl.askRemove("alias-2");
		expect(ctrl.confirmingRemove.value).toBe("alias-2");
		ctrl.cancel();
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		ctrl.openEdit("alias-2");
		ctrl.askRemove("alias-2");
		ctrl.openAdd();
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		ctrl.cancel();
		ctrl.openEdit("alias-2");
		ctrl.askRemove("alias-2");
		ctrl.openEdit("alias-3");
		expect(ctrl.confirmingRemove.value).toBeUndefined();
	});

	it("keeps the form open, with what was typed, when Remove is asked and then declined, and returns focus to the Remove button", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("alias-2");
		ctrl.setField("merchant", "Crypt Card Payments");
		ctrl.askRemove("alias-2");
		expect(ctrl.focusTarget.value.id).toBe("keep:alias-2");
		ctrl.cancelRemove("alias-2");
		expect(ctrl.focusTarget.value.id).toBe("remove:alias-2");
		expect(ctrl.editing.value).toEqual({ kind: "edit", id: "alias-2" });
		expect(ctrl.form.value.merchant).toBe("Crypt Card Payments");
	});

	it("closes the form and says so when the row it was open on is removed, with focus on the status box", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("alias-2");
		ctrl.askRemove("alias-2");
		await ctrl.remove("alias-2");
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.notice.value?.kind).toBe("removed");
		expect(ctrl.focusTarget.value.id).toBe("status");
	});
});

describe("Undo after a change (the change notice)", () => {
	beforeEach(clearToasts);
	const last = () => changeToasts.value.toasts.at(-1);
	const rowOf = async (source: DataSource, id: string) =>
		(await source.aliasesSnapshot()).aliases.find((a) => a.id === id);

	it("a changed alias: Saved with Undo, and Undo puts the old details back", async () => {
		const { ctrl, source } = await ready();
		const before = await rowOf(source, "alias-2");
		ctrl.openEdit("alias-2");
		ctrl.setField("notes", "Something new");
		await ctrl.save();
		expect(last()).toMatchObject({ phase: "offered", text: "Saved Graveside Fuel." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneSave("Graveside Fuel")}`);
		expect(await rowOf(source, "alias-2")).toMatchObject({
			match: before?.match,
			merchant: before?.merchant,
			notes: before?.notes,
		});
	});

	it("a save that changed nothing offers no Undo", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("alias-2");
		await ctrl.save();
		expect(changeToasts.value.toasts).toEqual([]);
	});

	it("a new alias: Undo removes it again", async () => {
		const { ctrl, source } = await ready();
		ctrl.openAdd();
		fill(ctrl, "Hearse Wash", "Hearse Wash");
		await ctrl.save();
		await ctrl.answerNo();
		expect(last()).toMatchObject({ phase: "offered", text: "Saved Hearse Wash." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneCreate("Hearse Wash")}`);
		expect((await source.aliasesSnapshot()).aliases.some((a) => a.match === "Hearse Wash")).toBe(false);
	});

	it("a save that also changed earlier entries can't be undone, and says why", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		await ctrl.answerYes();
		expect(last()).toMatchObject({
			phase: "final",
			text: `Saved Cobweb Subscription Box. It can't be undone. ${W.cantUndoApplied}`,
		});
	});

	it("Remove says Deleted, and Undo adds the same details again as a new row", async () => {
		const { ctrl, source } = await ready();
		const before = await rowOf(source, "alias-2");
		await ctrl.remove("alias-2");
		expect(last()).toMatchObject({ kind: "deleted", phase: "offered", text: "Deleted Graveside Fuel." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneRemove(before?.match ?? "")}`);
		const back = (await source.aliasesSnapshot()).aliases.filter((a) => a.match === before?.match);
		expect(back).toHaveLength(1);
		expect(back.at(0)?.merchant).toBe(before?.merchant);
		expect(back.at(0)?.envelopeId).toBe(before?.envelopeId);
	});

	it("Undo of a Remove is refused, in words, when a new alias took the same Match meanwhile", async () => {
		const { ctrl, source } = await ready();
		const before = await rowOf(source, "alias-2");
		await ctrl.remove("alias-2");
		const id = last()?.id ?? 0;
		await source.saveAlias({
			requestId: "other-0003",
			match: before?.match ?? "",
			merchant: "Somebody Else",
			cardPayment: false,
			notes: "",
		});
		await pressUndo(id);
		expect(last()).toMatchObject({ phase: "failed", canRetry: false });
		expect(last()?.text).not.toContain("Undone");
		const sameMatch = (await source.aliasesSnapshot()).aliases.filter((a) => a.match === before?.match);
		expect(sameMatch.map((a) => a.merchant)).toEqual(["Somebody Else"]);
	});

	it("Undo of a Remove sends the plain row: it never asks to apply the alias to earlier entries, and it is a new id", async () => {
		const { ctrl, source } = await ready();
		const before = await rowOf(source, "alias-2");
		const send = vi.spyOn(source, "saveAlias");
		await ctrl.remove("alias-2");
		await pressUndo(last()?.id ?? 0);
		const request = send.mock.calls.at(-1)?.[0];
		expect(request).toBeDefined();
		expect(request && "apply" in request).toBe(false);
		expect(request && "id" in request).toBe(false);
		const back = (await source.aliasesSnapshot()).aliases.find((a) => a.match === before?.match);
		expect(back?.id).not.toBe("alias-2");
		expect(back?.merchant).toBe(before?.merchant);
	});

	it("Undo after the alias was changed since writes nothing and says so", async () => {
		const { ctrl, source } = await ready();
		ctrl.openEdit("alias-2");
		ctrl.setField("notes", "Mine");
		await ctrl.save();
		const id = last()?.id ?? 0;
		const now = await rowOf(source, "alias-2");
		await source.saveAlias({
			requestId: "other-0001",
			id: "alias-2",
			match: now?.match ?? "",
			merchant: now?.merchant ?? "",
			cardPayment: false,
			notes: "Theirs",
		});
		await pressUndo(id);
		expect(last()).toMatchObject({ phase: "failed", canRetry: false });
		expect(last()?.text).toContain("changed again");
		expect((await rowOf(source, "alias-2"))?.notes).toBe("Theirs");
	});
});
