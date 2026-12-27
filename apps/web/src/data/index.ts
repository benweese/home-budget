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

/**
 * True only in a `--mode publicdemo` build (set in `vite.config.ts`, which forces it off in every other mode): the demo
 * household is the filled one and moves forward by whole weeks so the public demo reads as this week. The default build, the tests and the checks
 * keep the fixtures' own Thursday, so what they read never depends on the day they run.
 */
const FOLLOW_TODAY: boolean = import.meta.env.VITE_FOLLOW_TODAY === "1";

/** The source made for one page load, with the query it was made for (see `getDataSource`). */
let shared: { readonly key: string; readonly source: Promise<DataSource> } | undefined;

async function makeDataSource(search: string): Promise<DataSource> {
	if (MOCK_MODE) {
		// The mock is loaded on demand: a build on the API never downloads the Addams household.
		const { createMockDataSource } = await import("./mock-data-source.ts");
		return createMockDataSource({
			...mockOptionsFromSearch(search, MOCK_MODE),
			...(FOLLOW_TODAY ? { followToday: new Date(), showcase: true } : {}),
		});
	}
	const { createApiDataSource } = await import("./api-data-source.ts");
	if (LOCAL_LOGIN) {
		const { localSignIn } = await import("./local-login.ts");
		return createApiDataSource(localSignIn(search));
	}
	return createApiDataSource();
}

/**
 * Where Log out goes when the session can't be read at all (a login the app has no person for, a server that is down):
 * the real app only. The demo and the local stub login have no login to leave. Kept here, behind the same switch that
 * keeps the API source out of the demo build, so the public demo never holds the address.
 */
export async function signOutFallback(): Promise<string | undefined> {
	if (MOCK_MODE || LOCAL_LOGIN) return undefined;
	return (await import("./api-data-source.ts")).SIGN_OUT_URL;
}

/**
 * The data source for this page load: made once, so the mock's in-memory writes survive a change of route (a link
 * keeps the query, so the key stays the same). On the mock the query picks the household and scenario, so a different
 * query is a different source (a test opening the app as another person); on the API nothing depends on it.
 */
export function getDataSource(search: string = location.search): Promise<DataSource> {
	const key = MOCK_MODE ? search : "";
	if (shared?.key !== key) {
		const made = makeDataSource(search);
		const entry = { key, source: made };
		shared = entry;
		// A failed start (the chunk didn't download, the login was refused) must not stick: the next try asks again.
		made.catch(() => {
			if (shared === entry) shared = undefined;
		});
	}
	return shared.source;
}
