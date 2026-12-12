import { describe, expect, it } from "vitest";
import { LEDGER_PLACE_WORDS, parseIsoDate } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import {
	DataSourceError,
	type DataSource,
	type EditTransactionRequest,
	type ReorderDayRequest,
} from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import {
	createLedgerController,
	MOVE_FORM_OPEN,
	PLACE_BUSY,
	type LedgerController,
} from "../src/pages/ledger/ledger-controller.ts";

// Putting a line on a day AND at a place in it (MR-155, MR-121): by a drop on a line or a day, or the "Move to a day" form.
// The two writes are the Ledger's own (the edit that changes the day, the day's reorder); these tests drive the controller.

const ids = (): (() => string) => {
	let n = 0;
	return () => `req-${String((n += 1))}`;
};

const LANDED_ONLY = "Moved Gloom Coffee to Sat Dec 5. It could not be put in that place.";
const GLOOM = "led-056"; // Gloom Coffee, Charged, Thu Dec 3 (with Lurch Hardware, led-055)
const LURCH = "led-055";
// Fri Dec 4: Graveside Grocer (led-057), Pugsley's school trip (led-146), a Private line (led-147), two planned occurrences with no row
const TRIP = "led-146";
const LOCKED = "led-053"; // Nevermore Pharmacy, Posted and locked, Wed Dec 2
const THU = parseIsoDate("2026-12-03");
const FRI = parseIsoDate("2026-12-04");
const SAT = parseIsoDate("2026-12-05"); // Gloom Coffee (led-058), planned, and a planned occurrence with no row
const SAT_COFFEE = "led-058";

/** A source that records the edits and reorders it is asked for, and lets a test fail either. */
function spy(mock: DataSource) {
	const edits: EditTransactionRequest[] = [];
	const reorders: ReorderDayRequest[] = [];
	const fate: { failReorder: boolean; refuseEdit: string | undefined } = {
		failReorder: false,
		refuseEdit: undefined,
	};
	const source: DataSource = {
		...mock,
		editTransaction: async (request) => {
			edits.push(request);
			if (fate.refuseEdit !== undefined) return { ok: false, kind: "refused", message: fate.refuseEdit };
			return mock.editTransaction(request);
		},
		reorderLedgerDay: async (request) => {
			reorders.push(request);
			if (fate.failReorder) throw new DataSourceError("");
			return mock.reorderLedgerDay(request);
		},
	};
	return { source, edits, reorders, fate };
}

async function ready() {
	const s = spy(createMockDataSource({ now: demoNow, as: "admin" }));
	const ctrl = createLedgerController(s.source, ids());
	await ctrl.start();
	return { ctrl, ...s };
}

const readyState = (ctrl: LedgerController) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error("not ready");
	return state;
};
const column = (ctrl: LedgerController, key: string) => {
	const found = readyState(ctrl).view.columns.find((c) => c.key === key);
	if (found === undefined) throw new Error(`no column ${key}`);
	return found;
};
/** The lines of a day with a row, in the order drawn. */
const drawn = (ctrl: LedgerController, key: string) =>
	column(ctrl, key)
		.entries.filter((e) => !e.virtual)
		.map((e) => e.id);
const dayOfEntry = (ctrl: LedgerController, id: string) =>
	readyState(ctrl).view.columns.find((c) => c.entries.some((e) => e.id === id))?.key;
const settle = async () => {
	for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("a place in the line's own day", () => {
	it("shows the new order at once, says the day and the place, and saves a reorder (no edit)", async () => {
		const { ctrl, edits, reorders } = await ready();
		await expect(ctrl.placeEntry(GLOOM, THU, 1)).resolves.toBe(true);
		expect(drawn(ctrl, THU)).toEqual([GLOOM, LURCH]);
		expect(ctrl.announcement.value).toBe("Moved Gloom Coffee to Thu Dec 3, position 1 of 2.");
		expect(ctrl.reorderFocus.value).toMatchObject({ entryId: GLOOM, target: "entry" });
		await settle();
		expect(edits).toHaveLength(0);
		expect(reorders).toHaveLength(1);
		expect(reorders[0]).toMatchObject({ day: THU, order: [GLOOM, LURCH] });
	});
});

describe("a place on another day", () => {
	it("writes the day, then the place, and says both", async () => {
		const { ctrl, edits, reorders } = await ready();
		// On Saturday the line lands before or after the other Gloom Coffee: asked for the end, it is the last of the lines with a row.
		await expect(ctrl.placeEntry(GLOOM, SAT, 2)).resolves.toBe(true);
		await settle();
		expect(edits).toHaveLength(1);
		expect(edits[0]).toMatchObject({ entryId: GLOOM, date: SAT });
		expect(dayOfEntry(ctrl, GLOOM)).toBe(SAT);
		expect(drawn(ctrl, SAT)).toEqual([SAT_COFFEE, GLOOM]);
		expect(reorders).toHaveLength(1);
		expect(reorders[0]).toMatchObject({ day: SAT });
		expect(ctrl.eNotice.value).toMatchObject({
			kind: "saved",
			text: "Moved Gloom Coffee to Sat Dec 5, position 2 of 3.",
			undoName: "Undo moving Gloom Coffee",
		});
		expect(ctrl.announcement.value).toBe("Moved Gloom Coffee to Sat Dec 5, position 2 of 3.");
		expect(ctrl.eFocus.value).toMatchObject({ target: "entry", entryId: GLOOM });
	});

	it("takes the top of the day when asked for the first place", async () => {
		const { ctrl } = await ready();
		await ctrl.placeEntry(GLOOM, SAT, 1);
		await settle();
		expect(drawn(ctrl, SAT)).toEqual([GLOOM, SAT_COFFEE]);
		expect(ctrl.eNotice.value).toMatchObject({
			kind: "saved",
			text: "Moved Gloom Coffee to Sat Dec 5, position 1 of 3.",
		});
	});

	it("keeps another person's Private line where it is, and says where the line really landed", async () => {
		const { ctrl } = await ready();
		// Friday: the Private line holds the last place of the lines with a row, so the line lands before it.
		await ctrl.placeEntry(GLOOM, FRI, 6);
		await settle();
		const friday = drawn(ctrl, FRI);
		expect(friday.at(-1)).toBe("led-147");
		expect(friday).toContain(GLOOM);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved" });
	});

	it("is put back to the old day by Undo", async () => {
		const { ctrl } = await ready();
		await ctrl.placeEntry(GLOOM, SAT, 2);
		await settle();
		const notice = ctrl.eNotice.value;
		if (notice?.kind !== "saved") throw new Error("expected saved");
		await ctrl.undoEdit(notice.undoId);
		expect(dayOfEntry(ctrl, GLOOM)).toBe(THU);
		expect(ctrl.eNotice.value?.kind).toBe("undone");
	});

	it("keeps the move and says where the line is when the place can't be saved", async () => {
		const { ctrl, fate } = await ready();
		fate.failReorder = true;
		await ctrl.placeEntry(GLOOM, SAT, 2);
		await settle();
		expect(dayOfEntry(ctrl, GLOOM)).toBe(SAT);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem" });
		expect(ctrl.announcement.value).toContain("the order wasn't saved");
	});

	it("refuses a locked line and writes nothing", async () => {
		const { ctrl, edits, reorders } = await ready();
		await expect(ctrl.placeEntry(LOCKED, THU, 1)).resolves.toBe(false);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem", quiet: true });
		expect(ctrl.announcement.value.startsWith("Not moved.")).toBe(true);
		expect(edits).toHaveLength(0);
		expect(reorders).toHaveLength(0);
		expect(dayOfEntry(ctrl, LOCKED)).toBe("2026-12-02");
	});

	it("refuses a day that is posted and locked, and a place that isn't in the day", async () => {
		const { ctrl, edits } = await ready();
		await expect(ctrl.placeEntry(GLOOM, parseIsoDate("2026-12-01"), 1)).resolves.toBe(false);
		expect(ctrl.announcement.value).toContain("posted and locked");
		await expect(ctrl.placeEntry(GLOOM, FRI, 99)).resolves.toBe(false);
		expect(ctrl.announcement.value).toBe("Not moved. That place isn't in the day.");
		expect(edits).toHaveLength(0);
	});

	it("says why when the server refuses the day move, and saves no order", async () => {
		const { ctrl, fate, reorders } = await ready();
		fate.refuseEdit = "That day changed.";
		await expect(ctrl.placeEntry(GLOOM, FRI, 1)).resolves.toBe(false);
		expect(ctrl.announcement.value).toBe("Not moved. That day changed.");
		expect(reorders).toHaveLength(0);
		expect(dayOfEntry(ctrl, GLOOM)).toBe(THU);
	});

	it("says it stays where it is when the place asked for is the one it holds", async () => {
		const { ctrl, edits, reorders } = await ready();
		await expect(ctrl.placeEntry(GLOOM, THU, 2)).resolves.toBe(false);
		expect(ctrl.announcement.value).toBe("Not moved. It stays where it is.");
		expect(ctrl.eNotice.value).toMatchObject({
			kind: "problem",
			text: "Not moved. It stays where it is.",
			quiet: true,
		});
		expect(edits).toHaveLength(0);
		expect(reorders).toHaveLength(0);
	});

	it("is refused while an edit form is open", async () => {
		const { ctrl } = await ready();
		const entry = readyState(ctrl)
			.view.columns.flatMap((c) => c.entries)
			.find((e) => e.id === LURCH);
		if (entry === undefined) throw new Error("no entry");
		ctrl.openEntry(entry);
		await expect(ctrl.placeEntry(GLOOM, FRI, 1)).resolves.toBe(false);
		expect(ctrl.announcement.value).toBe(MOVE_FORM_OPEN);
	});
});

describe("a drop while reordering", () => {
	it("on a line of another day lands in that line's place", async () => {
		const { ctrl } = await ready();
		ctrl.reorderOnto(GLOOM, TRIP);
		await settle();
		expect(dayOfEntry(ctrl, GLOOM)).toBe(FRI);
		// Pugsley's school trip was third of Friday's lines (a planned occurrence leads the usual order, but trails once ordered).
		const friday = drawn(ctrl, FRI);
		expect(friday.indexOf(GLOOM)).toBeLessThan(friday.indexOf(TRIP));
	});

	it("on a line of its own day is still a reorder", async () => {
		const { ctrl, edits } = await ready();
		ctrl.reorderOnto(GLOOM, LURCH);
		await settle();
		expect(edits).toHaveLength(0);
		expect(drawn(ctrl, THU)).toEqual([GLOOM, LURCH]);
	});

	it("on the empty part of another day goes to the end of it", async () => {
		const { ctrl } = await ready();
		ctrl.placeOnDay(GLOOM, SAT);
		await settle();
		expect(dayOfEntry(ctrl, GLOOM)).toBe(SAT);
		expect(drawn(ctrl, SAT).at(-1)).toBe(GLOOM);
	});

	it("ignores a day that isn't on show", async () => {
		const { ctrl, edits } = await ready();
		ctrl.placeOnDay(GLOOM, parseIsoDate("2026-12-20"));
		await settle();
		expect(edits).toHaveLength(0);
	});
});

describe("the Move to a day form", () => {
	it("opens on a line, takes focus to its first field, and starts on the line's own day and place", async () => {
		const { ctrl } = await ready();
		ctrl.openPlace(GLOOM);
		expect(ctrl.placing.value).toEqual({ entryId: GLOOM });
		expect(ctrl.placeFocus.value).toMatchObject({ entryId: GLOOM, target: "day" });
		expect(ctrl.placeForm.value).toMatchObject({ dayKey: THU, position: 2, unchanged: true });
	});

	it("shows the end of another day when that day is picked, and keeps a place picked on it", async () => {
		const { ctrl } = await ready();
		ctrl.openPlace(GLOOM);
		ctrl.pickPlaceDay(FRI);
		expect(ctrl.placeForm.value).toMatchObject({ dayKey: FRI, position: 6, unchanged: false });
		ctrl.pickPlacePosition("2");
		expect(ctrl.placeForm.value).toMatchObject({ dayKey: FRI, position: 2 });
		// Picking another day puts the place back to that day's default.
		ctrl.pickPlaceDay(THU);
		expect(ctrl.placeForm.value).toMatchObject({ dayKey: THU, position: 2, unchanged: true });
	});

	it("Move does the move, closes the form and says where the line went", async () => {
		const { ctrl } = await ready();
		ctrl.openPlace(GLOOM);
		ctrl.pickPlaceDay(SAT);
		ctrl.pickPlacePosition("1");
		await ctrl.submitPlace();
		expect(ctrl.placing.value).toBeUndefined();
		expect(ctrl.placeForm.value).toBeUndefined();
		expect(dayOfEntry(ctrl, GLOOM)).toBe(SAT);
		expect(ctrl.announcement.value).toBe("Moved Gloom Coffee to Sat Dec 5, position 1 of 3.");
		await settle();
	});

	it("Move on a place in the same day reorders and closes the form", async () => {
		const { ctrl, reorders } = await ready();
		ctrl.openPlace(GLOOM);
		ctrl.pickPlacePosition("1");
		await ctrl.submitPlace();
		expect(ctrl.placing.value).toBeUndefined();
		expect(drawn(ctrl, THU)).toEqual([GLOOM, LURCH]);
		await settle();
		expect(reorders).toHaveLength(1);
	});

	it("Move with nothing to change does nothing and leaves the form open", async () => {
		const { ctrl, edits, reorders } = await ready();
		ctrl.openPlace(GLOOM);
		await ctrl.submitPlace();
		expect(ctrl.placing.value).toEqual({ entryId: GLOOM });
		expect(edits).toHaveLength(0);
		expect(reorders).toHaveLength(0);
	});

	it("stays open with the reason when the move is refused, and the reason goes when the pick changes", async () => {
		const { ctrl, fate } = await ready();
		fate.refuseEdit = "That day changed.";
		ctrl.openPlace(GLOOM);
		ctrl.pickPlaceDay(FRI);
		await ctrl.submitPlace();
		expect(ctrl.placing.value).toMatchObject({ entryId: GLOOM });
		expect(ctrl.placeError.value).toBe("Not moved. That day changed.");
		ctrl.pickPlacePosition("1");
		expect(ctrl.placeError.value).toBe("");
	});

	it("says so, and stays open, when a save is still going (not in silence, and not an older problem's words)", async () => {
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const mock = createMockDataSource({ now: demoNow, as: "admin" });
		const source: DataSource = {
			...mock,
			editTransaction: async (request) => {
				await gate;
				return mock.editTransaction(request);
			},
		};
		const ctrl = createLedgerController(source, ids());
		await ctrl.start();
		// An older, unrelated problem is still on the status line.
		await ctrl.placeEntry(LOCKED, THU, 1);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem" });
		ctrl.openPlace(LURCH);
		ctrl.pickPlaceDay(FRI);
		const first = ctrl.placeEntry(GLOOM, SAT, 1);
		await ctrl.submitPlace();
		expect(ctrl.placing.value).toMatchObject({ entryId: LURCH });
		expect(ctrl.placeError.value).toBe(PLACE_BUSY);
		expect(ctrl.announcement.value).toBe(PLACE_BUSY);
		release();
		await first;
		await ctrl.submitPlace();
		expect(ctrl.placing.value).toBeUndefined();
		expect(ctrl.placeError.value).toBe("");
	});

	it("a refusal that is the same twice is said twice", async () => {
		const { ctrl, fate } = await ready();
		fate.refuseEdit = "That day changed.";
		ctrl.openPlace(GLOOM);
		ctrl.pickPlaceDay(FRI);
		await ctrl.submitPlace();
		const first = ctrl.announcement.value;
		await ctrl.submitPlace();
		expect(ctrl.announcement.value).not.toBe(first);
		expect(ctrl.announcement.value.trim()).toBe(first);
		expect(ctrl.placeError.value).toBe(first);
	});

	it("says it stays where it is, and stays open, when held lines make another place the same order", async () => {
		const { ctrl, edits, reorders } = await ready();
		// Friday's Private line holds the last place of the lines with a row, so place 3 gives Pugsley's trip the order it has.
		ctrl.openPlace(TRIP);
		ctrl.pickPlacePosition("3");
		expect(ctrl.placeForm.value).toMatchObject({ position: 3, unchanged: false });
		await ctrl.submitPlace();
		expect(ctrl.placing.value).toMatchObject({ entryId: TRIP });
		expect(ctrl.placeError.value).toBe("Not moved. It stays where it is.");
		expect(edits).toHaveLength(0);
		expect(reorders).toHaveLength(0);
	});

	it("keeps the move and says the place was not taken when the day is too long to put in order", async () => {
		const mock = createMockDataSource({ now: demoNow, as: "admin" });
		const source: DataSource = {
			...mock,
			ledgerSnapshot: async () => {
				const snapshot = await mock.ledgerSnapshot();
				const model = snapshot.ledger.entries.find((e) => e.id === SAT_COFFEE);
				if (model === undefined) throw new Error("no model line");
				const crowd = Array.from({ length: 201 }, (_, i) => ({ ...model, id: `crowd-${String(i)}` }));
				return {
					...snapshot,
					ledger: { ...snapshot.ledger, entries: [...snapshot.ledger.entries, ...crowd] },
				};
			},
		};
		const ctrl = createLedgerController(source, ids());
		await ctrl.start();
		await ctrl.placeEntry(GLOOM, SAT, 5);
		await settle();
		expect(dayOfEntry(ctrl, GLOOM)).toBe(SAT);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "saved", text: LANDED_ONLY });
		expect(ctrl.announcement.value).toBe(LANDED_ONLY);
	});

	it("Cancel closes it and sends focus back to the button that opened it", async () => {
		const { ctrl } = await ready();
		ctrl.openPlace(GLOOM);
		ctrl.closePlace();
		expect(ctrl.placing.value).toBeUndefined();
		expect(ctrl.placeFocus.value).toMatchObject({ entryId: GLOOM, target: "open" });
	});

	it("doesn't open for a line that can't move, a planned occurrence or while a form is open", async () => {
		const { ctrl } = await ready();
		ctrl.openPlace("recurring:mortgage-set-aside:2026-12-04");
		expect(ctrl.placing.value).toBeUndefined();
		ctrl.openPlace("nope");
		expect(ctrl.placing.value).toBeUndefined();
		const entry = readyState(ctrl)
			.view.columns.flatMap((c) => c.entries)
			.find((e) => e.id === LURCH);
		if (entry === undefined) throw new Error("no entry");
		ctrl.openEntry(entry);
		ctrl.openPlace(GLOOM);
		expect(ctrl.placing.value).toBeUndefined();
		expect(ctrl.announcement.value).toBe(MOVE_FORM_OPEN);
	});

	it("lists a bank-confirmed line's own day only, and says why the others are not listed", async () => {
		const { ctrl } = await ready();
		ctrl.openPlace(LOCKED);
		const form = ctrl.placeForm.value;
		expect(form?.days.filter((d) => d.available).map((d) => d.key)).toEqual(["2026-12-02"]);
		expect(form?.unlisted).toContain(LEDGER_PLACE_WORDS.cantLeave);
	});

	it("is closed by turning reordering off", async () => {
		const { ctrl } = await ready();
		ctrl.toggleReordering();
		ctrl.openPlace(GLOOM);
		ctrl.toggleReordering();
		expect(ctrl.placing.value).toBeUndefined();
	});
});
