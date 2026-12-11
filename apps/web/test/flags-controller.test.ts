import { describe, expect, it } from "vitest";
import type { FlagsView } from "@home-budget/core";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createFlagsController, FLAG_WORDS } from "../src/pages/flags/flags-controller.ts";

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
	const ctrl = createFlagsController(source, ids());
	await ctrl.start();
	return { ctrl, source };
}

describe("reading", () => {
	it("starts loading, then has the source's flags", async () => {
		const ctrl = createFlagsController(createMockDataSource({ as: "admin" }), ids());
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
		const retry = createFlagsController(flaky, ids());
		await retry.start();
		expect(retry.load.value).toEqual({ kind: "error", message: FLAG_WORDS.unreadable });
		await retry.start();
		expect(retry.load.value.kind).toBe("ready");
	});

	it("the loading scenario never leaves loading", () => {
		const ctrl = createFlagsController(createMockDataSource({ scenario: "loading" }), ids());
		void ctrl.start();
		expect(ctrl.load.value).toEqual({ kind: "loading" });
	});
});

describe("Dismiss", () => {
	it("takes the flag off at once, keeps an Undo line for it, says so, and moves focus to the Undo", async () => {
		const { ctrl } = await ready();
		const before = viewOf(ctrl);
		const flag = before.flags.at(0);
		if (flag === undefined) throw new Error("no flag");
		await ctrl.dismiss(flag);
		const after = viewOf(ctrl);
		expect(after.flags.map((f) => f.id)).toEqual(before.flags.slice(1).map((f) => f.id));
		expect(after.dismissedCount).toBe(before.dismissedCount + 1);
		expect(ctrl.dismissedLines.value.map((l) => l.text)).toEqual([FLAG_WORDS.dismissed(flag.title)]);
		expect(ctrl.say.value).toBe(`Dismissed: ${flag.title}.`);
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
		expect(ctrl.forEntry("led-043")?.id).toBe(flag?.id);
		expect(ctrl.forEntry("led-001")).toBeUndefined();
		if (flag === undefined) throw new Error("no flag");
		await ctrl.dismiss(flag);
		expect(ctrl.forEntry("led-043")).toBeUndefined();
		expect(ctrl.dismissedForEntry("led-043")?.flag.id).toBe(flag.id);
	});
});
