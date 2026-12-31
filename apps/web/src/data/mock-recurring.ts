/**
 * The mock of the Recurring items page's table (dev and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers: a save is checked again by core's `recurringSaveCheck` on the mock's own rows (a form that
 * isn't good comes back `refused` with core's words, an item that changed since the page read it `stale`, one that isn't there `gone`),
 * a new amount or schedule on a running item ends the old row the day before and starts a new one, an end day only sets the end, and a
 * removal archives the row (it leaves the list; nothing is deleted). The same request id answers the same way and writes once. The
 * table starts as `?recurring=list|empty|problems|history` says. A Member's calls reject 403, like every admin-only call.
 */

import {
	recurringEndCheck,
	recurringRemoveCheck,
	recurringSaveCheck,
	type IsoDate,
	type RecurringRecord,
	type RecurringSnapshot,
	type Schedule,
} from "@home-budget/core";
import type {
	RecurringEndResult,
	RecurringRemoveResult,
	RecurringSaveBody,
	RecurringSaveResult,
} from "@home-budget/core/wire";
import { recurringSnapshot, shiftDay, shiftSchedule, type RecurringScenario } from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

/** The schedule with a last day, or (`null`) with none. */
function withEnd(schedule: Schedule, on: IsoDate | null): Schedule {
	if (on !== null) return { ...schedule, end: on };
	const { start, every, shift } = schedule;
	return schedule.unit === "week"
		? { unit: "week", every, weekday: schedule.weekday, start, shift }
		: { unit: schedule.unit, every, day: schedule.day, start, shift };
}

/** The Recurring items calls of the mock data source. */
export interface MockRecurring {
	recurringSnapshot(): Promise<RecurringSnapshot>;
	/** The bills list as Bob reads it, for either person (the Recurring page itself stays the admin's). */
	billsForBob(): Promise<RecurringSnapshot>;
	saveRecurring(body: RecurringSaveBody): Promise<RecurringSaveResult>;
	endRecurring(id: string, requestId: string, basis: string, on: IsoDate | null): Promise<RecurringEndResult>;
	removeRecurring(id: string, requestId: string, basis: string): Promise<RecurringRemoveResult>;
	/** The items that were removed (archived), oldest first, for tests to look at. */
	archivedRecurring(): readonly RecurringRecord[];
}

/** What the mock's debt management plan does with the recurring table (MR-508): read it, add a bill, end one and follow a rule change. */
export interface MockBills {
	items(): readonly RecurringRecord[];
	add(record: RecurringRecord): void;
	/** Ends a bill on `on`, or removes it when it has not started by then. */
	end(id: string, on: IsoDate): void;
	/** Calls back when a rule change moves an item to a new row. */
	onRuleChange(listener: (oldId: string, newId: string) => void): void;
}

const NOT_FOR_YOU = "Only the admin can use the Recurring items page.";

/** Builds the mock recurring table for one viewer, seeded by the `?recurring=` switch. */
export function createMockRecurring(
	role: Role,
	start: RecurringScenario | undefined,
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	fail: () => Promise<never> | undefined,
	/** The public demo: the whole days it follows today by, and the items it lists instead. */
	demo: { readonly days: number; readonly items?: readonly RecurringRecord[] } = { days: 0 },
): MockRecurring & { readonly bills: MockBills } {
	const table = recurringSnapshot(start ?? "list");
	// Weekly rules move with the household, as they do in the forecast; monthly and yearly ones stay on the calendar.
	const seed = {
		today: shiftDay(table.today, demo.days),
		items: (demo.items ?? table.items).map((item) => ({
			...item,
			schedule: shiftSchedule(item.schedule, demo.days),
		})),
	};
	let rows: readonly RecurringRecord[] = seed.items;
	const archived: RecurringRecord[] = [];
	const ruleListeners: ((oldId: string, newId: string) => void)[] = [];
	const bills: MockBills = {
		items: () => rows,
		add: (record) => {
			rows = [...rows, record];
		},
		end: (id, on) => {
			const row = rows.find((r) => r.id === id);
			if (row === undefined) return;
			if (row.schedule.start > on) {
				archived.push(row);
				rows = rows.filter((r) => r.id !== id);
			} else if (row.schedule.end === undefined || row.schedule.end > on) {
				rows = rows.map((r) => (r.id === id ? { ...r, schedule: withEnd(r.schedule, on) } : r));
			}
		},
		onRuleChange: (listener) => {
			ruleListeners.push(listener);
		},
	};
	/** Answers by request id, kept only for a press that wrote (a refusal, a stale page or a "gone" can be pressed again with the same id). */
	const seenSaves = new Map<string, RecurringSaveResult>();
	const seenEnds = new Map<string, RecurringEndResult>();
	const seenRemoves = new Map<string, RecurringRemoveResult>();
	let made = 0;
	const guard = (): Promise<never> | undefined =>
		role === "admin" ? fail() : Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
	const read = (): RecurringSnapshot => ({ today: seed.today, items: rows });

	return {
		recurringSnapshot: () => guard() ?? Promise.resolve(read()),
		billsForBob: () => fail() ?? Promise.resolve(read()),
		saveRecurring: (body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenSaves.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const { requestId, ...request } = body;
			const checked = recurringSaveCheck(read(), request);
			if (!checked.ok) {
				return Promise.resolve(
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message },
				);
			}
			const { plan } = checked;
			let result: RecurringSaveResult;
			if (plan.kind === "same") {
				return Promise.resolve({ kind: "saved", id: plan.id, change: "same" });
			}
			const withIdentity = (id: string, fields: typeof plan.fields): RecurringRecord => ({
				...fields,
				id,
				entriesAhead: 0,
			});
			if (plan.kind === "create") {
				made += 1;
				const id = `recurring-new-${String(made)}`;
				rows = [...rows, withIdentity(id, plan.fields)];
				result = { kind: "saved", id, change: "created" };
			} else if (plan.kind === "edit") {
				rows = rows.map((r) =>
					r.id === plan.id
						? {
								...plan.fields,
								id: r.id,
								entriesAhead: r.entriesAhead,
								...(r.setAside === true ? { setAside: true } : {}),
							}
						: r,
				);
				result = { kind: "saved", id: plan.id, change: "edited" };
			} else {
				made += 1;
				const id = `recurring-new-${String(made)}`;
				rows = [
					...rows.map((r) => (r.id === plan.id ? { ...r, schedule: { ...r.schedule, end: plan.endOn } } : r)),
					withIdentity(id, plan.fields),
				];
				result = { kind: "saved", id, change: "changed", endedOn: plan.endOn };
				for (const listener of ruleListeners) listener(plan.id, id);
			}
			seenSaves.set(requestId, result);
			return Promise.resolve(result);
		},
		endRecurring: (id, requestId, basis, on) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenEnds.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const checked = recurringEndCheck(read(), { id, basis, on });
			if (!checked.ok) {
				return Promise.resolve({ kind: checked.kind, message: checked.message });
			}
			const result: RecurringEndResult = { kind: "ended", on, same: checked.same };
			if (!checked.same) {
				rows = rows.map((r) => (r.id === id ? { ...r, schedule: withEnd(r.schedule, on) } : r));
				seenEnds.set(requestId, result);
			}
			return Promise.resolve(result);
		},
		removeRecurring: (id, requestId, basis) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenRemoves.get(requestId);
			if (first !== undefined) return Promise.resolve(first);
			const checked = recurringRemoveCheck(read(), { id, basis });
			if (!checked.ok) return Promise.resolve({ kind: checked.kind, message: checked.message });
			const row = rows.find((r) => r.id === id);
			if (row !== undefined) archived.push(row);
			rows = rows.filter((r) => r.id !== id);
			const result: RecurringRemoveResult = { kind: "removed" };
			seenRemoves.set(requestId, result);
			return Promise.resolve(result);
		},
		archivedRecurring: () => archived,
		bills,
	};
}
