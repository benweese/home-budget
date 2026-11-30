/**
 * What every request carries: the Worker's bindings, and the facts the middleware work out once (who is asking,
 * what "now" is) so no route recomputes them.
 */

import type { IsoDate } from "@home-budget/core";
import type { Db, Role } from "../db/index.ts";

/**
 * The Worker's bindings. `AUTH_MODE` and `NOW_OVERRIDE` are local-development switches, set in `wrangler.jsonc`'s
 * `vars` and the test config only: with anything else (or nothing) every request without a real login is refused
 * and the clock override is rejected. Production and demo configs are generated elsewhere and leave both out.
 */
export interface Bindings {
	readonly DB: D1Database;
	/** `stub` accepts an unsigned dev token (see `auth.ts`). Anything else refuses every sign-in until real Access verification exists. */
	readonly AUTH_MODE?: string | undefined;
	/** `allowed` lets a request set the server's clock with the `X-Now` header (see `clock.ts`). */
	readonly NOW_OVERRIDE?: string | undefined;
}

/** The signed-in person. */
export interface Viewer {
	readonly id: string;
	readonly name: string;
	readonly role: Role;
}

/** The request's "now": the instant, and the household calendar day it falls on. */
export interface Clock {
	readonly now: Date;
	readonly today: IsoDate;
	/** The household time zone (the `time_zone` setting in force). */
	readonly timeZone: string;
	/** True when the `X-Now` header set it. */
	readonly overridden: boolean;
}

export interface Variables {
	db: Db;
	viewer: Viewer;
	clock: Clock;
	/** The instant an accepted `X-Now` header named; undefined when the request had none. */
	nowOverride: Date | undefined;
}

export interface AppEnv {
	Bindings: Bindings;
	Variables: Variables;
}
