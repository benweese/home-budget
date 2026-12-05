import { aliasFormCheck } from "@home-budget/core";
import type { AliasSaveBody, AliasSaveResult } from "@home-budget/core/wire";
import { describe, expect, it, vi } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { BLANK_FORM, createAliasesController } from "../src/pages/aliases/aliases-controller.ts";
import { ALIASES_WORDS as W } from "../src/pages/aliases/aliases-words.ts";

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
		expect(ctrl.focusTarget.value).toEqual({ id: "field:match", seq: 1 });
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
		expect(ctrl.focusTarget.value.id).toBe("field:match");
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
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ notes: "Server words." });
		const second = ctrl.save();
		expect(ctrl.errors.value).toEqual({});
		hold({ kind: "saved", id: "alias-new-1" });
		await second;
		expect(sent.map((b) => b.requestId)).toEqual(["request-0001", "request-0002"]);
	});

	it("a form with mistakes sends nothing, shows core's errors on their fields, clears a notice and goes to the first", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveAlias");
		ctrl.openAdd();
		ctrl.notice.value = { kind: "saved", title: "x", lines: [] };
		await ctrl.save();
		const expected = aliasFormCheck(snapshotOf(ctrl), { ...BLANK_FORM });
		if (expected.ok) throw new Error("a blank form should have mistakes");
		expect(ctrl.errors.value).toEqual(expected.errors);
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("field:match");
		fill(ctrl, "Cobweb", "");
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
		fill(ctrl, "  Cobweb ", " Cobweb Subscription Box ");
		await ctrl.save();
		expect(send).toHaveBeenCalledExactlyOnceWith({
			requestId: "request-0001",
			match: "Cobweb",
			merchant: "Cobweb Subscription Box",
			cardPayment: false,
			notes: "",
		});
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.form.value).toEqual(BLANK_FORM);
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: "Saved Cobweb Subscription Box.", lines: [] });
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(ctrl.saving.value).toBe(false);
		expect(titles(ctrl)).toContain("Cobweb");
		expect(ctrl.staleList.value).toBe(false);
	});

	it("carries the form's warnings into the saved notice", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		fill(ctrl, "to trust", "Hobby Trust Fund");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({
			kind: "saved",
			lines: ["A money movement uses these same words, so it wins for every line that fits both."],
		});
	});

	it("an edit sends the row's id", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveAlias");
		ctrl.openEdit("alias-1");
		ctrl.setField("merchant", "Graveside Grocery");
		await ctrl.save();
		expect(send.mock.calls.at(0)?.at(0)).toMatchObject({ id: "alias-1", merchant: "Graveside Grocery" });
	});

	it("while it is on its way: saving is on, the box says so, and a second press does nothing", async () => {
		const good = createMockDataSource({ as: "admin" });
		let release: (result: AliasSaveResult) => void = () => undefined;
		const send = vi.fn(() => new Promise<AliasSaveResult>((resolve) => (release = resolve)));
		const ctrl = createAliasesController({ ...good, saveAlias: send });
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		const first = ctrl.save();
		expect(ctrl.saving.value).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "working", title: W.workingSave, lines: [] });
		await ctrl.save();
		expect(send).toHaveBeenCalledTimes(1);
		release({ kind: "saved", id: "alias-new-1" });
		await first;
		expect(ctrl.saving.value).toBe(false);
	});

	it("a refusal puts the server's words on its fields (and the form stays), reads the table again, and goes to the field it names", async () => {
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
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ merchant: "Server words.", owner: "More words." });
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value.match).toBe("Cobweb");
		expect(ctrl.notice.value).toEqual({ kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] });
		expect(ctrl.focusTarget.value.id).toBe("field:owner");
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
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({
			kind: "problem",
			title: W.problemTitle,
			lines: ["The server refused that request."],
		});
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value.match).toBe("Cobweb");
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
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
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
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		const sent = ctrl.save();
		ctrl.cancel();
		ctrl.openAdd();
		ctrl.openEdit("alias-1");
		ctrl.setField("merchant", "Changed");
		ctrl.askRemove("alias-1");
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value).toMatchObject({ match: "Cobweb", merchant: "Cobweb Subscription Box" });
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
		fill(ctrl, "Cobweb", "");
		await ctrl.save();
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		ctrl.openAdd();
		fill(ctrl, "Hearse", "Hearse Rental");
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
		fill(ctrl, "Cobweb", "Cobweb Subscription Box");
		await ctrl.save();
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.staleList.value).toBe(true);
		expect(titles(ctrl)).toHaveLength(7);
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
