import { cardBasis, cardFormCheck, parseIsoDate } from "@home-budget/core";
import type { CardEndBody, CardRemoveBody, CardSaveBody, CardSaveResult } from "@home-budget/core/wire";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { BLANK_FORM, createCardsController } from "../src/pages/cards/cards-controller.ts";
import { CARDS_WORDS as W } from "../src/pages/cards/cards-words.ts";
import { changeToasts, clearToasts, pressUndo } from "../src/toast/toasts.ts";

const counter = () => {
	let n = 0;
	return () => `request-${String((n += 1)).padStart(4, "0")}`;
};

async function ready(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	const mock = createMockDataSource({ as: "admin", ...options });
	const source = wrap(mock);
	const ctrl = createCardsController(source, counter());
	await ctrl.start();
	return { ctrl, source, mock };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const snapshotOf = (ctrl: Ctrl) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error(`not ready: ${state.kind}`);
	return state.snapshot;
};
const fill = (ctrl: Ctrl, last4: string, owner: string): void => {
	ctrl.setField("last4", last4);
	ctrl.setField("owner", owner);
};
const ids = (ctrl: Ctrl): (string | undefined)[] => ctrl.page()?.rows.map((r) => r.id) ?? [];

describe("loading", () => {
	it("starts loading, then ready; an unreadable source is an error with its words, and a retry can recover", async () => {
		const ctrl = createCardsController(createMockDataSource({ as: "admin" }));
		expect(ctrl.load.value.kind).toBe("loading");
		expect(ctrl.page()).toBeUndefined();
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
		const down = await ready({ scenario: "error" });
		expect(down.ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource({ as: "admin" });
		let calls = 0;
		const ctrl2 = createCardsController({
			...good,
			cardsSnapshot: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.cardsSnapshot()),
		});
		await ctrl2.start();
		expect(ctrl2.load.value).toEqual({ kind: "error", message: W.unreadable });
		await ctrl2.start();
		expect(ctrl2.load.value.kind).toBe("ready");
	});

	it("a refresh keeps the page, noting when it couldn't read", async () => {
		const good = createMockDataSource({ as: "admin" });
		let fail = false;
		const ctrl = createCardsController({
			...good,
			cardsSnapshot: () => (fail ? Promise.reject(new Error("down")) : good.cardsSnapshot()),
		});
		await ctrl.start();
		const first = snapshotOf(ctrl);
		fail = true;
		expect(await ctrl.refresh()).toBe(false);
		expect(ctrl.staleList.value).toBe(true);
		expect(snapshotOf(ctrl)).toEqual(first);
		fail = false;
		expect(await ctrl.refresh()).toBe(true);
		expect(ctrl.staleList.value).toBe(false);
	});
});

describe("the list, the filter and the ended cards", () => {
	it("words the list through core; the filter narrows it without touching the problem count; ended cards show on request", async () => {
		const { ctrl } = await ready({ cards: "problems" });
		expect(ctrl.page()?.problemText).toBe("4 need fixing.");
		expect(ids(ctrl)).toContain("card-21");
		expect(ids(ctrl)).not.toContain("card-2");
		ctrl.setShowEnded(true);
		expect(ids(ctrl)).toContain("card-2");
		ctrl.setFilter("morticia");
		expect(ids(ctrl)).toEqual(expect.arrayContaining(["card-3", "card-2"]));
		expect(ctrl.page()?.problemText).toBe("4 need fixing.");
		ctrl.setFilter("zzzz");
		expect(ctrl.page()?.noneShown).toBe(true);
	});

	it("keeps the words it built while the table and switches are the same, and builds them again when one changes", async () => {
		const { ctrl } = await ready();
		const first = ctrl.page();
		expect(ctrl.page()).toBe(first);
		ctrl.setFilter("1313");
		const filtered = ctrl.page();
		expect(filtered).not.toBe(first);
		expect(ctrl.page()).toBe(filtered);
		ctrl.setShowEnded(true);
		expect(ctrl.page()).not.toBe(filtered);
		const before = ctrl.page();
		await ctrl.refresh();
		expect(ctrl.page()).not.toBe(before);
	});
});

describe("Show, and the buttons of the list's own states", () => {
	it("narrows the list to the rows that need fixing or to the ended ones, and counts them", async () => {
		const { ctrl } = await ready({ cards: "problems" });
		expect(ctrl.show.value).toBe("all");
		expect(ctrl.list()?.rows.map((r) => r.id)).toEqual(ids(ctrl));
		ctrl.setShow("fixing");
		expect(ctrl.list()?.rows.every((r) => r.problems.length > 0)).toBe(true);
		expect(ctrl.list()?.countText).toBe("Showing 3 of 4.");
		expect(ctrl.showEnded.value).toBe(false);
		// "Ended" needs the ended cards in the list, so it turns "Show ended cards" on.
		ctrl.setShow("ended");
		expect(ctrl.showEnded.value).toBe(true);
		expect(ctrl.list()?.rows.every((r) => r.status === "ended")).toBe(true);
		// Hiding the ended cards again leaves the "Ended" choice with nothing to show, so it goes back to "All".
		ctrl.setShowEnded(false);
		expect(ctrl.show.value).toBe("all");
		ctrl.setShow("fixing");
		ctrl.setShowEnded(true);
		ctrl.setShowEnded(false);
		expect(ctrl.show.value).toBe("fixing");
	});

	it("has no list before the table is read", () => {
		const ctrl = createCardsController(createMockDataSource({ as: "admin" }));
		expect(ctrl.list()).toBeUndefined();
		expect(ctrl.editingRow()).toBeUndefined();
	});

	it("goes back to All when the table is read and is empty", async () => {
		const { ctrl } = await ready();
		ctrl.setShowEnded(true);
		ctrl.setShow("fixing");
		for (const id of ids(ctrl)) await ctrl.remove(id ?? "");
		expect(snapshotOf(ctrl).cards).toEqual([]);
		expect(ctrl.show.value).toBe("all");
	});

	it("'Show the ones that need fixing' narrows the list and puts focus on the Show choice", async () => {
		const { ctrl } = await ready({ cards: "problems" });
		ctrl.showProblems();
		expect(ctrl.show.value).toBe("fixing");
		expect(ctrl.focusTarget.value.id).toBe("show");
	});

	it("'Clear the search' empties Find and goes back to All, with focus on the Find field", async () => {
		const { ctrl } = await ready();
		ctrl.setFilter("zzzz");
		ctrl.setShow("fixing");
		ctrl.clearSearch();
		expect(ctrl.filter.value).toBe("");
		expect(ctrl.show.value).toBe("all");
		expect(ctrl.focusTarget.value.id).toBe("find");
	});

	it("'Show all' goes back to All, keeps the search and puts focus on the Show choice", async () => {
		const { ctrl } = await ready();
		ctrl.setFilter("1313");
		ctrl.setShow("fixing");
		ctrl.showAll();
		expect(ctrl.show.value).toBe("all");
		expect(ctrl.filter.value).toBe("1313");
		expect(ctrl.focusTarget.value.id).toBe("show");
	});

	it("a link in the error summary puts focus on its field", async () => {
		const { ctrl } = await ready();
		ctrl.goToField("to");
		expect(ctrl.focusTarget.value.id).toBe("field:to");
	});

	it("keeps the open card in core's words even when Find or Show hides its row", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("card-2");
		expect(ids(ctrl)).not.toContain("card-2");
		expect(ctrl.editingRow()).toMatchObject({ id: "card-2", title: "Card ending 0666", status: "ended" });
		const first = ctrl.editingRow();
		expect(ctrl.editingRow()).toBe(first);
		ctrl.openAdd();
		expect(ctrl.editingRow()).toBeUndefined();
		ctrl.openEdit("card-1");
		expect(ctrl.editingRow()?.id).toBe("card-1");
		await ctrl.refresh();
		expect(ctrl.editingRow()).not.toBe(first);
	});
});

describe("the form", () => {
	it("Add opens a blank form with focus on its heading, clears an old notice and mistakes and closes an End box", async () => {
		const { ctrl } = await ready();
		ctrl.notice.value = { kind: "saved", title: "x", lines: [] };
		ctrl.errors.value = { last4: "old" };
		ctrl.form.value = { ...BLANK_FORM, last4: "old" };
		ctrl.openEnd("card-1");
		ctrl.openAdd();
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value).toEqual(BLANK_FORM);
		expect(ctrl.errors.value).toEqual({});
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.ending.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("form");
	});

	it("Edit fills the form from the row (an open day is ''), remembers what the row was, and closes a Remove question", async () => {
		const { ctrl } = await ready();
		ctrl.askRemove("card-2");
		ctrl.openEdit("card-2");
		expect(ctrl.editing.value).toMatchObject({ kind: "edit", id: "card-2" });
		expect(ctrl.form.value).toEqual({
			last4: "0666",
			owner: "morticia",
			from: "",
			to: "2026-09-30",
			notes: "Replaced in the autumn.",
		});
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("form");
		ctrl.openEdit("card-99");
		expect(ctrl.editing.value).toMatchObject({ id: "card-2" });
	});

	it("Cancel closes the form and returns focus to the button that opened it", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		ctrl.cancel();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("add");
		ctrl.openEdit("card-1");
		ctrl.cancel();
		expect(ctrl.focusTarget.value.id).toBe("edit:card-1");
		const seq = ctrl.focusTarget.value.seq;
		ctrl.cancel();
		expect(ctrl.focusTarget.value.seq).toBe(seq);
	});

	it("typing clears that field's mistake only, and the warnings are a good form's", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		await ctrl.save();
		expect(Object.keys(ctrl.errors.value)).toEqual(["last4", "owner"]);
		ctrl.setField("last4", "2468");
		expect(Object.keys(ctrl.errors.value)).toEqual(["owner"]);
		expect(ctrl.warnings()).toEqual([]);
		ctrl.openEdit("card-1");
		expect(ctrl.warnings()).toEqual([
			"Entries already placed keep the owner they have. Only bank lines read from now on use this change.",
		]);
		ctrl.setField("last4", "12");
		expect(ctrl.warnings()).toEqual([]);
	});

	it("nothing opens or changes while a save is on its way", async () => {
		const good = createMockDataSource({ as: "admin" });
		let release: (result: CardSaveResult) => void = () => undefined;
		const ctrl = createCardsController({
			...good,
			saveCard: () => new Promise<CardSaveResult>((resolve) => (release = resolve)),
		});
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "2468", "gomez");
		const pending = ctrl.save();
		expect(ctrl.saving.value).toBe(true);
		ctrl.openEdit("card-1");
		ctrl.setField("last4", "9999");
		ctrl.cancel();
		ctrl.openEnd("card-1");
		ctrl.askRemove("card-1");
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value.last4).toBe("2468");
		expect(ctrl.ending.value).toBeUndefined();
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		release({ kind: "saved", id: "card-new-1", change: "created" });
		await pending;
		expect(ctrl.saving.value).toBe(false);
	});
});

describe("saving", () => {
	it("a new card is shown after it is saved, whatever Show was narrowed to", async () => {
		const { ctrl } = await ready();
		ctrl.setShow("fixing");
		ctrl.openAdd();
		fill(ctrl, "2468", "gomez");
		await ctrl.save();
		expect(ctrl.show.value).toBe("all");
	});

	it("a change in place leaves Show as it was", async () => {
		const { ctrl } = await ready();
		ctrl.setShow("fixing");
		ctrl.openEdit("card-1");
		ctrl.setField("notes", "A note.");
		await ctrl.save();
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.show.value).toBe("fixing");
	});

	it("with no form open there is nothing to save: nothing is checked, sent or said", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveCard");
		await ctrl.save();
		expect(send).not.toHaveBeenCalled();
		expect(ctrl.errors.value).toEqual({});
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.focusTarget.value.seq).toBe(0);
	});

	it("a form with mistakes sends nothing, shows core's errors on their fields and goes to the first", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveCard");
		ctrl.openAdd();
		ctrl.notice.value = { kind: "saved", title: "x", lines: [] };
		await ctrl.save();
		const expected = cardFormCheck(snapshotOf(ctrl), { ...BLANK_FORM });
		if (expected.ok) throw new Error("a blank form should have mistakes");
		expect(ctrl.errors.value).toEqual(expected.errors);
		expect(ctrl.notice.value).toBeUndefined();
		// Two or more mistakes: focus goes to the error summary, which links to each field.
		expect(Object.keys(ctrl.errors.value).length).toBeGreaterThanOrEqual(2);
		expect(ctrl.focusTarget.value.id).toBe("summary");
		// One mistake: focus goes to its field.
		fill(ctrl, "2468", "");
		await ctrl.save();
		expect(Object.keys(ctrl.errors.value)).toEqual(["owner"]);
		expect(ctrl.focusTarget.value.id).toBe("field:owner");
		expect(send).not.toHaveBeenCalled();
		expect(ctrl.saving.value).toBe(false);
	});

	it("sends the checked request (trimmed, nothing for an open day) once, reads the table again, closes the form and says Saved", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveCard");
		ctrl.openAdd();
		fill(ctrl, " 2468 ", "gomez");
		await ctrl.save();
		expect(send).toHaveBeenCalledExactlyOnceWith({
			requestId: "request-0001",
			last4: "2468",
			owner: "gomez",
			notes: "",
		});
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.form.value).toEqual(BLANK_FORM);
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: "Saved Card ending 2468.", lines: [] });
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(ids(ctrl)).toContain("card-new-1");
	});

	it("a change in place sends the row's id and what it was, and says the heads-up about placed entries", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveCard");
		ctrl.openEdit("card-1");
		ctrl.setField("notes", "Pinned");
		await ctrl.save();
		const body = send.mock.calls.at(0)?.at(0);
		expect(body).toMatchObject({ id: "card-1", last4: "1313", owner: "gomez", notes: "Pinned" });
		expect(typeof body?.basis).toBe("string");
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: "Saved Card ending 1313." });
		expect(ctrl.notice.value?.lines).toHaveLength(1);
	});

	it("days that overlap another row for the card are a mistake on the card field, before anything is sent", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "saveCard");
		ctrl.openAdd();
		fill(ctrl, "1313", "morticia");
		await ctrl.save();
		expect(ctrl.errors.value.last4).toContain("This card already has a row for some of these days");
		expect(send).not.toHaveBeenCalled();
	});

	it("a refusal from the server puts its words on its fields and keeps the form", async () => {
		const good = createMockDataSource({ as: "admin" });
		const ctrl = createCardsController({
			...good,
			saveCard: () =>
				Promise.resolve({ kind: "refused", errors: { notes: "Server words." }, first: "notes" }),
		});
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "2468", "gomez");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ notes: "Server words." });
		expect(ctrl.notice.value).toMatchObject({ kind: "refused", title: W.refusedTitle });
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.focusTarget.value.id).toBe("field:notes");
	});

	it("a row that changed since it was opened is stale: the form closes, the words are the server's, the table is read again", async () => {
		const { ctrl, source } = await ready();
		ctrl.openEdit("card-1");
		const other = snapshotOf(ctrl).cards.find((c) => c.id === "card-1");
		if (other === undefined) throw new Error("no row");
		const { cardBasis } = await import("@home-budget/core");
		await source.saveCard({
			requestId: "someone-else-0001",
			id: "card-1",
			basis: cardBasis(other),
			last4: other.last4,
			owner: other.owner,
			notes: "Someone else",
		});
		ctrl.setField("notes", "Mine");
		await ctrl.save();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "gone", title: W.staleNoticeTitle });
		expect(ctrl.notice.value?.lines.at(0)).toContain("changed since you opened it");
		expect(snapshotOf(ctrl).cards.find((c) => c.id === "card-1")?.notes).toBe("Someone else");
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("a row that is gone: the form closes and the words are the server's", async () => {
		const { ctrl, source } = await ready();
		ctrl.openEdit("card-3");
		const row = snapshotOf(ctrl).cards.find((c) => c.id === "card-3");
		const { cardBasis } = await import("@home-budget/core");
		if (row === undefined) throw new Error("no row");
		await source.removeCard("card-3", { requestId: "someone-else-0002", basis: cardBasis(row) });
		await ctrl.save();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "gone", title: W.goneTitle });
		expect(ids(ctrl)).not.toContain("card-3");
	});

	it("a failed call is 'nothing changed', keeps the form, and a retry after a lost connection reuses the request id while one after the server answered does not", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: string[] = [];
		const errors = [
			new DataSourceError("The server refused that request.", { status: 400 }),
			new Error("boom"),
			new Error("boom"),
		];
		const ctrl = createCardsController(
			{
				...good,
				saveCard: (body: CardSaveBody) => {
					sent.push(body.requestId);
					const error = errors.shift();
					return error === undefined ? good.saveCard(body) : Promise.reject(error);
				},
			},
			counter(),
		);
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "2468", "gomez");
		await ctrl.save();
		expect(ctrl.notice.value).toEqual({
			kind: "problem",
			title: W.problemTitle,
			lines: ["The server refused that request."],
		});
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value.last4).toBe("2468");
		await ctrl.save();
		expect(ctrl.notice.value?.lines).toEqual([W.unreachable]);
		await ctrl.save();
		ctrl.setField("notes", "Spare");
		await ctrl.save();
		expect(sent).toEqual(["request-0001", "request-0002", "request-0002", "request-0003"]);
		expect(ctrl.notice.value?.kind).toBe("saved");
	});

	it("the table read after a save failing leaves the list with 'may be out of date'", async () => {
		const good = createMockDataSource({ as: "admin" });
		let reads = 0;
		const ctrl = createCardsController({
			...good,
			cardsSnapshot: () => (reads++ === 0 ? good.cardsSnapshot() : Promise.reject(new Error("down"))),
		});
		await ctrl.start();
		ctrl.openAdd();
		fill(ctrl, "2468", "gomez");
		await ctrl.save();
		expect(ctrl.staleList.value).toBe(true);
		expect(ctrl.notice.value?.kind).toBe("saved");
	});
});

describe("ending a card", () => {
	it("opens the End box with today, or the row's last day if it has one, and puts focus on the day", async () => {
		const { ctrl } = await ready();
		ctrl.openEnd("card-1");
		expect(ctrl.ending.value).toMatchObject({ id: "card-1", day: snapshotOf(ctrl).today });
		expect(ctrl.focusTarget.value.id).toBe("endday:card-1");
		ctrl.openEnd("card-2");
		expect(ctrl.ending.value).toMatchObject({ id: "card-2", day: "2026-09-30" });
		ctrl.openEnd("card-99");
		expect(ctrl.ending.value?.id).toBe("card-2");
	});

	it("opening the End box leaves the form that holds it open; closing the form takes the box and the question with it", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("card-1");
		ctrl.openEnd("card-1");
		expect(ctrl.editing.value).toMatchObject({ kind: "edit", id: "card-1" });
		expect(ctrl.ending.value?.id).toBe("card-1");
		ctrl.cancel();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.ending.value).toBeUndefined();
		ctrl.openEdit("card-1");
		ctrl.askRemove("card-1");
		ctrl.cancel();
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		// A box or question on another card is not the form's: it stays.
		ctrl.openEdit("card-1");
		ctrl.openEnd("card-3");
		ctrl.askRemove("card-3");
		ctrl.cancel();
		expect(ctrl.confirmingRemove.value).toBe("card-3");
		ctrl.openEdit("card-1");
		ctrl.endError.value = "old";
		ctrl.openEnd("card-1");
		ctrl.cancel();
		expect(ctrl.endError.value).toBeUndefined();
	});

	it("an End that goes through closes the form it was opened from", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("card-1");
		ctrl.openEnd("card-1");
		ctrl.setEndDay("2026-12-31");
		await ctrl.confirmEnd();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.ending.value).toBeUndefined();
		expect(ctrl.notice.value?.kind).toBe("ended");
		expect(ctrl.focusTarget.value.id).toBe("status");
		// The form of another card stays when an End for this one goes through.
		ctrl.openEdit("card-3");
		ctrl.openEnd("card-1");
		ctrl.setEndDay("2026-12-30");
		await ctrl.confirmEnd();
		expect(ctrl.editing.value).toMatchObject({ id: "card-3" });
	});

	it("an End the server refuses keeps the form and the box", async () => {
		const { ctrl } = await ready({}, (source) => ({
			...source,
			endCard: () => Promise.resolve({ kind: "refused", message: "No." }),
		}));
		ctrl.openEdit("card-1");
		ctrl.openEnd("card-1");
		await ctrl.confirmEnd();
		expect(ctrl.editing.value).toMatchObject({ id: "card-1" });
		expect(ctrl.ending.value?.id).toBe("card-1");
		expect(ctrl.endError.value).toBe("No.");
	});

	it("a changed or missing card closes the form with the box", async () => {
		const { ctrl } = await ready({}, (source) => ({
			...source,
			endCard: () => Promise.resolve({ kind: "gone", message: "Gone." }),
		}));
		ctrl.openEdit("card-1");
		ctrl.openEnd("card-1");
		await ctrl.confirmEnd();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value?.kind).toBe("gone");
	});

	it("typing a day clears its mistake; Cancel closes the box and returns focus to End", async () => {
		const { ctrl } = await ready();
		ctrl.openEnd("card-1");
		ctrl.endError.value = "old";
		ctrl.setEndDay("2026-12-31");
		expect(ctrl.endError.value).toBeUndefined();
		expect(ctrl.ending.value?.day).toBe("2026-12-31");
		ctrl.cancelEnd();
		expect(ctrl.ending.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("end:card-1");
	});

	it("an empty or unreal day is a mistake on the day and sends nothing", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "endCard");
		ctrl.openEnd("card-1");
		ctrl.setEndDay("");
		await ctrl.confirmEnd();
		expect(ctrl.endError.value).toBe(W.endNeedsDay);
		ctrl.setEndDay("2026-02-31");
		await ctrl.confirmEnd();
		expect(ctrl.endError.value).toBe(W.endBadDay);
		expect(ctrl.focusTarget.value.id).toBe("endday:card-1");
		expect(send).not.toHaveBeenCalled();
	});

	it("a day before the first day is refused by core, in its words, before anything is sent", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "endCard");
		ctrl.openEnd("card-3");
		ctrl.setEndDay("2026-09-01");
		await ctrl.confirmEnd();
		expect(ctrl.endError.value).toBe("It can't end before it starts (Oct 1, 2026).");
		expect(ctrl.ending.value?.id).toBe("card-3");
		expect(send).not.toHaveBeenCalled();
	});

	it("ends the row on the day, reads the table again, closes the box and says what it covers and when a replacement can start", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "endCard");
		ctrl.openEnd("card-1");
		ctrl.setEndDay("2026-12-31");
		await ctrl.confirmEnd();
		expect(send.mock.calls.at(0)?.at(0)).toBe("card-1");
		expect(send.mock.calls.at(0)?.at(1)).toMatchObject({ requestId: "request-0001", on: "2026-12-31" });
		expect(ctrl.ending.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({
			kind: "ended",
			title: "Ended Card ending 1313. It now covers: Through Dec 31, 2026.",
			lines: ["A replacement card can start on Jan 1, 2027, the day after."],
		});
		expect(snapshotOf(ctrl).cards.find((c) => c.id === "card-1")?.to).toBe("2026-12-31");
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(ctrl.endingNow.value).toBeUndefined();
	});

	it("ending on the day it already ends on says nothing changed", async () => {
		const { ctrl } = await ready();
		ctrl.openEnd("card-2");
		await ctrl.confirmEnd();
		expect(ctrl.notice.value).toEqual({ kind: "ended", title: W.endedSame("Card ending 0666"), lines: [] });
	});

	it("No last day takes the last day away, and says so", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "endCard");
		ctrl.openEnd("card-2");
		await ctrl.clearEnd();
		expect(send.mock.calls.at(0)?.at(1)).toMatchObject({ on: null });
		expect(ctrl.notice.value).toEqual({ kind: "ended", title: W.cleared("Card ending 0666"), lines: [] });
		expect(snapshotOf(ctrl).cards.find((c) => c.id === "card-2")?.to).toBeUndefined();
		ctrl.openEnd("card-2");
		await ctrl.clearEnd();
		expect(ctrl.notice.value?.title).toBe(W.clearedSame("Card ending 0666"));
	});

	it("a refusal from the server keeps the box open on what was typed, with the server's words on the day", async () => {
		const good = createMockDataSource({ as: "admin" });
		const ctrl = createCardsController({
			...good,
			endCard: () => Promise.resolve({ kind: "refused", message: "Server words." }),
		});
		await ctrl.start();
		ctrl.openEnd("card-1");
		ctrl.setEndDay("2026-12-31");
		await ctrl.confirmEnd();
		expect(ctrl.endError.value).toBe("Server words.");
		expect(ctrl.ending.value).toMatchObject({ id: "card-1", day: "2026-12-31" });
		expect(ctrl.focusTarget.value.id).toBe("endday:card-1");
	});

	it("a changed row is stale and a missing one is gone: the box closes and the notice has the server's words", async () => {
		const good = createMockDataSource({ as: "admin" });
		for (const kind of ["stale", "gone"] as const) {
			const ctrl = createCardsController({
				...good,
				endCard: () => Promise.resolve({ kind, message: `${kind} words` }),
			});
			await ctrl.start();
			ctrl.openEnd("card-1");
			await ctrl.confirmEnd();
			expect(ctrl.ending.value).toBeUndefined();
			expect(ctrl.notice.value).toEqual({
				kind: "gone",
				title: kind === "stale" ? W.staleNoticeTitle : W.goneTitle,
				lines: [`${kind} words`],
			});
		}
	});

	it("a failed call keeps the box, says nothing changed, and a retry after a lost connection reuses the request id", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: string[] = [];
		const errors = [new Error("lost"), new DataSourceError("No.", { status: 500 })];
		const ctrl = createCardsController(
			{
				...good,
				endCard: (id: string, body: CardEndBody) => {
					sent.push(body.requestId);
					const error = errors.shift();
					return error === undefined ? good.endCard(id, body) : Promise.reject(error);
				},
			},
			counter(),
		);
		await ctrl.start();
		ctrl.openEnd("card-1");
		await ctrl.confirmEnd();
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemTitle, lines: [W.unreachable] });
		expect(ctrl.ending.value?.id).toBe("card-1");
		await ctrl.confirmEnd();
		expect(ctrl.notice.value?.lines).toEqual(["No."]);
		await ctrl.confirmEnd();
		expect(sent).toEqual(["request-0001", "request-0001", "request-0002"]);
		expect(ctrl.notice.value?.kind).toBe("ended");
	});

	it("an End on its way blocks the other presses", async () => {
		const good = createMockDataSource({ as: "admin" });
		let release: () => void = () => undefined;
		const ctrl = createCardsController({
			...good,
			endCard: (id, body) =>
				new Promise((resolve) => {
					release = () => {
						resolve(good.endCard(id, body));
					};
				}),
		});
		await ctrl.start();
		ctrl.openEnd("card-1");
		const pending = ctrl.confirmEnd();
		expect(ctrl.endingNow.value).toBe("card-1");
		ctrl.setEndDay("2030-01-01");
		ctrl.cancelEnd();
		ctrl.openAdd();
		await ctrl.confirmEnd();
		expect(ctrl.ending.value?.day).not.toBe("2030-01-01");
		expect(ctrl.editing.value).toBeUndefined();
		release();
		await pending;
		expect(ctrl.endingNow.value).toBeUndefined();
	});
});

describe("removing", () => {
	it("the first press asks, with focus on 'No, keep it'; No puts focus back on Remove", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "removeCard");
		ctrl.askRemove("card-1");
		expect(ctrl.confirmingRemove.value).toBe("card-1");
		expect(ctrl.focusTarget.value.id).toBe("keep:card-1");
		ctrl.cancelRemove("card-1");
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("remove:card-1");
		expect(send).not.toHaveBeenCalled();
	});

	it("Yes archives the row: it leaves the list, the status box says so, and an open form for it closes", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEdit("card-3");
		await ctrl.remove("card-3");
		expect(ids(ctrl)).not.toContain("card-3");
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({
			kind: "removed",
			title: "Removed Card ending 1031.",
			lines: [W.removedBody],
		});
		expect(ctrl.focusTarget.value.id).toBe("status");
		expect(ctrl.removing.value).toBeUndefined();
		expect(mock.archivedCards().map((c) => c.id)).toEqual(["card-3"]);
	});

	it("a changed row is stale and a missing one gone: the notice has the server's words", async () => {
		const good = createMockDataSource({ as: "admin" });
		for (const kind of ["stale", "gone"] as const) {
			const ctrl = createCardsController({
				...good,
				removeCard: () => Promise.resolve({ kind, message: `${kind} words` }),
			});
			await ctrl.start();
			await ctrl.remove("card-1");
			expect(ctrl.notice.value).toEqual({
				kind: "gone",
				title: kind === "stale" ? W.staleNoticeTitle : W.goneTitle,
				lines: [`${kind} words`],
			});
		}
	});

	it("a failed call says nothing changed, keeps the row, and focus goes back to Remove; a retry after a lost connection reuses the request id", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: string[] = [];
		const errors = [new Error("lost"), new DataSourceError("No.", { status: 500 })];
		const ctrl = createCardsController(
			{
				...good,
				removeCard: (id: string, body: CardRemoveBody) => {
					sent.push(body.requestId);
					const error = errors.shift();
					return error === undefined ? good.removeCard(id, body) : Promise.reject(error);
				},
			},
			counter(),
		);
		await ctrl.start();
		await ctrl.remove("card-1");
		expect(ctrl.notice.value).toEqual({ kind: "problem", title: W.problemTitle, lines: [W.unreachable] });
		expect(ctrl.focusTarget.value.id).toBe("remove:card-1");
		expect(ids(ctrl)).toContain("card-1");
		await ctrl.remove("card-1");
		await ctrl.remove("card-1");
		expect(sent).toEqual(["request-0001", "request-0001", "request-0002"]);
		expect(ids(ctrl)).not.toContain("card-1");
	});

	it("a row that is not in the list is ignored", async () => {
		const { ctrl, source } = await ready();
		const send = vi.spyOn(source, "removeCard");
		await ctrl.remove("card-99");
		ctrl.askRemove("card-99");
		expect(send).not.toHaveBeenCalled();
	});
});

describe("looking up a bank line", () => {
	it("nothing is read until the button is pressed, and the answer comes from core's look-up on the table as it is", async () => {
		const { ctrl } = await ready();
		ctrl.setLookText("Purchase authorized on 12/03 SOME SHOP NJ Card 1313");
		expect(ctrl.lookResult()).toBeUndefined();
		ctrl.lookUp();
		const result = ctrl.lookResult();
		expect(result).toMatchObject({ kind: "read", ownerLabel: "Gomez", rule: "card" });
	});

	it("the day and the direction are part of what is read; a card read on a day it was the other one's", async () => {
		const { ctrl } = await ready();
		ctrl.setLookText("Purchase authorized on 12/03 SOME SHOP NJ Card 0666");
		ctrl.setLookDay("2026-09-20");
		ctrl.lookUp();
		expect(ctrl.lookResult()).toMatchObject({
			kind: "read",
			ownerLabel: "Morticia",
			dayText: "Sep 20, 2026",
		});
		ctrl.setLookDay("2026-12-03");
		ctrl.lookUp();
		expect(ctrl.lookResult()).toMatchObject({ kind: "read", rule: "default" });
		ctrl.setLookDay("2026-13-45");
		ctrl.lookUp();
		expect(ctrl.lookResult()?.kind).toBe("badDay");
		ctrl.setLookMoneyIn(true);
		expect(ctrl.lookMoneyIn.value).toBe(true);
	});

	it("an empty box is asked to paste a line, and a row changed after the look-up changes the answer (it is read again, not kept)", async () => {
		const { ctrl } = await ready();
		ctrl.lookUp();
		expect(ctrl.lookResult()).toMatchObject({ kind: "empty" });
		ctrl.setLookText("SOME SHOP Card 7777");
		ctrl.lookUp();
		expect(ctrl.lookResult()).toMatchObject({ kind: "read", rule: "default" });
		ctrl.openAdd();
		fill(ctrl, "7777", "gomez");
		await ctrl.save();
		expect(ctrl.lookResult()).toMatchObject({ kind: "read", rule: "card", ownerLabel: "Gomez" });
	});

	it("never sends the pasted line anywhere: no source call carries it", async () => {
		const { ctrl, source } = await ready();
		const calls = [
			vi.spyOn(source, "saveCard"),
			vi.spyOn(source, "endCard"),
			vi.spyOn(source, "removeCard"),
			vi.spyOn(source, "cardsSnapshot"),
		];
		ctrl.setLookText("PRIVATE SHOP Card 1313");
		ctrl.lookUp();
		await ctrl.refresh();
		for (const call of calls) expect(JSON.stringify(call.mock.calls)).not.toContain("PRIVATE SHOP");
	});

	it("Clear forgets the line, the day, the direction and the answer, and puts focus in the box", async () => {
		const { ctrl } = await ready();
		ctrl.setLookText("SOME SHOP Card 1313");
		ctrl.setLookDay("2026-12-03");
		ctrl.setLookMoneyIn(true);
		ctrl.lookUp();
		ctrl.clearLook();
		expect(ctrl.lookText.value).toBe("");
		expect(ctrl.lookDay.value).toBe("");
		expect(ctrl.lookMoneyIn.value).toBe(false);
		expect(ctrl.looked.value).toBeUndefined();
		expect(ctrl.lookResult()).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("look");
	});
});

describe("Undo after a change (the change notice)", () => {
	beforeEach(clearToasts);
	const last = () => changeToasts.value.toasts.at(-1);
	const cardOf = async (mock: Awaited<ReturnType<typeof ready>>["mock"], id: string) =>
		(await mock.cardsSnapshot()).cards.find((c) => c.id === id);

	it("a changed card: Saved with Undo, and Undo puts the old details back", async () => {
		const { ctrl, mock } = await ready();
		const before = await cardOf(mock, "card-1");
		ctrl.openEdit("card-1");
		ctrl.setField("notes", "A new note");
		await ctrl.save();
		expect(last()).toMatchObject({ phase: "offered", text: "Saved Card ending 1313." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneSave("Card ending 1313")}`);
		expect(await cardOf(mock, "card-1")).toEqual(before);
	});

	it("a save that changed nothing offers no Undo", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("card-1");
		await ctrl.save();
		expect(changeToasts.value.toasts).toEqual([]);
	});

	it("a new card: Undo removes it again", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openAdd();
		fill(ctrl, "7777", "gomez");
		await ctrl.save();
		expect(last()).toMatchObject({ phase: "offered", text: "Saved Card ending 7777." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneCreate("Card ending 7777")}`);
		expect((await mock.cardsSnapshot()).cards.some((c) => c.last4 === "7777")).toBe(false);
	});

	it("Remove says Deleted, and Undo adds the same details again as a new row", async () => {
		const { ctrl, mock } = await ready();
		const before = await cardOf(mock, "card-3");
		await ctrl.remove("card-3");
		expect(last()).toMatchObject({ kind: "deleted", phase: "offered", text: "Deleted Card ending 1031." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneRemove("Card ending 1031")}`);
		const back = (await mock.cardsSnapshot()).cards.filter((c) => c.last4 === before?.last4);
		expect(back).toHaveLength(1);
		expect(back.at(0)).toMatchObject({ owner: before?.owner, notes: before?.notes });
		expect(back.at(0)?.id).not.toBe("card-3");
	});

	it("End says Saved, and Undo puts the old last day back", async () => {
		const { ctrl, mock } = await ready();
		const before = await cardOf(mock, "card-1");
		ctrl.openEnd("card-1");
		await ctrl.confirmEnd();
		expect(last()).toMatchObject({ phase: "offered", text: "Saved Card ending 1313." });
		expect((await cardOf(mock, "card-1"))?.to).toBeDefined();
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneEnd("Card ending 1313")}`);
		expect((await cardOf(mock, "card-1"))?.to).toEqual(before?.to);
	});

	it("Undo after someone else changed the row writes nothing and says so", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEdit("card-1");
		ctrl.setField("notes", "Mine");
		await ctrl.save();
		const id = last()?.id ?? 0;
		const now = await cardOf(mock, "card-1");
		await mock.endCard("card-1", {
			requestId: "other-0001",
			basis: cardBasis(now ?? never()),
			on: parseIsoDate("2026-12-01"),
		});
		await pressUndo(id);
		expect(last()).toMatchObject({ phase: "failed", canRetry: false });
		expect(last()?.text).toContain("changed again");
	});
});

function never(): never {
	throw new Error("no such card");
}
