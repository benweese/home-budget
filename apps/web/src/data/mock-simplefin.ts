/**
 * The mock of Settings' SimpleFIN connection (dev and tests only: nothing here is real, nothing is stored anywhere but
 * memory, and no token is ever sent). It answers what the Worker answers, in the Worker's words (`simplefinRefusal`).
 * What the mock does with a pasted token, so every state can be reached by hand:
 *
 * - text that isn't token-shaped (too short, odd characters) → "doesn't look like a token"
 * - starts with `used` → "already used"; starts with `offline` → "couldn't reach SimpleFIN"
 * - anything else token-shaped → connected
 *
 * The start comes from `?simplefin=connected|nokey|badkey|unreadable`; the key states refuse like the Worker (before
 * the token is "spent"). A Member's calls reject 403, like every admin-only call.
 */

import {
	simplefinRefusal,
	type SimplefinConnectResult,
	type SimplefinDisconnectResult,
	type SimplefinKeyState,
	type SimplefinStatus,
} from "@home-budget/core/wire";
import { DataSourceError, type Role } from "./data-source.ts";
import type { MockSimplefinStart } from "./mock-options.ts";

const TOKEN_SHAPE = /^[A-Za-z0-9+/_-]{16,}={0,2}$/;

/** The bank connection calls of the mock data source. */
export interface MockSimplefin {
	simplefinStatus(): Promise<SimplefinStatus>;
	simplefinConnect(token: string): Promise<SimplefinConnectResult>;
	simplefinDisconnect(): Promise<SimplefinDisconnectResult>;
}

/** Builds the pretend SimpleFIN connection, started as `?simplefin=` says. */
export function createMockSimplefin(
	role: Role,
	start: MockSimplefinStart | undefined,
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	fail: () => Promise<never> | undefined,
): MockSimplefin {
	const key: SimplefinKeyState = start === "nokey" ? "missing" : start === "badkey" ? "invalid" : "ready";
	let stored = start === "connected" || start === "unreadable";
	let readable = start === "connected";
	const guard = (): Promise<never> | undefined =>
		role === "admin"
			? fail()
			: Promise.reject(
					new DataSourceError("Only the admin can change the SimpleFIN connection.", { status: 403 }),
				);
	return {
		simplefinStatus: () =>
			guard() ??
			Promise.resolve({
				connected: stored && readable && key === "ready",
				key,
				unreadable: stored && !(readable && key === "ready"),
				lastTestAt: null,
				needsRelogin: false,
			}),
		simplefinConnect: (token) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			if (key !== "ready")
				return Promise.resolve(simplefinRefusal(key === "missing" ? "key-missing" : "key-invalid"));
			const text = token.replace(/\s+/g, "");
			if (!TOKEN_SHAPE.test(text)) return Promise.resolve(simplefinRefusal("bad-token"));
			if (text.startsWith("used")) return Promise.resolve(simplefinRefusal("already-used"));
			if (text.startsWith("offline")) return Promise.resolve(simplefinRefusal("unreachable"));
			stored = true;
			readable = true;
			return Promise.resolve({ kind: "connected" });
		},
		simplefinDisconnect: () => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			stored = false;
			readable = false;
			return Promise.resolve({ kind: "disconnected" });
		},
	};
}
