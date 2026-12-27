/**
 * The Reminders page's routes (MR-471 to MR-474): the list, a save, a tick and a remove, for anyone signed in (the list is the
 * household's, so there is no admin-only part and no "not yours"). Core decides every write (`reminderSaveCheck`, `reminderDoneCheck`,
 * `reminderRemoveCheck`) on the Worker's own rows; `reminder-writes.ts` persists only what passed. A check that doesn't pass is 200 data
 * (`refused`, `stale`, `gone`, `full`) and writes nothing. Every write is idempotent on its `requestId` and writes an audit line.
 */

import {
	REMINDER_FULL_WORDS,
	REMINDER_STALE_WORDS,
	reminderDoneCheck,
	reminderRemoveCheck,
	reminderSaveCheck,
} from "@home-budget/core";
import {
	reminderDoneBodySchema,
	reminderDoneResultSchema,
	reminderRemoveBodySchema,
	reminderRemoveResultSchema,
	reminderSaveBodySchema,
	reminderSaveResultSchema,
	remindersDataSchema,
	type ReminderDoneResult,
	type ReminderRemoveResult,
	type ReminderSaveResult,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import type { AppEnv } from "../env.ts";
import {
	persistNewReminder,
	persistReminderDone,
	persistReminderEdit,
	persistReminderRemove,
	reminderIdFor,
	replayReminder,
} from "../reminder-writes.ts";
import { remindersOf } from "../reminders-data.ts";
import { emptyQuery, idParam, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

/** The household's shared reminders list; anyone signed in may do everything (MR-471 to MR-474). */
export const reminderRoutes = new Hono<AppEnv>()
	// The page's data: the household's day and the list. Checked on the way out against the wire schema.
	.get("/reminders", validate("query", emptyQuery), async (c) => {
		const reminders = await remindersOf(c.get("db"));
		return c.json(remindersDataSchema.parse({ today: c.get("clock").today, reminders }));
	})

	// Save a reminder (no `id` = a new one). A refusal is a 200 answer with core's words and writes nothing; a row that isn't there is
	// `gone`, one that changed since the page read it is `stale`. A repeat of the request id gets the first answer and writes once; the
	// same id with other changes is a 409.
	.post("/reminders", smallBody, validate("json", reminderSaveBodySchema), async (c) => {
		const { requestId, ...body } = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const request = JSON.stringify(["save", body.id ?? null, body.basis ?? null, body.text, body.date]);
		const first = await replayReminder(db, requestId, viewer, request, reminderSaveResultSchema);
		if (first !== undefined) return c.json(first);

		const checked = reminderSaveCheck(await remindersOf(db), body, clock.today);
		if (!checked.ok) {
			const answer: ReminderSaveResult =
				checked.kind === "refused"
					? { kind: "refused", errors: checked.errors, first: checked.first }
					: { kind: checked.kind, message: checked.message };
			return c.json(answer);
		}
		const { plan } = checked;
		const write = { requestId, request, viewer, clock };
		const again = async () => {
			const raced = await replayReminder(db, requestId, viewer, request, reminderSaveResultSchema);
			return raced === undefined ? undefined : c.json(raced);
		};
		if (plan.kind === "same") {
			const same: ReminderSaveResult = { kind: "saved", id: plan.id, change: "same" };
			return c.json(same);
		}
		if (plan.kind === "create") {
			const created: ReminderSaveResult = { kind: "saved", id: reminderIdFor(requestId), change: "created" };
			try {
				const id = await persistNewReminder(db, { ...write, fields: plan.fields, answer: created });
				if (id !== undefined) return c.json(created);
				const raced = await again();
				if (raced !== undefined) return raced;
				// Not written and no earlier copy of this press: the list filled up between core's check and the insert.
				const full: ReminderSaveResult = { kind: "full", message: REMINDER_FULL_WORDS };
				return c.json(full);
			} catch (error) {
				// Two copies of one press: the second insert is refused, and the first one's answer is the answer.
				const raced = await again();
				if (raced === undefined) throw error;
				return raced;
			}
		}
		const edited: ReminderSaveResult = { kind: "saved", id: plan.id, change: "edited" };
		const done = await persistReminderEdit(db, {
			...write,
			id: plan.id,
			before: plan.before,
			fields: plan.fields,
			answer: edited,
		});
		if (done) return c.json(edited);
		const raced = await again();
		if (raced !== undefined) return raced;
		const stale: ReminderSaveResult = { kind: "stale", message: REMINDER_STALE_WORDS };
		return c.json(stale);
	})

	// Tick a reminder off, or put it back. Ticking what is already ticked is fine and writes nothing.
	.post(
		"/reminders/:id/done",
		smallBody,
		validate("param", idParam),
		validate("json", reminderDoneBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, done } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = JSON.stringify(["done", id, done]);
			const first = await replayReminder(db, requestId, viewer, request, reminderDoneResultSchema);
			if (first !== undefined) return c.json(first);
			const checked = reminderDoneCheck(await remindersOf(db), { id, done });
			if (!checked.ok) {
				const gone: ReminderDoneResult = { kind: checked.kind, message: checked.message };
				return c.json(gone);
			}
			const answer: ReminderDoneResult = { kind: "done", done, changed: checked.changed };
			if (!checked.changed) return c.json(answer);
			const written = await persistReminderDone(db, { id, requestId, request, viewer, clock, done, answer });
			if (written) return c.json(answer);
			// Not written: a copy of this press wrote it first, or someone else already put the row in that state.
			const raced = await replayReminder(db, requestId, viewer, request, reminderDoneResultSchema);
			return c.json(raced ?? { kind: "done", done, changed: false });
		},
	)

	// Remove (archive) a reminder: it leaves the list, never the history.
	.post(
		"/reminders/:id/remove",
		smallBody,
		validate("param", idParam),
		validate("json", reminderRemoveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = JSON.stringify(["remove", id]);
			const first = await replayReminder(db, requestId, viewer, request, reminderRemoveResultSchema);
			if (first !== undefined) return c.json(first);
			const checked = reminderRemoveCheck(await remindersOf(db), id);
			if (!checked.ok) {
				const gone: ReminderRemoveResult = { kind: checked.kind, message: checked.message };
				return c.json(gone);
			}
			const answer: ReminderRemoveResult = { kind: "removed" };
			const written = await persistReminderRemove(db, { id, requestId, request, viewer, clock, answer });
			if (written) return c.json(answer);
			const raced = await replayReminder(db, requestId, viewer, request, reminderRemoveResultSchema);
			const gone: ReminderRemoveResult = {
				kind: "gone",
				message: "That reminder isn't there any more. The list has been read again.",
			};
			return c.json(raced ?? gone);
		},
	);
