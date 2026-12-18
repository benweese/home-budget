/**
 * The Sale events section's states for `/gallery` (MR-440 to MR-443): each is the pure `SaleEventsView` on the Addams household's
 * made-up sales, read through core's own view model and checks so the words are the real ones.
 */

import {
	parseIsoDate,
	saleEventFormCheck,
	saleEventsView,
	type SaleEvent,
	type SaleEventContext,
	type SaleEventEntry,
	type SaleEventFormInput,
} from "@home-budget/core";
import type { SaleEventsPage } from "@home-budget/core/wire";
import type { ComponentChildren } from "preact";
import { blankSaleEventForm, formOf } from "./pages/envelopes/sale-events-controller.ts";
import { SALE_EVENTS_WORDS as W } from "./pages/envelopes/sale-events-words.ts";
import { SaleEventsView, type SaleEventsUi } from "./pages/envelopes/SaleEvents.tsx";

// The gallery reads core only (the mocks package stays out of the shipped app), so the made-up sales are written out here: the
// same four as the mock household's, around its demo day, Dec 3, 2026.
const d = parseIsoDate;
const sale = (
	id: string,
	name: string,
	tag: string,
	start: string,
	end: string,
	budgetCents: number,
): SaleEvent => ({
	id,
	name,
	tag,
	start: d(start),
	end: d(end),
	budgetCents,
});
const SALES: SaleEvent[] = [
	sale("sale-1", "Black Friday", "black-friday", "2026-11-26", "2026-11-30", 40000),
	sale("sale-2", "Cyber Week", "cyber-week", "2026-12-01", "2026-12-07", 15000),
	sale("sale-3", "Cobweb Clearance", "cobweb-clearance", "2026-11-29", "2026-12-04", 5000),
	sale("sale-4", "Gnome Garden Sale", "gnome-sale", "2026-12-05", "2026-12-08", 8000),
];
const line = (date: string, amountCents: number, note: string): SaleEventEntry => ({
	date: d(date),
	amountCents,
	note,
	hidden: false,
});
const ENTRIES: SaleEventEntry[] = [
	line("2026-11-27", -12500, "Hemlock & Co. toaster #black-friday"),
	line("2026-11-28", -9800, "Moonlit Market lamp #black-friday"),
	line("2026-11-30", -4500, "Cobweb Subscription Box #black-friday"),
	line("2026-12-01", -4500, "Witch Hazel Apothecary candles #cyber-week"),
	line("2026-12-02", -3000, "Moonlit Market scarf #cyber-week"),
	line("2026-11-30", -2500, "Cauldron & Co. pans #cobweb-clearance"),
	line("2026-12-02", -4000, "Cauldron & Co. kettle #cobweb-clearance"),
];
const saleEventContext = (): SaleEventContext => ({ events: SALES, words: [], defined: [] });

const noop = (): void => undefined;
const baseUi: SaleEventsUi = {
	editing: undefined,
	editedRow: undefined,
	form: blankSaleEventForm(),
	errors: {},
	saving: false,
	notice: undefined,
	onAdd: noop,
	onEdit: noop,
	onField: noop,
	onSave: noop,
	onCancel: noop,
	onGoToField: noop,
};

const pageOf = (scenario: "list" | "empty", isAdmin: boolean): SaleEventsPage => ({
	view: saleEventsView({
		today: d("2026-12-03"),
		isAdmin,
		events: scenario === "empty" ? [] : SALES,
		entries: ENTRIES,
	}),
	...(isAdmin ? { form: saleEventContext() } : {}),
});
const ADMIN = pageOf("list", true);
const EMPTY_ADMIN = pageOf("empty", true);
const EMPTY_MEMBER = pageOf("empty", false);
const MEMBER = pageOf("list", false);

const draw = (
	page: SaleEventsPage | undefined,
	over: Partial<SaleEventsUi> = {},
	state: "loading" | "error" | "ready" = "ready",
): ComponentChildren => (
	<SaleEventsView
		state={state}
		message={state === "error" ? "Can't reach the server right now." : ""}
		page={page}
		ui={{ ...baseUi, ...over }}
		focus={{ id: "status", seq: 0 }}
		onRetry={noop}
	/>
);

const newForm = (input: Partial<SaleEventFormInput>, errorsFor = true): Partial<SaleEventsUi> => {
	const form = { ...blankSaleEventForm(), ...input };
	const checked = saleEventFormCheck(saleEventContext(), form);
	return {
		editing: { kind: "new" },
		form,
		errors: errorsFor && !checked.ok ? checked.errors : {},
	};
};

const cyber = ADMIN.view.rows.find((r) => r.name === "Cyber Week");

/** Every state, in the order the gallery shows them. */
export const saleEventsStates = (): readonly (readonly [string, ComponentChildren])[] => [
	["Sale events: loading", draw(undefined, {}, "loading")],
	["Sale events: the list could not be read", draw(undefined, {}, "error")],
	["Sale events: empty, for the admin", draw(EMPTY_ADMIN)],
	["Sale events: empty, for a member", draw(EMPTY_MEMBER)],
	["Sale events: on now, coming, closed with a leftover and over budget, for the admin", draw(ADMIN)],
	["Sale events: the same for a member, no buttons", draw(MEMBER)],
	["Sale events: the form for a new sale, nothing typed", draw(ADMIN, newForm({}, false))],
	[
		"Sale events: the form, filled in",
		draw(
			ADMIN,
			newForm({
				name: "Spider Silk Sale",
				tag: "silk-sale",
				start: "2026-12-04",
				end: "2026-12-06",
				budget: "90",
			}),
		),
	],
	[
		"Sale events: the form, every field wrong",
		draw(ADMIN, newForm({ name: "", tag: "groceries", start: "", end: "", budget: "lots" })),
	],
	[
		"Sale events: the form, the word clashes over the days",
		draw(
			ADMIN,
			newForm({
				name: "Cyber Week again",
				tag: "cyber-week",
				start: "2026-12-02",
				end: "2026-12-04",
				budget: "50",
			}),
		),
	],
	[
		"Sale events: changing a sale, its word can't be typed over",
		draw(ADMIN, {
			editing: { kind: "edit", id: cyber?.id ?? "" },
			editedRow: cyber,
			form: cyber === undefined ? blankSaleEventForm() : formOf(cyber),
		}),
	],
	[
		"Sale events: saving",
		draw(ADMIN, {
			...newForm({
				name: "Spider Silk Sale",
				tag: "silk-sale",
				start: "2026-12-04",
				end: "2026-12-06",
				budget: "90",
			}),
			saving: true,
			notice: { kind: "working", title: W.working, lines: [] },
		}),
	],
	[
		"Sale events: after saving",
		draw(ADMIN, { notice: { kind: "saved", title: W.created("Spider Silk Sale"), lines: [] } }),
	],
	[
		"Sale events: a refusal from the server",
		draw(ADMIN, {
			...newForm({
				name: "Spider Silk Sale",
				tag: "silk-sale",
				start: "2026-12-04",
				end: "2026-12-06",
				budget: "90",
			}),
			notice: { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] },
		}),
	],
	[
		"Sale events: a sale that changed first",
		draw(ADMIN, {
			notice: { kind: "gone", title: W.staleTitle, lines: ["That sale event changed since you opened it."] },
		}),
	],
	[
		"Sale events: a call that failed",
		draw(ADMIN, { notice: { kind: "problem", title: W.problemTitle, lines: [W.unreachable] } }),
	],
];
