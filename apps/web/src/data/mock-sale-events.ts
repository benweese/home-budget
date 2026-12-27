/**
 * The mock of the Sale events section (dev and tests only: nothing here is real, and nothing is stored anywhere but memory). It
 * answers what the Worker answers: the view is core's `saleEventsView` on the mock's own events and tagged lines, a save is checked
 * again by core's `saleEventSaveCheck` (a form that isn't good comes back `refused` with core's words, a row that changed since it was
 * read `stale`, one that isn't there `gone`), and the same request id answers the same way and writes once. Everyone reads; only the
 * admin saves (a Member's save rejects 403). The section starts as `?sales=list|empty` says.
 */

import {
	saleEventPickerTags,
	saleEventSaveCheck,
	saleEventsView,
	type IsoDate,
	type PickerTag,
	type SaleEvent,
} from "@home-budget/core";
import type { SaleEventSaveBody, SaleEventSaveResult, SaleEventsPage } from "@home-budget/core/wire";
import {
	saleEventContext,
	saleEventEntries,
	saleEventRecords,
	type SaleEventsScenario,
} from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

/** The Sale events calls of the mock data source. */
export interface MockSaleEvents {
	saleEvents(): Promise<SaleEventsPage>;
	saveSaleEvent(body: SaleEventSaveBody): Promise<SaleEventSaveResult>;
	/** The events that are on or coming, as tags a picker offers. */
	saleEventTags(): readonly PickerTag[];
	/** Every event, for tests to look at. */
	allSaleEvents(): readonly SaleEvent[];
}

const NOT_FOR_YOU = "Only the admin can add or change a sale event.";

/** Builds the mock sale-event store, seeded by the `?sales=` switch. */
export function createMockSaleEvents(
	role: Role,
	start: SaleEventsScenario | undefined,
	today: () => IsoDate,
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	fail: () => Promise<never> | undefined,
): MockSaleEvents {
	let events: readonly SaleEvent[] = start === "empty" ? [] : saleEventRecords();
	const entries = saleEventEntries();
	const seen = new Map<string, SaleEventSaveResult>();
	let made = 0;
	const context = () => ({ ...saleEventContext(), events });
	return {
		saleEvents: () =>
			fail() ??
			Promise.resolve({
				view: saleEventsView({ today: today(), isAdmin: role === "admin", events, entries }),
				...(role === "admin" ? { form: context() } : {}),
			}),
		saveSaleEvent: (body) => {
			const blocked =
				role === "admin" ? fail() : Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
			if (blocked !== undefined) return blocked;
			const first = seen.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const { requestId, ...request } = body;
			const checked = saleEventSaveCheck(context(), request);
			if (!checked.ok) {
				return Promise.resolve(
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message },
				);
			}
			const { plan } = checked;
			let result: SaleEventSaveResult;
			if (plan.kind === "same") {
				result = { kind: "saved", id: plan.id, change: "same" };
			} else if (plan.kind === "create") {
				made += 1;
				const id = `sale-new-${String(made)}`;
				events = [...events, { id, ...plan.fields }];
				result = { kind: "saved", id, change: "created" };
			} else {
				events = events.map((e) => (e.id === plan.id ? { id: e.id, ...plan.fields } : e));
				result = { kind: "saved", id: plan.id, change: "edited" };
			}
			seen.set(requestId, result);
			return Promise.resolve(result);
		},
		saleEventTags: () => saleEventPickerTags(events, today()),
		allSaleEvents: () => events,
	};
}
