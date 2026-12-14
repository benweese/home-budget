import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { api } from "./api/app.ts";
import type { AppEnv } from "./api/env.ts";
import { notFound, onError } from "./api/errors.ts";
import { email } from "./email/handler.ts";
import { scheduled } from "./jobs/scheduled.ts";

/** One year is the floor for HSTS preload; two years is chosen here. Subdomains are included, never "preload". */
const HSTS = "max-age=63072000; includeSubDomains";

/**
 * The home-budget Worker. Static files (the built front end in apps/web/dist) are served by Workers Static
 * Assets before this code runs; only `/api/*` reaches the Worker (`run_worker_first` in wrangler.jsonc), and
 * any other unknown path falls back to the app's index.html.
 */

const app = new Hono<AppEnv>()
	// Every /api answer, errors and 404s included (they are built after these run): private household data is never
	// stored by a browser or a proxy, never framed, and a browser is told to use https for two years.
	.use("/api/*", async (c, next) => {
		await next();
		c.header("Cache-Control", "no-store");
	})
	.use(
		"/api/*",
		secureHeaders({
			contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
			referrerPolicy: "no-referrer",
			crossOriginOpenerPolicy: "same-origin",
			permissionsPolicy: { camera: [], microphone: [], geolocation: [] },
			strictTransportSecurity: HSTS,
			xFrameOptions: "DENY",
		}),
	)
	.route("/api", api)
	.notFound(notFound)
	.onError(onError);

/** The route types for Hono RPC: `hc<AppType>("/")` in apps/web is a typed client of these routes. */
export type AppType = typeof app;

/**
 * The Worker's entry: `fetch` (the app), `scheduled` (the one hourly Cron Trigger, see `jobs/`) and `email` (forwarded bills, see `email/`). `app` itself is
 * returned so tests can call `app.request`.
 */
export default Object.assign(app, { scheduled, email });
