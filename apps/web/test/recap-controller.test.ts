import { describe, expect, it } from "vitest";
import type { RecapView } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { DataSourceError, type DataSource, type RecapAsk } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createRecapController, monthsToOffer } from "../src/pages/recap/recap-controller.ts";
import { RECAP_PAGE_WORDS as W } from "../src/pages/recap/recap-words.ts";

const member = () => createMockDataSource({ as: "member", now: demoNow });
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A source whose recap reads are held until released one by one, recording what was asked. */
function held(base: DataSource) {
	const asked: (RecapAsk | undefined)[] = [];
	const waiting: { ask: RecapAsk | undefined; ok: () => void; fail: (e: Error) => void }[] = [];
	const source: DataSource = {
		...base,
		getRecap: (ask) => {
			asked.push(ask);
			return new Promise<RecapView>((resolve, reject) => {
				waiting.push({
					ask,
					ok: () => {
						void base.getRecap(ask).then(resolve, reject);
					},
					fail: reject,
				});
			});
		},
	};
	return { source, asked, waiting };
}

describe("the Monthly recap's read", () => {
	it("starts loading, then holds the recap with the months and owners to pick and says which is showing", async () => {
		const ctrl = createRecapController(member());
		expect(ctrl.state.value).toEqual({ kind: "loading" });
		await ctrl.load();
		const state = ctrl.state.value;
		expect(state.kind).toBe("ready");
		expect(state.kind === "ready" && state.view.month).toBe("2026-11");
		expect(ctrl.choices.value.at(0)?.month).toBe("2026-12");
		expect(ctrl.owners.value.map((o) => o.id)).toEqual([
			"gomez",
			"morticia",
			"wednesday",
			"pugsley",
			"household",
		]);
		expect(ctrl.status.value).toBe(W.shownMonth("November 2026", "Everyone"));
		expect(ctrl.asked.value).toEqual({});
	});

	it("asks for last month with nothing asked, and for a picked month or owner by its id, keeping the other", async () => {
		const { source, asked, waiting } = held(member());
		const ctrl = createRecapController(source);
		const first = ctrl.load();
		waiting.at(-1)?.ok();
		await first;
		const second = ctrl.pickMonth("2026-10");
		expect(ctrl.state.value).toEqual({ kind: "loading" });
		expect(ctrl.status.value).toBe(W.loadingMonth("October 2026"));
		waiting.at(-1)?.ok();
		await second;
		const third = ctrl.pickOwner("morticia");
		waiting.at(-1)?.ok();
		await third;
		const fourth = ctrl.pickOwner(null);
		waiting.at(-1)?.ok();
		await fourth;
		const fifth = ctrl.pickMonth("2026-09");
		waiting.at(-1)?.ok();
		await fifth;
		expect(asked).toEqual([
			{},
			{ month: "2026-10", ownerId: undefined },
			{ month: "2026-10", ownerId: "morticia" },
			{ month: "2026-10", ownerId: undefined },
			{ month: "2026-09", ownerId: undefined },
		]);
		const state = ctrl.state.value;
		expect(state.kind === "ready" && state.view).toMatchObject({ month: "2026-09", ownerId: null });
	});

	it("keeps the months and owners to pick through a reload and an error, so the pickers stay", async () => {
		const { source, waiting } = held(member());
		const ctrl = createRecapController(source);
		const first = ctrl.load();
		waiting.at(-1)?.ok();
		await first;
		const before = ctrl.choices.value;
		void ctrl.pickMonth("2026-10");
		expect(ctrl.choices.value).toBe(before);
		expect(ctrl.owners.value).not.toHaveLength(0);
		waiting.at(-1)?.fail(new DataSourceError("Down."));
		await settle();
		expect(ctrl.state.value).toEqual({ kind: "error", message: "Down." });
		expect(ctrl.choices.value).toBe(before);
		expect(ctrl.status.value).toBe("");
	});

	it("says its own words for an error that has none, and Try again asks for the same thing again", async () => {
		const { source, asked, waiting } = held(member());
		const ctrl = createRecapController(source);
		const first = ctrl.load();
		waiting.at(-1)?.ok();
		await first;
		void ctrl.pickOwner("gomez");
		waiting.at(-1)?.fail(new Error("anything"));
		await settle();
		expect(ctrl.state.value).toEqual({ kind: "error", message: W.loadErrorBody });
		void ctrl.retry();
		waiting.at(-1)?.ok();
		await settle();
		expect(asked.at(-1)).toEqual({ month: undefined, ownerId: "gomez" });
		expect(ctrl.state.value.kind).toBe("ready");
	});

	it("drops the answer of an older pick, so the newest one wins", async () => {
		const { source, waiting } = held(member());
		const ctrl = createRecapController(source);
		const first = ctrl.load();
		waiting.at(-1)?.ok();
		await first;
		const older = ctrl.pickMonth("2026-09");
		const newer = ctrl.pickMonth("2026-10");
		waiting.at(-1)?.ok();
		await newer;
		waiting.at(-2)?.ok();
		await older;
		const state = ctrl.state.value;
		expect(state.kind === "ready" && state.view.month).toBe("2026-10");
	});

	it("offers the month showing even when the history doesn't reach it, newest first", async () => {
		const view = await createMockDataSource({ as: "member", now: demoNow, recap: "one-month" }).getRecap();
		expect(view.choices.map((c) => c.month)).toEqual(["2026-12"]);
		expect(monthsToOffer(view).map((c) => c.month)).toEqual(["2026-12", "2026-11"]);
		expect(monthsToOffer(view).at(1)).toEqual({ month: "2026-11", label: "November 2026", current: false });
		const full = await member().getRecap();
		expect(monthsToOffer(full)).toBe(full.choices);
	});
});
