/**
 * The mock of the Reminders page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers, with the SAME core code: a save is checked by `reminderSaveCheck`, a tick by `reminderDoneCheck` and a
 * remove by `reminderRemoveCheck` on the mock's own rows (a form that isn't good comes back `refused` with core's words, a row that
 * changed since it was read `stale`, one that isn't there `gone`). The same request id answers the same and writes once; the same id for
 * something else rejects with a 409. The list starts as `?reminders=list|empty` says (`empty` when nothing is said, so every other page
 * reads the ordinary household). The household's day is the mock clock's day in its time zone.
 */

import {
	dateInZone,
	reminderDoneCheck,
	reminderRemoveCheck,
	reminderSaveCheck,
	type Reminder,
	type RemindersData,
} from "@home-budget/core";
import type {
	ReminderDoneBody,
	ReminderDoneResult,
	ReminderRemoveBody,
	ReminderRemoveResult,
	ReminderSaveBody,
	ReminderSaveResult,
} from "@home-budget/core/wire";
import { reminderFixtures, settings, type ReminderScenario } from "@home-budget/mocks";
import { DataSourceError } from "./data-source.ts";

/** The Reminders page calls of the mock data source. */
export interface MockReminders {
	reminders(): Promise<RemindersData>;
	saveReminder(body: ReminderSaveBody): Promise<ReminderSaveResult>;
	setReminderDone(id: string, body: ReminderDoneBody): Promise<ReminderDoneResult>;
	removeReminder(id: string, body: ReminderRemoveBody): Promise<ReminderRemoveResult>;
	/** Every reminder that isn't removed, for tests to look at. */
	allReminders(): readonly Reminder[];
}

const USED = "That request id was already used for something else. Make a new request.";

type Answer = ReminderSaveResult | ReminderDoneResult | ReminderRemoveResult;

/** Builds the mock reminder list, seeded by the `?reminders=` switch. */
export function createMockReminders(options: {
	readonly personId: string;
	readonly start: ReminderScenario | undefined;
	readonly clock: Date;
	/** Whole days the public demo follows today by (0 for a scenario). */
	readonly days: number;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}): MockReminders {
	const { personId, fail } = options;
	const today = dateInZone(options.clock, settings.timeZone);
	let list: readonly Reminder[] = reminderFixtures(options.start ?? "empty", options.days);
	const seen = new Map<string, { readonly request: string; readonly result: Answer }>();
	let made = 0;

	const remember = <T extends Answer>(requestId: string, request: string, result: T): Promise<T> => {
		seen.set(requestId, { request, result });
		return Promise.resolve(result);
	};
	const replay = (requestId: string, request: string): Answer | undefined => {
		const first = seen.get(requestId);
		if (first === undefined) return undefined;
		if (first.request !== request) throw new DataSourceError(USED, { status: 409 });
		return first.result;
	};

	return {
		reminders: async () => {
			const failed = fail();
			if (failed !== undefined) return failed;
			return { today, reminders: list };
		},

		saveReminder: async (body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const { requestId, ...request } = body;
			const key = JSON.stringify(["save", request]);
			const first = replay(requestId, key);
			if (first !== undefined && (first.kind === "saved" || first.kind === "refused")) {
				return Promise.resolve(first);
			}
			const checked = reminderSaveCheck(list, request, today);
			if (!checked.ok) {
				return Promise.resolve(
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message },
				);
			}
			const { plan } = checked;
			if (plan.kind === "same") return Promise.resolve({ kind: "saved", id: plan.id, change: "same" });
			if (plan.kind === "create") {
				made += 1;
				const id = `reminder-new-${String(made)}`;
				list = [...list, { id, ...plan.fields, done: false, createdBy: personId }];
				return remember(requestId, key, { kind: "saved", id, change: "created" });
			}
			list = list.map((r) => (r.id === plan.id ? { ...r, ...plan.fields } : r));
			return remember(requestId, key, { kind: "saved", id: plan.id, change: "edited" });
		},

		setReminderDone: async (id, body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const key = JSON.stringify(["done", id, body.done]);
			const first = replay(body.requestId, key);
			if (first !== undefined && first.kind === "done") return Promise.resolve(first);
			const checked = reminderDoneCheck(list, { id, done: body.done });
			if (!checked.ok) return Promise.resolve({ kind: checked.kind, message: checked.message });
			if (checked.changed) list = list.map((r) => (r.id === id ? { ...r, done: body.done } : r));
			return remember(body.requestId, key, { kind: "done", done: body.done, changed: checked.changed });
		},

		removeReminder: async (id, body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const key = JSON.stringify(["remove", id]);
			const first = replay(body.requestId, key);
			if (first !== undefined && first.kind === "removed") return Promise.resolve(first);
			const checked = reminderRemoveCheck(list, id);
			if (!checked.ok) return Promise.resolve({ kind: checked.kind, message: checked.message });
			list = list.filter((r) => r.id !== id);
			return remember(body.requestId, key, { kind: "removed" });
		},

		allReminders: () => list,
	};
}
