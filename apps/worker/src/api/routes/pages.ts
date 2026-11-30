/**
 * What the two pages read and write, for anyone signed in (Member and Admin): the snapshots, and the few writes the
 * pages need (Add it, Add a charge, a Needs-a-note save, a move between envelopes). Every write re-checks with core on
 * fresh rows; the Worker persists only what core's plan says (`writes.ts`). Settings, Reconcile, recurring items,
 * aliases and the rest stay Admin-only stubs (`admin.ts`).
 */

import {
	dashboardAddCharge,
	partnerAdd,
	partnerMove,
	partnerSaveNote,
	type PartnerAddResult,
	type SpendRequest,
} from "@home-budget/core";
import {
	entryRequestSchema,
	moveBodySchema,
	moveResultSchema,
	noteBodySchema,
	partnerAddResultSchema,
	partnerSnapshotSchema,
	dashboardSnapshotSchema,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import type { Db } from "../../db/index.ts";
import type { AppEnv, Clock, Viewer } from "../env.ts";
import { ApiError } from "../errors.ts";
import { loadHousehold } from "../load.ts";
import { privacyFor } from "../privacy.ts";
import { loadJobHealth } from "../reconcile-data.ts";
import { emptyQuery, idParam, validate } from "../schemas.ts";
import { dashboardSnapshotOf, partnerSnapshotOf, type SnapshotInput } from "../snapshots.ts";
import { settingsOn } from "../views.ts";
import {
	entryIdFor,
	moveIdFor,
	persistAdd,
	persistMove,
	persistNote,
	planProblems,
	replayOf,
} from "../writes.ts";

/** Everything a snapshot needs, read fresh. */
async function readInput(db: Db, clock: Clock, viewer: Viewer): Promise<SnapshotInput> {
	const [household, jobHealth] = await Promise.all([loadHousehold(db), loadJobHealth(db)]);
	return { household, clock, viewer, settings: settingsOn(household, clock), jobHealth };
}

const NOT_AVAILABLE = ["That isn't available right now. Reload the page."];

export const pageRoutes = new Hono<AppEnv>()
	.get("/snapshot/partner", validate("query", emptyQuery), async (c) => {
		const input = await readInput(c.get("db"), c.get("clock"), c.get("viewer"));
		// Checked on the way out: the page parses the same schema, so what leaves is what it accepts.
		return c.json(partnerSnapshotSchema.parse(partnerSnapshotOf(input)));
	})

	.get("/snapshot/dashboard", validate("query", emptyQuery), async (c) => {
		const input = await readInput(c.get("db"), c.get("clock"), c.get("viewer"));
		return c.json(dashboardSnapshotSchema.parse(dashboardSnapshotOf(input)));
	})

	// Add it (`kind: "add"`) and Add a charge (`kind: "charge"`). Idempotent on `requestId`: the repeat gets the
	// first answer and writes nothing. The owner and `created_by` are never read from the body (the schema is strict).
	.post("/entries", validate("json", entryRequestSchema), async (c) => {
		const body = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const id = entryIdFor(body.requestId);
		const first = await replayOf(db, "entries", id, viewer, partnerAddResultSchema);
		if (first !== undefined) return c.json(first);

		const input = await readInput(db, clock, viewer);
		const { requestId, ...request } = body;
		const result: PartnerAddResult =
			request.kind === "charge"
				? dashboardAddCharge(dashboardSnapshotOf(input), spendOf(request), clock.now)
				: partnerAdd(
						partnerSnapshotOf(input),
						{ ...spendOf(request), ...(request.pull === undefined ? {} : { pull: request.pull }) },
						clock.now,
					);
		if (result.kind !== "write") return c.json(result);
		const problems = planProblems(input.household, result.plan);
		if (problems.length > 0) return c.json({ kind: "problem" as const, problems });
		try {
			await persistAdd(db, { requestId, viewer, clock, plan: result.plan, answer: result });
		} catch (error) {
			// The same request id arriving twice at once: the second insert is refused, and it gets the first's answer.
			const raced = await replayOf(db, "entries", id, viewer, partnerAddResultSchema);
			if (raced !== undefined) return c.json(raced);
			throw error;
		}
		return c.json(result);
	})

	// Needs a note: only the note changes. The note core builds is re-made from the real (unmasked) row so another
	// person's private tag in it is kept, and what comes back is masked for this viewer.
	.patch("/entries/:id/note", validate("param", idParam), validate("json", noteBodySchema), async (c) => {
		const { id } = c.req.valid("param");
		const body = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const input = await readInput(db, clock, viewer);
		const request = { entryId: id, ...body };
		const seen = partnerSaveNote(partnerSnapshotOf(input), request, clock.now);
		if (seen.kind !== "saved") return c.json(seen);
		const entry = input.household.entries.find((e) => e.id === id);
		const real = partnerSaveNote(partnerSnapshotOf(input, { masked: false }), request, clock.now);
		if (entry === undefined || real.kind !== "saved") {
			return c.json({ kind: "problem" as const, problems: NOT_AVAILABLE });
		}
		const kept = await persistNote(c.env.DB, {
			entryId: id,
			viewer,
			clock,
			oldNote: entry.note,
			newNote: real.note,
		});
		if (!kept) {
			throw new ApiError(409, "conflict", "That payment changed while you were saving. Reload the page.");
		}
		return c.json({ ...seen, note: privacyFor(input.household, viewer).note(real.note) });
	})

	// A plain move between two weekly envelopes this week (a pull rides along with Add it instead).
	.post("/envelope-moves", validate("json", moveBodySchema), async (c) => {
		const { requestId, ...request } = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const id = moveIdFor(requestId);
		const first = await replayOf(db, "envelope_moves", id, viewer, moveResultSchema);
		if (first !== undefined) return c.json(first);

		const input = await readInput(db, clock, viewer);
		const result = partnerMove(partnerSnapshotOf(input), request, clock.now);
		if (result.kind !== "write") return c.json(result);
		const known = new Set(input.household.envelopes.map((e) => e.id));
		if (!known.has(result.move.from) || !known.has(result.move.to)) {
			return c.json({ kind: "problem" as const, problems: NOT_AVAILABLE });
		}
		try {
			await persistMove(db, { requestId, viewer, clock, move: result.move, answer: result });
		} catch (error) {
			const raced = await replayOf(db, "envelope_moves", id, viewer, moveResultSchema);
			if (raced !== undefined) return c.json(raced);
			throw error;
		}
		return c.json(result);
	});

/** The spend request core reads: the body's amount, note, day and envelope (no `kind`, no request id). */
function spendOf(request: {
	readonly amountCents: number;
	readonly note: string;
	readonly date: string;
	readonly envelopeId?: string;
}): SpendRequest {
	const { amountCents, note, date, envelopeId } = request;
	return { amountCents, note, date, ...(envelopeId === undefined ? {} : { envelopeId }) };
}
