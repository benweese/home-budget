import { describe, expect, it, vi } from "vitest";
import { demoNow } from "@home-budget/mocks";
import {
	parseIsoDate,
	type BulkFixAnswer,
	type LedgerSearchQuery,
	type LedgerSearchRow,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource, type MockDataSource } from "../src/data/mock-data-source.ts";
import { createFindFixController, PICK } from "../src/pages/ledger/find/find-fix-controller.ts";

const ids = (): (() => string) => {
	let n = 0;
	return () => `req-${String((n += 1))}`;
};
// A day far past the demo data: "today" never hides a line in these tests.
const NO_LIMIT = parseIsoDate("2999-12-31");
const ALL: LedgerSearchQuery = { q: "", tag: "", envelope: "", direction: "any", offset: 0, limit: 200 };

async function setup(wrap: (mock: MockDataSource) => DataSource = (m) => m) {
	const mock = createMockDataSource({ now: demoNow, as: "admin" });
	const ctrl = createFindFixController(wrap(mock), NO_LIMIT, ids());
	const everything = (await mock.searchLedger(ALL)).rows;
	return { ctrl, mock, everything };
}

/** The first fixable line, and an envelope it can go to other than the one it is in. */
const fixableLine = (rows: readonly LedgerSearchRow[]) => {
	const row = rows.find((r) => r.fix.ok && r.fix.envelopeIds.some((e) => e !== r.envelopeId));
	if (row === undefined || !row.fix.ok) throw new Error("no fixable line in the mock");
	const target = row.fix.envelopeIds.find((e) => e !== row.envelopeId) ?? "";
	return { row, target };
};

/** The form set to the one day of `row`, so a search finds that line. */
const searchDay = async (ctrl: Awaited<ReturnType<typeof setup>>["ctrl"], row: LedgerSearchRow) => {
	ctrl.setField("from", row.date);
	ctrl.setField("to", row.date);
	await ctrl.search();
};

describe("opening and searching", () => {
	it("starts idle, opens on the newest lines with nothing announced", async () => {
		const { ctrl } = await setup();
		expect(ctrl.state.value.kind).toBe("idle");
		const opening = ctrl.open();
		expect(ctrl.state.value.kind).toBe("loading");
		await opening;
		expect(ctrl.state.value.kind).toBe("ready");
		expect(ctrl.rows.value.length).toBe(50);
		expect(ctrl.total.value).toBeGreaterThan(50);
		expect(ctrl.nextOffset.value).toBe(50);
		expect(ctrl.focus.value.seq).toBe(0);
		expect(ctrl.choices.value.length).toBeGreaterThan(0);
	});

	it("opens on today and earlier: a line dated after today is left out until the form asks for it", async () => {
		const made = await setup();
		const dates = made.everything.map((r) => r.date).sort();
		const first = dates.at(0);
		const last = dates.at(-1);
		if (first === undefined || last === undefined || first === last)
			throw new Error("the mock needs two days");
		const ctrl = createFindFixController(made.mock, first, ids());
		await ctrl.open();
		expect(ctrl.form.value.to).toBe(first);
		expect(ctrl.rows.value.length).toBeGreaterThan(0);
		expect(ctrl.rows.value.every((r) => r.date <= first)).toBe(true);
		expect(ctrl.total.value).toBeLessThan(made.everything.length);
	});

	it("a search with a mistake sends nothing and puts focus on the first bad field", async () => {
		const { ctrl } = await setup();
		await ctrl.open();
		const before = ctrl.rows.value;
		ctrl.setField("from", "2026-03-01");
		ctrl.setField("to", "2026-01-01");
		await ctrl.search();
		expect(ctrl.errors.value.to).toBeDefined();
		expect(ctrl.summary.value).toBeDefined();
		expect(ctrl.focus.value).toEqual({ id: "field:to", seq: 1 });
		expect(ctrl.rows.value).toBe(before);
		// Typing in the field clears its mistake and then the summary.
		ctrl.setField("to", "2026-04-01");
		expect(ctrl.errors.value.to).toBeUndefined();
		expect(ctrl.summary.value).toBeUndefined();
	});

	it("a good search replaces the list, clears what was picked and moves focus to the results heading", async () => {
		const { ctrl, everything } = await setup();
		await ctrl.open();
		const { row } = fixableLine(everything);
		await searchDay(ctrl, row);
		expect(ctrl.rows.value.map((r) => r.date)).toEqual(ctrl.rows.value.map(() => row.date));
		expect(ctrl.focus.value.id).toBe("results");
		expect(ctrl.focus.value.seq).toBe(1);
		ctrl.pick(row.id, true);
		await ctrl.search();
		expect(ctrl.picked.value.size).toBe(0);
	});

	it("an error reads as the server's words, and retry reads again", async () => {
		let down = true;
		const { ctrl } = await setup((m) => ({
			...m,
			searchLedger: (q) =>
				down ? Promise.reject(new DataSourceError("Offline for now.")) : m.searchLedger(q),
		}));
		await ctrl.open();
		expect(ctrl.state.value).toEqual({ kind: "error", message: "Offline for now." });
		down = false;
		await ctrl.retry();
		expect(ctrl.state.value.kind).toBe("ready");
	});

	it("an error that is not the data source's says it in plain words", async () => {
		const { ctrl } = await setup((m) => ({ ...m, searchLedger: () => Promise.reject(new Error("boom")) }));
		await ctrl.open();
		expect(ctrl.state.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
	});

	it("Show more adds the next page after the first and never twice", async () => {
		const { ctrl } = await setup();
		await ctrl.open();
		const first = ctrl.rows.value.length;
		await Promise.all([ctrl.more(), ctrl.more()]);
		expect(ctrl.rows.value.length).toBe(first + 50);
		expect(new Set(ctrl.rows.value.map((r) => r.id)).size).toBe(ctrl.rows.value.length);
		expect(ctrl.loadingMore.value).toBe(false);
	});

	it("a failed Show more keeps the list and says so", async () => {
		let fail = false;
		const { ctrl } = await setup((m) => ({
			...m,
			searchLedger: (q) => (fail ? Promise.reject(new Error("x")) : m.searchLedger(q)),
		}));
		await ctrl.open();
		fail = true;
		await ctrl.more();
		expect(ctrl.rows.value.length).toBe(50);
		expect(ctrl.moreError.value).toBe("Couldn't load more lines. Try again.");
		expect(ctrl.state.value.kind).toBe("ready");
	});

	it("an answer that arrives after a newer search is dropped", async () => {
		const resolvers: (() => void)[] = [];
		const { ctrl } = await setup((m) => ({
			...m,
			searchLedger: (q) =>
				new Promise((resolve) => {
					resolvers.push(() => {
						resolve(m.searchLedger(q));
					});
				}),
		}));
		const slow = ctrl.open();
		ctrl.setField("q", "zzzzzz-nothing");
		const quick = ctrl.search();
		resolvers[1]?.();
		await quick;
		expect(ctrl.total.value).toBe(0);
		resolvers[0]?.();
		await slow;
		expect(ctrl.total.value).toBe(0);
	});
});

describe("picking", () => {
	it("pick and pick all only take lines that can be fixed, and Review needs an envelope", async () => {
		const { ctrl, everything } = await setup();
		await ctrl.open();
		const { row } = fixableLine(everything);
		await searchDay(ctrl, row);
		ctrl.pickAll(true);
		expect(ctrl.picked.value.size).toBe(ctrl.fixable().length);
		expect(ctrl.picked.value.size).toBeGreaterThan(0);
		ctrl.pickAll(false);
		expect(ctrl.picked.value.size).toBe(0);
		ctrl.pick(row.id, true);
		expect([...ctrl.picked.value]).toEqual([row.id]);
		ctrl.review();
		expect(ctrl.choiceError.value).toBe("Pick an envelope first, or No envelope.");
		expect(ctrl.focus.value.id).toBe("envelope");
		expect(ctrl.confirm.value).toBeUndefined();
		ctrl.pick(row.id, false);
		expect(ctrl.picked.value.size).toBe(0);
		ctrl.review();
		expect(ctrl.confirm.value).toBeUndefined();
	});

	it("choosing an envelope for a line it is already in says nothing would change", async () => {
		const { ctrl, everything } = await setup();
		await ctrl.open();
		const { row } = fixableLine(everything);
		await searchDay(ctrl, row);
		ctrl.pick(row.id, true);
		ctrl.chooseEnvelope(row.envelopeId);
		ctrl.review();
		expect(ctrl.confirm.value).toBeUndefined();
		expect(ctrl.choiceError.value).toMatch(/^Nothing would change\./);
	});

	it("more than 100 picked is refused in words before anything is sent", async () => {
		const { ctrl, everything } = await setup();
		await ctrl.open();
		const { row } = fixableLine(everything);
		await searchDay(ctrl, row);
		const tooMany = Array.from({ length: 101 }, (_, i) => `led-${String(i)}`);
		ctrl.picked.value = new Set(tooMany);
		ctrl.chooseEnvelope("");
		ctrl.review();
		expect(ctrl.choiceError.value).toBe("Pick at most 100 lines at a time.");
		expect(ctrl.confirm.value).toBeUndefined();
	});
});

describe("the one press", () => {
	async function picked() {
		const made = await setup();
		await made.ctrl.open();
		const { row, target } = fixableLine(made.everything);
		await searchDay(made.ctrl, row);
		made.ctrl.pick(row.id, true);
		made.ctrl.chooseEnvelope(target);
		return { ...made, row, target };
	}

	it("Review opens the question with the first changes and moves focus to it; Keep them closes it and focuses the picker", async () => {
		const { ctrl } = await picked();
		ctrl.review();
		expect(ctrl.confirm.value?.count).toBe(1);
		expect(ctrl.confirm.value?.yesLabel).toBe("Yes, fix them");
		expect(ctrl.focus.value.id).toBe("confirm");
		ctrl.keepThem();
		expect(ctrl.confirm.value).toBeUndefined();
		expect(ctrl.focus.value.id).toBe("envelope");
	});

	it("changing the picks or the envelope closes the question", async () => {
		const { ctrl, target } = await picked();
		ctrl.review();
		ctrl.chooseEnvelope(target);
		expect(ctrl.confirm.value).toBeUndefined();
		ctrl.review();
		ctrl.pickAll(true);
		expect(ctrl.confirm.value).toBeUndefined();
	});

	it("Yes fixes in one request, says so, refreshes the list and offers Undo; Undo puts it back", async () => {
		const { ctrl, mock, row, target } = await picked();
		let presses = 0;
		const watched = createFindFixController(
			{ ...mock, bulkFixEnvelopes: (r) => ((presses += 1), mock.bulkFixEnvelopes(r)) },
			NO_LIMIT,
			ids(),
		);
		await watched.open();
		await searchDay(watched, row);
		watched.pick(row.id, true);
		watched.chooseEnvelope(target);
		watched.review();
		await watched.apply();
		expect(presses).toBe(1);
		expect(watched.outcome.value?.kind).toBe("applied");
		expect(watched.confirm.value).toBeUndefined();
		expect(watched.picked.value.size).toBe(0);
		expect(watched.envelopeChoice.value).toBe(PICK);
		expect(watched.undoable.value).toBeDefined();
		expect(watched.focus.value.id).toBe("status");
		expect(watched.rows.value.find((r) => r.id === row.id)?.envelopeId).toBe(target);
		await watched.undo();
		expect(watched.outcome.value?.kind).toBe("undone");
		expect(watched.undoable.value).toBeUndefined();
		expect(watched.rows.value.find((r) => r.id === row.id)?.envelopeId).toBe(row.envelopeId);
		expect(ctrl.outcome.value).toBeUndefined();
	});

	it("a line changed meanwhile is skipped and counted", async () => {
		const { ctrl, mock, row, target } = await picked();
		ctrl.review();
		await mock.setPrivate({
			entryId: row.id,
			private: false,
			note: "Edited meanwhile",
			requestId: "meanwhile",
		});
		await ctrl.apply();
		const outcome = ctrl.outcome.value;
		expect(outcome?.kind).toBe("applied");
		if (outcome?.kind !== "applied") return;
		expect(outcome.answer.fixed).toBe(0);
		expect(outcome.answer.stale).toBe(1);
		expect(outcome.answer.summary).toBe("Nothing was fixed: 1 changed meanwhile and was skipped.");
		expect(ctrl.undoable.value).toBeUndefined();
		expect(target).not.toBe(row.envelopeId);
	});

	it("a refusal from the server is shown in its words with no Undo", async () => {
		const refused: BulkFixAnswer = { ok: false, message: "That envelope isn't available. Search again." };
		const made = await setup((m) => ({ ...m, bulkFixEnvelopes: () => Promise.resolve(refused) }));
		await made.ctrl.open();
		const { row, target } = fixableLine(made.everything);
		await searchDay(made.ctrl, row);
		made.ctrl.pick(row.id, true);
		made.ctrl.chooseEnvelope(target);
		made.ctrl.review();
		await made.ctrl.apply();
		expect(made.ctrl.outcome.value).toEqual({ kind: "problem", message: refused.message });
		expect(made.ctrl.undoable.value).toBeUndefined();
	});

	it("a lost connection keeps the question and the same request id, so a retry writes once", async () => {
		const sent: string[] = [];
		let down = true;
		const made = await setup((m) => ({
			...m,
			bulkFixEnvelopes: (r) => {
				sent.push(r.requestId);
				return down ? Promise.reject(new Error("offline")) : m.bulkFixEnvelopes(r);
			},
		}));
		await made.ctrl.open();
		const { row, target } = fixableLine(made.everything);
		await searchDay(made.ctrl, row);
		made.ctrl.pick(row.id, true);
		made.ctrl.chooseEnvelope(target);
		made.ctrl.review();
		await made.ctrl.apply();
		expect(made.ctrl.outcome.value).toEqual({
			kind: "problem",
			message: "Couldn't reach the server, so nothing was fixed. Try again.",
		});
		expect(made.ctrl.confirm.value).toBeDefined();
		down = false;
		await made.ctrl.apply();
		expect(sent.length).toBe(2);
		expect(sent[0]).toBe(sent[1]);
		expect(made.ctrl.outcome.value?.kind).toBe("applied");
	});

	it("a press while one is on its way is ignored", async () => {
		const { ctrl, mock } = await picked();
		let presses = 0;
		const made = createFindFixController(
			{ ...mock, bulkFixEnvelopes: (r) => ((presses += 1), mock.bulkFixEnvelopes(r)) },
			NO_LIMIT,
			ids(),
		);
		await made.open();
		const { row, target } = fixableLine((await mock.searchLedger(ALL)).rows);
		await searchDay(made, row);
		made.pick(row.id, true);
		made.chooseEnvelope(target);
		made.review();
		await Promise.all([made.apply(), made.apply()]);
		expect(presses).toBe(1);
		expect(ctrl.applying.value).toBe(false);
	});

	it("a failed Undo says nothing was undone and keeps the Undo", async () => {
		const made = await setup();
		let down = false;
		const ctrl = createFindFixController(
			{
				...made.mock,
				undoBulkFix: (r) => (down ? Promise.reject(new Error("offline")) : made.mock.undoBulkFix(r)),
			},
			NO_LIMIT,
			ids(),
		);
		await ctrl.open();
		const { row, target } = fixableLine(made.everything);
		await searchDay(ctrl, row);
		ctrl.pick(row.id, true);
		ctrl.chooseEnvelope(target);
		ctrl.review();
		await ctrl.apply();
		down = true;
		await ctrl.undo();
		expect(ctrl.outcome.value).toEqual({
			kind: "problem",
			message: "Couldn't reach the server, so nothing was undone. Try again.",
		});
		expect(ctrl.undoable.value).toBeDefined();
	});

	it("when the list can't be read again after a write the rows stay with a stale note", async () => {
		const made = await setup();
		let fail = false;
		const ctrl = createFindFixController(
			{
				...made.mock,
				searchLedger: (q) => (fail ? Promise.reject(new Error("x")) : made.mock.searchLedger(q)),
			},
			NO_LIMIT,
			ids(),
		);
		await ctrl.open();
		const { row, target } = fixableLine(made.everything);
		await searchDay(ctrl, row);
		ctrl.pick(row.id, true);
		ctrl.chooseEnvelope(target);
		ctrl.review();
		fail = true;
		await ctrl.apply();
		expect(ctrl.stale.value).toBe(true);
		expect(ctrl.state.value.kind).toBe("ready");
		expect(ctrl.rows.value.length).toBeGreaterThan(0);
	});

	it("Done clears the result and focuses the results", async () => {
		const { ctrl } = await picked();
		ctrl.review();
		await ctrl.apply();
		ctrl.dismiss();
		expect(ctrl.outcome.value).toBeUndefined();
		expect(ctrl.undoable.value).toBeUndefined();
		expect(ctrl.focus.value.id).toBe("results");
	});
});

describe("Try again, the Ledger behind the panel, and the Undo that stays", () => {
	/** A controller over the mock whose search can be switched off, that tells what was searched and what changed. */
	async function watched() {
		const made = await setup();
		const asked: LedgerSearchQuery[] = [];
		const state = { down: false };
		let changed = 0;
		const ctrl = createFindFixController(
			{
				...made.mock,
				searchLedger: (q) => {
					asked.push(q);
					return state.down ? Promise.reject(new Error("offline")) : made.mock.searchLedger(q);
				},
			},
			NO_LIMIT,
			ids(),
			() => {
				changed += 1;
			},
		);
		const { row, target } = fixableLine(made.everything);
		return { ...made, ctrl, asked, state, row, target, changed: () => changed };
	}
	const press = async (w: Awaited<ReturnType<typeof watched>>) => {
		w.ctrl.pick(w.row.id, true);
		w.ctrl.chooseEnvelope(w.target);
		w.ctrl.review();
		await w.ctrl.apply();
	};

	it("Try again after a failed filtered search runs that search, not the opening one, and puts focus on the results", async () => {
		const w = await watched();
		await w.ctrl.open();
		w.ctrl.setField("q", "zzzzzz-nothing-here");
		w.state.down = true;
		await w.ctrl.search();
		expect(w.ctrl.state.value.kind).toBe("error");
		w.state.down = false;
		await w.ctrl.retry();
		expect(w.asked.at(-1)).toMatchObject({ q: "zzzzzz-nothing-here" });
		expect(w.ctrl.state.value.kind).toBe("ready");
		expect(w.ctrl.total.value).toBe(0);
		expect(w.ctrl.focus.value.id).toBe("results");
	});

	it("Try again after a failed first load still reads the opening list", async () => {
		const w = await watched();
		w.state.down = true;
		await w.ctrl.open();
		w.state.down = false;
		await w.ctrl.retry();
		expect(w.ctrl.rows.value.length).toBe(50);
	});

	it("the stale note's Try again reads the same search again, as far as it was loaded, and clears the note", async () => {
		const w = await watched();
		await w.ctrl.open();
		await searchDay(w.ctrl, w.row);
		w.ctrl.pick(w.row.id, true);
		w.ctrl.chooseEnvelope(w.target);
		w.ctrl.review();
		w.state.down = true;
		await w.ctrl.apply();
		expect(w.ctrl.stale.value).toBe(true);
		w.state.down = false;
		const again = w.ctrl.retry();
		// The list stays on screen while it is read again.
		expect(w.ctrl.state.value.kind).toBe("ready");
		await again;
		expect(w.ctrl.stale.value).toBe(false);
		expect(w.asked.at(-1)).toMatchObject({ from: w.row.date, to: w.row.date });
		expect(w.ctrl.rows.value.every((r) => r.date === w.row.date)).toBe(true);
		expect(w.ctrl.rows.value.find((r) => r.id === w.row.id)?.envelopeId).toBe(w.target);
		// Only the list was read again: the result of the press is still there.
		expect(w.ctrl.outcome.value?.kind).toBe("applied");
	});

	it("tells the Ledger behind the panel after a fix and after an Undo that changed lines, and not otherwise", async () => {
		const w = await watched();
		await w.ctrl.open();
		await searchDay(w.ctrl, w.row);
		expect(w.changed()).toBe(0);
		await press(w);
		expect(w.changed()).toBe(1);
		await w.ctrl.undo();
		expect(w.changed()).toBe(2);
		// A press that fixed nothing (the line changed meanwhile) changes nothing behind the panel.
		w.ctrl.pick(w.row.id, true);
		w.ctrl.chooseEnvelope(w.target);
		w.ctrl.review();
		await w.mock.setPrivate({ entryId: w.row.id, private: false, note: "Edited meanwhile", requestId: "m1" });
		await w.ctrl.apply();
		expect(w.ctrl.outcome.value).toMatchObject({ kind: "applied" });
		expect(w.changed()).toBe(2);
	});

	it("an Undo that put nothing back does not tell the Ledger", async () => {
		const w = await watched();
		await w.ctrl.open();
		await searchDay(w.ctrl, w.row);
		await press(w);
		expect(w.changed()).toBe(1);
		// The line is written to by hand after the press, so the batch's Undo has nothing it may put back.
		await w.mock.setPrivate({ entryId: w.row.id, private: false, note: "Edited after", requestId: "m2" });
		await w.ctrl.undo();
		expect(w.ctrl.outcome.value).toMatchObject({ kind: "undone" });
		expect(w.changed()).toBe(1);
	});

	it("a refused press does not tell the Ledger", async () => {
		const refused: BulkFixAnswer = { ok: false, message: "That envelope isn't available. Search again." };
		const made = await setup();
		let changed = 0;
		const ctrl = createFindFixController(
			{ ...made.mock, bulkFixEnvelopes: () => Promise.resolve(refused) },
			NO_LIMIT,
			ids(),
			() => {
				changed += 1;
			},
		);
		await ctrl.open();
		const { row, target } = fixableLine(made.everything);
		await searchDay(ctrl, row);
		ctrl.pick(row.id, true);
		ctrl.chooseEnvelope(target);
		ctrl.review();
		await ctrl.apply();
		expect(ctrl.outcome.value?.kind).toBe("problem");
		expect(changed).toBe(0);
	});

	it("a refresh that a newer search replaced is not a failure, even when its own read fails", async () => {
		const made = await setup();
		let held: { reject: (e: Error) => void } | undefined;
		let hold = false;
		const ctrl = createFindFixController(
			{
				...made.mock,
				searchLedger: (q) => {
					if (!hold) return made.mock.searchLedger(q);
					hold = false;
					return new Promise((_, reject) => {
						held = { reject };
					});
				},
			},
			NO_LIMIT,
			ids(),
		);
		await ctrl.open();
		const { row, target } = fixableLine(made.everything);
		await searchDay(ctrl, row);
		ctrl.pick(row.id, true);
		ctrl.chooseEnvelope(target);
		ctrl.review();
		hold = true;
		const pressing = ctrl.apply();
		await vi.waitFor(() => {
			expect(held).toBeDefined();
		});
		// The person searches again while the list is being read again.
		ctrl.setField("q", "zzzzzz-nothing-here");
		await ctrl.search();
		held?.reject(new Error("offline"));
		await pressing;
		expect(ctrl.stale.value).toBe(false);
		expect(ctrl.state.value.kind).toBe("ready");
		expect(ctrl.total.value).toBe(0);
	});

	it("the batch's Undo stays through a new search and a new question, until Done", async () => {
		const w = await watched();
		await w.ctrl.open();
		await searchDay(w.ctrl, w.row);
		await press(w);
		const batch = w.ctrl.undoable.value;
		expect(batch).toBeDefined();
		w.ctrl.setField("q", "zzzzzz-nothing-here");
		await w.ctrl.search();
		expect(w.ctrl.undoable.value).toBe(batch);
		expect(w.ctrl.outcome.value?.kind).toBe("applied");
		await w.ctrl.undo();
		expect(w.ctrl.outcome.value?.kind).toBe("undone");
		expect(w.ctrl.undoable.value).toBeUndefined();
	});

	it("opening a question after a press keeps the result and its Undo too", async () => {
		const w = await watched();
		await w.ctrl.open();
		await searchDay(w.ctrl, w.row);
		await press(w);
		w.ctrl.pick(w.row.id, true);
		w.ctrl.chooseEnvelope(w.row.envelopeId);
		w.ctrl.review();
		expect(w.ctrl.confirm.value).toBeDefined();
		expect(w.ctrl.outcome.value?.kind).toBe("applied");
		expect(w.ctrl.undoable.value).toBeDefined();
	});
});
