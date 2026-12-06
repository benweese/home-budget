/**
 * The `/api` routes, in one chain so Hono RPC can type them (`AppType`): `hc<AppType>(origin)` gives apps/web a
 * typed client. The security headers and `no-store` are set by the root app around everything here (`src/index.ts`).
 * Order matters: `/api/health` answers without a login or a clock, then the clock-header check, and everything after
 * `authenticate` needs a signed-in person.
 */

import { Hono } from "hono";
import { authenticate } from "./auth.ts";
import { readClock, readNowHeader } from "./clock.ts";
import type { AppEnv } from "./env.ts";
import { accountRoutes } from "./routes/account.ts";
import { adminRoutes } from "./routes/admin.ts";
import { envelopeEditorRoutes } from "./routes/envelope-editor.ts";
import { devJobRoutes, devRoutesOff } from "./routes/dev-jobs.ts";
import { ledgerRoutes } from "./routes/ledger.ts";
import { pageRoutes } from "./routes/pages.ts";
import { readRoutes } from "./routes/read.ts";

export const api = new Hono<AppEnv>()
	/** Liveness check for the shell and the e2e smoke tests. No login, and it ignores `X-Now`. */
	.get("/health", (c) => c.json({ status: "ok" }))
	.use("*", readNowHeader)
	// Before the login, on purpose: where the dev routes are off they are a 404 for everyone, so a deployment check can
	// see it without a login. That reveals only that the prefix is special, never data; every other path still fails
	// closed with a 401.
	.use("/dev/*", devRoutesOff)
	.use("*", authenticate, readClock)
	.route("/", readRoutes)
	.route("/", pageRoutes)
	.route("/", ledgerRoutes)
	.route("/", envelopeEditorRoutes)
	.route("/", accountRoutes)
	.route("/", adminRoutes)
	.route("/", devJobRoutes);
