/**
 * Which data source the app runs on: the one place to choose. The default is the mock (the Addams household, writes
 * in memory). `VITE_DATA_SOURCE=api` builds the API-backed source (`api-data-source.ts`) for a Worker that signs people
 * in itself (Cloudflare Access adds the login; the app sends none). `npm run app:build:local` (`--mode localdev`) is the
 * API source plus a local stub login and a pretend "now" (`local-login.ts`) for `wrangler dev`; it is the only build
 * that has them. The `?mock=` / `?as=` / `?now=` switches only work on the mock: an API build ignores them.
 */

import type { DataSource } from "./data-source.ts";
import { mockOptionsFromSearch } from "./mock-options.ts";

const configured: unknown = import.meta.env.VITE_DATA_SOURCE;
/** True on the mock data source. */
export const MOCK_MODE: boolean = configured !== "api";

/** True only in a `--mode localdev` build (set in `vite.config.ts`, which forces it off in every other mode). */
const LOCAL_LOGIN: boolean = import.meta.env.VITE_LOCAL_LOGIN === "1";

let shared: Promise<DataSource> | undefined;

async function makeDataSource(search: string): Promise<DataSource> {
	if (MOCK_MODE) {
		// The mock is loaded on demand: a build on the API never downloads the Addams household.
		const { createMockDataSource } = await import("./mock-data-source.ts");
		return createMockDataSource(mockOptionsFromSearch(search, MOCK_MODE));
	}
	const { createApiDataSource } = await import("./api-data-source.ts");
	if (LOCAL_LOGIN) {
		const { localSignIn } = await import("./local-login.ts");
		return createApiDataSource(localSignIn(search));
	}
	return createApiDataSource();
}

/** The data source for this page load: made once, so the mock's in-memory writes survive a change of route. */
export function getDataSource(search: string = location.search): Promise<DataSource> {
	if (shared === undefined) {
		const made = makeDataSource(search);
		shared = made;
		// A failed start (the chunk didn't download, the login was refused) must not stick: the next try asks again.
		made.catch(() => {
			if (shared === made) shared = undefined;
		});
	}
	return shared;
}

/** Forgets the shared source, as a fresh page load would (tests that open the whole app as different people). */
export function resetDataSource(): void {
	shared = undefined;
}
