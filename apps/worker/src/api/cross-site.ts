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
 * Discord's route (`POST /api/discord/interactions`) is mounted before these checks and has its own signature check.
 *
 * That JSON-only layer is `requireJsonBody` below, and it is a check of its own on purpose: Hono's `json` validator reads a body
 * that isn't declared as JSON as `{}`, and a route whose body is all optional would accept `{}` and act on it. Every route
 * that has a body schema is also its own validator; this makes "a write body is JSON" true for a route added later too.
 */

import { defineMiddleware } from "hono/handler";
import type { AppEnv } from "./env.ts";
import { ApiError } from "./errors.ts";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** What a browser says about who started a request: this app's own page, a page the user went to by hand, or another site. */
const OWN_PAGE = new Set(["same-origin", "none"]);

/** 403s a write that another site's page made the browser send, before the body or the login is looked at. */
export const refuseCrossSiteWrites = defineMiddleware<AppEnv>(async (c, next) => {
	const from = c.req.header("Sec-Fetch-Site");
	if (WRITE_METHODS.has(c.req.method) && from !== undefined && !OWN_PAGE.has(from.toLowerCase())) {
		throw new ApiError(403, "forbidden", "That request was started by another site, so it was refused.");
	}
	await next();
});

/** The one media type a write body may have. Its parameters (`; charset=utf-8`) and its case don't matter. */
const JSON_TYPE = "application/json";

/**
 * Whether the request carries a body, decided without reading it. A `Content-Length` says so outright (0 is none); with none
 * but `Transfer-Encoding` (a streamed body) there is one; with neither, whatever the runtime made a body of.
 */
function hasBody(headers: Headers, raw: Request): boolean {
	const length = headers.get("Content-Length");
	if (length !== null) return Number(length) > 0;
	return headers.has("Transfer-Encoding") || raw.body !== null;
}

/**
 * A write with a body must declare it as JSON: `text/plain`, a form, multipart or nothing at all is a 415 before the body is
 * read or the login is looked at, so none of it is processed as `{}`. A write with no body (the routes that read none: Bob's
 * confirm and cancel, the Reconcile pull, removing the SimpleFIN connection) passes whatever its `Content-Type`. Reads are
 * not checked.
 */
export const requireJsonBody = defineMiddleware<AppEnv>(async (c, next) => {
	if (WRITE_METHODS.has(c.req.method) && hasBody(c.req.raw.headers, c.req.raw)) {
		const type = (c.req.header("Content-Type") ?? "").split(";").at(0)?.trim().toLowerCase();
		if (type !== JSON_TYPE) {
			throw new ApiError(
				415,
				"unsupported_media_type",
				"That request's body has to be JSON, so it was refused.",
			);
		}
	}
	await next();
});
