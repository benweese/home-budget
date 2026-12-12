/**
 * A write that a page on another site asked the browser to make is refused. Sign-in is Cloudflare Access's own cookie in front
 * of the Worker, which a browser attaches to any request to this address, whoever's page started it. So a write must also have
 * been started by this app's own pages. A browser says which in `Sec-Fetch-Site` on every request (`same-origin` for the app's own
 * `fetch`; `cross-site` or `same-site` for another site's form or script), and a page can't change or hide it.
 *
 * Only a write method is checked: reads can't be read by another site (the Worker sends no CORS header, so the answer is
 * unreadable), and a read changes nothing. A request with no `Sec-Fetch-Site` at all (a script, `curl`, the tests, a browser older than
 * Safari 16.4) isn't a browser carrying a cookie for someone else's page, so it passes; the login it needs is still the header
 * Access adds. A JSON body is the other layer: another site can't send one without a CORS preflight, which is never allowed.
 * Discord's route (`POST /api/discord/interactions`) is mounted before this check and has its own signature check.
 */

import { createMiddleware } from "hono/factory";
import type { AppEnv } from "./env.ts";
import { ApiError } from "./errors.ts";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** What a browser says about who started a request: this app's own page, a page the user went to by hand, or another site. */
const OWN_PAGE = new Set(["same-origin", "none"]);

export const refuseCrossSiteWrites = createMiddleware<AppEnv>(async (c, next) => {
	const from = c.req.header("Sec-Fetch-Site");
	if (WRITE_METHODS.has(c.req.method) && from !== undefined && !OWN_PAGE.has(from.toLowerCase())) {
		throw new ApiError(403, "forbidden", "That request was started by another site, so it was refused.");
	}
	await next();
});
