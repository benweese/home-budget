import { describe, expect, it } from "vitest";
import { LEDGER_ORDER_WORDS, parseIsoDate } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import {
	DataSourceError,
	type DataSource,
	type ReorderDayRequest,
	type ReorderDayResult,
} from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createLedgerController, type LedgerController } from "../src/pages/ledger/ledger-controller.ts";

// Reordering the lines of a day (MR-155): shown at once, saved behind it one write at a time, put back when a save fails,
// and never undone by a read that was answered before a save landed.

const ids = (): (() => string) => {
	let n = 0;
	return () => `req-${String((n += 1))}`;
};

const DAY = parseIsoDate("2026-12-02"); // Hearse insurance, Nevermore Pharmacy, The Raven's Roost
const FIRST = "led-050";
const SECOND = "led-053";
const THIRD = "led-054";
const BUSY = parseIsoDate("2026-12-04"); // two lines to move, a planned one, someone else's Private line

/** A source that records the reorders it is asked for and lets a test hold, change or fail their answers. */
function spy(mock: DataSource) {
	const asked: ReorderDayRequest[] = [];
	/** What happened, in order: a read, a save that has landed. */
	const events: string[] = [];
	const gate: { hold: Promise<void> | undefined } = { hold: undefined };
	const fate: { next: (() => Promise<ReorderDayResult>) | undefined; failReads: boolean } = {
		next: undefined,
		failReads: false,
	};
	const source: DataSource = {
		...mock,
		ledgerSnapshot: async () => {
			if (fate.failReads) throw new DataSourceError("offline");
			events.push("read");
			return mock.ledgerSnapshot();
		},
		reorderLedgerDay: async (request) => {
			asked.push(request);
			if (gate.hold !== undefined) await gate.hold;
			const next = fate.next;
			if (next !== undefined) return next();
			const answer = await mock.reorderLedgerDay(request);
			events.push("saved");
			return answer;
		},
	};
	return { source, asked, events, gate, fate, mock };
}

async function ready() {
	const mock = createMockDataSource({ now: demoNow, as: "admin" });
	const s = spy(mock);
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
const settle = async () => {
	for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
const hold = () => {
	let release: () => void = () => undefined;
	const promise = new Promise<void>((resolve) => {
		release = resolve;
	});
	return { promise, release };
};

describe("reorder mode", () => {
	it("starts off, with nothing said", async () => {
		const { ctrl } = await ready();
		expect(ctrl.reordering.value).toBe(false);
		expect(ctrl.announcement.value).not.toContain("Reordering");
	});

	it("the switch turns it on, says what appeared, and lets go of anything held", async () => {
		const { ctrl } = await ready();
		ctrl.drag.dragging.value = FIRST;
		ctrl.drag.over.value = SECOND;
		ctrl.toggleReordering();
		expect(ctrl.reordering.value).toBe(true);
		expect(ctrl.announcement.value).toBe(`Reordering. ${LEDGER_ORDER_WORDS.on}`);
		expect(ctrl.drag.dragging.value).toBeUndefined();
		expect(ctrl.drag.over.value).toBeUndefined();
		ctrl.toggleReordering();
		expect(ctrl.reordering.value).toBe(false);
		expect(ctrl.announcement.value).toBe("");
	});

	it("Done clears the last move's words but leaves a failure up", async () => {
		const { ctrl, fate } = await ready();
		fate.next = () => Promise.reject(new DataSourceError(""));
		ctrl.toggleReordering();
		ctrl.reorderStep(SECOND, -1, "up");
		await settle();
		ctrl.toggleReordering();
		expect(ctrl.announcement.value).toBe(LEDGER_ORDER_WORDS.saveFailed);
	});
});

describe("moving a line up or down", () => {
	it("shows the new order at once, before the server has answered, and says where it is", async () => {
		const { ctrl, gate, asked } = await ready();
		const held = hold();
		gate.hold = held.promise;
		ctrl.reorderStep(SECOND, -1, "up");
		expect(drawn(ctrl, DAY)).toEqual([SECOND, FIRST, THIRD]);
		expect(ctrl.announcement.value).toBe("Moved Nevermore Pharmacy up. It is now 1 of 3.");
		await settle();
		expect(asked).toHaveLength(1);
		held.release();
		await settle();
		expect(drawn(ctrl, DAY)).toEqual([SECOND, FIRST, THIRD]);
	});

	it("saves the day, what the page drew and the new order, with a request id of its own", async () => {
		const { ctrl, asked } = await ready();
		ctrl.reorderStep(FIRST, 1, "down");
		await settle();
		expect(asked).toEqual([
			{ day: DAY, expected: [FIRST, SECOND, THIRD], order: [SECOND, FIRST, THIRD], requestId: "req-3" },
		]);
		expect(column(ctrl, DAY).order.custom).toBe(true);
	});

	it("changes no balance and no total", async () => {
		const { ctrl } = await ready();
		const before = column(ctrl, DAY);
		ctrl.reorderStep(THIRD, -1, "up");
		await settle();
		const after = column(ctrl, DAY);
		expect(after.end).toEqual(before.end);
		expect(after.totals).toEqual(before.totals);
	});

	it("at the top it says it can't go higher and saves nothing", async () => {
		const { ctrl, asked } = await ready();
		ctrl.reorderStep(FIRST, -1, "up");
		expect(ctrl.announcement.value).toBe("Hearse insurance can't go any higher.");
		ctrl.reorderStep(THIRD, 1, "down");
		expect(ctrl.announcement.value).toBe("The Raven's Roost can't go any lower.");
		await settle();
		expect(asked).toEqual([]);
		expect(ctrl.reorderFocus.value).toBeUndefined();
	});

	it("says the same words twice (a trailing no-break space changes the text)", async () => {
		const { ctrl } = await ready();
		ctrl.reorderStep(FIRST, -1, "up");
		const first = ctrl.announcement.value;
		ctrl.reorderStep(FIRST, -1, "up");
		expect(ctrl.announcement.value).toBe(`${first}\u00a0`);
	});

	it("gives focus back to the button pressed, or to the line for the keys, with a new count each time", async () => {
		const { ctrl } = await ready();
		ctrl.reorderStep(SECOND, -1, "up");
		expect(ctrl.reorderFocus.value).toEqual({ entryId: SECOND, target: "up", seq: 1 });
		ctrl.reorderStep(SECOND, 1, "entry");
		expect(ctrl.reorderFocus.value).toEqual({ entryId: SECOND, target: "entry", seq: 2 });
	});

	it("ignores a line that isn't on the page", async () => {
		const { ctrl, asked } = await ready();
		ctrl.reorderStep("nothing-here", -1, "up");
		await settle();
		expect(asked).toEqual([]);
	});

	it("leaves someone else's Private line in its place and draws a planned line after the placed ones", async () => {
		const { ctrl, asked } = await ready();
		const private_ = column(ctrl, BUSY).entries.find((e) => e.withheld);
		expect(column(ctrl, BUSY).order.movable).toEqual(["led-057", "led-146"]);
		ctrl.reorderStep("led-057", 1, "down");
		await settle();
		expect(asked.at(0)?.order).toEqual(["led-146", "led-057", private_?.id]);
		expect(column(ctrl, BUSY).entries.map((e) => e.virtual)).toEqual([false, false, false, true, true]);
		expect(drawn(ctrl, BUSY)).toEqual(["led-146", "led-057", private_?.id]);
	});
});

describe("dropping a line on another", () => {
	it("takes that place and says so", async () => {
		const { ctrl, asked } = await ready();
		ctrl.reorderOnto(THIRD, FIRST);
		expect(drawn(ctrl, DAY)).toEqual([THIRD, FIRST, SECOND]);
		expect(ctrl.announcement.value).toBe("Moved The Raven's Roost up. It is now 1 of 3.");
		await settle();
		expect(asked.at(0)?.order).toEqual([THIRD, FIRST, SECOND]);
	});

	it("does nothing when dropped on itself, on a line of another day, or on nothing", async () => {
		const { ctrl, asked } = await ready();
		ctrl.reorderOnto(FIRST, FIRST);
		ctrl.reorderOnto(FIRST, "led-055");
		ctrl.reorderOnto(FIRST, "nothing-here");
		ctrl.reorderOnto("nothing-here", FIRST);
		await settle();
		expect(asked).toEqual([]);
		expect(drawn(ctrl, DAY)).toEqual([FIRST, SECOND, THIRD]);
	});
});

describe("back to the usual order", () => {
	it("puts the day back, says so and saves no order", async () => {
		const { ctrl, asked } = await ready();
		ctrl.reorderStep(SECOND, -1, "up");
		await settle();
		ctrl.resetOrder(DAY);
		expect(drawn(ctrl, DAY)).toEqual([FIRST, SECOND, THIRD]);
		expect(ctrl.announcement.value).toBe("Back in the usual order.");
		await settle();
		expect(asked.at(1)).toMatchObject({ day: DAY, expected: [SECOND, FIRST, THIRD] });
		expect(asked.at(1)?.order).toBeUndefined();
		expect(column(ctrl, DAY).order.custom).toBe(false);
	});

	it("does nothing on a day that is already in the usual order, or that isn't on the page", async () => {
		const { ctrl, asked } = await ready();
		ctrl.resetOrder(DAY);
		ctrl.resetOrder(parseIsoDate("2027-01-01"));
		await settle();
		expect(asked).toEqual([]);
	});
});

describe("saving one write at a time", () => {
	it("a second move waits for the first and is made on the order the first leaves", async () => {
		const { ctrl, gate, asked } = await ready();
		const held = hold();
		gate.hold = held.promise;
		ctrl.reorderStep(SECOND, -1, "up");
		ctrl.reorderStep(THIRD, -1, "up");
		expect(drawn(ctrl, DAY)).toEqual([SECOND, THIRD, FIRST]);
		await settle();
		expect(asked).toHaveLength(1);
		held.release();
		await settle();
		expect(asked.map((a) => a.order)).toEqual([
			[SECOND, FIRST, THIRD],
			[SECOND, THIRD, FIRST],
		]);
		expect(asked.at(1)?.expected).toEqual([SECOND, FIRST, THIRD]);
		expect(drawn(ctrl, DAY)).toEqual([SECOND, THIRD, FIRST]);
	});

	it("a read that is answered before the save lands does not put the old order back", async () => {
		const { source, mock } = await ready();
		// A write that reads the page again (an Add) while a move is made: the read was answered before the move landed.
		let release: () => void = () => undefined;
		let held = false;
		const old = await mock.ledgerSnapshot();
		const slow: DataSource = {
			...source,
			ledgerSnapshot: async () => {
				if (!held) {
					held = true;
					await new Promise<void>((resolve) => {
						release = resolve;
					});
					return old;
				}
				return mock.ledgerSnapshot();
			},
		};
		const ctrl2 = createLedgerController(slow, ids());
		held = true; // the first read (start) is not held
		await ctrl2.start();
		held = false;
		ctrl2.setAmount("5.00");
		ctrl2.setNote("A late read");
		ctrl2.setDay("2026-12-05");
		const adding = ctrl2.add();
		await settle();
		ctrl2.reorderStep(SECOND, -1, "up");
		await settle();
		release();
		await adding;
		await settle();
		expect(drawn(ctrl2, DAY)).toEqual([SECOND, FIRST, THIRD]);
	});

	it("a read waits for a save that is out", async () => {
		const { ctrl, gate, events } = await ready();
		const held = hold();
		gate.hold = held.promise;
		events.length = 0;
		ctrl.reorderStep(SECOND, -1, "up");
		const reading = ctrl.start();
		await settle();
		expect(events).toEqual([]);
		held.release();
		await reading;
		expect(events).toEqual(["saved", "read"]);
		expect(drawn(ctrl, DAY)).toEqual([SECOND, FIRST, THIRD]);
	});
});

describe("when a save does not go through", () => {
	it("puts the order back, says so on the status line and in the live region, and drops the saves queued behind", async () => {
		const { ctrl, gate, fate, asked } = await ready();
		const held = hold();
		gate.hold = held.promise;
		fate.next = () => Promise.reject(new DataSourceError(""));
		fate.failReads = true;
		ctrl.reorderStep(SECOND, -1, "up");
		ctrl.reorderStep(THIRD, -1, "up");
		held.release();
		await settle();
		expect(asked).toHaveLength(1);
		expect(drawn(ctrl, DAY)).toEqual([FIRST, SECOND, THIRD]);
		expect(ctrl.announcement.value).toBe(LEDGER_ORDER_WORDS.saveFailed);
		expect(ctrl.eNotice.value).toMatchObject({
			kind: "problem",
			text: LEDGER_ORDER_WORDS.saveFailed,
			quiet: true,
		});
	});

	it("keeps the places that did save when a later one fails", async () => {
		const { ctrl, fate } = await ready();
		fate.failReads = true;
		ctrl.reorderStep(SECOND, -1, "up");
		await settle();
		fate.next = () => Promise.reject(new DataSourceError("offline"));
		ctrl.reorderStep(THIRD, -1, "up");
		await settle();
		expect(drawn(ctrl, DAY)).toEqual([SECOND, FIRST, THIRD]);
	});

	it("reads the day again after a failure, so a save that did land shows", async () => {
		const { ctrl, mock, fate } = await ready();
		// The answer is lost, but the server had it.
		fate.next = async () => {
			await mock.reorderLedgerDay({
				day: DAY,
				expected: [FIRST, SECOND, THIRD],
				order: [SECOND, FIRST, THIRD],
				requestId: "lost",
			});
			throw new DataSourceError("offline");
		};
		ctrl.reorderStep(SECOND, -1, "up");
		await settle();
		expect(drawn(ctrl, DAY)).toEqual([SECOND, FIRST, THIRD]);
	});

	it("a day that changed meanwhile (stale) is read again and says so", async () => {
		const { ctrl, fate } = await ready();
		fate.next = () => Promise.resolve({ ok: false, kind: "stale", message: LEDGER_ORDER_WORDS.stale });
		ctrl.reorderStep(SECOND, -1, "up");
		await settle();
		expect(drawn(ctrl, DAY)).toEqual([FIRST, SECOND, THIRD]);
		expect(ctrl.announcement.value).toBe(LEDGER_ORDER_WORDS.stale);
		expect(ctrl.eNotice.value).toMatchObject({ kind: "problem", quiet: true });
	});

	it("a refusal is said in the server's words", async () => {
		const { ctrl, fate } = await ready();
		fate.next = () =>
			Promise.resolve({
				ok: false,
				kind: "refused",
				message: "Not reordered. A line you can't move has to stay where it is.",
			});
		ctrl.reorderStep(SECOND, -1, "up");
		await settle();
		expect(ctrl.announcement.value).toBe("Not reordered. A line you can't move has to stay where it is.");
		expect(drawn(ctrl, DAY)).toEqual([FIRST, SECOND, THIRD]);
	});

	it("an answer of 'same' is not a problem", async () => {
		const { ctrl, fate } = await ready();
		fate.next = () => Promise.resolve({ ok: false, kind: "same" });
		ctrl.reorderStep(SECOND, -1, "up");
		await settle();
		expect(ctrl.eNotice.value).toBeUndefined();
		expect(drawn(ctrl, DAY)).toEqual([SECOND, FIRST, THIRD]);
	});

	it("a move after a failure is saved", async () => {
		const { ctrl, fate, asked } = await ready();
		fate.next = () => Promise.reject(new DataSourceError("offline"));
		ctrl.reorderStep(SECOND, -1, "up");
		await settle();
		fate.next = undefined;
		ctrl.reorderStep(THIRD, -1, "up");
		await settle();
		expect(asked).toHaveLength(2);
		expect(drawn(ctrl, DAY)).toEqual([FIRST, THIRD, SECOND]);
	});
});
