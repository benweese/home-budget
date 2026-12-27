/**
 * Closing a weekly envelope for the week, and reopening it (MR-184, MR-185): `POST /api/envelopes/:id/close-week` and
 * `POST /api/envelopes/:id/reopen-week`, the Admin's (`requireAdmin("closeWeek")`, before the body is read). Core decides
 * (`weekChangeCheck`) on the Worker's own rows; `envelope-week-writes.ts` persists only what passed. A check that doesn't pass is 200
 * data (`blocked`, `stale`, `gone`) and writes nothing. Every press is idempotent on its `requestId`, writes one audit line (who,
 * which week, closed or reopened) and is refused when made from an older version of the envelope. The week is the one holding today.
 */

import {
	envelopeWeek,
	isArchived,
	weekChangeCheck,
	type IsoDate,
	type EnvelopeRecord,
	type WeekAction,
} from "@home-budget/core";
import {
	ENVELOPE_ARCHIVED_WORDS,
	ENVELOPE_GONE_WORDS,
	ENVELOPE_STALE_WORDS,
	WEEK_ROLLED_WORDS,
	weekChangeBodySchema,
	envelopeChangeResultSchema,
	type EnvelopeChangeResult,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import type { Db } from "../../db/index.ts";
import { requireAdmin } from "../auth.ts";
import type { AppEnv, Clock, Viewer } from "../env.ts";
import { envelopesSnapshotFrom, loadEnvelopeVersions } from "../envelopes-data.ts";
import { replayEnvelope } from "../envelope-writes.ts";
import { persistWeekChange } from "../envelope-week-writes.ts";
import { loadHousehold } from "../load.ts";
import { idParam, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

/** The envelope as the page shows it to this viewer, or why it can't be changed. */
async function read(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	id: string,
	version: number,
): Promise<
	| { readonly kind: "ok"; readonly record: EnvelopeRecord }
	| { readonly kind: "gone" | "stale" | "blocked"; readonly message: string }
> {
	const [household, versions] = await Promise.all([loadHousehold(db), loadEnvelopeVersions(db)]);
	const raw = household.envelopes.find((e) => e.id === id);
	if (raw === undefined) return { kind: "gone", message: ENVELOPE_GONE_WORDS };
	if (isArchived(raw, clock.today)) return { kind: "blocked", message: ENVELOPE_ARCHIVED_WORDS };
	if ((versions.get(id) ?? 0) !== version) return { kind: "stale", message: ENVELOPE_STALE_WORDS };
	const record = envelopesSnapshotFrom(household, versions, clock, viewer).envelopes.find((e) => e.id === id);
	return record === undefined ? { kind: "gone", message: ENVELOPE_GONE_WORDS } : { kind: "ok", record };
}

/** Closes or reopens one weekly envelope for this week; the answer is kept with the audit line so a repeat says the same. */
async function changeWeek(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	action: WeekAction,
	id: string,
	requestId: string,
	version: number,
	weekStart: IsoDate,
): Promise<EnvelopeChangeResult> {
	const request = JSON.stringify([`${action}-week`, id, version, weekStart]);
	const first = await replayEnvelope(db, requestId, viewer, request, envelopeChangeResultSchema);
	if (first !== undefined) return first;
	// The page showed an earlier week: the week has rolled over since (MR-184). Nothing is written, and the page reads again.
	const week = envelopeWeek(clock.today).start;
	if (weekStart !== week) return { kind: "stale", message: WEEK_ROLLED_WORDS };
	const found = await read(db, clock, viewer, id, version);
	if (found.kind !== "ok") return { kind: found.kind, message: found.message };
	const checked = weekChangeCheck(found.record, action, viewer.role === "admin" ? "admin" : "member");
	if (!checked.ok) return { kind: "blocked", message: checked.message };
	const answer: EnvelopeChangeResult = { kind: action === "close" ? "closed" : "reopened" };
	await persistWeekChange(db, {
		requestId,
		request,
		viewer,
		clock,
		id,
		version,
		action,
		week,
		answer,
	});
	// Landed, or a copy of this press landed first: either way its answer is the answer.
	const raced = await replayEnvelope(db, requestId, viewer, request, envelopeChangeResultSchema);
	if (raced !== undefined) return raced;
	// Not written: it changed between the read and the write.
	const again = await read(db, clock, viewer, id, version);
	return again.kind === "ok"
		? { kind: "stale", message: ENVELOPE_STALE_WORDS }
		: { kind: again.kind, message: again.message };
}

/** Closing a weekly envelope for the week and reopening it (Admin only, MR-184, MR-185). */
export const envelopeWeekRoutes = new Hono<AppEnv>()
	.post(
		"/envelopes/:id/close-week",
		requireAdmin("closeWeek"),
		smallBody,
		validate("param", idParam),
		validate("json", weekChangeBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, version, weekStart } = c.req.valid("json");
			return c.json(
				await changeWeek(
					c.get("db"),
					c.get("clock"),
					c.get("viewer"),
					"close",
					id,
					requestId,
					version,
					weekStart,
				),
			);
		},
	)
	.post(
		"/envelopes/:id/reopen-week",
		requireAdmin("closeWeek"),
		smallBody,
		validate("param", idParam),
		validate("json", weekChangeBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, version, weekStart } = c.req.valid("json");
			return c.json(
				await changeWeek(
					c.get("db"),
					c.get("clock"),
					c.get("viewer"),
					"reopen",
					id,
					requestId,
					version,
					weekStart,
				),
			);
		},
	);
