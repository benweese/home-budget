import { describe, expect, it } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { DataSourceError, type DataSource, type EditTransactionRequest } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import {
	createLedgerController,
	MOVE_FORM_OPEN,
	UNMOVABLE,
	type LedgerController,
} from "../src/pages/ledger/ledger-controller.ts";

// Moving a transaction to another day (drag or key): what is written, what the page says, and what is ignored.

const ids = (): (() => string) => {
	let n = 0;
	return () => `req-${String((n += 1))}`;
};

async function ready(wrap: (source: DataSource) => DataSource = (s) => s) {
	const mock = createMockDataSource({ now: demoNow, as: "admin" });
	const ctrl = createLedgerController(wrap(mock), ids());
	await ctrl.start();
	return { ctrl, mock };
}

const readyState = (ctrl: LedgerController) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error("not ready");
	return state;
};
/** The key of the column holding an entry, or none. */
const columnOf = (ctrl: LedgerController, entryId: string): string | undefined =>
	readyState(ctrl).view.columns.find((c) => c.entries.some((e) => e.id === entryId))?.key;
const key = (date: string) => parseIsoDate(date);

const GLOOM = "led-056"; // Gloom Coffee, Charged, Thu Dec 3
const ROOST = "led-054"; // The Raven's Roost, Pending, Wed Dec 2

describe("moving a transaction to another day", () => {
	it("writes the new day, says where it went and offers Undo", async () => {
		const { ctrl } = await ready();
		await ctrl.moveEntry(GLOOM, key("2026-12-04"));
		expect(columnOf(ctrl, GLOOM)).toBe("2026-12-04");
		expect(ctrl.eNotice.value).toMatchObject({
			kind: "saved",
			text: "Moved Gloom Coffee to Fri Dec 4.",
			undoName: "Undo moving Gloom Coffee",
		});
		expect(ctrl.eFocus.value).toMatchObject({ target: "entry", entryId: GLOOM });
		expect(ctrl.moving.value).toBe(false);
	});

	it("puts it back with Undo", async () => {
		const { ctrl } = await ready();
		await ctrl.moveEntry(GLOOM, key("2026-12-04"));
		const notice = ctrl.eNotice.value;
		if (notice?.kind !== "saved") throw new Error("expected saved");
		await ctrl.undoEdit(notice.undoId);
		expect(columnOf(ctrl, GLOOM)).toBe("2026-12-03");
		expect(ctrl.eNotice.value?.kind).toBe("undone");
	});

	it("does nothing, and says nothing, when it is dropped on its own day", async () => {
		const { ctrl } = await ready();
		await ctrl.moveEntry(GLOOM, key("2026-12-03"));
		expect(ctrl.eNotice.value).toBeUndefined();
		expect(columnOf(ctrl, GLOOM)).toBe("2026-12-03");
	});

	it("does nothing for a day that isn't on show", async () => {
		const { ctrl } = await ready();
		await ctrl.moveEntry(GLOOM, key("2026-12-20"));
		expect(ctrl.eNotice.value).toBeUndefined();
		await ctrl.moveEntry("nope", key("2026-12-04"));
		expect(ctrl.eNotice.value).toBeUndefined();
	});

	it("refuses a day that is posted and locked, in core's words, and moves nothing", async () => {
		const { ctrl } = await ready();
		await ctrl.moveEntry(GLOOM, key("2026-12-01"));
		expect(ctrl.eNotice.value).toEqual({
			kind: "problem",
			quiet: true,
			text: "Not moved. Tue Dec 1 is posted and locked, so nothing can be moved onto it. Pick another day.",
		});
		expect(columnOf(ctrl, GLOOM)).toBe("2026-12-03");
	});

	it("refuses a locked entry and someone else's Private one", async () => {
		const { ctrl } = await ready();
		await ctrl.moveEntry("led-053", key("2026-12-04"));
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem" });
		expect(columnOf(ctrl, "led-053")).toBe("2026-12-02");
		await ctrl.moveEntry("led-147", key("2026-12-03"));
		expect(ctrl.eNotice.value).toEqual({
			kind: "problem",
			quiet: true,
			text: "Not moved. That one is Private. Only Morticia can change it.",
		});
		expect(columnOf(ctrl, "led-147")).toBe("2026-12-04");
	});

	it("keeps a Pending entry Pending", async () => {
		const { ctrl } = await ready();
		await ctrl.moveEntry(ROOST, key("2026-12-03"));
		const moved = readyState(ctrl)
			.view.columns.flatMap((c) => c.entries)
			.find((e) => e.id === ROOST);
		expect(moved?.status).toBe("pending");
		expect(columnOf(ctrl, ROOST)).toBe("2026-12-03");
	});

	it("won't move while an edit form is open, and says to close it", async () => {
		const { ctrl } = await ready();
		const entry = readyState(ctrl)
			.view.columns.flatMap((c) => c.entries)
			.find((e) => e.id === "led-055");
		if (entry === undefined) throw new Error("no entry");
		ctrl.openEntry(entry);
		await ctrl.moveEntry(GLOOM, key("2026-12-04"));
		expect(ctrl.eNotice.value).toEqual({ kind: "problem", text: MOVE_FORM_OPEN, quiet: true });
		expect(columnOf(ctrl, GLOOM)).toBe("2026-12-03");
	});

	it("ignores a second move while one is out", async () => {
		let calls = 0;
		const { ctrl } = await ready((source) => ({
			...source,
			now: () => source.now(),
			editTransaction: async (request) => {
				calls += 1;
				await new Promise((r) => setTimeout(r, 5));
				return source.editTransaction(request);
			},
		}));
		const first = ctrl.moveEntry(GLOOM, key("2026-12-04"));
		expect(ctrl.moving.value).toBe(true);
		await ctrl.moveEntry("led-055", key("2026-12-04"));
		await first;
		expect(calls).toBe(1);
	});
});

describe("while a move is out, and what the page says", () => {
	it("opens no form until it has answered", async () => {
		const { ctrl } = await ready((source) => ({
			...source,
			now: () => source.now(),
			editTransaction: async (request) => {
				await new Promise((r) => setTimeout(r, 5));
				return source.editTransaction(request);
			},
		}));
		const entry = readyState(ctrl)
			.view.columns.flatMap((c) => c.entries)
			.find((e) => e.id === "led-055");
		if (entry === undefined) throw new Error("no entry");
		const moving = ctrl.moveEntry(GLOOM, key("2026-12-04"));
		ctrl.openEntry(entry);
		ctrl.openAdd();
		expect(ctrl.editId.value).toBeUndefined();
		expect(ctrl.addOpen.value).toBe(false);
		await moving;
		ctrl.openEntry(entry);
		expect(ctrl.editId.value).toBe("led-055");
	});

	it("says a move in the live region too, and a refusal quietly, without taking focus", async () => {
		const { ctrl } = await ready();
		await ctrl.moveEntry(GLOOM, key("2026-12-04"));
		expect(ctrl.announcement.value).toBe("Moved Gloom Coffee to Fri Dec 4.");
		await ctrl.moveEntry(GLOOM, key("2026-12-01"));
		expect(ctrl.announcement.value).toContain("Not moved.");
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem", quiet: true });
	});
});

describe("a move that doesn't reach the server", () => {
	it("says nothing was moved, and a retry of the same move reuses its request id", async () => {
		const sent: EditTransactionRequest[] = [];
		let fail = true;
		const { ctrl } = await ready((source) => ({
			...source,
			now: () => source.now(),
			editTransaction: (request) => {
				sent.push(request);
				if (fail) return Promise.reject(new Error("offline"));
				return source.editTransaction(request);
			},
		}));
		await ctrl.moveEntry(GLOOM, key("2026-12-04"));
		expect(ctrl.eNotice.value).toEqual({ kind: "problem", text: UNMOVABLE, quiet: true });
		expect(columnOf(ctrl, GLOOM)).toBe("2026-12-03");
		expect(ctrl.moving.value).toBe(false);
		fail = false;
		await ctrl.moveEntry(GLOOM, key("2026-12-04"));
		expect(sent).toHaveLength(2);
		expect(sent[1]?.requestId).toBe(sent[0]?.requestId);
		expect(columnOf(ctrl, GLOOM)).toBe("2026-12-04");
		// A later move of the same entry to the same day is a new press.
		await ctrl.moveEntry(GLOOM, key("2026-12-03"));
		await ctrl.moveEntry(GLOOM, key("2026-12-04"));
		expect(sent[3]?.requestId).not.toBe(sent[0]?.requestId);
	});

	it("uses the server's own words when it refuses", async () => {
		const { ctrl } = await ready((source) => ({
			...source,
			now: () => source.now(),
			editTransaction: () => Promise.reject(new DataSourceError("Not today.", { status: 409 })),
		}));
		await ctrl.moveEntry(GLOOM, key("2026-12-04"));
		expect(ctrl.eNotice.value).toEqual({ kind: "problem", text: "Not today.", quiet: true });
	});

	it("says the page may be out of date when it can't read again afterwards", async () => {
		let reads = 0;
		const { ctrl } = await ready((source) => ({
			...source,
			now: () => source.now(),
			ledgerSnapshot: () => {
				reads += 1;
				return reads > 1 ? Promise.reject(new Error("offline")) : source.ledgerSnapshot();
			},
		}));
		await ctrl.moveEntry(GLOOM, key("2026-12-04"));
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
		expect(ctrl.eNotice.value?.text).toContain("may be out of date");
	});
});

describe("moving with Shift and an arrow", () => {
	it("moves one day on, and one day back", async () => {
		const { ctrl } = await ready();
		ctrl.moveStep(GLOOM, 1);
		await expect.poll(() => columnOf(ctrl, GLOOM)).toBe("2026-12-04");
		ctrl.moveStep(GLOOM, -1);
		await expect.poll(() => columnOf(ctrl, GLOOM)).toBe("2026-12-03");
		ctrl.moveStep(GLOOM, -1);
		await expect.poll(() => columnOf(ctrl, GLOOM)).toBe("2026-12-02");
	});

	it("says it is the first or last day on show instead of going past it", async () => {
		const { ctrl } = await ready();
		ctrl.go(key("2026-12-04"));
		// The window is now Dec 2, 3, 4, 7, 8: Wed Dec 2's Pending entry is on the first day.
		ctrl.moveStep(ROOST, -1);
		expect(ctrl.eNotice.value?.text).toContain("Not moved. That is the first day on show.");
		expect(columnOf(ctrl, ROOST)).toBe("2026-12-02");
		ctrl.go(key("2026-12-02"));
		const last = readyState(ctrl).view.columns.at(-1);
		const entry = last?.entries.find((e) => !e.virtual && !e.withheld);
		if (entry === undefined) throw new Error("no entry on the last day");
		ctrl.moveStep(entry.id, 1);
		expect(ctrl.eNotice.value?.text).toContain("That is the last day on show.");
	});

	it("does nothing for an entry that isn't on show", async () => {
		const { ctrl } = await ready();
		ctrl.moveStep("nope", 1);
		expect(ctrl.eNotice.value).toBeUndefined();
	});
});
