/**
 * The server's "now". Every route reads the time from `c.get("clock")` and nothing else (no route calls
 * `new Date()` itself), so a test or the demo can pin the day.
 *
 * - **Override:** the `X-Now` request header, a full ISO 8601 moment with a zone (`2026-12-03T15:00:00Z`).
 *   It is honoured only when the local `NOW_OVERRIDE` variable is exactly `allowed` (local development and the
 *   test config). With anything else the request is rejected with 400 `now_override_not_allowed`: the header is never
 *   quietly ignored, and never used. A malformed value is a 400 `invalid_now` everywhere.
 * - **The day** is the moment's calendar date in the household time zone (the `time_zone` setting in force,
 *   through core's `dateInZone`), so `today` follows the household's midnight, not UTC's.
 */

import { dateInZone, parseIsoDate } from "@home-budget/core";
import { eq } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import { settingColumns, settings } from "../db/index.ts";
import { SETTING_KEYS, settingOn, type SettingRow } from "../db/settings.ts";
import type { AppEnv, Clock } from "./env.ts";
import { isDayInRange } from "./limits.ts";
import { ApiError } from "./errors.ts";

/** The request header that sets the server's clock (local development only). */
export const NOW_HEADER = "X-Now";

/**
 * The response header that says what moment the server used for the request. The app keeps its own "now" from it
 * (a device's clock can be wrong), so no page ever asks the device what time it is.
 */
export const SERVER_NOW_HEADER = "X-Server-Now";

/** The real time, ignoring any override. The local dev tick route (to refuse a far-off `X-Now`), the crash alert's throttle and `/api/health?check=pull` use it. */
export const realNow = (): Date => new Date();

/** The value of `NOW_OVERRIDE` that allows the header. */
export const NOW_OVERRIDE_ALLOWED = "allowed";

// eslint-disable-next-line security/detect-unsafe-regex -- anchored, no nested repetition; runs on one short header value
const MOMENT = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

/** The moment an `X-Now` value names, or undefined when it isn't a full ISO 8601 moment with a zone. */
export function parseNow(value: string): Date | undefined {
	const day = MOMENT.exec(value)?.at(1);
	// A real calendar day (2026-02-30 is not one) inside the days the API answers for, here and in UTC.
	if (day === undefined || !isDayInRange(day)) return undefined;
	const instant = new Date(value);
	if (Number.isNaN(instant.getTime()) || !isDayInRange(instant.toISOString().slice(0, 10))) return undefined;
	return instant;
}

/**
 * Checks the `X-Now` header on every API request, before anyone signs in: a server that doesn't allow the override
 * says so to everyone, the same way. Sets `nowOverride`.
 */
export const readNowHeader = createMiddleware<AppEnv>(async (c, next) => {
	const value = c.req.header(NOW_HEADER);
	if (value === undefined) {
		c.set("nowOverride", undefined);
		return next();
	}
	if (c.env.NOW_OVERRIDE !== NOW_OVERRIDE_ALLOWED) {
		throw new ApiError(
			400,
			"now_override_not_allowed",
			`This server doesn't accept the ${NOW_HEADER} header. Remove it and try again.`,
		);
	}
	const instant = parseNow(value);
	if (instant === undefined) {
		throw new ApiError(
			400,
			"invalid_now",
			`${NOW_HEADER} must be a full moment with a time zone, like 2026-12-03T15:00:00Z.`,
		);
	}
	c.set("nowOverride", instant);
	return next();
});

/**
 * The clock for a moment. The household time zone is the `time_zone` setting in force on the moment's UTC day (the
 * zone itself can't be needed to find the day its own setting started).
 */
export function clockAt(now: Date, overridden: boolean, settingRows: readonly SettingRow[]): Clock {
	const zone = settingOn(settingRows, SETTING_KEYS.timeZone, parseIsoDate(now.toISOString().slice(0, 10)));
	if (zone === undefined) {
		throw new ApiError(500, "misconfigured", "The household time zone isn't set in Settings.");
	}
	try {
		return { now, today: dateInZone(now, zone.value), timeZone: zone.value, overridden };
	} catch {
		throw new ApiError(500, "misconfigured", "The household time zone in Settings isn't a real time zone.");
	}
}

/** Sets `clock` for the request: the real time, or the accepted override. Runs after sign-in. */
export const readClock = createMiddleware<AppEnv>(async (c, next) => {
	const rows = await c
		.get("db")
		.select(settingColumns)
		.from(settings)
		.where(eq(settings.key, SETTING_KEYS.timeZone));
	const override = c.get("nowOverride");
	const clock = clockAt(override ?? new Date(), override !== undefined, rows);
	c.set("clock", clock);
	c.header(SERVER_NOW_HEADER, clock.now.toISOString());
	await next();
});
