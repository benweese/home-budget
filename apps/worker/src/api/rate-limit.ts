/**
 * How fast one signed-in person may write, and how fast they may ask Bob. A runaway script or a stolen login token can't
 * flood the database with writes or run Bob's model hot, and a household that uses the app normally never sees the limit.
 *
 * No new table is stored. The limit counts what the app already keeps (the pattern Bob's daily cap uses), and reads the audit
 * log through `audit_log_actor_at_idx` (migration 0036), so a count is a range scan of one person's lines:
 *
 *  - **Writes:** the person's audit lines (`audit_log`, `actor_id`). Every write the person makes lands one batch of audit
 *    lines at the request's moment, so the number of DISTINCT moments is the number of write requests that landed (one alias
 *    apply that changes 300 entries is one request, not 300). Two windows: a minute (a burst) and an hour (a steady flood).
 *  - **Bob asks:** the person's `bob_asks` lines of kind `ask` (a question with a model call and one answered from the facts
 *    both leave one) in the last minute. Bob's own daily cap and per-person daily limit are unchanged and sit behind this.
 *
 * Over the limit is a 429 with a `Retry-After` (whole seconds until a place frees up) and plain words. What is NOT counted:
 * a write that was refused before it landed (no audit line), reads, and the Discord route (its own signature check and
 * Bob's shared daily cap). Nobody who isn't signed in reaches this code: they are a 401 first, and the public routes
 * (`/api/health`, Discord) write nothing per request.
 *
 * The count is read, then the write runs: two requests in the same instant can both pass a check that has room for one.
 * That can overshoot a limit by the number of requests in flight at once, never by more; these limits are a ceiling on a
 * flood, not an exact meter.
 */

import { sql } from "drizzle-orm";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { Db } from "../db/index.ts";
import type { AppEnv } from "./env.ts";
import { errorBody } from "./errors.ts";

/** One limit: no more than `limit` in any `windowSeconds`. */
export interface RateWindow {
	readonly limit: number;
	readonly windowSeconds: number;
}

/**
 * Write requests one person may land: 120 a minute (two a second, for a minute straight: a person dragging and editing) and
 * 1,500 an hour (25 a minute for an hour). A busy evening of cleaning up merchants is a few dozen requests a minute at most.
 */
export const WRITE_WINDOWS: readonly RateWindow[] = [
	{ limit: 120, windowSeconds: 60 },
	{ limit: 1_500, windowSeconds: 3_600 },
];

/** Questions one person may ask Bob in a minute: 15. Typing and sending one takes longer than four seconds. */
export const BOB_ASK_WINDOW: RateWindow = { limit: 15, windowSeconds: 60 };

/** Past this many seconds the wait is said in minutes: "about 3,598 seconds" means nothing to a person, "about 60 minutes" does. */
const SAY_MINUTES_ABOVE = 90;

/** How long to wait, in the words a person would use: seconds up to 90, then whole minutes (rounded up, so it is never too short). */
export const waitWords = (seconds: number): string => {
	if (seconds <= SAY_MINUTES_ABOVE) return `${String(seconds)} ${seconds === 1 ? "second" : "seconds"}`;
	return `${String(Math.ceil(seconds / 60))} minutes`;
};

/** A fixed, plain answer for the person; the wait is the only thing that changes. (`Retry-After` always carries whole seconds.) */
export const rateLimitWords = (what: "write" | "ask", seconds: number): string =>
	`${what === "ask" ? "That's a lot of questions" : "That's a lot of changes"} in a short time. Nothing was lost. Wait about ${waitWords(seconds)} and try again.`;

/**
 * The whole seconds until `oldest`, the moment of the `limit`-th newest request, leaves the window. It is inside the window, so
 * this is at least 1 and at most the window.
 */
const secondsUntilFree = (oldest: string, now: Date, windowSeconds: number): number =>
	Math.ceil((Date.parse(oldest) + windowSeconds * 1000 - now.getTime()) / 1000);

const sinceOf = (now: Date, windowSeconds: number): string =>
	new Date(now.getTime() - windowSeconds * 1000).toISOString();

/**
 * The seconds a person must wait before their next write, or undefined when they may write now. `oldest` is the moment of
 * the `limit`-th newest write request in the window: if there isn't one, there is room.
 */
export async function writeWait(db: Db, personId: string, now: Date): Promise<number | undefined> {
	let wait: number | undefined;
	for (const window of WRITE_WINDOWS) {
		const rows = await db.all<{ at: string }>(sql`
			SELECT DISTINCT at FROM audit_log
			WHERE actor_id = ${personId} AND at > ${sinceOf(now, window.windowSeconds)} AND at <= ${now.toISOString()}
			ORDER BY at DESC LIMIT 1 OFFSET ${window.limit - 1}`);
		const oldest = rows.at(0)?.at;
		if (oldest !== undefined) {
			wait = Math.max(wait ?? 0, secondsUntilFree(oldest, now, window.windowSeconds));
		}
	}
	return wait;
}

/** The seconds a person must wait before asking Bob again, or undefined when they may ask now. */
export async function askWait(db: Db, personId: string, now: Date): Promise<number | undefined> {
	const { limit, windowSeconds } = BOB_ASK_WINDOW;
	const rows = await db.all<{ at: string }>(sql`
		SELECT asked_at AS at FROM bob_asks
		WHERE kind = 'ask' AND person_id IN (${personId}, ${`direct:${personId}`}) AND asked_at > ${sinceOf(now, windowSeconds)} AND asked_at <= ${now.toISOString()}
		ORDER BY asked_at DESC LIMIT 1 OFFSET ${limit - 1}`);
	const oldest = rows.at(0)?.at;
	return oldest === undefined ? undefined : secondsUntilFree(oldest, now, windowSeconds);
}

/** The 429: the one error shape, `Retry-After`, and words that say nothing about anyone's data. */
export const tooFast = (c: Context<AppEnv>, what: "write" | "ask", seconds: number): Response =>
	c.json(errorBody("too_many_requests", rateLimitWords(what, seconds)), 429, {
		"Retry-After": String(seconds),
	});

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Behind the login and the clock: a write method from a person over their write limit stops here, before the body is read
 * or anything is validated. Reads and the safe methods pass untouched.
 */
export const limitWrites = createMiddleware<AppEnv>(async (c, next) => {
	if (!WRITE_METHODS.has(c.req.method)) return next();
	const wait = await writeWait(c.get("db"), c.get("viewer").id, c.get("clock").now);
	if (wait !== undefined) return tooFast(c, "write", wait);
	return next();
});
