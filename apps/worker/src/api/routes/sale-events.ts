/**
 * The Sale events section's routes (MR-440 to MR-443): the read (anyone signed in; the admin also gets what the form checks against)
 * and the save (the Admin only, `requireAdmin("saleEvents")`, before the body is read). Core decides every write
 * (`saleEventSaveCheck`) on the Worker's own rows, so the words and the limits are the mock's; `sale-event-writes.ts` persists only
 * what passed. A check that doesn't pass is 200 data (`refused`, `stale`, `gone`) and writes nothing. Every write is idempotent on its
 * `requestId` and writes an audit line (who did it).
 */

import { SALE_EVENT_WORDS, saleEventSaveCheck } from "@home-budget/core";
import {
	saleEventSaveBodySchema,
	saleEventSaveResultSchema,
	saleEventsPageSchema,
	type SaleEventSaveResult,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import { requireAdmin } from "../auth.ts";
import type { AppEnv } from "../env.ts";
import {
	persistNewSaleEvent,
	persistSaleEventEdit,
	saleEventStillAsRead,
	replaySaleEvent,
	saleEventIdFor,
} from "../sale-event-writes.ts";
import { loadSaleEventContext, loadSaleEventsPage } from "../sale-events-data.ts";
import { emptyQuery, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

/**
 * Sale events: anyone signed in reads what is left of each budget, the Admin adds and changes them (MR-440 to
 * MR-443).
 */
export const saleEventRoutes = new Hono<AppEnv>()
	// What the section reads: every event with what is left of its budget, as this person may read the lines. Any signed-in person.
	.get("/sale-events", validate("query", emptyQuery), async (c) => {
		const page = await loadSaleEventsPage(c.get("db"), c.get("clock"), c.get("viewer"));
		return c.json(saleEventsPageSchema.parse(page));
	})

	// Save an event (no `id` = a new one). A refusal is a 200 answer with core's words and writes nothing; a row that isn't there is
	// `gone`, and one that changed since the page read it is `stale`. A repeat of the request id gets the first answer and writes
	// once; the same id with other changes is a 409.
	.post(
		"/sale-events",
		requireAdmin("saleEvents"),
		smallBody,
		validate("json", saleEventSaveBodySchema),
		async (c) => {
			const { requestId, ...body } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = JSON.stringify([
				"save",
				body.id ?? null,
				body.basis ?? null,
				body.name,
				body.tag,
				body.start,
				body.end,
				body.budgetCents,
			]);
			const first = await replaySaleEvent(db, requestId, viewer, request, saleEventSaveResultSchema);
			if (first !== undefined) return c.json(first);

			const context = await loadSaleEventContext(db, viewer);
			const checked = saleEventSaveCheck(context, body);
			if (!checked.ok) {
				const answer: SaleEventSaveResult =
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			const { plan } = checked;
			const write = { requestId, request, viewer, clock };
			const again = async () => {
				const raced = await replaySaleEvent(db, requestId, viewer, request, saleEventSaveResultSchema);
				return raced === undefined ? undefined : c.json(raced);
			};
			if (plan.kind === "same") {
				const same: SaleEventSaveResult = { kind: "saved", id: plan.id, change: "same" };
				return c.json(same);
			}
			if (plan.kind === "create") {
				const created: SaleEventSaveResult = {
					kind: "saved",
					id: saleEventIdFor(requestId),
					change: "created",
				};
				try {
					const id = await persistNewSaleEvent(db, { ...write, fields: plan.fields, answer: created });
					if (id !== undefined) return c.json(created);
					// Not written: a copy of this very press wrote it first, else another tab took the word on those days.
					const raced = await again();
					if (raced !== undefined) return raced;
					const clash: SaleEventSaveResult = {
						kind: "refused",
						errors: {
							tag: `#${plan.fields.tag} is already used by another sale event on some of those days.`,
						},
						first: "tag",
					};
					return c.json(clash);
				} catch (error) {
					// Two copies of one press: the second insert is refused, and the first one's answer is the answer.
					const raced = await again();
					if (raced === undefined) throw error;
					return raced;
				}
			}
			const edited: SaleEventSaveResult = { kind: "saved", id: plan.id, change: "edited" };
			const done = await persistSaleEventEdit(db, {
				...write,
				id: plan.id,
				before: plan.before,
				fields: plan.fields,
				answer: edited,
			});
			if (done) return c.json(edited);
			const raced = await again();
			if (raced !== undefined) return raced;
			// The row is as the page read it, so the edit was refused for the word: another event holds it on those days.
			if (await saleEventStillAsRead(db, plan.id, plan.before)) {
				const clash: SaleEventSaveResult = {
					kind: "refused",
					errors: {
						tag: `#${plan.fields.tag} is already used by another sale event on some of those days.`,
					},
					first: "tag",
				};
				return c.json(clash);
			}
			const stale: SaleEventSaveResult = { kind: "stale", message: SALE_EVENT_WORDS.stale };
			return c.json(stale);
		},
	);
