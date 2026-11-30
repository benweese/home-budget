/**
 * The `/api` routes, in one chain so Hono RPC can type them (`AppType`): `hc<AppType>(origin)` gives apps/web a
 * typed client. Order matters: the clock-header check and the headers come first, `/api/health` answers without a
 * login, and everything after `authenticate` needs a signed-in person.
 */

import { Hono } from "hono";
import { authenticate } from "./auth.ts";
import { readClock, readNowHeader } from "./clock.ts";
import type { AppEnv } from "./env.ts";
import { adminRoutes } from "./routes/admin.ts";
import { readRoutes } from "./routes/read.ts";

export const api = new Hono<AppEnv>()
	// Everything here is private household data: nothing is stored by a browser or a proxy.
	.use("*", async (c, next) => {
		c.header("Cache-Control", "no-store");
		await next();
	})
	.use("*", readNowHeader)
	/** Liveness check for the shell and the e2e smoke tests. No login. */
	.get("/health", (c) => c.json({ status: "ok" }))
	.use("*", authenticate, readClock)
	.route("/", readRoutes)
	.route("/", adminRoutes);
