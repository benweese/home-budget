import { beforeEach, describe, expect, it } from "vitest";
import { addDays, parseIsoDate, type FlagsView } from "@home-budget/core";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createFlagsController, FLAG_WORDS } from "../src/pages/flags/flags-controller.ts";
import { navCounts } from "../src/nav-counts.ts";
import { changeToasts, clearToasts, pressUndo } from "../src/toast/toasts.ts";
import { PATHS } from "../src/paths.ts";
import { clearOpenFlags, openFlagsOf, readOpenFlags } from "../src/pages/flags/flags-count.ts";

const ids = (): (() => string) => {
	let n = 0;
	return () => `flag-press-${String((n += 1))}`;
};

const viewOf = (ctrl: ReturnType<typeof createFlagsController>): FlagsView => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error(`not ready: ${state.kind}`);
	return state.view;
};

async function ready(source: DataSource = createMockDataSource({ as: "admin" })) {
	const ctrl = createFlagsController(source, ids(), () => undefined);
	await ctrl.start();
	return { ctrl, source };
}

describe("reading", () => {
	it("starts loading, then has the source's flags", async () => {
		const ctrl = createFlagsController(createMockDataSource({ as: "admin" }), ids(), () => undefined);
		expect(ctrl.load.value).toEqual({ kind: "loading" });
		await ctrl.start();
		expect(viewOf(ctrl).flags.length).toBeGreaterThan(0);
		expect(ctrl.shown.value).toEqual(viewOf(ctrl).flags);
	});

	it("an unreachable source is an error with words, and a retry recovers", async () => {
		const { ctrl } = await ready(createMockDataSource({ scenario: "error" }));
		expect(ctrl.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource({ as: "admin" });
		let calls = 0;
		const flaky: DataSource = {
			...good,
			flagsSnapshot: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.flagsSnapshot()),
		};
		const retry = createFlagsController(flaky, ids(), () => undefined);
		await retry.start();
		expect(retry.load.value).toEqual({ kind: "error", message: FLAG_WORDS.unreadable });
		await retry.start();
		expect(retry.load.value.kind).toBe("ready");
	});

	it("the loading scenario never leaves loading", () => {
		const ctrl = createFlagsController(createMockDataSource({ scenario: "loading" }), ids(), () => undefined);
		void ctrl.start();
		expect(ctrl.load.value).toEqual({ kind: "loading" });
	});
});

describe("It's fine (Dismiss for good)", () => {
	it("takes the flag off at once, keeps an Undo line for it, says so, and moves focus to the Undo", async () => {
		const { ctrl } = await ready();
		const before = viewOf(ctrl);
		const flag = before.flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.dismiss(flag);
		const after = viewOf(ctrl);
		expect(after.flags.map((f) => f.id)).toEqual(before.flags.slice(1).map((f) => f.id));
		expect(after.dismissedCount).toBe(before.dismissedCount + 1);
		expect(ctrl.dismissedLines.value.map((l) => l.text)).toEqual([FLAG_WORDS.fine(flag.title)]);
		expect(ctrl.say.value).toBe(`It's fine: ${flag.title}.`);
		expect(ctrl.focus.value).toMatchObject({ where: "undo", flagId: flag.id });
		expect(ctrl.busy.value.size).toBe(0);
	});

	it("a press that can't reach the server leaves the flag, says so, and a retry writes once under the same request id", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: string[] = [];
		let down = true;
		const source: DataSource = {
			...good,
			dismissFlag: (flagId, requestId) => {
				sent.push(requestId);
				return down
					? Promise.reject(new DataSourceError("Can't reach the server right now."))
					: good.dismissFlag(flagId, requestId);
			},
		};
		const { ctrl } = await ready(source);
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.dismiss(flag);
		expect(viewOf(ctrl).flags.some((f) => f.id === flag.id)).toBe(true);
		expect(ctrl.failure.value).toMatchObject({ flagId: flag.id, kind: "dismiss" });
		expect(ctrl.say.value).toBe("Can't reach the server right now.");
		expect(ctrl.dismissedLines.value).toEqual([]);
		down = false;
		await ctrl.dismiss(flag);
		expect(sent).toHaveLength(2);
		expect(sent[1]).toBe(sent[0]);
		expect(ctrl.failure.value).toBeUndefined();
		expect(viewOf(ctrl).flags.some((f) => f.id === flag.id)).toBe(false);
	});

	it("a second press while one is out does nothing", async () => {
		const good = createMockDataSource({ as: "admin" });
		let calls = 0;
		const slow: DataSource = {
			...good,
			dismissFlag: async (flagId, requestId) => {
				calls += 1;
				await new Promise((resolve) => setTimeout(resolve, 5));
				return good.dismissFlag(flagId, requestId);
			},
		};
		const { ctrl } = await ready(slow);
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		const first = ctrl.dismiss(flag);
		expect(ctrl.busy.value.has(flag.id)).toBe(true);
		await ctrl.dismiss(flag);
		await first;
		expect(calls).toBe(1);
	});

	it("a flag the server doesn't raise any more is said in its words and the card reads again", async () => {
		const good = createMockDataSource({ as: "admin" });
		let reads = 0;
		const stale: DataSource = {
			...good,
			flagsSnapshot: () => {
				reads += 1;
				return good.flagsSnapshot();
			},
			dismissFlag: () =>
				Promise.resolve({
					kind: "unknown",
					message: "That flag isn't raised any more. Nothing was changed.",
				}),
		};
		const { ctrl } = await ready(stale);
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.dismiss(flag);
		expect(ctrl.say.value).toBe("That flag isn't raised any more. Nothing was changed.");
		expect(ctrl.dismissedLines.value).toEqual([]);
		expect(reads).toBe(2);
	});
});

describe("Undo", () => {
	it("brings the flag back, drops the Undo line and says so", async () => {
		const { ctrl } = await ready();
		const before = viewOf(ctrl);
		const flag = before.flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.dismiss(flag);
		await ctrl.undo(flag.id);
		expect(viewOf(ctrl).flags.map((f) => f.id)).toEqual(before.flags.map((f) => f.id));
		expect(ctrl.dismissedLines.value).toEqual([]);
		expect(ctrl.say.value).toBe(FLAG_WORDS.restored(flag.title));
		expect(ctrl.focus.value).toMatchObject({ where: "item", flagId: flag.id });
	});

	it("a press that can't reach the server keeps the Undo line and says so", async () => {
		const good = createMockDataSource({ as: "admin" });
		const source: DataSource = {
			...good,
			undoDismissFlag: () => Promise.reject(new Error("offline")),
		};
		const { ctrl } = await ready(source);
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.dismiss(flag);
		await ctrl.undo(flag.id);
		expect(ctrl.dismissedLines.value).toHaveLength(1);
		expect(ctrl.say.value).toBe(FLAG_WORDS.undoFailed);
		expect(ctrl.failure.value).toMatchObject({ kind: "undo" });
	});

	it("an Undo with no line for it does nothing", async () => {
		const { ctrl } = await ready();
		await ctrl.undo("flag-big-charge-zzzzzzzzzzz");
		expect(ctrl.say.value).toBe("");
	});
});

describe("a Ledger line's flag", () => {
	it("is found by the entry the flag points at", async () => {
		const { ctrl } = await ready();
		const flag = viewOf(ctrl).flags.find((f) => f.subject.entryIds.includes("led-043"));
		expect(flag?.rule).toBe("big-charge");
		expect(ctrl.forEntry("led-043").map((f) => f.id)).toEqual([flag?.id]);
		expect(ctrl.forEntry("led-001")).toEqual([]);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.dismiss(flag);
		expect(ctrl.forEntry("led-043")).toEqual([]);
		expect(ctrl.dismissedForEntry("led-043").map((l) => l.flag.id)).toEqual([flag.id]);
	});
});

describe("Remind me in a week", () => {
	/** A source that remembers what it was sent. */
	function spy() {
		const good = createMockDataSource({ as: "admin" });
		const sent: { flagId: string; requestId: string; snoozeUntil: string | undefined }[] = [];
		const source: DataSource = {
			...good,
			dismissFlag: (flagId, requestId, snoozeUntil) => {
				sent.push({ flagId, requestId, snoozeUntil });
				return good.dismissFlag(flagId, requestId, snoozeUntil);
			},
		};
		return { source, sent };
	}

	it("hides the flag through the 6 days after the view's day and says which day it comes back, with Undo and focus on it", async () => {
		const { source, sent } = spy();
		const { ctrl } = await ready(source);
		const before = viewOf(ctrl);
		const flag = before.flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.remind(flag);
		// The demo's Thursday is Dec 3: hidden through Wed Dec 9, back on Thu Dec 10.
		expect(before.today).toBe("2026-12-03");
		expect(sent).toHaveLength(1);
		expect(sent[0]?.snoozeUntil).toBe("2026-12-09");
		expect(viewOf(ctrl).flags.map((f) => f.id)).toEqual(before.flags.slice(1).map((f) => f.id));
		const text = `Reminded in a week: ${flag.title}. It comes back on Thu, Dec 10.`;
		expect(ctrl.dismissedLines.value).toEqual([{ flag, answer: "week", text }]);
		expect(ctrl.say.value).toBe(text);
		expect(ctrl.focus.value).toMatchObject({ where: "undo", flagId: flag.id });
	});

	it("It's fine sends no last day at all", async () => {
		const { source, sent } = spy();
		const { ctrl } = await ready(source);
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.dismiss(flag);
		expect(sent[0]).toMatchObject({ flagId: flag.id, snoozeUntil: undefined });
		expect(ctrl.dismissedLines.value[0]).toMatchObject({ answer: "fine" });
	});

	it("Undo brings a reminded flag back and focus returns to the flag", async () => {
		const { ctrl } = await ready();
		const before = viewOf(ctrl);
		const flag = before.flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.remind(flag);
		await ctrl.undo(flag.id);
		expect(viewOf(ctrl).flags.map((f) => f.id)).toEqual(before.flags.map((f) => f.id));
		expect(ctrl.dismissedLines.value).toEqual([]);
		expect(ctrl.say.value).toBe(FLAG_WORDS.restored(flag.title));
		expect(ctrl.focus.value).toMatchObject({ where: "item", flagId: flag.id });
	});

	it("a retry after a lost answer writes once under the same request id, and It's fine after it uses its own", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: string[] = [];
		let down = true;
		const source: DataSource = {
			...good,
			dismissFlag: (flagId, requestId, snoozeUntil) => {
				sent.push(requestId);
				return down
					? Promise.reject(new DataSourceError("Can't reach the server right now."))
					: good.dismissFlag(flagId, requestId, snoozeUntil);
			},
		};
		const { ctrl } = await ready(source);
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.remind(flag);
		expect(ctrl.failure.value).toMatchObject({ flagId: flag.id, kind: "dismiss" });
		expect(viewOf(ctrl).flags.some((f) => f.id === flag.id)).toBe(true);
		down = false;
		await ctrl.remind(flag);
		expect(sent).toHaveLength(2);
		expect(sent[1]).toBe(sent[0]);
		expect(ctrl.failure.value).toBeUndefined();
	});

	it("a reminder retried on a later day is a new press: the server keeps the first day under an id, so the id changes with the day", async () => {
		const good = createMockDataSource({ as: "admin" });
		const first = await good.flagsSnapshot();
		const sent: { id: string; until: string | undefined }[] = [];
		let day = first.today;
		let down = true;
		const source: DataSource = {
			...good,
			flagsSnapshot: async () => ({ ...(await good.flagsSnapshot()), today: day }),
			dismissFlag: (flagId, requestId, snoozeUntil) => {
				sent.push({ id: requestId, until: snoozeUntil });
				return down
					? Promise.reject(new DataSourceError("Can't reach the server right now."))
					: good.dismissFlag(flagId, requestId, snoozeUntil);
			},
		};
		const { ctrl } = await ready(source);
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.remind(flag);
		down = false;
		day = addDays(first.today, 1);
		await ctrl.remind(flag);
		expect(sent).toHaveLength(2);
		expect(sent[1]?.until).not.toBe(sent[0]?.until);
		expect(sent[1]?.id).not.toBe(sent[0]?.id);
	});

	it("a day the server refuses (a page left open for days) says so, reads the flags again and keeps the flag", async () => {
		const good = createMockDataSource({ as: "admin" });
		let reads = 0;
		const source: DataSource = {
			...good,
			flagsSnapshot: () => {
				reads += 1;
				return good.flagsSnapshot();
			},
			dismissFlag: () =>
				Promise.reject(
					new DataSourceError("Pick a day after today and within a year, or leave it out.", {
						status: 400,
						code: "invalid_request",
					}),
				),
		};
		const { ctrl } = await ready(source);
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.remind(flag);
		expect(ctrl.say.value).toBe(FLAG_WORDS.remindStale);
		// The first read, today again before the press, and the read after the refusal.
		expect(reads).toBe(3);
		expect(viewOf(ctrl).flags.some((f) => f.id === flag.id)).toBe(true);
		expect(ctrl.dismissedLines.value).toEqual([]);
	});

	/** A source whose flags read says it is `later` once the page has loaded (the page was left open: its loaded view is old). */
	function overnight(later: string, secondRead: "ok" | "fails" = "ok") {
		const good = createMockDataSource({ as: "admin" });
		const sent: (string | undefined)[] = [];
		let reads = 0;
		const source: DataSource = {
			...good,
			flagsSnapshot: async () => {
				reads += 1;
				const view = await good.flagsSnapshot();
				if (reads === 1) return view;
				if (secondRead === "fails") throw new Error("offline");
				return { ...view, today: parseIsoDate(later) };
			},
			dismissFlag: (flagId, requestId, snoozeUntil) => {
				sent.push(snoozeUntil);
				return good.dismissFlag(flagId, requestId, snoozeUntil);
			},
		};
		return { source, sent, reads: () => reads };
	}

	it("counts the week from today as the server says it now, not from the day the page loaded", async () => {
		const { source, sent } = overnight("2026-12-10");
		const { ctrl } = await ready(source);
		expect(viewOf(ctrl).today).toBe("2026-12-03");
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.remind(flag);
		expect(sent).toEqual(["2026-12-16"]);
		expect(ctrl.dismissedLines.value[0]?.text).toBe(
			`Reminded in a week: ${flag.title}. It comes back on Thu, Dec 17.`,
		);
		expect(ctrl.focus.value).toMatchObject({ where: "undo", flagId: flag.id });
		expect(ctrl.busy.value.has(flag.id)).toBe(false);
	});

	it("falls back to the loaded day when today can't be read again, and still answers", async () => {
		const { source, sent } = overnight("2026-12-10", "fails");
		const { ctrl } = await ready(source);
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.remind(flag);
		expect(sent).toEqual(["2026-12-09"]);
		expect(ctrl.dismissedLines.value[0]).toMatchObject({ answer: "week" });
		expect(ctrl.failure.value).toBeUndefined();
	});

	it("It's fine does not read again, and a second press while today is being read does nothing", async () => {
		const { source, sent, reads } = overnight("2026-12-10");
		const { ctrl } = await ready(source);
		const [first, second] = viewOf(ctrl).flags;
		if (first === undefined || second === undefined) throw new Error("need two flags");
		await ctrl.dismiss(first);
		expect(reads()).toBe(1);
		const pending = ctrl.remind(second);
		expect(ctrl.busy.value.has(second.id)).toBe(true);
		await ctrl.dismiss(second);
		await pending;
		expect(sent).toEqual([undefined, "2026-12-16"]);
	});

	it("while one answer is out, the other button does nothing", async () => {
		const good = createMockDataSource({ as: "admin" });
		let calls = 0;
		const slow: DataSource = {
			...good,
			dismissFlag: async (flagId, requestId, snoozeUntil) => {
				calls += 1;
				await new Promise((resolve) => setTimeout(resolve, 5));
				return good.dismissFlag(flagId, requestId, snoozeUntil);
			},
		};
		const { ctrl } = await ready(slow);
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		const first = ctrl.remind(flag);
		await ctrl.dismiss(flag);
		await first;
		expect(calls).toBe(1);
		expect(ctrl.dismissedLines.value[0]).toMatchObject({ answer: "week" });
	});
});

describe("the sidebar's count of open flags", () => {
	const dash = () => navCounts.value[PATHS.dashboard];
	const reset = () => {
		clearOpenFlags();
	};

	it("counts the shown flags and the ones past the card's cap, and follows every press", async () => {
		reset();
		const reports: number[] = [];
		const ctrl = createFlagsController(createMockDataSource({ as: "admin" }), ids(), (view) => {
			reports.push(openFlagsOf(view));
		});
		await ctrl.start();
		const total = openFlagsOf(viewOf(ctrl));
		expect(total).toBeGreaterThan(1);
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.remind(flag);
		await ctrl.undo(flag.id);
		await ctrl.dismiss(flag);
		// read, answered, (undo's read), answered again
		expect(reports).toEqual([total, total - 1, total, total - 1]);
	});

	it("a controller made with no listener feeds the Dashboard link's badge", async () => {
		reset();
		const ctrl = createFlagsController(createMockDataSource({ as: "admin" }), ids());
		expect(dash()).toBeUndefined();
		await ctrl.start();
		expect(dash()).toBe(openFlagsOf(viewOf(ctrl)));
		const flag = viewOf(ctrl).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.dismiss(flag);
		expect(dash()).toBe(openFlagsOf(viewOf(ctrl)));
		reset();
	});

	it("the shell's read fills it once, and does not read again when a page has already said", async () => {
		reset();
		const good = createMockDataSource({ as: "admin" });
		let reads = 0;
		const source: DataSource = {
			...good,
			flagsSnapshot: () => {
				reads += 1;
				return good.flagsSnapshot();
			},
		};
		await readOpenFlags(() => Promise.resolve(source));
		const total = (await good.flagsSnapshot()).flags.length;
		expect(dash()).toBe(total);
		await readOpenFlags(() => Promise.resolve(source));
		expect(reads).toBe(1);
		reset();
	});

	it("counts the flags past the card's cap too (the 'And 4 more.' ones are open as well)", async () => {
		reset();
		const good = createMockDataSource({ as: "admin" });
		const capped: DataSource = {
			...good,
			flagsSnapshot: async () => {
				const view = await good.flagsSnapshot();
				return { ...view, flags: view.flags.slice(0, 3), moreCount: 4 };
			},
		};
		await readOpenFlags(() => Promise.resolve(capped));
		expect(dash()).toBe(7);
		reset();
	});

	it("a failed read leaves no number and says nothing", async () => {
		reset();
		await readOpenFlags(() => Promise.resolve(createMockDataSource({ scenario: "error" })));
		expect(dash()).toBeUndefined();
		await readOpenFlags(() => Promise.reject(new Error("no source")));
		expect(dash()).toBeUndefined();
	});

	it("the shell's read and the dashboard's start share one request when they overlap", async () => {
		reset();
		const good = createMockDataSource({ as: "admin" });
		let reads = 0;
		const source: DataSource = {
			...good,
			flagsSnapshot: async () => {
				reads += 1;
				await new Promise((resolve) => setTimeout(resolve, 5));
				return good.flagsSnapshot();
			},
		};
		const ctrl = createFlagsController(source, ids());
		await Promise.all([ctrl.start(), readOpenFlags(() => Promise.resolve(source))]);
		expect(reads).toBe(1);
		reset();
	});

	it("a shell read that a press overtook does not write an older number over it", async () => {
		reset();
		const good = createMockDataSource({ as: "admin" });
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const slow: DataSource = {
			...good,
			flagsSnapshot: async () => {
				const view = await good.flagsSnapshot();
				await gate;
				return view;
			},
		};
		const pending = readOpenFlags(() => Promise.resolve(slow));
		const other = createFlagsController(good, ids());
		await other.start();
		const flag = viewOf(other).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await other.dismiss(flag);
		const now = dash();
		release();
		await pending;
		expect(dash()).toBe(now);
		reset();
	});

	it("an answer that comes back after another person signed in does not write the first person's number", async () => {
		reset();
		const good = createMockDataSource({ as: "admin" });
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const slow: DataSource = {
			...good,
			dismissFlag: async (flagId, requestId, snoozeUntil) => {
				await gate;
				return good.dismissFlag(flagId, requestId, snoozeUntil);
			},
		};
		const old = createFlagsController(slow, ids());
		await old.start();
		const flag = viewOf(old).flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		const pending = old.dismiss(flag);
		clearOpenFlags();
		release();
		await pending;
		expect(dash()).toBeUndefined();
		reset();
	});

	it("starting over (another person) forgets the number", async () => {
		reset();
		await readOpenFlags(() => Promise.resolve(createMockDataSource({ as: "admin" })));
		expect(dash()).toBeGreaterThan(0);
		clearOpenFlags();
		expect(dash()).toBeUndefined();
	});
});

describe("look at this later (MR-248 to MR-250)", () => {
	const DEMO_MARKED = "led-053";

	const marksOf = (ctrl: ReturnType<typeof createFlagsController>) => viewOf(ctrl).markedEntryIds;

	it("knows a line is marked from the flags read, and says nothing while the flags are not read", async () => {
		const ctrl = createFlagsController(createMockDataSource({ as: "admin" }), ids(), () => undefined);
		expect(ctrl.isMarked(DEMO_MARKED)).toBeUndefined();
		await ctrl.start();
		expect(ctrl.isMarked(DEMO_MARKED)).toBe(true);
		expect(ctrl.isMarked("led-055")).toBe(false);
	});

	it("marks a line: the flag is read back for both the card and the line, and the status says so", async () => {
		const { ctrl } = await ready();
		const before = viewOf(ctrl).flags.length;
		await ctrl.setMark("led-055", true);
		expect(ctrl.isMarked("led-055")).toBe(true);
		expect(ctrl.markStatus.value).toEqual({ entryId: "led-055", text: FLAG_WORDS.markedOn, failed: false });
		expect(viewOf(ctrl).flags.length).toBe(before + 1);
		const flags = ctrl.forEntry("led-055");
		expect(flags.map((f) => f.rule)).toEqual(["look-later"]);
		expect(flags[0]?.reason).toBe("Gomez marked Lurch Hardware to look at later.");
		expect(ctrl.markBusy.value.size).toBe(0);
	});

	it("takes the mark off: the flag goes, the status says so, and another press marks again as a NEW flag", async () => {
		const { ctrl } = await ready();
		const first = ctrl.forEntry(DEMO_MARKED).at(0);
		await ctrl.setMark(DEMO_MARKED, false);
		expect(ctrl.isMarked(DEMO_MARKED)).toBe(false);
		expect(ctrl.forEntry(DEMO_MARKED)).toEqual([]);
		expect(ctrl.markStatus.value?.text).toBe(FLAG_WORDS.markedOff);
		await ctrl.setMark(DEMO_MARKED, true);
		const second = ctrl.forEntry(DEMO_MARKED).at(0);
		expect(second).toBeDefined();
		expect(second?.id).not.toBe(first?.id);
	});

	it("an answer (It's fine) hides the flag but not the mark", async () => {
		const { ctrl } = await ready();
		const flag = ctrl.forEntry(DEMO_MARKED).at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.dismiss(flag);
		expect(ctrl.forEntry(DEMO_MARKED)).toEqual([]);
		expect(ctrl.isMarked(DEMO_MARKED)).toBe(true);
		expect(marksOf(ctrl)).toContain(DEMO_MARKED);
	});

	it("a press that fails says why, changes nothing, and pressing again sends the same request id", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: string[] = [];
		let fail = true;
		const source: DataSource = {
			...good,
			markEntryForLater: (entryId, marked, requestId) => {
				sent.push(requestId);
				if (fail) {
					fail = false;
					return Promise.reject(new DataSourceError("Can't reach the server right now."));
				}
				return good.markEntryForLater(entryId, marked, requestId);
			},
		};
		const { ctrl } = await ready(source);
		await ctrl.setMark("led-055", true);
		expect(ctrl.markStatus.value).toEqual({
			entryId: "led-055",
			text: "Can't reach the server right now.",
			failed: true,
		});
		expect(ctrl.isMarked("led-055")).toBe(false);
		await ctrl.setMark("led-055", true);
		expect(ctrl.isMarked("led-055")).toBe(true);
		expect(sent).toHaveLength(2);
		expect(sent[1]).toBe(sent[0]);
		// A later, different press is a new one.
		await ctrl.setMark("led-055", false);
		expect(sent[2]).not.toBe(sent[0]);
	});

	it("marking, taking it off and marking again each send a request id of their own (an old one is not reused)", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: string[] = [];
		const source: DataSource = {
			...good,
			markEntryForLater: (entryId, marked, requestId) => {
				sent.push(requestId);
				return good.markEntryForLater(entryId, marked, requestId);
			},
		};
		const { ctrl } = await ready(source);
		await ctrl.setMark("led-055", true);
		await ctrl.setMark("led-055", false);
		await ctrl.setMark("led-055", true);
		expect(new Set(sent).size).toBe(3);
		expect(ctrl.isMarked("led-055")).toBe(true);
	});

	it("a press that failed leaves its request id for that same press only: the opposite press has its own", async () => {
		const good = createMockDataSource({ as: "admin" });
		const sent: string[] = [];
		let fail = true;
		const source: DataSource = {
			...good,
			markEntryForLater: (entryId, marked, requestId) => {
				sent.push(requestId);
				if (fail) {
					fail = false;
					return Promise.reject(new DataSourceError("Can't reach the server right now."));
				}
				return good.markEntryForLater(entryId, marked, requestId);
			},
		};
		const { ctrl } = await ready(source);
		await ctrl.setMark(DEMO_MARKED, false);
		await ctrl.setMark(DEMO_MARKED, true);
		expect(sent[1]).not.toBe(sent[0]);
	});

	it("if the read after a good press fails, the state line follows the answer, not the old read; the next good read decides", async () => {
		const good = createMockDataSource({ as: "admin" });
		let reads = false;
		const source: DataSource = {
			...good,
			flagsSnapshot: () =>
				reads
					? Promise.reject(new DataSourceError("Can't reach the server right now."))
					: good.flagsSnapshot(),
		};
		const { ctrl } = await ready(source);
		reads = true;
		await ctrl.setMark("led-055", true);
		expect(ctrl.markStatus.value).toEqual({ entryId: "led-055", text: FLAG_WORDS.markedOn, failed: false });
		expect(ctrl.isMarked("led-055")).toBe(true);
		await ctrl.setMark("led-055", false);
		expect(ctrl.markStatus.value?.text).toBe(FLAG_WORDS.markedOff);
		expect(ctrl.isMarked("led-055")).toBe(false);
		// The server's own word wins as soon as the flags are read again (here: someone else marked it meanwhile).
		await good.markEntryForLater("led-055", true, "other-person-0001");
		reads = false;
		await ctrl.refresh();
		expect(ctrl.isMarked("led-055")).toBe(true);
	});

	it("a new mark refused for the most at once is said in the server's words, and the line stays unmarked", async () => {
		const good = createMockDataSource({ as: "admin" });
		const words = "That's the most marks at once (90). Take one off first.";
		const { ctrl } = await ready({
			...good,
			markEntryForLater: () => Promise.resolve({ kind: "unknown", message: words }),
		});
		await ctrl.setMark("led-055", true);
		expect(ctrl.markStatus.value).toEqual({ entryId: "led-055", text: words, failed: true });
		expect(ctrl.isMarked("led-055")).toBe(false);
	});

	it("a failure with no words of its own falls back to ours", async () => {
		const good = createMockDataSource({ as: "admin" });
		const { ctrl } = await ready({ ...good, markEntryForLater: () => Promise.reject(new Error("boom")) });
		await ctrl.setMark("led-055", true);
		expect(ctrl.markStatus.value?.text).toBe(FLAG_WORDS.markFailed);
	});

	it("an unknown line is said in the server's words and the flags are read again", async () => {
		const { ctrl } = await ready();
		await ctrl.setMark("no-such-line", true);
		expect(ctrl.markStatus.value).toEqual({
			entryId: "no-such-line",
			text: "That transaction isn't on the Ledger any more. Nothing was changed.",
			failed: true,
		});
		expect(ctrl.isMarked("no-such-line")).toBe(false);
	});

	it("waits while a press is on its way: a second press for the same line does nothing, another line may go", async () => {
		const good = createMockDataSource({ as: "admin" });
		let release: () => void = () => undefined;
		let calls = 0;
		const source: DataSource = {
			...good,
			markEntryForLater: async (entryId, marked, requestId) => {
				calls += 1;
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return good.markEntryForLater(entryId, marked, requestId);
			},
		};
		const { ctrl } = await ready(source);
		const pending = ctrl.setMark("led-055", true);
		expect(ctrl.markBusy.value.has("led-055")).toBe(true);
		await ctrl.setMark("led-055", true);
		expect(calls).toBe(1);
		release();
		await pending;
		expect(ctrl.markBusy.value.size).toBe(0);
	});

	it("does nothing before the flags are read", async () => {
		const ctrl = createFlagsController(createMockDataSource({ as: "admin" }), ids(), () => undefined);
		await ctrl.setMark("led-055", true);
		expect(ctrl.markStatus.value).toBeUndefined();
	});

	it("moves the sidebar's count with the flags read after a press", async () => {
		const heard: number[] = [];
		const ctrl = createFlagsController(createMockDataSource({ as: "admin" }), ids(), (view) => {
			heard.push(view.flags.length);
		});
		await ctrl.start();
		const start = heard.at(-1) ?? 0;
		await ctrl.setMark("led-055", true);
		expect(heard.at(-1)).toBe(start + 1);
		await ctrl.setMark("led-055", false);
		expect(heard.at(-1)).toBe(start);
	});
});

describe("the change notice after a mark", () => {
	const DEMO_MARKED = "led-053";
	beforeEach(clearToasts);
	const last = () => changeToasts.value.toasts.at(-1);

	it("marking says Saved with Undo, and Undo takes the mark off again", async () => {
		const { ctrl } = await ready();
		await ctrl.setMark("led-055", true);
		expect(last()).toMatchObject({ phase: "offered", text: "Saved the mark to look later." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${FLAG_WORDS.markedOff}`);
		expect(ctrl.isMarked("led-055")).toBe(false);
		expect(ctrl.forEntry("led-055")).toEqual([]);
		// The Undo is not itself a change that offers another.
		expect(changeToasts.value.toasts).toHaveLength(1);
	});

	it("taking the mark off says so, and Undo puts it back", async () => {
		const { ctrl } = await ready();
		await ctrl.setMark(DEMO_MARKED, false);
		expect(last()).toMatchObject({ phase: "offered", text: "Saved taking off the mark." });
		await pressUndo(last()?.id ?? 0);
		expect(last()?.text).toBe(`Undone. ${FLAG_WORDS.markedOn}`);
		expect(ctrl.isMarked(DEMO_MARKED)).toBe(true);
	});

	it("Undo of a mark refuses when the mark was changed since, and writes nothing", async () => {
		const mock = createMockDataSource({ as: "admin" });
		const { ctrl } = await ready(mock);
		await ctrl.setMark("led-055", true);
		// Somebody else took the mark off before the Undo was pressed.
		await mock.markEntryForLater("led-055", false, "other-0001");
		await pressUndo(last()?.id ?? 0);
		expect(last()).toMatchObject({ phase: "failed", canRetry: false });
		expect(last()?.text).toContain("changed again since");
		expect((await mock.flagsSnapshot()).markedEntryIds).not.toContain("led-055");
	});

	it("a press that changed nothing, or was refused, offers no Undo", async () => {
		const { ctrl } = await ready();
		await ctrl.setMark("led-055", false);
		expect(changeToasts.value.toasts).toEqual([]);
	});
});
