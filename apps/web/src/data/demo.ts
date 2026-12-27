/**
 * What the demo login needs: the two people and who is using the demo now. Only the mock (demo) build has it: on a
 * build that uses the API this function throws before it reaches the import, so the bundle never carries the
 * Addams household (test/bundle.test.ts checks).
 */

import type { DemoState } from "../components/DemoLogin.tsx";
import { getDataSource } from "./index.ts";

const configured: unknown = import.meta.env.VITE_DATA_SOURCE;

/** Who the demo login bar offers and who is in use now. */
export async function demoState(): Promise<DemoState> {
	if (configured === "api") throw new Error("The demo login is only on the mock build.");
	const { demoLogins } = await import("./mock-data-source.ts");
	const session = await (await getDataSource()).session();
	// What the session says about each name and avatar wins: the demo's `?avatars=none` switch turns the avatars off, and a name or
	// picture saved on the Account page shows here.
	return {
		people: demoLogins().map((p) => ({
			...p,
			name: session.displayNames[p.id] ?? p.name,
			avatar: session.avatars[p.id] ?? null,
		})),
		current: session.role,
	};
}
