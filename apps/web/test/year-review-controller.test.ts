import { describe, expect, it } from "vitest";
import type { YearReviewView } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createYearReviewController } from "../src/pages/year-review/year-review-controller.ts";
import { YEAR_REVIEW_WORDS as W } from "../src/pages/year-review/year-review-words.ts";

const member = () => createMockDataSource({ as: "member", now: demoNow });
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A source whose year reads are held until released one by one, recording what was asked. */
function held(base: DataSource) {
	const asked: (number | undefined)[] = [];
	const waiting: { year: number | undefined; ok: () => void; fail: (e: Error) => void }[] = [];
	const source: DataSource = {
		...base,
		getYearReview: (year) => {
			asked.push(year);
			return new Promise<YearReviewView>((resolve, reject) => {
				waiting.push({
					year,
					ok: () => {
						void base.getYearReview(year).then(resolve, reject);
					},
					fail: reject,
				});
			});
		},
	};
	return { source, asked, waiting };
}

describe("the Year in review's read", () => {
	it("starts loading, then holds the review with the years to pick and says which is showing", async () => {
		const ctrl = createYearReviewController(member());
		expect(ctrl.state.value).toEqual({ kind: "loading" });
		await ctrl.load();
		const state = ctrl.state.value;
		expect(state.kind).toBe("ready");
		expect(state.kind === "ready" && state.view.period.year).toBe(2026);
		expect(ctrl.years.value).toEqual([2026, 2025]);
		expect(ctrl.status.value).toBe(W.shownYear("2026 so far"));
		expect(ctrl.asked.value).toBeUndefined();
	});

	it("asks for this year with no year, and for a picked year by its number", async () => {
		const { source, asked, waiting } = held(member());
		const ctrl = createYearReviewController(source);
		const first = ctrl.load();
		waiting.at(-1)?.ok();
		await first;
		const second = ctrl.pickYear(2025);
		expect(ctrl.state.value).toEqual({ kind: "loading" });
		expect(ctrl.status.value).toBe(W.loadingYear(2025));
		waiting.at(-1)?.ok();
		await second;
		expect(asked).toEqual([undefined, 2025]);
		const state = ctrl.state.value;
		expect(state.kind === "ready" && state.view.period).toMatchObject({ year: 2025, toDate: false });
		expect(ctrl.asked.value).toBe(2025);
	});

	it("keeps the years to pick through a reload and an error, so the picker stays", async () => {
		const { source, waiting } = held(member());
		const ctrl = createYearReviewController(source);
		const first = ctrl.load();
		waiting.at(-1)?.ok();
		await first;
		void ctrl.pickYear(2025);
		expect(ctrl.years.value).toEqual([2026, 2025]);
		waiting.at(-1)?.fail(new DataSourceError("Down."));
		await settle();
		expect(ctrl.state.value).toEqual({ kind: "error", message: "Down." });
		expect(ctrl.years.value).toEqual([2026, 2025]);
		expect(ctrl.status.value).toBe("");
	});

	it("says its own words for an error that has none, and Try again asks for the same year again", async () => {
		const { source, asked, waiting } = held(member());
		const ctrl = createYearReviewController(source);
		void ctrl.load(2025);
		waiting.at(-1)?.fail(new Error("raw"));
		await settle();
		expect(ctrl.state.value).toEqual({ kind: "error", message: W.loadErrorBody });
		const again = ctrl.retry();
		expect(ctrl.state.value).toEqual({ kind: "loading" });
		waiting.at(-1)?.ok();
		await again;
		expect(asked).toEqual([2025, 2025]);
		expect(ctrl.state.value.kind).toBe("ready");
	});

	it("drops an answer that is no longer the latest ask, whichever way it ends", async () => {
		const { source, waiting } = held(member());
		const ctrl = createYearReviewController(source);
		void ctrl.load(2025);
		const second = ctrl.pickYear(2026);
		// The newer ask answers first; the older one arrives late, and must not replace it.
		waiting.at(1)?.ok();
		await second;
		waiting.at(0)?.ok();
		await settle();
		const state = ctrl.state.value;
		expect(state.kind === "ready" && state.view.period.year).toBe(2026);
		// A late failure of an older ask is dropped too.
		void ctrl.load(2025);
		const newest = ctrl.pickYear(2026);
		waiting.at(3)?.ok();
		await newest;
		waiting.at(2)?.fail(new DataSourceError("Late."));
		await settle();
		expect(ctrl.state.value.kind).toBe("ready");
	});

	it("never adds up money: it holds core's view as it came", async () => {
		const mock = member();
		const ctrl = createYearReviewController(mock);
		await ctrl.load();
		const state = ctrl.state.value;
		expect(state.kind === "ready" && state.view).toEqual(await mock.getYearReview());
	});
});
