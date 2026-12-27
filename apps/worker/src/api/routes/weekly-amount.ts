/**
 * Changing a weekly envelope's amount (MR-183): `PUT /api/envelopes/:id/weekly-amounts`, the Admin's (`requireAdmin("weeklyAmounts")`,
 * before the body is read). Core decides (`weeklyAmountCheck`) on the Worker's own rows; `weekly-amount-writes.ts` persists only what
 * passed. A check that doesn't pass is 200 data (`refused`, `blocked`, `stale`, `gone`) and writes nothing. The write is idempotent
 * on its `requestId`, writes an audit line (who did it, from which day, what it was and is) and refuses a change made from an older
 * version of the envelope. The amount is the weekly-amounts row itself: there is no second copy of it anywhere.
 */

import {
	amountText,
	envelopeAmount,
	envelopeWeek,
	isArchived,
	weeklyAmountCheck,
	type EnvelopeRecord,
	type IsoDate,
} from "@home-budget/core";
import {
	ENVELOPE_ARCHIVED_WORDS,
	ENVELOPE_GONE_WORDS,
	ENVELOPE_STALE_WORDS,
	WEEKLY_ONLY_WORDS,
	weeklyAmountBodySchema,
	weeklyAmountResultSchema,
	type WeeklyAmountResult,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import { requireAdmin } from "../auth.ts";
import type { AppEnv } from "../env.ts";
import { envelopesSnapshotFrom, loadEnvelopeVersions } from "../envelopes-data.ts";
import { replayEnvelope } from "../envelope-writes.ts";
import { loadHousehold } from "../load.ts";
import { idParam, validate } from "../schemas.ts";
import { persistWeeklyAmount } from "../weekly-amount-writes.ts";
import { smallBody } from "./pages.ts";

/** Changing a weekly envelope's amount from a week's first day (Admin only, MR-183). */
export const weeklyAmountRoutes = new Hono<AppEnv>().put(
	"/envelopes/:id/weekly-amounts",
	requireAdmin("weeklyAmounts"),
	smallBody,
	validate("param", idParam),
	validate("json", weeklyAmountBodySchema),
	async (c) => {
		const { id } = c.req.valid("param");
		const body = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const request = JSON.stringify(["weekly-amount", id, body.version, body.cents, body.start]);
		const first = await replayEnvelope(db, body.requestId, viewer, request, weeklyAmountResultSchema);
		if (first !== undefined) return c.json(first);

		/** Everything the write checks against, read fresh: the envelope as the page shows it, and the rows behind it. */
		const read = async (): Promise<
			| {
					readonly kind: "ok";
					readonly record: EnvelopeRecord;
					readonly before: (from: IsoDate) => number | null;
			  }
			| { readonly kind: "gone" | "stale" | "blocked"; readonly message: string }
		> => {
			const [household, versions] = await Promise.all([loadHousehold(db), loadEnvelopeVersions(db)]);
			const raw = household.envelopes.find((e) => e.id === id);
			if (raw === undefined) return { kind: "gone", message: ENVELOPE_GONE_WORDS };
			if (raw.cadence.kind !== "weekly" || !raw.builtIn)
				return { kind: "blocked", message: WEEKLY_ONLY_WORDS };
			if (isArchived(raw, clock.today)) return { kind: "blocked", message: ENVELOPE_ARCHIVED_WORDS };
			if ((versions.get(id) ?? 0) !== body.version) return { kind: "stale", message: ENVELOPE_STALE_WORDS };
			const record = envelopesSnapshotFrom(household, versions, clock, viewer).envelopes.find(
				(e) => e.id === id,
			);
			if (record === undefined) return { kind: "gone", message: ENVELOPE_GONE_WORDS };
			return {
				kind: "ok",
				record,
				before: (from) => envelopeAmount(raw, envelopeWeek(from)) ?? null,
			};
		};

		const state = await read();
		if (state.kind !== "ok") {
			const answer: WeeklyAmountResult = { kind: state.kind, message: state.message };
			return c.json(answer);
		}
		const checked = weeklyAmountCheck(
			{ today: clock.today, current: state.record },
			{ amountText: amountText(body.cents), start: body.start },
		);
		if (!checked.ok) {
			const refused: WeeklyAmountResult = { kind: "refused", errors: checked.errors, first: checked.first };
			return c.json(refused);
		}
		const answer: WeeklyAmountResult = { kind: "saved", from: checked.from };
		await persistWeeklyAmount(db, {
			requestId: body.requestId,
			request,
			viewer,
			clock,
			id,
			version: body.version,
			from: checked.from,
			cents: checked.request.cents,
			before: state.before(checked.from),
			answer,
		});
		// Landed, or a copy of this press landed first: either way its answer is the answer.
		const raced = await replayEnvelope(db, body.requestId, viewer, request, weeklyAmountResultSchema);
		if (raced !== undefined) return c.json(raced);
		// Not written: it changed between the read and the write.
		const again = await read();
		const result: WeeklyAmountResult =
			again.kind === "ok"
				? { kind: "stale", message: ENVELOPE_STALE_WORDS }
				: { kind: again.kind, message: again.message };
		return c.json(result);
	},
);
