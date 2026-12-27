/**
 * The Year in review on the mock data source (the public demo and every test): the Addams household's history
 * (`@home-budget/mocks`) summed by core's `buildYearReview`, for the person using the page. The same pure function the Worker
 * runs, so the demo shows the real words and numbers, with no model and no network.
 */

import {
	buildYearReview,
	dateInZone,
	YEAR_REVIEW_FIRST_YEAR,
	type RecurringRecord,
	type YearReviewView,
} from "@home-budget/core";
import { yearReviewInput, type YearReviewScenario } from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

/** Who is looking and when, for the mock Year in review. */
export interface MockYearReviewParts {
	/** Who is using the page: Gomez (admin) or Morticia (member). */
	readonly role: Role;
	/** The mock's moment (the demo's Thursday, or what `?now=` named). */
	readonly now: Date;
	/** The household's time zone. */
	readonly timeZone: string;
	/** How much history there is; none is fifteen months with the hours a week set. */
	readonly start?: YearReviewScenario | undefined;
	/** The public demo's recurring items (the ones its Recurring page lists). */
	readonly records?: readonly RecurringRecord[];
	/** The mock's own failure switch (`?mock=error` rejects everything, `?mock=loading` never answers). */
	readonly fail: () => Promise<never> | undefined;
}

/** The Year in review call of the mock data source. */
export interface MockYearReview {
	getYearReview(year?: number): Promise<YearReviewView>;
}

/** Builds the mock review from the Addams history. */
export function createMockYearReview(parts: MockYearReviewParts): MockYearReview {
	return {
		getYearReview: (year) => {
			const failed = parts.fail();
			if (failed !== undefined) return failed;
			const today = dateInZone(parts.now, parts.timeZone);
			const thisYear = Number(today.slice(0, 4));
			// The server's own refusal: a year before the first one, or one that has not started, is a mistake.
			if (
				year !== undefined &&
				(!Number.isInteger(year) || year < YEAR_REVIEW_FIRST_YEAR || year > thisYear)
			) {
				return Promise.reject(
					new DataSourceError(`Use a year from ${String(YEAR_REVIEW_FIRST_YEAR)} to ${String(thisYear)}.`, {
						status: 400,
						code: "invalid_request",
					}),
				);
			}
			const input = yearReviewInput(
				today,
				parts.start ?? "full",
				parts.role === "admin" ? "gomez" : "morticia",
				parts.records,
			);
			return Promise.resolve(
				buildYearReview(input, { now: parts.now, ...(year === undefined ? {} : { year }) }),
			);
		},
	};
}
