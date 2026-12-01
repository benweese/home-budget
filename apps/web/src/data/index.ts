/**
 * Which data source the app runs on: the one place to change when the API-backed source exists. Until then the
 * mock (the Addams household, writes in memory) is the default. The `?mock=` / `?as=` / `?now=` switches only
 * work on the mock, so a build that uses the API ignores them.
 */

import type { DataSource } from "./data-source.ts";
import { mockOptionsFromSearch } from "./mock-options.ts";

const configured: unknown = import.meta.env.VITE_DATA_SOURCE;
/** True on the mock data source. Change the default here (not in pages) when the API source lands. */
export const MOCK_MODE: boolean = configured !== "api";

let shared: Promise<DataSource> | undefined;

/** The data source for this page load: made once, so the mock's in-memory writes survive a change of route. */
export function getDataSource(search: string = location.search): Promise<DataSource> {
	// The mock is loaded on demand: a build on the API never downloads the Addams household.
	if (shared === undefined) {
		const made = import("./mock-data-source.ts").then(({ createMockDataSource }) =>
			createMockDataSource(mockOptionsFromSearch(search, MOCK_MODE)),
		);
		shared = made;
		// A failed load (the chunk didn't download) must not stick: the next try asks again.
		made.catch(() => {
			if (shared === made) shared = undefined;
		});
	}
	return shared;
}
