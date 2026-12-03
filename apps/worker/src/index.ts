import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { api } from "./api/app.ts";
import type { AppEnv } from "./api/env.ts";
import { notFound, onError } from "./api/errors.ts";
import { scheduled } from "./jobs/scheduled.ts";

/**
 * The home-budget Worker. Static files (the built front end in apps/web/dist) are served by Workers Static
 * Assets before this code runs; only `/api/*` reaches the Worker (`run_worker_first` in wrangler.jsonc), and
 * any other unknown path falls back to the app's index.html.
 */
const app = new Hono<AppEnv>()
	.use(
		"/api/*",
		secureHeaders({
			contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
			referrerPolicy: "no-referrer",
			crossOriginOpenerPolicy: "same-origin",
			permissionsPolicy: { camera: [], microphone: [], geolocation: [] },
		}),
	)
	.route("/api", api)
	.notFound(notFound)
	.onError(onError);

/** The route types for Hono RPC: `hc<AppType>("/")` in apps/web is a typed client of these routes. */
export type AppType = typeof app;

/**
 * The Worker's entry: `fetch` (the app) and `scheduled` (the one hourly Cron Trigger, see `jobs/`). `app` itself is
 * returned so tests can call `app.request`.
 */
export default Object.assign(app, { scheduled });
