/**
 * Warning flags, for anyone signed in (Member and Admin): what is raised, and the dismiss and undo of one.
 *
 * The read is the same for both roles; what is private to someone else comes back without its name (core's `flagsFor`). A dismissal
 * is the household's (either person hides it for both) and only ever appends a row. A flag id that nothing raises right now is a 200
 * `unknown` that writes nothing, so a guessed or stale id leaves no trace. Every write is idempotent on its `requestId`.
 */

import { SNOOZE_REFUSED_WORDS, snoozeAllowed } from "@home-budget/core";
import {
	flagAskBodySchema,
	flagDismissBodySchema,
	flagMarkAnswerSchema,
	flagMarkBodySchema,
	flagUndoBodySchema,
	flagWriteAnswerSchema,
	flagsViewSchema,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import type { AppEnv } from "../env.ts";
import { ApiError } from "../errors.ts";
import {
	flagsViewFor,
	writeAsk,
	writeFlagRow,
	writeMark,
	type FlagWrite,
	type MarkWrite,
} from "../flags-data.ts";
import { emptyQuery, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

const USED = new ApiError(409, "conflict", "That request id was already used. Make a new request.");

const answerOf = (written: FlagWrite) => {
	if (written.kind === "conflict") throw USED;
	return flagWriteAnswerSchema.parse(written.answer);
};

const markAnswerOf = (written: MarkWrite) => {
	if (written.kind === "conflict") throw USED;
	return flagMarkAnswerSchema.parse(written.answer);
};

/** Warning flags: read, dismiss, undo, mark a line, and (Member only) ask the Admin to update an amount. */
export const flagRoutes = new Hono<AppEnv>()
	.get("/flags", validate("query", emptyQuery), async (c) => {
		const view = await flagsViewFor(c.get("db"), c.get("clock"), c.get("viewer"));
		return c.json(flagsViewSchema.parse(view));
	})

	.post("/flags/dismiss", smallBody, validate("json", flagDismissBodySchema), async (c) => {
		const { flagId, requestId, snoozeUntil } = c.req.valid("json");
		const clock = c.get("clock");
		// A last day must be after today and within a year (core's rule, MR-247); none is for good.
		if (snoozeUntil !== undefined && !snoozeAllowed(clock.today, snoozeUntil)) {
			throw new ApiError(400, "invalid_request", SNOOZE_REFUSED_WORDS);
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
	})

	// A Member asks the admin to update the recurring amount behind a price that went up (MR-282). The admin has the update itself.
	.post("/flags/ask", smallBody, validate("json", flagAskBodySchema), async (c) => {
		if (c.get("viewer").role === "admin") {
			throw new ApiError(
				403,
				"forbidden",
				"The admin can update the recurring amount directly. Nothing was changed.",
			);
		}
		const { flagId, requestId } = c.req.valid("json");
		const written = await writeAsk(c.get("db"), c.get("clock"), c.get("viewer"), { flagId, requestId });
		return c.json(answerOf(written));
	})

	// A "look at this later" mark on a Ledger line, or taking it off (MR-248): either role, household-wide, never touches the entry.
	.post("/flags/marks", smallBody, validate("json", flagMarkBodySchema), async (c) => {
		const { entryId, marked, requestId } = c.req.valid("json");
		const written = await writeMark(c.get("db"), c.get("clock"), c.get("viewer"), {
			entryId,
			marked,
			requestId,
		});
		return c.json(markAnswerOf(written));
	});
