import { describe, expect, it } from "vitest";
import { INCOME_FUND_ONLY, parseIsoDate } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { LEDGER_UNDONE_MESSAGE, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource, type MockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import {
	BEHIND,
	createLedgerController,
	PICK_NONE,
	UNDO_UNWRITABLE,
	UNREADABLE,
	UNWRITABLE,
	type LedgerController,
} from "../src/pages/ledger/ledger-controller.ts";

const d = parseIsoDate;

const ids = (): (() => string) => {
	let n = 0;
	return () => `req-${String((n += 1))}`;
};

/** A controller on a source (the mock by default), already loaded. `mock` is the mock it was built from. */
async function ready(options: MockOptions = {}, wrap: (mock: MockDataSource) => DataSource = (m) => m) {
	const mock = createMockDataSource({ now: demoNow, as: "admin", ...options });
	const ctrl = createLedgerController(wrap(mock), ids());
	await ctrl.start();
	return { ctrl, mock };
}

const view = (ctrl: LedgerController) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error("not ready");
	return state.view;
};
const dayOf = (ctrl: LedgerController, key: string) => {
	const found = view(ctrl).columns.find((c) => c.key === key);
	if (found === undefined) throw new Error(`no column ${key}`);
	return found;
};
const fill = (ctrl: LedgerController, amount: string, note = "Test coffee"): void => {
	ctrl.setAmount(amount);
	ctrl.setNote(note);
};

describe("loading", () => {
	it("starts as loading, then ready with the view model, today in the middle and no focus moved yet", async () => {
		const ctrl = createLedgerController(createMockDataSource({ now: demoNow, as: "admin" }), ids());
		expect(ctrl.load.value.kind).toBe("loading");
		await ctrl.start();
		expect(view(ctrl).today).toBe("2026-12-03");
		expect(view(ctrl).focusKey).toBe("2026-12-03");
		expect(ctrl.moved.value).toBe(0);
		expect(ctrl.announcement.value).toBe("");
	});

	it("an unreachable source is an error with its words, and a retry can recover", async () => {
		const { ctrl } = await ready({ scenario: "error" });
		expect(ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource({ now: demoNow, as: "admin" });
		let calls = 0;
		const flaky: DataSource = {
			...good,
			ledgerSnapshot: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.ledgerSnapshot()),
		};
		const retry = createLedgerController(flaky, ids());
		await retry.start();
		expect(retry.load.value).toEqual({ kind: "error", message: UNREADABLE });
		await retry.start();
		expect(retry.load.value.kind).toBe("ready");
	});

	it("the loading scenario never leaves loading", async () => {
		const ctrl = createLedgerController(createMockDataSource({ scenario: "loading" }), ids());
		void ctrl.start();
		await new Promise((r) => setTimeout(r, 20));
		expect(ctrl.load.value.kind).toBe("loading");
	});

	it("nothing happens before the page is ready", async () => {
		const ctrl = createLedgerController(createMockDataSource({ scenario: "loading" }), ids());
		ctrl.go(d("2026-12-07"));
		ctrl.jumpDanger();
		ctrl.pick("2026-12-07");
		ctrl.openAdd();
		await ctrl.add();
		await ctrl.undo("x");
		expect(ctrl.moved.value).toBe(0);
		expect(ctrl.addOpen.value).toBe(false);
		expect(ctrl.noticeSeq.value).toBe(0);
	});
});

describe("changing the day", () => {
	it("go shows that day in the middle, moves focus to its heading and announces the day, balance and state", async () => {
		const { ctrl } = await ready();
		ctrl.go(d("2026-12-10"));
		expect(view(ctrl).focusKey).toBe("2026-12-10");
		expect(ctrl.focusDate.value).toBe("2026-12-10");
		expect(ctrl.moved.value).toBe(1);
		expect(ctrl.announcement.value).toBe(dayOf(ctrl, "2026-12-10").announcement);
		expect(ctrl.announcement.value).toMatch(/^Thu Dec 10\. End of day /);
		ctrl.go(d("2026-12-11"));
		expect(ctrl.moved.value).toBe(2);
	});

	it("the nav buttons are core's: Next week moves five columns, Back to today comes home", async () => {
		const { ctrl } = await ready();
		const next = view(ctrl).nav.nextWeek.focusDate;
		if (next === undefined) throw new Error("no next week");
		ctrl.go(next);
		expect(view(ctrl).focusKey).toBe("2026-12-08");
		const today = view(ctrl).nav.today.focusDate;
		if (today === undefined) throw new Error("no today");
		ctrl.go(today);
		expect(view(ctrl).focusKey).toBe("2026-12-03");
		expect(view(ctrl).nav.today.available).toBe(false);
	});

	it("a weekend day still ahead shows its own column", async () => {
		const { ctrl } = await ready();
		ctrl.go(d("2026-12-05"));
		expect(view(ctrl).focusKey).toBe("2026-12-05");
	});

	it("Pick a day goes to a day inside the ledger", async () => {
		const { ctrl } = await ready();
		ctrl.pick("2026-12-15");
		expect(view(ctrl).focusKey).toBe("2026-12-15");
		expect(ctrl.pickError.value).toBeUndefined();
	});

	it("Pick a day with no day, or a day outside the ledger, says so on the field and moves nothing", async () => {
		const { ctrl } = await ready();
		ctrl.pick("");
		expect(ctrl.pickError.value).toBe(PICK_NONE);
		ctrl.pick("2026-02-30");
		expect(ctrl.pickError.value).toBe(PICK_NONE);
		const { min, max } = view(ctrl).nav.pick;
		ctrl.pick("2000-01-01");
		expect(ctrl.pickError.value).toMatch(/^Pick a day from /);
		ctrl.pick("2999-01-01");
		expect(ctrl.pickError.value).toMatch(/^Pick a day from /);
		expect(ctrl.moved.value).toBe(0);
		// The ends themselves are inside.
		ctrl.pick(min);
		expect(ctrl.pickError.value).toBeUndefined();
		expect(ctrl.moved.value).toBe(1);
		ctrl.pick(max);
		expect(ctrl.pickError.value).toBeUndefined();
		expect(ctrl.moved.value).toBe(2);
	});

	it("a good pick clears an earlier mistake", async () => {
		const { ctrl } = await ready();
		ctrl.pick("");
		ctrl.pick("2026-12-15");
		expect(ctrl.pickError.value).toBeUndefined();
	});
});

describe("the Danger zone button", () => {
	it("jumps to the first day under the cushion, then the next, then wraps, saying 1 of N each time", async () => {
		// The red scenario has many days under the cushion; the ordinary Thursday has one.
		const { ctrl } = await ready({ scenario: "red" });
		const items = view(ctrl).danger.items;
		expect(items.length).toBeGreaterThan(1);
		ctrl.jumpDanger();
		expect(view(ctrl).focusKey).toBe(items[0]?.columnKey);
		expect(ctrl.announcement.value).toBe(items[0]?.announcement);
		expect(ctrl.announcement.value.startsWith(`Danger zone 1 of ${String(items.length)}: `)).toBe(true);
		expect(ctrl.moved.value).toBe(1);
		ctrl.jumpDanger();
		expect(view(ctrl).focusKey).toBe(items[1]?.columnKey);
		expect(ctrl.announcement.value).toMatch(/^Danger zone 2 of /);
		for (let i = 2; i < items.length; i++) ctrl.jumpDanger();
		expect(ctrl.announcement.value.startsWith(`Danger zone ${String(items.length)} of `)).toBe(true);
		ctrl.jumpDanger();
		expect(view(ctrl).focusKey).toBe(items[0]?.columnKey);
		expect(ctrl.announcement.value).toMatch(/^Danger zone 1 of /);
	});

	it("with no day under the cushion there is nothing to jump to", async () => {
		const { ctrl } = await ready({ scenario: "clear" });
		ctrl.jumpDanger();
		expect(ctrl.moved.value).toBe(0);
		expect(view(ctrl).focusKey).toBe("2026-12-03");
	});

	it("keeps going from the last stop, not from where the person has since moved to", async () => {
		const { ctrl } = await ready({ scenario: "red" });
		const items = view(ctrl).danger.items;
		ctrl.jumpDanger();
		ctrl.go(d("2026-12-21"));
		ctrl.jumpDanger();
		expect(view(ctrl).focusKey).toBe(items[1]?.columnKey);
	});
});

describe("opening the form", () => {
	it("the top button opens it on the day in the middle, and again closes it", async () => {
		const { ctrl } = await ready();
		ctrl.go(d("2026-12-10"));
		ctrl.toggleAdd();
		expect(ctrl.addOpen.value).toBe(true);
		expect(ctrl.day.value).toBe("2026-12-10");
		expect(ctrl.openSeq.value).toBe(1);
		ctrl.toggleAdd();
		expect(ctrl.addOpen.value).toBe(false);
	});

	it("a day's own button opens it on that day, and opening it again moves it to another day", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd(d("2026-12-04"));
		expect(ctrl.day.value).toBe("2026-12-04");
		ctrl.openAdd(d("2026-12-07"));
		expect(ctrl.day.value).toBe("2026-12-07");
		expect(ctrl.openSeq.value).toBe(2);
		expect(ctrl.addOpen.value).toBe(true);
	});

	it("on a locked day the top button opens it on today instead", async () => {
		const { ctrl } = await ready();
		ctrl.go(d("2026-12-01"));
		expect(dayOf(ctrl, "2026-12-01").locked).toBe(true);
		ctrl.toggleAdd();
		expect(ctrl.day.value).toBe("2026-12-03");
	});

	it("Close keeps what was typed for the next time, and opening clears an old notice and mistakes", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		await ctrl.add();
		expect(ctrl.summary.value).not.toBe("");
		ctrl.closeAdd();
		ctrl.openAdd();
		expect(ctrl.summary.value).toBe("");
		expect(ctrl.errors.value).toEqual({});
	});
});

describe("adding a transaction", () => {
	it("a form that isn't good writes nothing: each mistake on its field, a summary, focus on the first", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openAdd();
		ctrl.setAmount("abc");
		await ctrl.add();
		expect(ctrl.errors.value.amount).toBeTruthy();
		expect(ctrl.errors.value.note).toBeTruthy();
		expect(ctrl.summary.value).toBe("Nothing was added. Fix the 2 marked fields and try again.");
		expect(ctrl.invalid.value).toEqual({ field: "amount", seq: 1 });
		expect(mock.writes()).toEqual([]);
		await ctrl.add();
		expect(ctrl.invalid.value?.seq).toBe(2);
	});

	it("typing in a field clears that field's mistake only", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		await ctrl.add();
		ctrl.setAmount("5");
		expect(ctrl.errors.value.amount).toBeUndefined();
		expect(ctrl.errors.value.note).toBeTruthy();
		ctrl.setNote("Coffee");
		expect(ctrl.errors.value.note).toBeUndefined();
	});

	it("a locked day is refused on the day field, in words", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openAdd(d("2026-12-01"));
		fill(ctrl, "5");
		await ctrl.add();
		expect(ctrl.errors.value.day).toMatch(/is posted and locked/);
		expect(ctrl.invalid.value?.field).toBe("day");
		expect(ctrl.summary.value).toBe("Nothing was added. Fix the 1 marked field and try again.");
		expect(mock.writes()).toEqual([]);
		ctrl.setDay("2026-12-04");
		expect(ctrl.errors.value.day).toBeUndefined();
	});

	it("a charge is written, shows in its day with a confirmation and Undo, and the form is empty again", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40", "Test coffee");
		ctrl.setEnvelope("eatingout");
		ctrl.setPrivate(true);
		await ctrl.add();
		const notice = ctrl.notice.value;
		if (notice?.kind !== "added") throw new Error("not added");
		expect(notice.text).toMatch(/^Added\. Test coffee, −\$6\.40, Fri Dec 4\. It is Planned/);
		expect(notice.undoName).toBe("Test coffee");
		expect(ctrl.noticeSeq.value).toBe(1);
		expect(ctrl.adding.value).toBe(false);
		expect(mock.writes()).toHaveLength(1);
		expect(dayOf(ctrl, "2026-12-04").entries.some((e) => e.name === "Test coffee")).toBe(true);
		expect([ctrl.amount.value, ctrl.note.value, ctrl.envelopeId.value]).toEqual(["", "", ""]);
		expect(ctrl.isPrivate.value).toBe(false);
		expect(ctrl.day.value).toBe(view(ctrl).addDefaultDate);
		expect(ctrl.addOpen.value).toBe(true);
	});

	it("income is money in, with no envelope: choosing it clears the envelope", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd(d("2026-12-04"));
		ctrl.setEnvelope("eatingout");
		ctrl.setDirection("in");
		expect(ctrl.envelopeId.value).toBe("");
		fill(ctrl, "125.00", "Refund");
		await ctrl.add();
		const notice = ctrl.notice.value;
		expect(notice?.kind === "added" && notice.text).toMatch(/^Added\. Refund, \$125\.00, /);
		expect(dayOf(ctrl, "2026-12-04").entries.find((e) => e.name === "Refund")).toMatchObject({
			direction: "in",
			amountText: "$125.00",
		});
		// The form goes back to a charge for the next one.
		expect(ctrl.direction.value).toBe("out");
	});

	it("choosing income takes an envelope mistake away", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		ctrl.setEnvelope("eatingout");
		ctrl.setDirection("in");
		fill(ctrl, "5", "Refund");
		await ctrl.add();
		expect(ctrl.errors.value.envelope).toBeUndefined();
	});

	it("a double press writes once", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40");
		await Promise.all([ctrl.add(), ctrl.add()]);
		expect(mock.writes()).toHaveLength(1);
	});

	it("a retry of the same form after a lost answer reuses its request id; editing a field makes a new one", async () => {
		const seen: string[] = [];
		const { ctrl, mock } = await ready({}, (m) => ({
			...m,
			addTransaction: (request) => {
				seen.push(request.requestId);
				return seen.length === 1
					? Promise.reject(new Error("lost"))
					: seen.length === 2
						? m.addTransaction(request)
						: m.addTransaction(request);
			},
		}));
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40");
		await ctrl.add();
		expect(ctrl.notice.value).toEqual({ kind: "problem", text: UNWRITABLE });
		await ctrl.add();
		expect(seen[1]).toBe(seen[0]);
		expect(mock.writes()).toHaveLength(1);
		ctrl.setAmount("7.00");
		ctrl.setNote("Another");
		await ctrl.add();
		expect(seen[2]).not.toBe(seen[1]);
		expect(mock.writes()).toHaveLength(2);
	});

	it("what the person types while a write is out is kept", async () => {
		let release: () => void = () => undefined;
		const { ctrl } = await ready({}, (m) => ({
			...m,
			addTransaction: async (request) => {
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return m.addTransaction(request);
			},
		}));
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40", "First");
		const pending = ctrl.add();
		await new Promise((r) => setTimeout(r, 0));
		ctrl.setNote("Second one");
		release();
		await pending;
		expect(ctrl.note.value).toBe("Second one");
		expect(ctrl.amount.value).toBe("");
	});

	it("the source can refuse what the page let through (the numbers changed): its problems go on the fields", async () => {
		const { ctrl } = await ready({}, (m) => ({
			...m,
			addTransaction: () =>
				Promise.resolve({
					ok: false,
					problems: [{ field: "note", message: "Say what it was." }],
					firstField: "note",
					summary: "Nothing was added. Fix the 1 marked field and try again.",
				}),
		}));
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40");
		await ctrl.add();
		expect(ctrl.errors.value).toEqual({ note: "Say what it was." });
		expect(ctrl.invalid.value?.field).toBe("note");
		expect(ctrl.adding.value).toBe(false);
	});

	it("a connection that fails says so, and a write whose re-read fails says the numbers may be old", async () => {
		const down = await ready({}, (m) => ({
			...m,
			addTransaction: () => Promise.reject(new Error("offline")),
		}));
		down.ctrl.openAdd(d("2026-12-04"));
		fill(down.ctrl, "6.40");
		await down.ctrl.add();
		expect(down.ctrl.notice.value).toEqual({ kind: "problem", text: UNWRITABLE });
		expect(down.ctrl.adding.value).toBe(false);

		let reads = 0;
		const behind = await ready({}, (m) => ({
			...m,
			ledgerSnapshot: () => (reads++ === 0 ? m.ledgerSnapshot() : Promise.reject(new Error("offline"))),
		}));
		behind.ctrl.openAdd(d("2026-12-04"));
		fill(behind.ctrl, "6.40");
		await behind.ctrl.add();
		const notice = behind.ctrl.notice.value;
		expect(notice?.kind === "added" && notice.text.endsWith(BEHIND)).toBe(true);
		expect(behind.ctrl.load.value.kind).toBe("ready");
	});
});

describe("Undo", () => {
	it("deletes the transaction just added for good, says so, and the day loses it", async () => {
		const { ctrl, mock } = await ready();
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40", "Undo me");
		await ctrl.add();
		const added = ctrl.notice.value;
		if (added?.kind !== "added") throw new Error("not added");
		await ctrl.undo(added.entryId);
		expect(ctrl.notice.value).toEqual({ kind: "undone", text: LEDGER_UNDONE_MESSAGE });
		expect(ctrl.noticeSeq.value).toBe(2);
		expect(mock.writes()).toEqual([]);
		expect(dayOf(ctrl, "2026-12-04").entries.some((e) => e.name === "Undo me")).toBe(false);
		expect(ctrl.undoing.value).toBeUndefined();
	});

	it("a refusal is said in its words, and is not an error", async () => {
		const { ctrl } = await ready();
		await ctrl.undo("led-001");
		const notice = ctrl.notice.value;
		expect(notice?.kind).toBe("undo-refused");
		expect(notice?.text).toBe("That entry isn't there. Reload the page.");
	});

	it("a second press while one is out does nothing, and a retry of a lost press reuses its id", async () => {
		const sent: string[] = [];
		const { ctrl } = await ready({}, (m) => ({
			...m,
			undoTransaction: (entryId, requestId) => {
				sent.push(requestId);
				return sent.length === 1 ? Promise.reject(new Error("lost")) : m.undoTransaction(entryId, requestId);
			},
		}));
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40", "Retry me");
		await ctrl.add();
		const added = ctrl.notice.value;
		if (added?.kind !== "added") throw new Error("not added");
		await Promise.all([ctrl.undo(added.entryId), ctrl.undo(added.entryId)]);
		expect(sent).toHaveLength(1);
		expect(ctrl.notice.value).toEqual({ kind: "problem", text: UNDO_UNWRITABLE });
		await ctrl.undo(added.entryId);
		expect(sent[1]).toBe(sent[0]);
		expect(ctrl.notice.value?.kind).toBe("undone");
	});

	it("an Undo that worked but couldn't re-read says the numbers may be old", async () => {
		let reads = 0;
		const { ctrl } = await ready({}, (m) => ({
			...m,
			ledgerSnapshot: () => (reads++ < 2 ? m.ledgerSnapshot() : Promise.reject(new Error("offline"))),
		}));
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40");
		await ctrl.add();
		const added = ctrl.notice.value;
		if (added?.kind !== "added") throw new Error("not added");
		await ctrl.undo(added.entryId);
		const notice = ctrl.notice.value;
		expect(notice?.kind === "undone" && notice.text).toBe(`${LEDGER_UNDONE_MESSAGE}${BEHIND}`);
	});
});

describe("the member", () => {
	it("reads the ledger as Morticia, and adds as herself", async () => {
		const { ctrl } = await ready({ as: "member" });
		expect(view(ctrl).viewer).toEqual({ id: "morticia", name: "Morticia", isAdmin: false });
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40", "Hers");
		await ctrl.add();
		expect(dayOf(ctrl, "2026-12-04").entries.find((e) => e.name === "Hers")?.madeBy?.id).toBe("morticia");
	});
});

// What a mutation sweep of the controller found the tests above did not pin down.
describe("the small rules behind adding and Undo", () => {
	/** A source whose add waits until `release()`, counting how many times it was called. */
	const held = async () => {
		const calls: string[] = [];
		let release: () => void = () => undefined;
		const made = await ready({}, (m) => ({
			...m,
			addTransaction: async (request) => {
				calls.push(request.requestId);
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return m.addTransaction(request);
			},
		}));
		return {
			...made,
			calls,
			release: () => {
				release();
			},
		};
	};

	it("while an add is out it says so, and a second press sends nothing", async () => {
		const { ctrl, calls, release } = await held();
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40");
		const first = ctrl.add();
		await new Promise((r) => setTimeout(r, 0));
		expect(ctrl.adding.value).toBe(true);
		await ctrl.add();
		expect(calls).toHaveLength(1);
		release();
		await first;
		expect(ctrl.adding.value).toBe(false);
	});

	it("what the person changed while the write was out stays: the amount, the day and the envelope", async () => {
		const { ctrl, release } = await held();
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40", "First");
		const pending = ctrl.add();
		await new Promise((r) => setTimeout(r, 0));
		ctrl.setAmount("9.99");
		ctrl.setDay("2026-12-07");
		ctrl.setEnvelope("eatingout");
		release();
		await pending;
		expect([ctrl.amount.value, ctrl.day.value, ctrl.envelopeId.value]).toEqual([
			"9.99",
			"2026-12-07",
			"eatingout",
		]);
		expect(ctrl.note.value).toBe("");
	});

	it("after an add the form is back to a plain charge on the day shown, not Private", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd(d("2026-12-07"));
		ctrl.setDirection("in");
		ctrl.setPrivate(true);
		fill(ctrl, "5.00", "Gift");
		ctrl.setDay("2026-12-04");
		await ctrl.add();
		expect(ctrl.isPrivate.value).toBe(false);
		expect(ctrl.direction.value).toBe("out");
		expect(ctrl.day.value).toBe(view(ctrl).addDefaultDate);
	});

	it("a retry after a lost answer is a new request once Private, the direction or the envelope changed", async () => {
		for (const change of [
			(c: LedgerController) => {
				c.setPrivate(true);
			},
			(c: LedgerController) => {
				c.setDirection("in");
			},
			(c: LedgerController) => {
				c.setEnvelope("eatingout");
			},
			(c: LedgerController) => {
				c.setDay("2026-12-07");
			},
		]) {
			const seen: string[] = [];
			const { ctrl } = await ready({}, (m) => ({
				...m,
				addTransaction: (request) => {
					seen.push(request.requestId);
					return seen.length === 1 ? Promise.reject(new Error("lost")) : m.addTransaction(request);
				},
			}));
			ctrl.openAdd(d("2026-12-04"));
			fill(ctrl, "6.40");
			await ctrl.add();
			change(ctrl);
			await ctrl.add();
			expect(seen[1]).not.toBe(seen[0]);
		}
	});

	it("opening the form again makes a new request, so a form left over from before is a different add", async () => {
		const seen: string[] = [];
		const { ctrl } = await ready({}, (m) => ({
			...m,
			addTransaction: (request) => {
				seen.push(request.requestId);
				return seen.length === 1 ? Promise.reject(new Error("lost")) : m.addTransaction(request);
			},
		}));
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40");
		await ctrl.add();
		ctrl.openAdd(d("2026-12-04"));
		await ctrl.add();
		expect(seen[1]).not.toBe(seen[0]);
	});

	it("opening the form again clears what the last press said, and a refused add clears an old 'Added'", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40");
		await ctrl.add();
		expect(ctrl.notice.value?.kind).toBe("added");
		await ctrl.add();
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.summary.value).not.toBe("");
		fill(ctrl, "6.40");
		await ctrl.add();
		expect(ctrl.notice.value?.kind).toBe("added");
		ctrl.openAdd();
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.summary.value).toBe("");
	});

	it("opening the form opens it on the day asked, or the day shown, and the button toggles it", async () => {
		const { ctrl } = await ready();
		ctrl.go(d("2026-12-04"));
		ctrl.toggleAdd();
		expect(ctrl.addOpen.value).toBe(true);
		expect(ctrl.day.value).toBe("2026-12-04");
		ctrl.toggleAdd();
		expect(ctrl.addOpen.value).toBe(false);
		ctrl.openAdd(d("2026-12-07"));
		expect(ctrl.day.value).toBe("2026-12-07");
		expect(ctrl.openSeq.value).toBe(2);
	});

	it("a mistake on the envelope stays until the envelope changes or income is chosen", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "5.00", "Refund");
		ctrl.setEnvelope("not-an-envelope");
		await ctrl.add();
		expect(ctrl.errors.value.envelope).toBe("Pick one of the envelopes, or No envelope.");
		ctrl.setDirection("in");
		expect(ctrl.errors.value.envelope).toBeUndefined();
	});

	it("typing in the note or the day clears only that field's mistake", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd();
		ctrl.setDay("2030-01-01");
		await ctrl.add();
		expect(Object.keys(ctrl.errors.value).sort()).toEqual(["amount", "day", "note"]);
		ctrl.setNote("Tea");
		expect(Object.keys(ctrl.errors.value).sort()).toEqual(["amount", "day"]);
		ctrl.setDay("2026-12-04");
		expect(Object.keys(ctrl.errors.value)).toEqual(["amount"]);
	});

	it("a retry of the page's reading shows 'loading' while it waits", async () => {
		const good = createMockDataSource({ now: demoNow, as: "admin" });
		let release: () => void = () => undefined;
		const slow: DataSource = {
			...good,
			ledgerSnapshot: async () => {
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return good.ledgerSnapshot();
			},
		};
		const ctrl = createLedgerController(slow, ids());
		const first = ctrl.start();
		release();
		await first;
		const again = ctrl.start();
		expect(ctrl.load.value.kind).toBe("loading");
		release();
		await again;
		expect(ctrl.load.value.kind).toBe("ready");
	});

	it("undoing the same transaction again is a new press (it is refused: already gone), not the old answer replayed", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40", "Once");
		await ctrl.add();
		const added = ctrl.notice.value;
		if (added?.kind !== "added") throw new Error("not added");
		await ctrl.undo(added.entryId);
		expect(ctrl.notice.value?.kind).toBe("undone");
		await ctrl.undo(added.entryId);
		expect(ctrl.notice.value?.kind).toBe("undo-refused");
	});

	it("income takes a fund and nothing else: a budget envelope picked after choosing it is refused in words", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd(d("2026-12-04"));
		ctrl.setDirection("in");
		ctrl.setEnvelope("eatingout");
		fill(ctrl, "5.00", "Refund");
		await ctrl.add();
		expect(ctrl.errors.value).toEqual({ envelope: INCOME_FUND_ONLY });
		expect(ctrl.notice.value?.kind).not.toBe("added");
	});

	it("income picked against a fund is added, and the fund stays picked when the direction changes to money in", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd(d("2026-12-04"));
		ctrl.setEnvelope("fester");
		ctrl.setDirection("in");
		expect(ctrl.envelopeId.value).toBe("fester");
		fill(ctrl, "5.00", "From savings");
		await ctrl.add();
		expect(ctrl.errors.value).toEqual({});
		expect(ctrl.notice.value?.kind).toBe("added");
	});

	it("choosing money in clears a budget envelope that was picked for the charge", async () => {
		const { ctrl } = await ready();
		ctrl.openAdd(d("2026-12-04"));
		ctrl.setEnvelope("eatingout");
		ctrl.setDirection("in");
		expect(ctrl.envelopeId.value).toBe("");
	});

	it("Close does nothing while an add is out, so its outcome has somewhere to be said", async () => {
		const { ctrl, release } = await held();
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40");
		const pending = ctrl.add();
		await new Promise((r) => setTimeout(r, 0));
		ctrl.closeAdd();
		expect(ctrl.addOpen.value).toBe(true);
		release();
		await pending;
		expect(ctrl.notice.value?.kind).toBe("added");
		ctrl.closeAdd();
		expect(ctrl.addOpen.value).toBe(false);
	});

	it("Private and the direction chosen while the write was out are kept, like the other fields", async () => {
		const { ctrl, release } = await held();
		ctrl.openAdd(d("2026-12-04"));
		fill(ctrl, "6.40");
		const pending = ctrl.add();
		await new Promise((r) => setTimeout(r, 0));
		ctrl.setPrivate(true);
		ctrl.setDirection("in");
		release();
		await pending;
		expect(ctrl.isPrivate.value).toBe(true);
		expect(ctrl.direction.value).toBe("in");
	});

	it("typing in Pick a day takes its mistake away", async () => {
		const { ctrl } = await ready();
		ctrl.pick("nope");
		expect(ctrl.pickError.value).toBe(PICK_NONE);
		ctrl.typePick();
		expect(ctrl.pickError.value).toBeUndefined();
	});
});

describe("the tag list for the pickers (MR-194)", () => {
	it("is read with the page: the tags on the list that aren't archived, in the list's order", async () => {
		const { ctrl } = await ready();
		// The tag list, then the sale events that are on or coming (MR-443).
		expect(ctrl.pickTags.value.map((t) => t.name)).toEqual([
			"bill",
			"gift",
			"subscription",
			"cobweb-clearance",
			"cyber-week",
			"gnome-sale",
		]);
		expect(ctrl.pickTags.value.every((t) => !t.archived)).toBe(true);
	});

	it("is empty before it arrives, and the page doesn't wait for it", async () => {
		let release: () => void = () => {};
		const mock = createMockDataSource({ now: demoNow, as: "admin" });
		const slow: DataSource = {
			...mock,
			definedTags: async () => {
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return mock.definedTags();
			},
		};
		const ctrl = createLedgerController(slow, ids());
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
		expect(ctrl.pickTags.value).toEqual([]);
		release();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(ctrl.pickTags.value).toHaveLength(6);
	});

	it("leaves the page working with no picker when the list can't be read, and keeps what it had on a later failure", async () => {
		let down = true;
		const { ctrl } = await ready({}, (mock) => ({
			...mock,
			definedTags: () => (down ? Promise.reject(new Error("offline")) : mock.definedTags()),
		}));
		expect(ctrl.load.value.kind).toBe("ready");
		expect(ctrl.pickTags.value).toEqual([]);
		down = false;
		await ctrl.start();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(ctrl.pickTags.value).toHaveLength(6);
		down = true;
		await ctrl.start();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(ctrl.pickTags.value).toHaveLength(6);
		expect(ctrl.load.value.kind).toBe("ready");
	});
});

describe("adding for someone else", () => {
	const storedOwner = async (mock: MockDataSource, note: string) => {
		const snapshot = await mock.ledgerSnapshot();
		const entry = snapshot.ledger.entries.find((e) => e.note === note);
		return snapshot.entryFacts.find((f) => f.entryId === entry?.id)?.ownerId;
	};

	const open = async () => {
		const made = await ready();
		made.ctrl.openAdd(d("2026-12-03"));
		return made;
	};

	it("gives the line to the person picked, then goes back to the adder for the next one", async () => {
		const { ctrl, mock } = await open();
		fill(ctrl, "5.00", "Picked coffee");
		ctrl.setOwner("morticia");
		await ctrl.add();
		expect(await storedOwner(mock, "Picked coffee")).toBe("morticia");
		expect(ctrl.ownerId.value).toBe("");
		fill(ctrl, "5.00", "Plain coffee");
		await ctrl.add();
		expect(await storedOwner(mock, "Plain coffee")).toBe("gomez");
	});

	it("shows the person the note's tag names until someone is picked", async () => {
		const { ctrl } = await open();
		expect(ctrl.shownOwner.value).toBe("");
		fill(ctrl, "5.00", "Tagged coffee #morticia");
		expect(ctrl.shownOwner.value).toBe("morticia");
		ctrl.setOwner("gomez");
		expect(ctrl.shownOwner.value).toBe("gomez");
	});

	it("lets the note's tag decide when nobody was picked", async () => {
		const { ctrl, mock } = await open();
		fill(ctrl, "5.00", "Tagged coffee #morticia");
		await ctrl.add();
		expect(await storedOwner(mock, "Tagged coffee #morticia")).toBe("morticia");
	});
});
