/**
 * The Monthly recap on the mock data source (the public demo and every test): the Addams household's history summed by core's
 * `buildMonthlyRecap`, for the person using the page. The same pure function the Worker runs, so the demo shows the real words and
 * numbers, with no model and no network. It refuses what the server refuses: a month that has not started, a month that isn't one,
 * and a person who isn't in the household.
 */

import {
	buildMonthlyRecap,
	dateInZone,
	monthOf,
	RECAP_HOUSEHOLD_OWNER,
	type RecapView,
} from "@home-budget/core";
import { recapInput, type RecapScenario } from "@home-budget/mocks";
import { DataSourceError, type RecapAsk, type Role } from "./data-source.ts";

/** Who is looking and when, for the mock Monthly recap. */
export interface MockRecapParts {
	/** Who is using the page: Gomez (admin) or Morticia (member). */
	readonly role: Role;
	/** The mock's moment (the demo's Thursday, or what `?now=` named). */
	readonly now: Date;
	/** The household's time zone. */
	readonly timeZone: string;
	/** How much history there is; none is eight months. */
	readonly start?: RecapScenario | undefined;
	/** The mock's own failure switch (`?mock=error` rejects everything, `?mock=loading` never answers). */
	readonly fail: () => Promise<never> | undefined;
}

/** The Monthly recap call of the mock data source. */
export interface MockRecap {
	getRecap(ask?: RecapAsk): Promise<RecapView>;
}

const refusal = (message: string): DataSourceError =>
	new DataSourceError(message, { status: 400, code: "invalid_request" });

/** Builds the mock recap from the Addams history. */
export function createMockRecap(parts: MockRecapParts): MockRecap {
	return {
		getRecap: (ask) => {
			const failed = parts.fail();
			if (failed !== undefined) return failed;
			const today = dateInZone(parts.now, parts.timeZone);
			const input = recapInput(today, parts.start ?? "full", parts.role === "admin" ? "gomez" : "morticia");
			if (ask?.month !== undefined) {
				if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ask.month)) {
					return Promise.reject(refusal("Use a month like 2026-11."));
				}
				if (ask.month > monthOf(today)) {
					return Promise.reject(refusal(`Use a month up to ${monthOf(today)}.`));
				}
			}
			if (
				ask?.ownerId !== undefined &&
				ask.ownerId !== RECAP_HOUSEHOLD_OWNER &&
				!input.people.some((p) => p.id === ask.ownerId)
			) {
				return Promise.reject(refusal("Use a person in the household, or household."));
			}
			return Promise.resolve(
				buildMonthlyRecap(input, {
					now: parts.now,
					...(ask?.month === undefined ? {} : { month: ask.month }),
					...(ask?.ownerId === undefined ? {} : { ownerId: ask.ownerId }),
				}),
			);
		},
	};
}
