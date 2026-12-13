import { parseIsoDate, type RecurringFormField } from "@home-budget/core";
import { beforeEach, describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import {
	createRecurringController,
	drawnFields,
	type FormErrors,
} from "../src/pages/recurring/recurring-controller.ts";
import { RECURRING_WORDS as W } from "../src/pages/recurring/recurring-words.ts";
import { changeToasts, clearToasts, pressUndo } from "../src/toast/toasts.ts";

async function ready(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	const mock = createMockDataSource({ as: "admin", ...options });
	const source = wrap(mock);
	let n = 0;
	const ctrl = createRecurringController(source, () => `request-${String((n += 1)).padStart(4, "0")}`);
	await ctrl.start();
	return { ctrl, source, mock };
}
type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];

const snapshotOf = (ctrl: Ctrl) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error(`not ready: ${state.kind}`);
	return state.snapshot;
};
const names = (ctrl: Ctrl): (string | undefined)[] => ctrl.page()?.rows.map((r) => r.name) ?? [];
const ids = (ctrl: Ctrl): string[] => snapshotOf(ctrl).items.map((i) => i.id);

describe("loading", () => {
	it("starts loading, then ready; an unreadable source is an error with its words, and a retry can recover", async () => {
		const ctrl = createRecurringController(createMockDataSource({ as: "admin" }));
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
			recurringSnapshot: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.recurringSnapshot()),
		};
		const ctrl2 = createRecurringController(flaky);
		await ctrl2.start();
		expect(ctrl2.load.value).toEqual({ kind: "error", message: W.unreadable });
		await ctrl2.start();
		expect(ctrl2.load.value.kind).toBe("ready");
	});

	it("a retry shows Loading… again, and a refresh keeps the page, noting when it couldn't read", async () => {
		const good = createMockDataSource({ as: "admin" });
		let fail = false;
		const ctrl = createRecurringController({
			...good,
			recurringSnapshot: () => (fail ? Promise.reject(new Error("down")) : good.recurringSnapshot()),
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

describe("the list, the filter and ended items", () => {
	it("words the list through core, and the filter narrows it without touching the counts of problems", async () => {
		const { ctrl } = await ready({ recurring: "problems" });
		expect(names(ctrl)).toHaveLength(10);
		const problems = ctrl.page()?.problemText;
		ctrl.setFilter("cobweb");
		expect(names(ctrl)).toEqual(["Cobweb refund"]);
		expect(ctrl.page()?.problemText).toBe(problems);
		ctrl.setFilter("zzzz");
		expect(ctrl.page()?.noneShown).toBe(true);
	});

	it("narrows to one kind, together with the words, and builds the words again when the kind changes", async () => {
		const { ctrl } = await ready({ recurring: "kinds" });
		const all = ctrl.page();
		expect(names(ctrl)).toHaveLength(12);
		ctrl.setKindFilter("subscription");
		expect(ctrl.page()).not.toBe(all);
		expect(names(ctrl).sort()).toEqual(["Cobweb TV", "Spider times"]);
		ctrl.setFilter("spider");
		expect(names(ctrl)).toEqual(["Spider times"]);
		ctrl.setKindFilter("");
		ctrl.setFilter("");
		expect(names(ctrl)).toHaveLength(12);
	});

	it("an ended item is hidden until Show ended items is ticked", async () => {
		const { ctrl } = await ready({ recurring: "history" });
		expect(ctrl.page()?.endedCount).toBe(1);
		const shown = names(ctrl).length;
		ctrl.setShowEnded(true);
		expect(names(ctrl)).toHaveLength(shown + 1);
		ctrl.setShowEnded(false);
		expect(names(ctrl)).toHaveLength(shown);
	});

	it("keeps the words it built while the table, filter and tick are the same, and builds them again when one changes", async () => {
		const { ctrl } = await ready();
		const first = ctrl.page();
		expect(ctrl.page()).toBe(first);
		ctrl.setFilter("rent");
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

describe("the form", () => {
	it("Add opens a blank form starting today with focus on the name, and clears an old notice and mistakes", async () => {
		const { ctrl } = await ready();
		ctrl.notice.value = { kind: "saved", title: "x", lines: [] };
		ctrl.errors.value = { name: "old" };
		ctrl.openAdd();
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value).toMatchObject({ name: "", direction: "out", unit: "month", start: "2026-12-03" });
		expect(ctrl.errors.value).toEqual({});
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.focusTarget.value).toEqual({ id: "form", seq: 1 });
		expect(ctrl.startedEdit()).toBe(false);
	});

	it("Edit fills the form from the item, offers a day for the new rule, and closes a Remove question and an End box", async () => {
		const { ctrl } = await ready();
		ctrl.askRemove("recurring-002");
		ctrl.openEnd("recurring-005");
		ctrl.openEdit("recurring-004");
		expect(ctrl.editing.value).toMatchObject({ kind: "edit", id: "recurring-004" });
		expect(ctrl.form.value).toMatchObject({
			name: "Electric (Fester's light bulbs)",
			direction: "out",
			amount: "213.50",
			kind: "variable bill",
			unit: "month",
			day: "20",
			effective: "2026-12-03",
		});
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.ending.value).toBeUndefined();
		expect(ctrl.startedEdit()).toBe(true);
		expect(ctrl.focusTarget.value.id).toBe("form");
	});

	it("opening for an item that isn't there, or before the page has loaded, does nothing", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("recurring-404");
		ctrl.openEnd("recurring-404");
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.ending.value).toBeUndefined();
		const early = createRecurringController(createMockDataSource({ as: "admin" }));
		early.openAdd();
		early.openEdit("recurring-001");
		early.openEnd("recurring-001");
		early.askRemove("recurring-001");
		expect(early.editing.value).toBeUndefined();
		expect(early.ending.value).toBeUndefined();
		expect(early.confirmingRemove.value).toBeUndefined();
		expect(early.focusTarget.value.seq).toBe(0);
		await early.save();
		await early.remove("recurring-001");
		await early.confirmEnd();
		expect(early.notice.value).toBeUndefined();
		expect(early.check()).toBeUndefined();
		expect(early.preview()).toBeUndefined();
	});

	it("Cancel closes the form and goes back to what opened it: Add, or the item's Edit button", async () => {
		const { ctrl } = await ready();
		ctrl.cancel();
		expect(ctrl.focusTarget.value.seq).toBe(0);
		ctrl.openAdd();
		ctrl.setField("name", "Cobweb dusting");
		ctrl.cancel();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("add");
		ctrl.openEdit("recurring-005");
		ctrl.cancel();
		expect(ctrl.focusTarget.value.id).toBe("edit:recurring-005");
	});

	it("typing clears that field's mistake and no other; switching the repeat unit clears the day and weekday mistakes together", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		ctrl.errors.value = { name: "a", amount: "b", day: "c", weekday: "d", every: "e" };
		ctrl.setField("name", "x");
		expect(Object.keys(ctrl.errors.value)).toEqual(["amount", "day", "weekday", "every"]);
		ctrl.setField("unit", "week");
		expect(Object.keys(ctrl.errors.value)).toEqual(["amount", "every"]);
		ctrl.setField("amount", "5.00");
		ctrl.setField("every", "2");
		expect(ctrl.errors.value).toEqual({});
		expect(ctrl.form.value).toMatchObject({ name: "x", unit: "week", amount: "5.00", every: "2" });
	});

	it("what saving does, the warnings and the preview follow the typing, are kept while nothing changes, and are none while closed", async () => {
		const { ctrl } = await ready();
		expect(ctrl.plan()).toBeUndefined();
		expect(ctrl.warnings()).toEqual([]);
		ctrl.openAdd();
		const blank = ctrl.check();
		expect(blank?.ok).toBe(false);
		expect(ctrl.check()).toBe(blank);
		expect(ctrl.plan()).toBeUndefined();
		ctrl.setField("name", "Cobweb dusting");
		ctrl.setField("amount", "45.00");
		ctrl.setField("day", "12");
		expect(ctrl.check()?.ok).toBe(true);
		expect(ctrl.plan()).toBe("A new item that starts Dec 3, 2026.");
		const preview = ctrl.preview();
		expect(preview?.lines).toHaveLength(5);
		expect(ctrl.preview()).toBe(preview);
		ctrl.cancel();
		expect(ctrl.check()).toBeUndefined();
		expect(ctrl.preview()).toBeUndefined();
	});

	it("a new rule on a running item says it ends the old row, and warns that entries already placed stay", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("recurring-003");
		ctrl.setField("amount", "800.00");
		expect(ctrl.plan()).toContain("ends");
		expect(ctrl.warnings().join(" ")).toContain("2");
	});
});

describe("saving", () => {
	it("a new item: refused in the form first (mistakes shown, focus on the first), then saved, the form closes and the list reads again", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		await ctrl.save();
		expect(ctrl.saving.value).toBe(false);
		expect(Object.keys(ctrl.errors.value)).toContain("name");
		// Two or more mistakes: focus goes to the error summary.
		expect(ctrl.focusTarget.value.id).toBe("summary");
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		ctrl.setField("name", "Cobweb dusting");
		ctrl.setField("amount", "45.00");
		ctrl.setField("day", "12");
		await ctrl.save();
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.saved("Cobweb dusting") });
		expect(ctrl.notice.value?.lines).toContain(W.savedCreated("Dec 3, 2026"));
		expect(ids(ctrl)).toContain("recurring-new-1");
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("a name-only change says the item was changed where it is", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("recurring-005");
		ctrl.setField("name", "Crypt cover");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({
			kind: "saved",
			title: W.saved("Crypt cover"),
			lines: [W.savedEdited],
		});
		expect(names(ctrl)).toContain("Crypt cover");
	});

	it("a new amount on a running item says the old rule ended the day before, and the old row stays in the history", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("recurring-004");
		ctrl.setField("amount", "250.00");
		ctrl.setField("effective", "2026-12-10");
		await ctrl.save();
		expect(ctrl.notice.value?.lines).toContain(W.savedChanged("Dec 9, 2026"));
		expect(snapshotOf(ctrl).items.find((i) => i.id === "recurring-004")?.schedule.end).toBe("2026-12-09");
	});

	it("saving nothing different says so", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("recurring-005");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", lines: [W.savedSame] });
	});

	it("a form the server refuses shows its words on the fields and moves focus to the first", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveRecurring: () =>
				Promise.resolve({ kind: "refused", errors: { amount: "Server words." }, first: "amount" }),
		}));
		ctrl.openAdd();
		ctrl.setField("name", "Cobweb dusting");
		ctrl.setField("amount", "45.00");
		ctrl.setField("day", "12");
		await ctrl.save();
		expect(ctrl.errors.value).toEqual({ amount: "Server words." });
		expect(ctrl.notice.value).toMatchObject({ kind: "refused", title: W.refusedTitle });
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.focusTarget.value.id).toBe("field:amount");
	});

	it("an item that changed first is a stale notice and the form closes; one already gone is a gone notice", async () => {
		const { ctrl, source } = await ready();
		ctrl.openEdit("recurring-005");
		ctrl.setField("name", "Crypt cover");
		const row = snapshotOf(ctrl).items.find((i) => i.id === "recurring-005");
		if (row === undefined) throw new Error("no row");
		await source.saveRecurring({
			requestId: "other-0001",
			id: "recurring-005",
			basis: ctrl.editing.value?.kind === "edit" ? ctrl.editing.value.basis : "",
			name: "Crypt policy",
			amountCents: row.amountCents,
			kind: row.kind,
			schedule: row.schedule,
		});
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "stale", title: W.staleNoticeTitle });
		expect(ctrl.editing.value).toBeUndefined();
		expect(names(ctrl)).toContain("Crypt policy");
		ctrl.openEdit("recurring-006");
		ctrl.setField("name", "Thing's nails");
		const basisNow = ctrl.editing.value?.kind === "edit" ? ctrl.editing.value.basis : "";
		await source.removeRecurring("recurring-006", "other-0003", basisNow);
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "gone", title: W.goneTitle });
	});

	it("a lost connection keeps the form as typed and the retry of the same press writes once", async () => {
		let drop = true;
		const sent: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveRecurring: (body) => {
				sent.push(body.requestId);
				if (drop) {
					drop = false;
					return Promise.reject(new Error("offline"));
				}
				return s.saveRecurring(body);
			},
		}));
		ctrl.openAdd();
		ctrl.setField("name", "Cobweb dusting");
		ctrl.setField("amount", "45.00");
		ctrl.setField("day", "12");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", lines: [W.unreachable] });
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.form.value.name).toBe("Cobweb dusting");
		expect(ctrl.saving.value).toBe(false);
		await ctrl.save();
		expect(sent[1]).toBe(sent[0]);
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ids(ctrl).filter((id) => id.startsWith("recurring-new"))).toHaveLength(1);
	});

	it("an error answered by the server ends the press, so the next press is a new request; a changed form is a new request too", async () => {
		let fail: DataSourceError | undefined = new DataSourceError("Server said no.", { status: 500 });
		const sent: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveRecurring: (body) => {
				sent.push(body.requestId);
				if (fail !== undefined) {
					const error = fail;
					fail = undefined;
					return Promise.reject(error);
				}
				return s.saveRecurring(body);
			},
		}));
		ctrl.openAdd();
		ctrl.setField("name", "Cobweb dusting");
		ctrl.setField("amount", "45.00");
		ctrl.setField("day", "12");
		await ctrl.save();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", lines: ["Server said no."] });
		await ctrl.save();
		expect(sent[1]).not.toBe(sent[0]);
	});

	it("a save on its way blocks a second press and any change to the form, the rows and the page", async () => {
		let release: () => void = () => {};
		const { ctrl } = await ready({}, (s) => ({
			...s,
			saveRecurring: async (body) => {
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return s.saveRecurring(body);
			},
		}));
		ctrl.openAdd();
		ctrl.setField("name", "Cobweb dusting");
		ctrl.setField("amount", "45.00");
		ctrl.setField("day", "12");
		const first = ctrl.save();
		expect(ctrl.saving.value).toBe(true);
		expect(ctrl.notice.value).toMatchObject({ kind: "working", title: W.workingSave });
		await ctrl.save();
		ctrl.setField("name", "Changed");
		ctrl.openAdd();
		ctrl.openEdit("recurring-005");
		ctrl.cancel();
		ctrl.askRemove("recurring-005");
		ctrl.openEnd("recurring-005");
		expect(ctrl.form.value.name).toBe("Cobweb dusting");
		expect(ctrl.editing.value).toEqual({ kind: "new" });
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.ending.value).toBeUndefined();
		release();
		await first;
		expect(ctrl.saving.value).toBe(false);
		expect(ctrl.notice.value?.kind).toBe("saved");
	});

	it("a save whose list can't be read again still says saved, and marks the list as maybe out of date", async () => {
		let reads = 0;
		const { ctrl } = await ready({}, (s) => ({
			...s,
			recurringSnapshot: () => (++reads > 1 ? Promise.reject(new Error("down")) : s.recurringSnapshot()),
		}));
		ctrl.openAdd();
		ctrl.setField("name", "Cobweb dusting");
		ctrl.setField("amount", "45.00");
		ctrl.setField("day", "12");
		await ctrl.save();
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.staleList.value).toBe(true);
	});
});

describe("End", () => {
	it("opens on the day it ends, or today, moves focus to the day, and Cancel goes back to the button that opened it", async () => {
		const { ctrl } = await ready({ recurring: "history" });
		ctrl.openEnd("recurring-005");
		expect(ctrl.ending.value).toEqual({ id: "recurring-005", on: "2026-12-03" });
		expect(ctrl.focusTarget.value.id).toBe("endday:recurring-005");
		ctrl.openEnd("recurring-004");
		expect(ctrl.ending.value).toEqual({ id: "recurring-004", on: "2026-10-31" });
		ctrl.setEndDay("2026-12-31");
		expect(ctrl.ending.value?.on).toBe("2026-12-31");
		ctrl.cancelEnd();
		expect(ctrl.ending.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("fix-end:recurring-004");
		ctrl.setEndDay("2026-12-31");
		ctrl.cancelEnd();
		expect(ctrl.ending.value).toBeUndefined();
	});

	it("reads the typed day as it is typed: not a real day, before the start, then good", async () => {
		const { ctrl } = await ready();
		expect(ctrl.endCheck()).toBeUndefined();
		ctrl.openEnd("recurring-005");
		ctrl.setEndDay("soon");
		expect(ctrl.endCheck()).toMatchObject({ ok: false, kind: "refused", message: "Pick a real day." });
		ctrl.setEndDay("2025-12-31");
		expect(ctrl.endCheck()).toMatchObject({ ok: false, kind: "refused" });
		ctrl.setEndDay("2026-12-31");
		expect(ctrl.endCheck()?.ok).toBe(true);
	});

	it("a refused day sends nothing and puts focus back on the day", async () => {
		const { ctrl } = await ready();
		ctrl.openEnd("recurring-005");
		ctrl.setEndDay("soon");
		await ctrl.confirmEnd();
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("endday:recurring-005");
		expect(snapshotOf(ctrl).items.find((i) => i.id === "recurring-005")?.schedule.end).toBeUndefined();
	});

	it("a good day ends the item, closes the box, reads the list again and says so; the same day again says nothing changed", async () => {
		const { ctrl } = await ready();
		ctrl.openEnd("recurring-005");
		ctrl.setEndDay("2026-12-31");
		await ctrl.confirmEnd();
		expect(ctrl.ending.value).toBeUndefined();
		expect(ctrl.endingNow.value).toBeUndefined();
		expect(ctrl.notice.value).toMatchObject({
			kind: "saved",
			title: W.ended("Crypt insurance", "Dec 31, 2026"),
		});
		expect(snapshotOf(ctrl).items.find((i) => i.id === "recurring-005")?.schedule.end).toBe("2026-12-31");
		expect(ctrl.focusTarget.value.id).toBe("status");
		ctrl.openEnd("recurring-005");
		await ctrl.confirmEnd();
		expect(ctrl.notice.value).toMatchObject({
			kind: "saved",
			title: W.endedSame("Crypt insurance", "Dec 31, 2026"),
		});
	});

	it("an item that changed first or went away is a notice, and a lost connection keeps the box open and reuses its request id", async () => {
		let drop = true;
		const sent: string[] = [];
		const { ctrl, source } = await ready({}, (s) => ({
			...s,
			endRecurring: (id, requestId, basis, on) => {
				sent.push(requestId);
				if (drop) {
					drop = false;
					return Promise.reject(new Error("offline"));
				}
				return s.endRecurring(id, requestId, basis, on);
			},
		}));
		ctrl.openEnd("recurring-005");
		ctrl.setEndDay("2026-12-31");
		await ctrl.confirmEnd();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", lines: [W.unreachable] });
		expect(ctrl.ending.value).toEqual({ id: "recurring-005", on: "2026-12-31" });
		expect(ctrl.endingNow.value).toBeUndefined();
		await ctrl.confirmEnd();
		expect(sent[1]).toBe(sent[0]);
		expect(ctrl.notice.value?.kind).toBe("saved");

		ctrl.openEnd("recurring-007");
		const stale = await source.endRecurring("recurring-007", "other-0001", "x", parseIsoDate("2026-12-31"));
		expect(stale.kind).toBe("stale");
		await ctrl.confirmEnd();
		expect(ids(ctrl)).toContain("recurring-007");
	});

	it("a second press while it is on its way does nothing", async () => {
		let release: () => void = () => {};
		const calls: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			endRecurring: async (id, requestId, basis, on) => {
				calls.push(requestId);
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return s.endRecurring(id, requestId, basis, on);
			},
		}));
		ctrl.openEnd("recurring-005");
		ctrl.setEndDay("2026-12-31");
		const first = ctrl.confirmEnd();
		expect(ctrl.endingNow.value).toBe("recurring-005");
		expect(ctrl.notice.value).toMatchObject({ kind: "working", title: W.endWorking });
		await ctrl.confirmEnd();
		ctrl.setEndDay("2027-01-31");
		ctrl.cancelEnd();
		expect(ctrl.ending.value).toEqual({ id: "recurring-005", on: "2026-12-31" });
		release();
		await first;
		expect(calls).toHaveLength(1);
	});
});

describe("End: No end", () => {
	/** Ends Crypt insurance on a day, so it has one to clear. */
	async function endedOnDec31(
		options: MockOptions = {},
		wrap: (source: DataSource) => DataSource = (s) => s,
	) {
		const made = await ready(options, wrap);
		made.ctrl.openEnd("recurring-005");
		made.ctrl.setEndDay("2026-12-31");
		await made.ctrl.confirmEnd();
		return made;
	}
	const endOf = (ctrl: Ctrl, id: string) => snapshotOf(ctrl).items.find((i) => i.id === id)?.schedule.end;

	it("is only offered for an item that has a last day, and only while the End box is open", async () => {
		const { ctrl } = await endedOnDec31();
		expect(ctrl.clearCheck()).toBeUndefined();
		ctrl.openEnd("recurring-007");
		expect(endOf(ctrl, "recurring-007")).toBeUndefined();
		expect(ctrl.clearCheck()).toBeUndefined();
		ctrl.openEnd("recurring-005");
		expect(ctrl.clearCheck()).toMatchObject({ ok: true, same: false });
		ctrl.cancelEnd();
		expect(ctrl.clearCheck()).toBeUndefined();
	});

	it("clears the last day, closes the box, reads the list again, says so and puts focus on the status", async () => {
		const { ctrl } = await endedOnDec31();
		ctrl.openEnd("recurring-005");
		await ctrl.clearEnd();
		expect(endOf(ctrl, "recurring-005")).toBeUndefined();
		expect(ctrl.ending.value).toBeUndefined();
		expect(ctrl.endingNow.value).toBeUndefined();
		expect(ctrl.notice.value).toEqual({ kind: "saved", title: W.cleared("Crypt insurance"), lines: [] });
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("is refused in words, sends nothing and leaves the box open, when a new rule took over from the row", async () => {
		const sent: string[] = [];
		const { ctrl } = await ready({ recurring: "history" }, (s) => ({
			...s,
			endRecurring: (id, requestId, basis, on) => {
				sent.push(requestId);
				return s.endRecurring(id, requestId, basis, on);
			},
		}));
		ctrl.openEnd("recurring-004");
		const check = ctrl.clearCheck();
		expect(check).toMatchObject({ ok: false, kind: "refused" });
		await ctrl.clearEnd();
		expect(sent).toEqual([]);
		expect(ctrl.ending.value).toEqual({ id: "recurring-004", on: "2026-10-31" });
		expect(ctrl.focusTarget.value.id).toBe("endday:recurring-004");
		expect(endOf(ctrl, "recurring-004")).toBe("2026-10-31");
	});

	it("a lost connection keeps the box open and the retry reuses the request id; stale and gone are notices", async () => {
		let drop = true;
		const sent: (string | null)[] = [];
		const { ctrl } = await endedOnDec31({}, (s) => ({
			...s,
			endRecurring: (id, requestId, basis, on) => {
				if (on === null) {
					sent.push(requestId);
					if (drop) {
						drop = false;
						return Promise.reject(new Error("offline"));
					}
				}
				return s.endRecurring(id, requestId, basis, on);
			},
		}));
		ctrl.openEnd("recurring-005");
		await ctrl.clearEnd();
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", lines: [W.unreachable] });
		expect(ctrl.ending.value).toEqual({ id: "recurring-005", on: "2026-12-31" });
		expect(ctrl.endingNow.value).toBeUndefined();
		await ctrl.clearEnd();
		expect(sent[1]).toBe(sent[0]);
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(endOf(ctrl, "recurring-005")).toBeUndefined();
	});

	it("an item that changed first, or went away, is a notice and keeps what is there", async () => {
		const stale = await endedOnDec31({}, (s) => ({
			...s,
			endRecurring: (id, requestId, basis, on) =>
				on === null
					? Promise.resolve({ kind: "stale", message: "Changed first." })
					: s.endRecurring(id, requestId, basis, on),
		}));
		stale.ctrl.openEnd("recurring-005");
		await stale.ctrl.clearEnd();
		expect(stale.ctrl.notice.value).toMatchObject({ kind: "stale", lines: ["Changed first."] });
		expect(endOf(stale.ctrl, "recurring-005")).toBe("2026-12-31");
		const gone = await endedOnDec31({}, (s) => ({
			...s,
			endRecurring: (id, requestId, basis, on) =>
				on === null
					? Promise.resolve({ kind: "gone", message: "Already gone." })
					: s.endRecurring(id, requestId, basis, on),
		}));
		gone.ctrl.openEnd("recurring-005");
		await gone.ctrl.clearEnd();
		expect(gone.ctrl.notice.value).toMatchObject({ kind: "gone", lines: ["Already gone."] });
		const refused = await endedOnDec31({}, (s) => ({
			...s,
			endRecurring: (id, requestId, basis, on) =>
				on === null
					? Promise.resolve({ kind: "refused", message: "Server words." })
					: s.endRecurring(id, requestId, basis, on),
		}));
		refused.ctrl.openEnd("recurring-005");
		await refused.ctrl.clearEnd();
		expect(refused.ctrl.notice.value).toMatchObject({
			kind: "refused",
			title: W.endRefusedTitle,
			lines: ["Server words."],
		});
	});

	it("says the item already has no last day when the server says the same", async () => {
		const { ctrl } = await endedOnDec31({}, (s) => ({
			...s,
			endRecurring: (id, requestId, basis, on) =>
				on === null
					? Promise.resolve({ kind: "ended", on, same: true })
					: s.endRecurring(id, requestId, basis, on),
		}));
		ctrl.openEnd("recurring-005");
		await ctrl.clearEnd();
		expect(ctrl.notice.value).toMatchObject({ kind: "saved", title: W.clearedSame("Crypt insurance") });
	});

	it("a second press while it is on its way does nothing", async () => {
		let release: () => void = () => {};
		const calls: string[] = [];
		const { ctrl } = await endedOnDec31({}, (s) => ({
			...s,
			endRecurring: async (id, requestId, basis, on) => {
				if (on === null) {
					calls.push(requestId);
					await new Promise<void>((resolve) => {
						release = resolve;
					});
				}
				return s.endRecurring(id, requestId, basis, on);
			},
		}));
		ctrl.openEnd("recurring-005");
		const first = ctrl.clearEnd();
		expect(ctrl.endingNow.value).toBe("recurring-005");
		expect(ctrl.notice.value).toMatchObject({ kind: "working", title: W.endWorking });
		await ctrl.clearEnd();
		release();
		await first;
		expect(calls).toHaveLength(1);
	});
});

describe("Remove", () => {
	it("asks first, puts focus on No, keep it, and Cancel goes back to Remove", async () => {
		const { ctrl } = await ready();
		ctrl.askRemove("recurring-006");
		expect(ctrl.confirmingRemove.value).toBe("recurring-006");
		expect(ctrl.focusTarget.value.id).toBe("keep:recurring-006");
		ctrl.cancelRemove("recurring-006");
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("remove:recurring-006");
	});

	it("Yes removes it (archived, out of the list), says so, and closes a form open on it", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openEdit("recurring-006");
		await ctrl.remove("recurring-006");
		expect(ids(ctrl)).not.toContain("recurring-006");
		expect(mock.archivedRecurring().map((r) => r.id)).toEqual(["recurring-006"]);
		expect(ctrl.notice.value).toMatchObject({
			kind: "removed",
			title: W.removed("Thing's manicure"),
			lines: [W.removedBody],
		});
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("status");
		await ctrl.remove("recurring-006");
		expect(ctrl.notice.value?.kind).toBe("removed");
	});

	it("an item that changed first or is already gone is a notice and keeps what is there", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			removeRecurring: () => Promise.resolve({ kind: "stale", message: "Changed first." }),
		}));
		await ctrl.remove("recurring-006");
		expect(ctrl.notice.value).toMatchObject({ kind: "stale", lines: ["Changed first."] });
		expect(ids(ctrl)).toContain("recurring-006");
		const gone = await ready({}, (s) => ({
			...s,
			removeRecurring: () => Promise.resolve({ kind: "gone", message: "Already gone." }),
		}));
		await gone.ctrl.remove("recurring-006");
		expect(gone.ctrl.notice.value).toMatchObject({ kind: "gone", lines: ["Already gone."] });
	});

	it("a lost connection says nothing changed, puts focus back on Remove, and the retry reuses the request id", async () => {
		let drop = true;
		const sent: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			removeRecurring: (id, requestId, basis) => {
				sent.push(requestId);
				if (drop) {
					drop = false;
					return Promise.reject(new Error("offline"));
				}
				return s.removeRecurring(id, requestId, basis);
			},
		}));
		await ctrl.remove("recurring-006");
		expect(ctrl.notice.value).toMatchObject({ kind: "problem", lines: [W.unreachable] });
		expect(ctrl.focusTarget.value.id).toBe("remove:recurring-006");
		expect(ctrl.removing.value).toBeUndefined();
		expect(ids(ctrl)).toContain("recurring-006");
		await ctrl.remove("recurring-006");
		expect(sent[1]).toBe(sent[0]);
		expect(ids(ctrl)).not.toContain("recurring-006");
	});

	it("an answer from the server that is an error ends the press, so the next one is a new request", async () => {
		let fail = true;
		const sent: string[] = [];
		const { ctrl } = await ready({}, (s) => ({
			...s,
			removeRecurring: (id, requestId, basis) => {
				sent.push(requestId);
				if (fail) {
					fail = false;
					return Promise.reject(new DataSourceError("Server said no.", { status: 500 }));
				}
				return s.removeRecurring(id, requestId, basis);
			},
		}));
		await ctrl.remove("recurring-006");
		await ctrl.remove("recurring-006");
		expect(sent[1]).not.toBe(sent[0]);
	});

	it("Remove asks nothing of another row while one is on its way", async () => {
		let release: () => void = () => {};
		const { ctrl } = await ready({}, (s) => ({
			...s,
			removeRecurring: async (id, requestId, basis) => {
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return s.removeRecurring(id, requestId, basis);
			},
		}));
		const first = ctrl.remove("recurring-006");
		expect(ctrl.removing.value).toBe("recurring-006");
		expect(ctrl.notice.value).toMatchObject({ kind: "working", title: W.removing });
		await ctrl.remove("recurring-007");
		ctrl.askRemove("recurring-007");
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		release();
		await first;
		expect(ids(ctrl)).toContain("recurring-007");
	});
});

describe("Show, the groups and the buttons that vanish", () => {
	it("Show starts at All; Needs fixing narrows the rows and never the whole-table counts", async () => {
		const { ctrl } = await ready({ recurring: "problems" });
		expect(ctrl.show.value).toBe("all");
		expect(ctrl.list()?.rowCount).toBe(10);
		ctrl.setShow("fixing");
		expect(ctrl.list()?.rowCount).toBe(3);
		// Against the open items, the base of "9 items.": the ended Old gym is drawn (it has a problem) but isn't counted.
		expect(ctrl.list()?.countText).toBe("Showing 2 of 9.");
		expect(ctrl.page()?.problemText).toBe("3 need fixing.");
	});

	it("Ended turns Show ended items on, and unticking that box puts Show back to All", async () => {
		const { ctrl } = await ready({ recurring: "history" });
		expect(ctrl.list()?.rowCount).toBe(7);
		ctrl.setShow("ended");
		expect(ctrl.showEnded.value).toBe(true);
		expect(ctrl.list()?.groups.map((g) => g.group.id)).toEqual(["ended"]);
		expect(ctrl.list()?.rowCount).toBe(1);
		ctrl.setShowEnded(false);
		expect(ctrl.show.value).toBe("all");
		expect(ctrl.list()?.rowCount).toBe(7);
		// Ticking the box alone leaves Show alone.
		ctrl.setShowEnded(true);
		expect(ctrl.show.value).toBe("all");
		expect(ctrl.list()?.rowCount).toBe(8);
	});

	it("keeps the groups, the summary and the list in step with the table, and none before it has loaded", async () => {
		const ctrl = createRecurringController(createMockDataSource({ as: "admin" }));
		expect(ctrl.list()).toBeUndefined();
		expect(ctrl.summary()).toBeUndefined();
		await ctrl.start();
		const first = ctrl.summary();
		expect(ctrl.summary()).toBe(first);
		expect(first?.groups.map((g) => g.heading)).toEqual(["Money out", "Money in", "Transfers"]);
		await ctrl.refresh();
		expect(ctrl.summary()).not.toBe(first);
	});

	it("'Show the ones that need fixing' focuses Show; 'Clear the search' focuses Find and shows every row; 'Show all' focuses Show", async () => {
		const { ctrl } = await ready({ recurring: "problems" });
		ctrl.showProblems();
		expect(ctrl.show.value).toBe("fixing");
		expect(ctrl.focusTarget.value.id).toBe("show");
		ctrl.setFilter("zzzz");
		expect(ctrl.list()?.kind).toBe("no-match");
		ctrl.clearSearch();
		expect(ctrl.filter.value).toBe("");
		expect(ctrl.show.value).toBe("all");
		expect(ctrl.focusTarget.value.id).toBe("find");
		ctrl.setShow("fixing");
		ctrl.setFilter("crypt");
		expect(ctrl.list()?.kind).toBe("none-fixing");
		ctrl.showAll();
		expect(ctrl.show.value).toBe("all");
		expect(ctrl.filter.value).toBe("crypt");
		expect(ctrl.focusTarget.value.id).toBe("show");
	});

	it("a link in the error summary focuses its field, and one mistake focuses that field without a summary", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		ctrl.goToField("amount");
		expect(ctrl.focusTarget.value.id).toBe("field:amount");
		ctrl.setField("name", "Cobweb dusting");
		ctrl.setField("amount", "45.00");
		ctrl.setField("day", "12");
		ctrl.setField("amount", "");
		await ctrl.save();
		expect(Object.keys(ctrl.errors.value)).toEqual(["amount"]);
		expect(ctrl.focusTarget.value.id).toBe("field:amount");
	});
});

describe("Show after a new item and an empty table", () => {
	it("a new item saved under Needs fixing puts Show back to All, so it can be seen, and focus goes to the status", async () => {
		const { ctrl } = await ready({ recurring: "problems" });
		ctrl.setShow("fixing");
		ctrl.openAdd();
		ctrl.setField("name", "Cobweb dusting");
		ctrl.setField("amount", "45.00");
		ctrl.setField("day", "12");
		await ctrl.save();
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.show.value).toBe("all");
		expect(ctrl.page()?.rows.map((r) => r.name)).toContain("Cobweb dusting");
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("a change to an item already listed leaves Show where it was", async () => {
		const { ctrl } = await ready({ recurring: "problems" });
		ctrl.setShow("fixing");
		ctrl.openEdit("recurring-005");
		ctrl.setField("name", "Crypt cover");
		await ctrl.save();
		expect(ctrl.show.value).toBe("fixing");
	});

	it("Show goes back to All when the last item is removed, so the next one added is not hidden", async () => {
		const { ctrl } = await ready({ recurring: "problems" });
		for (const id of ids(ctrl)) await ctrl.remove(id);
		expect(snapshotOf(ctrl).items).toHaveLength(0);
		ctrl.setShow("fixing");
		await ctrl.refresh();
		expect(ctrl.show.value).toBe("all");
	});
});

describe("the error summary counts only the fields the form draws", () => {
	const refusing = (errors: FormErrors, first: RecurringFormField) =>
		ready({}, (s) => ({ ...s, saveRecurring: () => Promise.resolve({ kind: "refused", errors, first }) }));
	const fill = (ctrl: Ctrl): void => {
		ctrl.openAdd();
		ctrl.setField("name", "Cobweb dusting");
		ctrl.setField("amount", "45.00");
		ctrl.setField("day", "12");
	};

	it("a mistake on the weekday while it repeats by month is not drawn: one drawn mistake focuses its field, not a missing summary", async () => {
		const { ctrl } = await refusing({ amount: "Server words.", weekday: "Pick a day." }, "amount");
		fill(ctrl);
		await ctrl.save();
		expect(ctrl.form.value.unit).toBe("month");
		expect(ctrl.focusTarget.value.id).toBe("field:amount");
	});

	it("two drawn mistakes still focus the summary", async () => {
		const { ctrl } = await refusing({ amount: "Server words.", name: "More words." }, "name");
		fill(ctrl);
		await ctrl.save();
		expect(ctrl.focusTarget.value.id).toBe("summary");
	});

	it("only mistakes on fields that aren't drawn: focus goes to the form", async () => {
		const { ctrl } = await refusing({ weekday: "Pick a day." }, "weekday");
		fill(ctrl);
		await ctrl.save();
		expect(ctrl.focusTarget.value.id).toBe("form");
	});

	it("the weekday is drawn (and counts) while it repeats by week", async () => {
		const { ctrl } = await refusing({ amount: "Server words.", weekday: "Pick a day." }, "amount");
		fill(ctrl);
		ctrl.setField("unit", "week");
		ctrl.setField("weekday", "5");
		await ctrl.save();
		expect(ctrl.focusTarget.value.id).toBe("summary");
	});

	it("drawnFields: weekday or day by the unit, start or effective by whether the item has begun", () => {
		expect(drawnFields("week", false)).toEqual([
			"name",
			"amount",
			"kind",
			"paycheck",
			"unit",
			"every",
			"weekday",
			"shift",
			"start",
			"end",
		]);
		expect(drawnFields("month", true)).toEqual([
			"name",
			"amount",
			"kind",
			"paycheck",
			"unit",
			"every",
			"day",
			"shift",
			"effective",
			"end",
		]);
	});
});

describe("the two views (Upcoming and All items)", () => {
	it("opens on Upcoming, and the View choice switches without moving focus", async () => {
		const { ctrl } = await ready();
		expect(ctrl.view.value).toBe("upcoming");
		const seq = ctrl.focusTarget.value.seq;
		ctrl.setView("all");
		expect(ctrl.view.value).toBe("all");
		ctrl.setView("upcoming");
		expect(ctrl.view.value).toBe("upcoming");
		expect(ctrl.focusTarget.value.seq).toBe(seq);
	});

	it("has nothing until the table has loaded, then core's list of what falls in the next 30 days from the table's own today", async () => {
		const ctrl = createRecurringController(createMockDataSource({ as: "admin" }));
		expect(ctrl.upcoming()).toBeUndefined();
		await ctrl.start();
		const upcoming = ctrl.upcoming();
		expect(upcoming?.countText).toBe("15 coming up in the next 30 days.");
		expect(upcoming?.groups.map((g) => g.heading)).toEqual([
			"Within a week",
			"In 1 to 2 weeks",
			"In 2 to 4 weeks",
		]);
		expect(ctrl.upcoming()).toBe(upcoming);
	});

	it("reads again after a write: a new item falling soon appears, and the empty table says nothing is due", async () => {
		const { ctrl } = await ready();
		const before = ctrl.upcoming();
		ctrl.openAdd();
		ctrl.setField("name", "Cobweb dusting");
		ctrl.setField("amount", "45.00");
		ctrl.setField("day", "12");
		await ctrl.save();
		expect(ctrl.upcoming()).not.toBe(before);
		expect(ctrl.upcoming()?.groups.flatMap((g) => g.lines.map((l) => l.name))).toContain("Cobweb dusting");
		const empty = await ready({ recurring: "empty" });
		expect(empty.ctrl.upcoming()?.none).toBe(true);
	});

	it("'Show the ones that need fixing' opens All items, so the rows it narrows to are on screen", async () => {
		const { ctrl } = await ready({ recurring: "problems" });
		expect(ctrl.view.value).toBe("upcoming");
		ctrl.showProblems();
		expect(ctrl.view.value).toBe("all");
		expect(ctrl.show.value).toBe("fixing");
		expect(ctrl.focusTarget.value.id).toBe("show");
	});

	it("a form open keeps the view, and Cancel goes back to the Edit button it came from", async () => {
		const { ctrl } = await ready();
		const id = ids(ctrl).at(0) ?? "";
		ctrl.openEdit(id);
		expect(ctrl.view.value).toBe("upcoming");
		ctrl.cancel();
		expect(ctrl.focusTarget.value.id).toBe(`edit:${id}`);
	});

	it("End and Remove sit in the form: Cancel drops a question left open, and an End that went through closes the form", async () => {
		const { ctrl } = await ready();
		const id = ids(ctrl).at(0) ?? "";
		ctrl.openEdit(id);
		ctrl.askRemove(id);
		expect(ctrl.confirmingRemove.value).toBe(id);
		ctrl.cancel();
		expect(ctrl.confirmingRemove.value).toBeUndefined();
		expect(ctrl.editing.value).toBeUndefined();
		ctrl.openEdit(id);
		ctrl.openEnd(id);
		ctrl.cancel();
		expect(ctrl.ending.value).toBeUndefined();
		// An End that is answered changes the row the form was opened on, so the form closes with it.
		ctrl.openEdit(id);
		ctrl.openEnd(id);
		await ctrl.confirmEnd();
		expect(ctrl.notice.value?.kind).toBe("saved");
		expect(ctrl.editing.value).toBeUndefined();
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("an End on another item (the same-name problem's button) leaves the open form alone", async () => {
		const { ctrl } = await ready();
		const [first, second] = ids(ctrl);
		ctrl.openEdit(first ?? "");
		ctrl.openEnd(second ?? "");
		await ctrl.confirmEnd();
		expect(ctrl.editing.value).toMatchObject({ kind: "edit", id: first });
	});

	it("an End the server refuses leaves the form open on the item, with the End box as it was", async () => {
		const { ctrl } = await ready({}, (s) => ({
			...s,
			endRecurring: () => Promise.resolve({ kind: "refused", message: "Server words." }),
		}));
		const id = ids(ctrl).at(0) ?? "";
		ctrl.openEdit(id);
		ctrl.openEnd(id);
		await ctrl.confirmEnd();
		expect(ctrl.notice.value?.kind).toBe("refused");
		expect(ctrl.editing.value).toMatchObject({ kind: "edit", id });
	});

	it("Cancel ending goes back to the button that opened the End box: the form's End, or the same-name problem's", async () => {
		const { ctrl } = await ready();
		const id = ids(ctrl).at(0) ?? "";
		ctrl.openEnd(id);
		ctrl.cancelEnd();
		expect(ctrl.focusTarget.value.id).toBe(`fix-end:${id}`);
		ctrl.openEdit(id);
		ctrl.openEnd(id);
		ctrl.cancelEnd();
		expect(ctrl.focusTarget.value.id).toBe(`end:${id}`);
	});

	it("changing the view drops an End box a row's problem opened (it is drawn only in All items) but keeps the open form's", async () => {
		const { ctrl } = await ready();
		const [first, second] = ids(ctrl);
		ctrl.openEnd(first ?? "");
		ctrl.setView("upcoming");
		expect(ctrl.ending.value).toBeUndefined();
		ctrl.openEdit(second ?? "");
		ctrl.openEnd(second ?? "");
		ctrl.setView("all");
		expect(ctrl.ending.value?.id).toBe(second);
		ctrl.askRemove(second ?? "");
		ctrl.setView("upcoming");
		expect(ctrl.confirmingRemove.value).toBe(second);
	});

	it("the edited item follows the form from one item to another, and an ended item is read too", async () => {
		const { ctrl } = await ready({ recurring: "history" });
		const [first, second] = ids(ctrl);
		ctrl.openEdit(first ?? "");
		expect(ctrl.editedRow()?.id).toBe(first);
		ctrl.openEdit(second ?? "");
		expect(ctrl.editedRow()?.id).toBe(second);
		// The ended row is not in the list until Show ended items is ticked, but its form still reads it.
		const open = new Set((ctrl.page()?.rows ?? []).map((r) => r.id));
		ctrl.setShowEnded(true);
		const endedId = (ctrl.page()?.rows ?? []).find((r) => !open.has(r.id))?.id ?? "";
		ctrl.setShowEnded(false);
		expect(endedId).not.toBe("");
		ctrl.openEdit(endedId);
		expect(ctrl.editedRow()?.id).toBe(endedId);
	});

	it("the edited item is read in core's words whatever Find hides, and is none while no item is being changed", async () => {
		const { ctrl } = await ready();
		expect(ctrl.editedRow()).toBeUndefined();
		const id = ids(ctrl).at(0) ?? "";
		ctrl.openEdit(id);
		const row = ctrl.editedRow();
		expect(row?.id).toBe(id);
		expect(ctrl.editedRow()).toBe(row);
		ctrl.setFilter("zzzz");
		expect(ctrl.page()?.rows).toHaveLength(0);
		expect(ctrl.editedRow()?.name).toBe(row?.name);
		ctrl.cancel();
		ctrl.openAdd();
		expect(ctrl.editedRow()).toBeUndefined();
	});
});

describe("Undo after a change (the change notice)", () => {
	beforeEach(clearToasts);
	const last = () => changeToasts.value.toasts.at(-1);
	const itemOf = async (source: DataSource, id: string) =>
		(await source.recurringSnapshot()).items.find((i) => i.id === id);

	it("a change in place: Saved with Undo, and Undo puts the old name back", async () => {
		const { ctrl, source } = await ready();
		const before = await itemOf(source, "recurring-005");
		ctrl.openEdit("recurring-005");
		ctrl.setField("name", "Crypt cover");
		await ctrl.save();
		expect(last()).toMatchObject({ phase: "offered" });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toContain("Undone.");
		expect((await itemOf(source, "recurring-005"))?.name).toBe(before?.name);
	});

	it("a new item: Undo removes it again", async () => {
		const { ctrl, source } = await ready();
		ctrl.openAdd();
		ctrl.setField("name", "Cobweb dusting");
		ctrl.setField("amount", "45.00");
		ctrl.setField("day", "12");
		await ctrl.save();
		expect(last()).toMatchObject({ phase: "offered", text: "Saved Cobweb dusting." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneCreate("Cobweb dusting")}`);
		expect((await source.recurringSnapshot()).items.some((i) => i.name === "Cobweb dusting")).toBe(false);
	});

	it("a new amount on a running item starts a new rule: it can't be undone, and says why", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("recurring-004");
		ctrl.setField("amount", "250.00");
		ctrl.setField("effective", "2026-12-10");
		await ctrl.save();
		expect(last()?.phase).toBe("final");
		expect(last()?.text).toContain(W.cantUndoChanged);
	});

	it("a save that changed nothing offers no Undo", async () => {
		const { ctrl } = await ready();
		ctrl.openEdit("recurring-005");
		await ctrl.save();
		expect(changeToasts.value.toasts).toEqual([]);
	});

	it("End says Saved, and Undo puts the old last day back", async () => {
		const { ctrl, source } = await ready({ recurring: "history" });
		const before = await itemOf(source, "recurring-005");
		ctrl.openEnd("recurring-005");
		ctrl.setEndDay("2026-12-31");
		await ctrl.confirmEnd();
		expect(last()).toMatchObject({ phase: "offered" });
		expect((await itemOf(source, "recurring-005"))?.schedule.end).toBe("2026-12-31");
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${W.undoneEnd(before?.name ?? "")}`);
		expect((await itemOf(source, "recurring-005"))?.schedule.end).toBe(before?.schedule.end);
	});

	it("Remove says Deleted and that it can't be undone, with the reason", async () => {
		const { ctrl } = await ready();
		await ctrl.remove("recurring-006");
		expect(last()).toMatchObject({ kind: "deleted", phase: "final" });
		expect(last()?.text).toContain(W.cantUndoRemove);
	});
});
