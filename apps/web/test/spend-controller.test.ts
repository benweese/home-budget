import { beforeEach, describe, expect, it } from "vitest";
import { partnerCheck } from "@home-budget/core";
import { demoNow, partnerSnapshot } from "@home-budget/mocks";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource, type MockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createSpendController } from "../src/pages/spend/spend-controller.ts";
import { changeToasts, clearToasts, pressUndo } from "../src/toast/toasts.ts";

const ids = (): (() => string) => {
	let n = 0;
	return () => `req-${String((n += 1))}`;
};

/** A controller on a source (the mock by default), already loaded. `mock` is the mock it was built from. */
async function ready(options: MockOptions = {}, wrap: (mock: MockDataSource) => DataSource = (m) => m) {
	const mock = createMockDataSource(options);
	const ctrl = createSpendController(wrap(mock), ids());
	await ctrl.start();
	return { ctrl, mock };
}

const fill = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"], amount: string, note = "shoes"): void => {
	ctrl.setAmount(amount);
	ctrl.setNote(note);
};

describe("loading", () => {
	it("starts as loading, then ready with the page's view model", async () => {
		const ctrl = createSpendController(createMockDataSource(), ids());
		expect(ctrl.load.value.kind).toBe("loading");
		await ctrl.start();
		const state = ctrl.load.value;
		if (state.kind !== "ready") throw new Error("not ready");
		expect(state.home.admin.name).toBe("Gomez");
		expect(ctrl.day.value).toBe(state.home.today);
	});

	it("an unreachable source is an error with its words, and a retry can recover", async () => {
		const { ctrl } = await ready({ scenario: "error" });
		expect(ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource();
		const flaky: DataSource = {
			...good,
			partnerSnapshot: (() => {
				let calls = 0;
				return () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.partnerSnapshot());
			})(),
		};
		const retry = createSpendController(flaky, ids());
		await retry.start();
		expect(retry.load.value.kind).toBe("error");
		if (retry.load.value.kind === "error") expect(retry.load.value.message).toContain("Check the connection");
		await retry.start();
		expect(retry.load.value.kind).toBe("ready");
	});

	it("the loading scenario never leaves loading", async () => {
		const ctrl = createSpendController(createMockDataSource({ scenario: "loading" }), ids());
		void ctrl.start();
		await new Promise((r) => setTimeout(r, 20));
		expect(ctrl.load.value.kind).toBe("loading");
	});
});

describe("check", () => {
	it("a bad amount stops before the core is asked, with the core's words on the field", async () => {
		const { ctrl } = await ready();
		fill(ctrl, "abc");
		ctrl.check();
		expect(ctrl.amountError.value).toBe("Enter an amount in dollars and cents, like 12.50.");
		expect(ctrl.checked.value).toBeUndefined();
		// Stopped here: the core was never asked, so it has no problems of its own to add.
		expect(ctrl.problems.value).toEqual([]);
		ctrl.setAmount("1");
		expect(ctrl.amountError.value).toBeUndefined();
	});

	it("picking a day with no day chosen is a field error", async () => {
		const { ctrl } = await ready();
		fill(ctrl, "5");
		ctrl.setWhen("pick");
		ctrl.setDay("");
		ctrl.check();
		expect(ctrl.dayError.value).toBe("Pick a day.");
		expect(ctrl.checked.value).toBeUndefined();
		expect(ctrl.problems.value).toEqual([]);
	});

	it("Today checks today; Pick a day checks that day", async () => {
		const { ctrl } = await ready();
		fill(ctrl, "40");
		ctrl.check();
		expect(ctrl.checked.value?.request).toEqual({ amountCents: 4_000, note: "shoes", date: "2026-12-03" });
		ctrl.setWhen("pick");
		ctrl.setDay("2026-12-05");
		ctrl.check();
		expect(ctrl.checked.value?.request.date).toBe("2026-12-05");
	});

	it("the picked envelope goes in the request; No envelope leaves it out", async () => {
		const { ctrl } = await ready();
		fill(ctrl, "10");
		ctrl.setEnvelope("shopping");
		ctrl.check();
		expect(ctrl.checked.value?.request.envelopeId).toBe("shopping");
		ctrl.setEnvelope("");
		ctrl.check();
		expect(ctrl.checked.value?.request).not.toHaveProperty("envelopeId");
	});

	it("a day the core refuses comes back as problems, not an answer", async () => {
		const { ctrl } = await ready();
		fill(ctrl, "10");
		ctrl.setWhen("pick");
		ctrl.setDay("2020-01-01");
		ctrl.check();
		expect(ctrl.checked.value).toBeUndefined();
		expect(ctrl.problems.value).toEqual(["That day is too far back to add here."]);
	});

	it("every scenario reaches the answer it is built for", async () => {
		const cases = [
			["stale", "4000", "ask"],
			["lock", "2000", "no"],
		] as const;
		for (const [scenario, amount, answer] of cases) {
			const { ctrl } = await ready({ scenario });
			fill(ctrl, amount);
			ctrl.check();
			expect(ctrl.checked.value?.answer.answer).toBe(answer);
		}
		const over = await ready({ scenario: "over" });
		fill(over.ctrl, "30", "snacks");
		over.ctrl.setEnvelope("groceries");
		over.ctrl.check();
		expect(over.ctrl.checked.value?.answer.answer).toBe("pull");
		const unknown = await ready({ scenario: "unknown" });
		fill(unknown.ctrl, "30", "gift");
		unknown.ctrl.setWhen("pick");
		unknown.ctrl.setDay("2027-03-20");
		unknown.ctrl.check();
		expect(unknown.ctrl.checked.value?.answer.answer).toBe("unknown");
	});

	it("editing anything clears the answer, so a stale answer is never added", async () => {
		const { ctrl } = await ready();
		fill(ctrl, "40");
		ctrl.check();
		expect(ctrl.checked.value).toBeDefined();
		ctrl.setNote("boots");
		expect(ctrl.checked.value).toBeUndefined();
		ctrl.check();
		ctrl.setWhen("pick");
		expect(ctrl.checked.value).toBeUndefined();
		ctrl.check();
		ctrl.setEnvelope("shopping");
		expect(ctrl.checked.value).toBeUndefined();
		ctrl.check();
		ctrl.setDay("2026-12-04");
		expect(ctrl.checked.value).toBeUndefined();
	});

	it("each new answer gets a new seq, so the page moves focus to it", async () => {
		const { ctrl } = await ready();
		fill(ctrl, "40");
		ctrl.check();
		const first = ctrl.checked.value?.seq ?? 0;
		ctrl.check();
		expect(ctrl.checked.value?.seq).toBeGreaterThan(first);
	});
});

describe("pull offers", () => {
	const over = async () => {
		const made = await ready({ scenario: "over" });
		fill(made.ctrl, "30", "snacks");
		made.ctrl.setEnvelope("groceries");
		made.ctrl.check();
		return made;
	};

	it("accepting shows the plan with the pull; Add it writes the entry and the move", async () => {
		const { ctrl, mock } = await over();
		const offer = ctrl.checked.value?.view.offers.at(0);
		if (offer === undefined) throw new Error("no offer");
		const before = ctrl.checked.value?.seq ?? 0;
		ctrl.acceptPull(offer);
		expect(ctrl.checked.value?.seq).toBeGreaterThan(before);
		expect(ctrl.checked.value?.view.pull?.fromEnvelopeId).toBe(offer.fromEnvelopeId);
		await ctrl.add();
		expect(ctrl.notice.value?.kind).toBe("added");
		expect(mock.writes()).toHaveLength(1);
		expect(mock.moves()).toHaveLength(1);
	});

	it("No thanks is Yes, and Add it writes the entry with no move", async () => {
		const { ctrl, mock } = await over();
		ctrl.declinePull();
		expect(ctrl.checked.value?.view.heading).toBe("Yes");
		await ctrl.add();
		expect(mock.writes()).toHaveLength(1);
		expect(mock.moves()).toHaveLength(0);
	});

	it("Add it does nothing while an offer waits for a choice", async () => {
		const { ctrl, mock } = await over();
		await ctrl.add();
		expect(ctrl.notice.value).toBeUndefined();
		expect(mock.writes()).toHaveLength(0);
	});
});

describe("the place of a purchase (MR-182)", () => {
	it("starts on the household's default place (empty), and a check for another place is taxed at that place's rate", async () => {
		const { ctrl } = await ready();
		expect(ctrl.placeId.value).toBe("");
		fill(ctrl, "40");
		ctrl.check();
		expect(ctrl.checked.value?.answer.price).toMatchObject({ placeId: "lincoln-ne", taxCents: 290 });
		ctrl.setPlace("sioux-falls-sd");
		expect(ctrl.checked.value).toBeUndefined();
		ctrl.check();
		expect(ctrl.checked.value?.request).toMatchObject({ placeId: "sioux-falls-sd" });
		expect(ctrl.checked.value?.answer.price).toMatchObject({ placeId: "sioux-falls-sd", taxCents: 248 });
	});

	it("Add it writes the total at that place, and the next purchase starts on the default place again", async () => {
		const { ctrl, mock } = await ready();
		fill(ctrl, "40");
		ctrl.setPlace("omaha-ne");
		ctrl.check();
		await ctrl.add();
		expect(mock.writes().map((w) => w.plan.entry.amountCents)).toEqual([-4_280]);
		expect(ctrl.placeId.value).toBe("");
	});

	it("a household with no sales tax never sends a place, even one left over", async () => {
		const { ctrl } = await ready({ tax: "off" });
		fill(ctrl, "40");
		ctrl.setPlace("omaha-ne");
		ctrl.check();
		expect(ctrl.checked.value?.request).not.toHaveProperty("placeId");
		expect(ctrl.checked.value?.answer.price.kind).toBe("none");
	});
});

describe("Add it", () => {
	it("writes, clears the form and the answer, says so, and the page shows the new entry", async () => {
		const { ctrl, mock } = await ready();
		fill(ctrl, "40");
		ctrl.check();
		await ctrl.add();
		expect(ctrl.notice.value).toEqual({
			kind: "added",
			text: 'Added $42.90 ($40.00 plus $2.90 sales tax) for "shoes" on Thu, Dec 3.',
			undoEntryId: "new-1",
		});
		expect(ctrl.noticeSeq.value).toBe(1);
		expect(ctrl.checked.value).toBeUndefined();
		expect([ctrl.amount.value, ctrl.note.value, ctrl.when.value, ctrl.envelopeId.value]).toEqual([
			"",
			"",
			"today",
			"",
		]);
		expect(mock.writes()).toHaveLength(1);
		expect(ctrl.adding.value).toBe(false);
	});

	it("a missing note blocks it with the core's words (nothing is written)", async () => {
		const { ctrl, mock } = await ready();
		fill(ctrl, "40", "");
		ctrl.check();
		expect(ctrl.checked.value?.view.addProblems).toEqual([
			"Add a short note first, so you know what it was.",
		]);
		await ctrl.add();
		expect(mock.writes()).toHaveLength(0);
		expect(ctrl.notice.value).toBeUndefined();
	});

	it("a No asks 'Already spent it? Log it anyway?' first; Cancel backs out, confirming writes", async () => {
		const { ctrl, mock } = await ready({ scenario: "lock" });
		fill(ctrl, "20");
		ctrl.check();
		await ctrl.add();
		expect(ctrl.confirmingLog.value).toBe(true);
		expect(mock.writes()).toHaveLength(0);
		ctrl.cancelLog();
		expect(ctrl.confirmingLog.value).toBe(false);
		await ctrl.add();
		await ctrl.add(true);
		expect(mock.writes()).toHaveLength(1);
	});

	it("a double press reaches the server once, while the first is still on its way", async () => {
		let calls = 0;
		const { ctrl, mock } = await ready({}, (m) => ({
			...m,
			addEntry: async (request) => {
				calls += 1;
				await new Promise((r) => setTimeout(r, 10));
				return m.addEntry(request);
			},
		}));
		fill(ctrl, "40");
		ctrl.check();
		const first = ctrl.add();
		expect(ctrl.adding.value).toBe(true);
		await Promise.all([first, ctrl.add()]);
		expect(calls).toBe(1);
		expect(mock.writes()).toHaveLength(1);
		expect(ctrl.adding.value).toBe(false);
	});

	it("after a No is confirmed, any outcome that isn't a write leaves the question closed", async () => {
		expect((await ready({ scenario: "lock" })).ctrl.confirmingLog.value).toBe(false);
		const yes = partnerCheck(
			partnerSnapshot(),
			{ amountCents: 2_000, note: "shoes", date: "2026-12-03" },
			demoNow,
		);
		if (!yes.ok) throw new Error("no answer");
		const outcomes: ((m: MockDataSource) => DataSource)[] = [
			(m) => ({ ...m, addEntry: () => Promise.reject(new Error("offline")) }),
			(m) => ({ ...m, addEntry: () => Promise.resolve({ kind: "problem", problems: ["Nope."] }) }),
			(m) => ({
				...m,
				addEntry: () => Promise.resolve({ kind: "changed", message: "Changed.", check: yes }),
			}),
		];
		for (const wrap of outcomes) {
			const { ctrl } = await ready({ scenario: "lock" }, wrap);
			fill(ctrl, "20");
			ctrl.check();
			await ctrl.add();
			expect(ctrl.confirmingLog.value).toBe(true);
			await ctrl.add(true);
			expect(ctrl.confirmingLog.value).toBe(false);
			expect(ctrl.notice.value).toBeDefined();
		}
		// Editing the form closes it too.
		const { ctrl } = await ready({ scenario: "lock" });
		fill(ctrl, "20");
		ctrl.check();
		await ctrl.add();
		ctrl.setNote("boots");
		expect(ctrl.confirmingLog.value).toBe(false);
	});

	it("a double press writes once", async () => {
		const { ctrl, mock } = await ready();
		fill(ctrl, "40");
		ctrl.check();
		await Promise.all([ctrl.add(), ctrl.add()]);
		expect(mock.writes()).toHaveLength(1);
	});

	it("a retry after a lost reply reuses the request id, so the entry is written once", async () => {
		const seen: string[] = [];
		let failNext = true;
		const { ctrl, mock } = await ready({}, (m) => ({
			...m,
			addEntry: async (request) => {
				seen.push(request.requestId);
				const result = await m.addEntry(request);
				if (failNext) {
					failNext = false;
					throw new DataSourceError("The reply got lost.");
				}
				return result;
			},
		}));
		fill(ctrl, "40");
		ctrl.check();
		await ctrl.add();
		expect(ctrl.notice.value).toEqual({ kind: "problem", problems: ["The reply got lost."] });
		expect(ctrl.checked.value).toBeDefined();
		await ctrl.add();
		expect(ctrl.notice.value?.kind).toBe("added");
		expect(new Set(seen).size).toBe(1);
		expect(mock.writes()).toHaveLength(1);
	});

	it("an unreachable server says nothing was added and keeps the answer", async () => {
		const { ctrl } = await ready({}, (m) => ({ ...m, addEntry: () => Promise.reject(new Error("offline")) }));
		fill(ctrl, "40");
		ctrl.check();
		await ctrl.add();
		expect(ctrl.notice.value).toEqual({
			kind: "problem",
			problems: ["Couldn't reach the server, so nothing was added. Try again."],
		});
		expect(ctrl.checked.value).toBeDefined();
	});

	it("when the numbers changed, nothing is written and the new answer replaces the old", async () => {
		const answer = partnerCheck(
			partnerSnapshot(),
			{ amountCents: 3_000, note: "snacks", date: "2026-12-03" },
			demoNow,
		);
		if (!answer.ok) throw new Error("no answer");
		const { ctrl, mock } = await ready({ scenario: "over" }, (m) => ({
			...m,
			addEntry: () => Promise.resolve({ kind: "changed", message: "The envelopes changed.", check: answer }),
		}));
		fill(ctrl, "30", "snacks");
		ctrl.setEnvelope("groceries");
		ctrl.check();
		const offer = ctrl.checked.value?.view.offers.at(0);
		if (offer === undefined) throw new Error("no offer");
		ctrl.acceptPull(offer);
		await ctrl.add();
		expect(ctrl.notice.value).toEqual({ kind: "changed", text: "The envelopes changed." });
		expect(ctrl.checked.value?.choice).toEqual({ kind: "open" });
		expect(ctrl.checked.value?.answer).toBe(answer);
		expect(mock.writes()).toHaveLength(0);
	});
});

describe("needs a note", () => {
	it("saving writes the note and the row leaves the list", async () => {
		const { ctrl } = await ready();
		const state = ctrl.load.value;
		if (state.kind !== "ready") throw new Error("not ready");
		const row = state.home.needsNote.at(0);
		if (row === undefined) throw new Error("no row");
		const count = state.home.needsNote.length;
		ctrl.setNoteDraft(row.entryId, "swim lessons");
		await ctrl.saveNote(row);
		expect(ctrl.noteNotice.value).toBe(`Saved: ${row.app} - swim lessons`);
		expect(ctrl.noteNoticeSeq.value).toBe(1);
		const after = ctrl.load.value;
		if (after.kind !== "ready") throw new Error("not ready");
		expect(after.home.needsNote).toHaveLength(count - 1);
		expect(after.home.needsNote.map((r) => r.entryId)).not.toContain(row.entryId);
	});

	it("an empty box is the core's problem on that row, and the row stays", async () => {
		const { ctrl } = await ready();
		const state = ctrl.load.value;
		if (state.kind !== "ready") throw new Error("not ready");
		const row = state.home.needsNote.at(0);
		if (row === undefined) throw new Error("no row");
		await ctrl.saveNote(row);
		expect(ctrl.noteErrors.value[row.entryId]).toBe("Type what it was for.");
		expect(ctrl.noteNotice.value).toBeUndefined();
		expect(ctrl.savingNote.value).toBeUndefined();
	});

	it("an unreachable server is said on the row", async () => {
		const { ctrl } = await ready({}, (m) => ({ ...m, saveNote: () => Promise.reject(new Error("offline")) }));
		const state = ctrl.load.value;
		if (state.kind !== "ready") throw new Error("not ready");
		const row = state.home.needsNote.at(0);
		if (row === undefined) throw new Error("no row");
		ctrl.setNoteDraft(row.entryId, "x");
		await ctrl.saveNote(row);
		expect(ctrl.noteErrors.value[row.entryId]).toBe(
			"Couldn't reach the server, so the note wasn't saved. Try again.",
		);
	});
});

describe("after a write or a changed answer", () => {
	it("a 'changed' reply reads the numbers again, so the next Check starts from fresh ones", async () => {
		const answer = partnerCheck(
			partnerSnapshot(),
			{ amountCents: 3_000, note: "snacks", date: "2026-12-03" },
			demoNow,
		);
		if (!answer.ok) throw new Error("no answer");
		let reads = 0;
		const { ctrl } = await ready({}, (m) => ({
			...m,
			partnerSnapshot: () => {
				reads += 1;
				// The second read is the fresh one: the numbers have gone stale in the meantime.
				return reads === 1
					? m.partnerSnapshot()
					: createMockDataSource({ scenario: "stale" }).partnerSnapshot();
			},
			addEntry: () => Promise.resolve({ kind: "changed", message: "The budget changed.", check: answer }),
		}));
		fill(ctrl, "30", "snacks");
		ctrl.check();
		await ctrl.add();
		expect(reads).toBe(2);
		const state = ctrl.load.value;
		if (state.kind !== "ready") throw new Error("not ready");
		expect(state.home.banner).toBeDefined();
		// Checking again now uses the fresh numbers: stale ones answer Ask.
		ctrl.setAmount("40");
		ctrl.check();
		expect(ctrl.checked.value?.answer.answer).toBe("ask");
	});

	it("a reply that comes after the person has moved on doesn't replace what they are looking at", async () => {
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const { ctrl, mock } = await ready({}, (m) => ({
			...m,
			addEntry: async (request) => {
				await gate;
				return m.addEntry(request);
			},
		}));
		fill(ctrl, "40", "shoes");
		ctrl.check();
		const pending = ctrl.add();
		// While it is on its way: a new amount and a new Check.
		ctrl.setAmount("12");
		ctrl.setNote("lunch");
		ctrl.check();
		const newer = ctrl.checked.value;
		release();
		await pending;
		expect(mock.writes()).toHaveLength(1);
		expect(ctrl.notice.value?.kind).toBe("added");
		expect(ctrl.checked.value).toBe(newer);
		expect([ctrl.amount.value, ctrl.note.value]).toEqual(["12", "lunch"]);
	});

	it("a failure that comes after the person has moved on is not shown over the new answer", async () => {
		let fail: () => void = () => undefined;
		const gate = new Promise<void>((_, reject) => {
			fail = () => {
				reject(new Error("offline"));
			};
		});
		const { ctrl } = await ready({}, (m) => ({
			...m,
			addEntry: async () => {
				await gate;
				return { kind: "problem", problems: ["x"] };
			},
		}));
		fill(ctrl, "40", "shoes");
		ctrl.check();
		const pending = ctrl.add();
		ctrl.setAmount("12");
		ctrl.check();
		fail();
		await pending;
		expect(ctrl.notice.value).toBeUndefined();
		expect(ctrl.checked.value).toBeDefined();
	});

	it("says so when the numbers can't be read again after an entry was added", async () => {
		let reads = 0;
		const { ctrl, mock } = await ready({}, (m) => ({
			...m,
			partnerSnapshot: () => {
				reads += 1;
				return reads === 1 ? m.partnerSnapshot() : Promise.reject(new Error("offline"));
			},
		}));
		fill(ctrl, "40");
		ctrl.check();
		await ctrl.add();
		expect(mock.writes()).toHaveLength(1);
		const notice = ctrl.notice.value;
		expect(notice?.kind === "added" ? notice.text : "").toBe(
			'Added $42.90 ($40.00 plus $2.90 sales tax) for "shoes" on Thu, Dec 3. The numbers below may be out of date: reload the page.',
		);
	});

	it("says so when the list can't be read again after a note was saved", async () => {
		let reads = 0;
		const { ctrl } = await ready({}, (m) => ({
			...m,
			partnerSnapshot: () => {
				reads += 1;
				return reads === 1 ? m.partnerSnapshot() : Promise.reject(new Error("offline"));
			},
		}));
		const state = ctrl.load.value;
		if (state.kind !== "ready") throw new Error("not ready");
		const row = state.home.needsNote.at(0);
		if (row === undefined) throw new Error("no row");
		ctrl.setNoteDraft(row.entryId, "swim lessons");
		await ctrl.saveNote(row);
		expect(ctrl.noteNotice.value).toBe(
			`Saved: ${row.app} - swim lessons. The numbers below may be out of date: reload the page.`,
		);
	});

	it("a Check that can't run says which field to fix, with a new count each time", async () => {
		const { ctrl } = await ready();
		fill(ctrl, "abc");
		ctrl.check();
		expect(ctrl.invalid.value).toEqual({ field: "amount", seq: 1 });
		ctrl.check();
		expect(ctrl.invalid.value).toEqual({ field: "amount", seq: 2 });
		fill(ctrl, "5");
		ctrl.setWhen("pick");
		ctrl.setDay("");
		ctrl.check();
		expect(ctrl.invalid.value).toEqual({ field: "day", seq: 3 });
	});
});

describe("Recently added and Undo", () => {
	const rowIds = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"]): string[] => {
		const state = ctrl.load.value;
		return state.kind === "ready" ? state.recent.rows.map((r) => r.entryId) : [];
	};

	it("starts empty on the ordinary day, and has the seeded rows in the recent scenario", async () => {
		expect(rowIds((await ready()).ctrl)).toEqual([]);
		expect(rowIds((await ready({ scenario: "recent" })).ctrl)).toEqual([
			"recent-socks",
			"recent-tea",
			"recent-lunch",
			"recent-bus",
			"recent-train",
		]);
	});

	it("Add it puts the entry on the list at once and offers Undo for it in the message", async () => {
		const { ctrl } = await ready();
		fill(ctrl, "15", "socks");
		ctrl.check();
		await ctrl.add();
		expect(rowIds(ctrl)).toEqual(["new-1"]);
		expect(ctrl.notice.value).toMatchObject({ kind: "added", undoEntryId: "new-1" });
	});

	it("Undo from the message archives it, says so in the same box, and the list is empty again", async () => {
		const { ctrl, mock } = await ready();
		fill(ctrl, "15", "socks");
		ctrl.check();
		await ctrl.add();
		const seq = ctrl.noticeSeq.value;
		await ctrl.undo("new-1", "notice");
		expect(ctrl.notice.value).toEqual({
			kind: "undone",
			text: "Undone. The entry is archived, not deleted.",
		});
		expect(ctrl.noticeSeq.value).toBe(seq + 1);
		expect(ctrl.listNoticeSeq.value).toBe(0);
		expect(rowIds(ctrl)).toEqual([]);
		expect(ctrl.undoing.value).toBeUndefined();
		expect((await mock.partnerSnapshot()).ledger.entries.some((e) => e.id === "new-1")).toBe(false);
	});

	it("Undo from the list says so in the list's own box", async () => {
		const { ctrl } = await ready({ scenario: "recent" });
		await ctrl.undo("recent-socks", "list");
		expect(ctrl.listNotice.value).toMatchObject({ kind: "undone" });
		expect(ctrl.listNoticeSeq.value).toBe(1);
		expect(ctrl.notice.value).toBeUndefined();
		expect(rowIds(ctrl)).not.toContain("recent-socks");
	});

	it("a locked or changed entry is refused in the server's words and stays on the list", async () => {
		const { ctrl } = await ready({ scenario: "recent" });
		await ctrl.undo("recent-lunch", "list");
		expect(ctrl.listNotice.value).toEqual({
			kind: "undo-refused",
			text: "The bank has already posted this one and reconcile locked it, so it can't be undone.",
		});
		await ctrl.undo("recent-bus", "list");
		expect(ctrl.listNotice.value).toMatchObject({ kind: "undo-refused" });
		expect(rowIds(ctrl)).toContain("recent-lunch");
	});

	it("an entry that got locked between the message and the press is refused there", async () => {
		const { ctrl, mock } = await ready();
		fill(ctrl, "15", "socks");
		ctrl.check();
		await ctrl.add();
		// Somebody else took it back first: the press is refused as already undone.
		await mock.undo("new-1", "other-press");
		await ctrl.undo("new-1", "notice");
		expect(ctrl.notice.value).toMatchObject({ kind: "undo-refused", text: "That was already undone." });
	});

	it("no Undo is offered when the list says the entry can't be undone, or couldn't be read again", async () => {
		const { ctrl } = await ready({ as: "member" }, (m) => ({
			...m,
			partnerSnapshot: async () => {
				const snapshot = await m.partnerSnapshot();
				return { ...snapshot, added: (snapshot.added ?? []).map((a) => ({ ...a, changedSince: true })) };
			},
		}));
		fill(ctrl, "15", "socks");
		ctrl.check();
		await ctrl.add();
		expect(ctrl.notice.value).toEqual({
			kind: "added",
			text: 'Added $16.09 ($15.00 plus $1.09 sales tax) for "socks" on Thu, Dec 3.',
		});
	});

	it("an Undo that can't reach the server says nothing was undone, and the press can be tried again", async () => {
		let down = false;
		const { ctrl } = await ready({ scenario: "recent" }, (m) => ({
			...m,
			undo: (id: string, requestId: string) =>
				down ? Promise.reject(new DataSourceError("")) : m.undo(id, requestId),
		}));
		down = true;
		await ctrl.undo("recent-socks", "list");
		expect(ctrl.listNotice.value).toEqual({
			kind: "problem",
			problems: ["Couldn't reach the server, so nothing was undone. Try again."],
		});
		expect(ctrl.undoing.value).toBeUndefined();
		down = false;
		await ctrl.undo("recent-socks", "list");
		expect(ctrl.listNotice.value).toMatchObject({ kind: "undone" });
	});

	it("a second press while one is on its way does nothing", async () => {
		let calls = 0;
		const { ctrl } = await ready({ scenario: "recent" }, (m) => ({
			...m,
			undo: async (id: string, requestId: string) => {
				calls += 1;
				await Promise.resolve();
				return m.undo(id, requestId);
			},
		}));
		const first = ctrl.undo("recent-socks", "list");
		expect(ctrl.undoing.value).toBe("recent-socks");
		await ctrl.undo("recent-tea", "list");
		await first;
		expect(calls).toBe(1);
	});

	it("when the list can't be read again after an Undo, it says so and keeps the rows; Try again reloads", async () => {
		let broken = false;
		const { ctrl } = await ready({ scenario: "recent" }, (m) => ({
			...m,
			partnerSnapshot: () => (broken ? Promise.reject(new DataSourceError("")) : m.partnerSnapshot()),
		}));
		broken = true;
		await ctrl.undo("recent-socks", "list");
		expect(ctrl.recentError.value).toBe("Couldn't reload the list. Check the connection and try again.");
		expect(ctrl.listNotice.value).toEqual({
			kind: "undone",
			text: "Undone. The entry is archived, not deleted. The numbers below may be out of date: reload the page.",
		});
		expect(rowIds(ctrl)).toContain("recent-socks");
		broken = false;
		await ctrl.reloadRecent();
		expect(ctrl.recentError.value).toBeUndefined();
		expect(rowIds(ctrl)).not.toContain("recent-socks");
		expect(ctrl.recentLoading.value).toBe(false);
	});

	it("a retry of an Undo that never got an answer reuses its request id; a new press after an answer uses a new one", async () => {
		const seen: string[] = [];
		let down = true;
		const { ctrl } = await ready({ scenario: "recent" }, (m) => ({
			...m,
			undo: (id: string, requestId: string) => {
				seen.push(requestId);
				return down ? Promise.reject(new DataSourceError("")) : m.undo(id, requestId);
			},
		}));
		await ctrl.undo("recent-socks", "list");
		await ctrl.undo("recent-socks", "list");
		down = false;
		await ctrl.undo("recent-socks", "list");
		expect(new Set(seen).size).toBe(1);
		expect(seen).toHaveLength(3);
		// It was answered, so the next press (another entry, or a retry of this one) is a new press.
		await ctrl.undo("recent-tea", "list");
		expect(seen.at(-1)).not.toBe(seen.at(0));
	});

	it("what the list said about an Undo is cleared when a new Check, Add it or load starts", async () => {
		const { ctrl } = await ready({ scenario: "recent" });
		await ctrl.undo("recent-socks", "list");
		expect(ctrl.listNotice.value).toBeDefined();
		fill(ctrl, "15", "hat");
		expect(ctrl.listNotice.value).toBeUndefined();
		await ctrl.undo("recent-tea", "list");
		await ctrl.undo("recent-lunch", "list");
		expect(ctrl.listNotice.value).toBeDefined();
		ctrl.check();
		expect(ctrl.listNotice.value).toBeUndefined();
		await ctrl.undo("recent-lunch", "list");
		await ctrl.add();
		await ctrl.undo("recent-lunch", "list");
		await ctrl.start();
		expect(ctrl.listNotice.value).toBeUndefined();
	});
});

describe("Move money", () => {
	type Ctrl = Awaited<ReturnType<typeof ready>>["ctrl"];
	const pick = (ctrl: Ctrl, from: string, to: string, amount: string): void => {
		ctrl.setMoveFrom(from);
		ctrl.setMoveTo(to);
		ctrl.setMoveAmount(amount);
	};
	const cards = (ctrl: Ctrl): Record<string, number | undefined> => {
		const state = ctrl.load.value;
		if (state.kind !== "ready") throw new Error("not ready");
		return Object.fromEntries(state.home.envelopes.cards.map((c) => [c.id, c.leftCents]));
	};

	it("starts empty, and offers only the weekly envelopes she may use", async () => {
		const { ctrl } = await ready();
		expect([ctrl.moveFrom.value, ctrl.moveTo.value, ctrl.moveAmount.value]).toEqual(["", "", ""]);
		expect(ctrl.moveNotice.value).toBeUndefined();
		const state = ctrl.load.value;
		if (state.kind !== "ready") throw new Error("not ready");
		expect(state.home.moveForm.options.map((o) => o.value)).toEqual(["groceries", "shopping", "eatingout"]);
	});

	it("moves money, says so, resets the form and shows the new amounts on the cards", async () => {
		const { ctrl, mock } = await ready();
		const before = cards(ctrl);
		pick(ctrl, "shopping", "eatingout", "10");
		await ctrl.move();
		expect(ctrl.moveNotice.value).toEqual({
			kind: "moved",
			text: "Moved $10.00 from Shopping to Eating out.",
		});
		expect(ctrl.moveNoticeSeq.value).toBe(1);
		expect([ctrl.moveFrom.value, ctrl.moveTo.value, ctrl.moveAmount.value]).toEqual(["", "", ""]);
		expect(mock.moves().map((m) => [m.from, m.to, m.cents, m.madeOn])).toEqual([
			["shopping", "eatingout", 1_000, "2026-12-03"],
		]);
		const after = cards(ctrl);
		expect(after["shopping"]).toBe((before["shopping"] ?? 0) - 1_000);
		expect(after["eatingout"]).toBe((before["eatingout"] ?? 0) + 1_000);
		expect(ctrl.moving.value).toBe(false);
	});

	it("each kind of bad input is said on its own field, writes nothing, and moves focus to the first", async () => {
		const { ctrl, mock } = await ready();
		await ctrl.move();
		expect(ctrl.moveErrors.value).toEqual({
			from: "Pick the envelope to take it from.",
			to: "Pick the envelope to put it in.",
			amount: "Enter an amount in dollars and cents, like 12.50.",
		});
		expect(ctrl.moveFocus.value).toEqual({ field: "from", seq: 1 });
		pick(ctrl, "shopping", "shopping", "5");
		await ctrl.move();
		expect(ctrl.moveErrors.value).toEqual({ to: "Pick a different envelope to put it in." });
		expect(ctrl.moveFocus.value).toEqual({ field: "to", seq: 2 });
		pick(ctrl, "shopping", "groceries", "0");
		await ctrl.move();
		expect(ctrl.moveErrors.value).toEqual({ amount: "Enter an amount more than $0." });
		expect(ctrl.moveFocus.value).toEqual({ field: "amount", seq: 3 });
		ctrl.setMoveAmount("9999");
		await ctrl.move();
		expect(ctrl.moveErrors.value).toEqual({ amount: "Shopping only has $58.00 left." });
		expect(mock.moves()).toEqual([]);
		expect(ctrl.moveNotice.value).toBeUndefined();
	});

	it("editing a field clears what was said about it, and the words about the last press", async () => {
		const { ctrl } = await ready();
		await ctrl.move();
		ctrl.setMoveFrom("shopping");
		expect(ctrl.moveErrors.value).toEqual({
			to: "Pick the envelope to put it in.",
			amount: "Enter an amount in dollars and cents, like 12.50.",
		});
		// Each field clears only its own words.
		ctrl.setMoveTo("eatingout");
		expect(ctrl.moveErrors.value).toEqual({ amount: "Enter an amount in dollars and cents, like 12.50." });
		await ctrl.move();
		ctrl.setMoveAmount("1");
		expect(ctrl.moveErrors.value).toEqual({});
		await ctrl.move();
		expect(ctrl.moveNotice.value?.kind).toBe("moved");
		ctrl.setMoveAmount("2");
		expect(ctrl.moveNotice.value).toBeUndefined();
	});

	it("stale numbers are refused up front, in words, with focus on the status box (no field to fix)", async () => {
		const { ctrl, mock } = await ready({ scenario: "stale" });
		pick(ctrl, "shopping", "eatingout", "1");
		await ctrl.move();
		expect(ctrl.moveNotice.value).toEqual({
			kind: "refused",
			problems: ["Numbers may be out of date, so nothing was moved."],
		});
		expect(ctrl.moveNoticeSeq.value).toBe(1);
		expect(ctrl.moveFocus.value).toBeUndefined();
		expect(mock.moves()).toEqual([]);
	});

	it("stale numbers and a field to fix: the notice is said, but focus goes to the field", async () => {
		const { ctrl } = await ready({ scenario: "stale" });
		pick(ctrl, "shopping", "eatingout", "");
		await ctrl.move();
		expect(ctrl.moveNotice.value).toMatchObject({ kind: "refused" });
		expect(ctrl.moveFocus.value).toEqual({ field: "amount", seq: 1 });
		expect(ctrl.moveNoticeSeq.value).toBe(0);
	});

	it("a refusal from the data source comes back in its words, and the numbers are read again", async () => {
		let reads = 0;
		const { ctrl } = await ready({}, (m) => ({
			...m,
			partnerSnapshot: () => {
				reads += 1;
				return m.partnerSnapshot();
			},
			moveBetweenEnvelopes: () =>
				Promise.resolve({ kind: "problem" as const, problems: ["Shopping doesn't have that much left."] }),
		}));
		pick(ctrl, "shopping", "eatingout", "10");
		const readsBefore = reads;
		await ctrl.move();
		expect(ctrl.moveNotice.value).toEqual({
			kind: "refused",
			problems: ["Shopping doesn't have that much left."],
		});
		expect(reads).toBe(readsBefore + 1);
		// What she typed stays, so she can change it.
		expect([ctrl.moveFrom.value, ctrl.moveTo.value, ctrl.moveAmount.value]).toEqual([
			"shopping",
			"eatingout",
			"10",
		]);
		expect(ctrl.moving.value).toBe(false);
	});

	it("a move that can't reach the server says so and keeps the form; the retry works", async () => {
		let down = true;
		const { ctrl, mock } = await ready({}, (m) => ({
			...m,
			moveBetweenEnvelopes: (request) =>
				down ? Promise.reject(new DataSourceError("")) : m.moveBetweenEnvelopes(request),
		}));
		pick(ctrl, "shopping", "eatingout", "10");
		await ctrl.move();
		expect(ctrl.moveNotice.value).toEqual({
			kind: "error",
			text: "Couldn't reach the server, so nothing was moved. Try again.",
		});
		expect(ctrl.moveAmount.value).toBe("10");
		expect(ctrl.moving.value).toBe(false);
		down = false;
		await ctrl.move();
		expect(ctrl.moveNotice.value?.kind).toBe("moved");
		expect(mock.moves()).toHaveLength(1);
	});

	it("when the answer was lost on the way back, the retry of the same move writes once", async () => {
		let lose = true;
		const { ctrl, mock } = await ready({}, (m) => ({
			...m,
			moveBetweenEnvelopes: async (request) => {
				const result = await m.moveBetweenEnvelopes(request);
				if (lose) throw new DataSourceError("");
				return result;
			},
		}));
		pick(ctrl, "shopping", "eatingout", "10");
		await ctrl.move();
		expect(ctrl.moveNotice.value?.kind).toBe("error");
		lose = false;
		await ctrl.move();
		expect(ctrl.moveNotice.value).toEqual({
			kind: "moved",
			text: "Moved $10.00 from Shopping to Eating out.",
		});
		expect(mock.moves()).toHaveLength(1);
	});

	it("the same move sent again after an error reuses the press's id; a changed move gets a new one", async () => {
		const sent: (string | undefined)[] = [];
		let down = true;
		const { ctrl } = await ready({}, (m) => ({
			...m,
			moveBetweenEnvelopes: (request) => {
				sent.push(request.requestId);
				return down ? Promise.reject(new DataSourceError("")) : m.moveBetweenEnvelopes(request);
			},
		}));
		pick(ctrl, "shopping", "eatingout", "10");
		await ctrl.move();
		await ctrl.move();
		ctrl.setMoveAmount("11");
		await ctrl.move();
		expect(sent[0]).toBe(sent[1]);
		expect(sent[2]).not.toBe(sent[0]);
		down = false;
		await ctrl.move();
		expect(sent[3]).toBe(sent[2]);
		// The one that got through is spent: the very same move typed again is a new press, so it writes again.
		pick(ctrl, "shopping", "eatingout", "11");
		await ctrl.move();
		expect(sent[4]).not.toBe(sent[3]);
	});

	it("a failed move K, a failed move K2, then K again reuses K's id (not K2's)", async () => {
		const sent: { cents: number; id: string | undefined }[] = [];
		let down = true;
		const { ctrl } = await ready({}, (m) => ({
			...m,
			moveBetweenEnvelopes: (request) => {
				sent.push({ cents: request.cents, id: request.requestId });
				return down ? Promise.reject(new DataSourceError("")) : m.moveBetweenEnvelopes(request);
			},
		}));
		pick(ctrl, "shopping", "eatingout", "10");
		await ctrl.move();
		ctrl.setMoveAmount("11");
		await ctrl.move();
		ctrl.setMoveAmount("10");
		await ctrl.move();
		expect(sent.map((s) => s.cents)).toEqual([1_000, 1_100, 1_000]);
		expect(sent[2]?.id).toBe(sent[0]?.id);
		expect(sent[1]?.id).not.toBe(sent[0]?.id);
		// Each stays until its own answer comes: K gets through with its own id, then K2 with its own.
		down = false;
		ctrl.setMoveAmount("10");
		await ctrl.move();
		expect(sent[3]?.id).toBe(sent[0]?.id);
		pick(ctrl, "shopping", "eatingout", "11");
		await ctrl.move();
		expect(sent[4]?.id).toBe(sent[1]?.id);
		// Answered: K's id is spent, so K typed again is a new press.
		pick(ctrl, "shopping", "eatingout", "10");
		await ctrl.move();
		expect(sent[5]?.id).not.toBe(sent[0]?.id);
	});

	it("a refused answer spends the id: the same move typed again is a new press", async () => {
		const sent: (string | undefined)[] = [];
		const { ctrl } = await ready({}, (m) => ({
			...m,
			moveBetweenEnvelopes: (request) => {
				sent.push(request.requestId);
				return Promise.resolve({ kind: "problem" as const, problems: ["No."] });
			},
		}));
		pick(ctrl, "shopping", "eatingout", "10");
		await ctrl.move();
		await ctrl.move();
		expect(sent[0]).not.toBe(sent[1]);
	});

	it("what was typed while a move was on its way stays; an untouched form is cleared", async () => {
		const { ctrl } = await ready({}, (m) => ({
			...m,
			moveBetweenEnvelopes: async (request) => {
				await Promise.resolve();
				return m.moveBetweenEnvelopes(request);
			},
		}));
		pick(ctrl, "shopping", "eatingout", "10");
		const first = ctrl.move();
		ctrl.setMoveAmount("3");
		await first;
		expect(ctrl.moveNotice.value).toMatchObject({ kind: "moved" });
		expect([ctrl.moveFrom.value, ctrl.moveTo.value, ctrl.moveAmount.value]).toEqual([
			"shopping",
			"eatingout",
			"3",
		]);
	});

	it("a second press while one is on its way does nothing", async () => {
		let calls = 0;
		const { ctrl } = await ready({}, (m) => ({
			...m,
			moveBetweenEnvelopes: async (request) => {
				calls += 1;
				await Promise.resolve();
				return m.moveBetweenEnvelopes(request);
			},
		}));
		pick(ctrl, "shopping", "eatingout", "10");
		const first = ctrl.move();
		expect(ctrl.moving.value).toBe(true);
		await ctrl.move();
		await first;
		expect(calls).toBe(1);
	});

	it("when the numbers can't be read again after a move, it says the page may be behind", async () => {
		let broken = false;
		const { ctrl } = await ready({}, (m) => ({
			...m,
			partnerSnapshot: () => (broken ? Promise.reject(new DataSourceError("")) : m.partnerSnapshot()),
			moveBetweenEnvelopes: async (request) => {
				const result = await m.moveBetweenEnvelopes(request);
				broken = true;
				return result;
			},
		}));
		pick(ctrl, "shopping", "eatingout", "10");
		await ctrl.move();
		expect(ctrl.moveNotice.value).toEqual({
			kind: "moved",
			text: "Moved $10.00 from Shopping to Eating out. The numbers below may be out of date: reload the page.",
		});
	});

	it("does nothing before the page has loaded", async () => {
		const ctrl = createSpendController(createMockDataSource(), ids());
		await ctrl.move();
		expect(ctrl.moveNotice.value).toBeUndefined();
		expect(ctrl.moveErrors.value).toEqual({});
	});
});

describe("the change notice after a move or a note", () => {
	beforeEach(clearToasts);
	const last = () => changeToasts.value.toasts.at(-1);
	const amounts = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"]): Record<string, number | undefined> => {
		const state = ctrl.load.value;
		if (state.kind !== "ready") throw new Error("not ready");
		return Object.fromEntries(state.home.envelopes.cards.map((c) => [c.id, c.leftCents]));
	};

	it("a move says Saved with Undo, and Undo moves the money back", async () => {
		const { ctrl, mock } = await ready();
		const before = amounts(ctrl);
		ctrl.setMoveFrom("shopping");
		ctrl.setMoveTo("eatingout");
		ctrl.setMoveAmount("10");
		await ctrl.move();
		expect(last()).toMatchObject({ phase: "offered", text: "Saved the move of $10.00." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe("Undone. The money is back where it was.");
		expect(amounts(ctrl)).toEqual(before);
		expect(mock.moves().map((m) => [m.from, m.to, m.cents])).toEqual([
			["shopping", "eatingout", 1_000],
			["eatingout", "shopping", 1_000],
		]);
	});

	it("Undo refuses when either envelope's amount changed since, and moves nothing", async () => {
		const { ctrl, mock } = await ready();
		ctrl.setMoveFrom("shopping");
		ctrl.setMoveTo("eatingout");
		ctrl.setMoveAmount("10");
		await ctrl.move();
		// Another move touched Eating out after this one.
		await mock.moveBetweenEnvelopes({
			fromEnvelopeId: "eatingout",
			toEnvelopeId: "groceries",
			cents: 100,
			requestId: "other-0001",
		});
		await pressUndo(last()?.id ?? 0);
		expect(last()).toMatchObject({ phase: "failed", canRetry: false });
		expect(last()?.text).toContain("It was changed again since, so nothing was put back.");
		expect(mock.moves()).toHaveLength(2);
	});

	it("Undo refuses when the week rolled over since the move", async () => {
		let rolled = false;
		const { ctrl, mock } = await ready({}, (m) => ({
			...m,
			now: () => (rolled ? new Date(m.now().getTime() + 8 * 86_400_000) : m.now()),
		}));
		ctrl.setMoveFrom("shopping");
		ctrl.setMoveTo("eatingout");
		ctrl.setMoveAmount("10");
		await ctrl.move();
		rolled = true;
		await pressUndo(last()?.id ?? 0);
		expect(last()).toMatchObject({ phase: "failed", canRetry: false });
		expect(last()?.text).toContain("It was changed again since");
		expect(mock.moves()).toHaveLength(1);
	});

	it("Undo says the server's own words when it refuses the move back", async () => {
		const { ctrl } = await ready({}, (m) => ({
			...m,
			moveBetweenEnvelopes: (request) =>
				request.requestId === "req-2"
					? Promise.resolve({ kind: "problem", problems: ["Eating out only has $3.00 left."] })
					: m.moveBetweenEnvelopes(request),
		}));
		ctrl.setMoveFrom("shopping");
		ctrl.setMoveTo("eatingout");
		ctrl.setMoveAmount("10");
		await ctrl.move();
		await pressUndo(last()?.id ?? 0);
		expect(last()).toMatchObject({ phase: "failed", canRetry: false });
		expect(last()?.text).toBe("Couldn't undo. Eating out only has $3.00 left.");
	});

	it("a refused move offers nothing", async () => {
		const { ctrl } = await ready();
		await ctrl.move();
		expect(changeToasts.value.toasts).toEqual([]);
	});

	it("a note says Saved, and that it can't be undone from here", async () => {
		const { ctrl } = await ready();
		const state = ctrl.load.value;
		if (state.kind !== "ready") throw new Error("not ready");
		const row = state.home.needsNote.at(0);
		if (row === undefined) throw new Error("no row");
		ctrl.setNoteDraft(row.entryId, "swim lessons");
		await ctrl.saveNote(row);
		expect(last()?.phase).toBe("final");
		expect(last()?.text).toContain("Saved the note.");
	});
});
