/**
 * What the demo login needs: the two people and who is using the demo now. Only the mock (demo) build has it: on a
 * build that uses the API this function throws before it reaches the import, so the bundle never carries the
 * Addams household (test/bundle.test.ts checks).
 */

import type { DemoState } from "../components/DemoLogin.tsx";
import { getDataSource } from "./index.ts";

const configured: unknown = import.meta.env.VITE_DATA_SOURCE;

export async function demoState(): Promise<DemoState> {
	if (configured === "api") throw new Error("The demo login is only on the mock build.");
	const { demoLogins } = await import("./mock-data-source.ts");
	const session = await (await getDataSource()).session();
	// What the session says about each avatar wins (the demo's `?avatars=none` switch turns them all off).
	return {
		people: demoLogins().map((p) => ({ ...p, avatar: session.avatars[p.id] ?? null })),
		current: session.role,
	};
}
