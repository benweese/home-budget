/**
 * Warning flags, for anyone signed in (Member and Admin): what is raised, and the dismiss and undo of one.
 *
 * The read is the same for both roles; what is private to someone else comes back without its name (core's `flagsFor`). A dismissal
 * is the household's (either person hides it for both) and only ever appends a row. A flag id that nothing raises right now is a 200
 * `unknown` that writes nothing, so a guessed or stale id leaves no trace. Every write is idempotent on its `requestId`.
 */

import { addDays } from "@home-budget/core";
import {
	flagDismissBodySchema,
	flagUndoBodySchema,
	flagWriteAnswerSchema,
	flagsViewSchema,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import type { AppEnv } from "../env.ts";
import { ApiError } from "../errors.ts";
import { flagsViewFor, writeFlagRow, type FlagWrite } from "../flags-data.ts";
import { emptyQuery, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

/** The furthest day a dismissal may be hidden until: a year out (the app sends none, which is for good). */
export const MAX_SNOOZE_DAYS = 365;

const USED = new ApiError(409, "conflict", "That request id was already used. Make a new request.");

const answerOf = (written: FlagWrite) => {
	if (written.kind === "conflict") throw USED;
	return flagWriteAnswerSchema.parse(written.answer);
};

export const flagRoutes = new Hono<AppEnv>()
	.get("/flags", validate("query", emptyQuery), async (c) => {
		const view = await flagsViewFor(c.get("db"), c.get("clock"), c.get("viewer"));
		return c.json(flagsViewSchema.parse(view));
	})

	.post("/flags/dismiss", smallBody, validate("json", flagDismissBodySchema), async (c) => {
		const { flagId, requestId, snoozeUntil } = c.req.valid("json");
		const clock = c.get("clock");
		if (
			snoozeUntil !== undefined &&
			(snoozeUntil <= clock.today || snoozeUntil > addDays(clock.today, MAX_SNOOZE_DAYS))
		) {
			throw new ApiError(
				400,
				"invalid_request",
				"Pick a day after today and within a year, or leave it out.",
			);
		}
		const written = await writeFlagRow(c.get("db"), clock, c.get("viewer"), {
			kind: "dismissed",
			flagId,
			requestId,
			...(snoozeUntil === undefined ? {} : { snoozeUntil }),
		});
		return c.json(answerOf(written));
	})

	.post("/flags/undo", smallBody, validate("json", flagUndoBodySchema), async (c) => {
		const { flagId, requestId } = c.req.valid("json");
		const written = await writeFlagRow(c.get("db"), c.get("clock"), c.get("viewer"), {
			kind: "undone",
			flagId,
			requestId,
		});
		return c.json(answerOf(written));
	});
