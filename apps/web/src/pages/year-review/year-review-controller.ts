/**
 * Everything the Year in review page does, as signals: reading the review of a year, and stepping to another year. It reads only
 * through a {@link DataSource} (`getYearReview`) and hands every figure and sentence over as core made them: the years on offer
 * come from core's `yearReviewYears`. Nothing here adds up money. The components only show these signals, so this is also what
 * the tests drive.
 */

import { signal } from "@preact/signals";
import { yearReviewYears, type YearReviewView } from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { YEAR_REVIEW_WORDS as W } from "./year-review-words.ts";

/** Where reading the year's review stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly view: YearReviewView };

const messageOf = (error: unknown): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : W.loadErrorBody;

/** The state and actions behind the Year in review page. */
export function createYearReviewController(source: DataSource) {
	const state = signal<LoadState>({ kind: "loading" });
	/** The year last asked for; none = this year (the server's idea of it). */
	const asked = signal<number | undefined>(undefined);
	/** The years a person may pick, newest first. Kept from the last review that came, so the picker stays through a reload or an error. */
	const years = signal<readonly number[]>([]);
	/** What a screen reader is told: loading a year, or the year now showing. */
	const status = signal("");
	/** The count of the latest read: an answer that is no longer the latest is dropped, so a quick second pick wins. */
	let latest = 0;

	async function load(year?: number): Promise<void> {
		const mine = ++latest;
		asked.value = year;
		state.value = { kind: "loading" };
		status.value = year === undefined ? "" : W.loadingYear(year);
		try {
			const view = await source.getYearReview(year);
			if (mine !== latest) return;
			years.value = yearReviewYears(view.today, view.history.firstDay);
			state.value = { kind: "ready", view };
			status.value = W.shownYear(view.period.label);
		} catch (error) {
			if (mine !== latest) return;
			state.value = { kind: "error", message: messageOf(error) };
			status.value = "";
		}
	}

	return {
		state,
		asked,
		years,
		status,
		load,
		/** Steps to another year. */
		pickYear: (year: number): Promise<void> => load(year),
		/** Try again after an error: the same year again. */
		retry: (): Promise<void> => load(asked.value),
	};
}

/** What the Year in review page is wired to. */
export type YearReviewController = ReturnType<typeof createYearReviewController>;
