/**
 * The address of each page a link or a redirect names. `routes.tsx` is where a page is registered; a page's own
 * component imports its neighbours' addresses from here instead of repeating the strings (a test checks every
 * address here is a real route).
 */
export const PATHS = {
	home: "/",
	dashboard: "/dashboard",
	spend: "/spend",
	ledger: "/ledger",
	/** The Ledger's Search page (MR-196): reached by a link on the Ledger, never from the menu. */
	ledgerSearch: "/ledger/search",
	envelopes: "/envelopes",
	/** The three hubs (ADR 0052): each is a page of links to the pages it holds. */
	bills: "/bills",
	goals: "/goals",
	reports: "/reports",
	plans: "/plans",
	/** Christmas: both people keep the gift list; the admin closes a year. */
	christmas: "/christmas",
	debts: "/debts",
	college: "/college",
	retirement: "/retirement",
	/** Taxes: both people read the checklist and the result, the admin alone sees the numbers and changes it; a wide screen only. */
	taxes: "/taxes",
	planned: "/planned-costs",
	reminders: "/reminders",
	receipts: "/receipts",
	whatIf: "/what-if",
	/** Year in review: both people read it; reached from the Reports hub, never from the menu. */
	yearReview: "/year-review",
	recap: "/recap",
	/** Spending breakdown: one fund or tag as a PDF to send; reached from the Reports hub, never from the menu. */
	breakdown: "/breakdown",
	billCalendar: "/bill-calendar",
	bob: "/bob",
	reconcile: "/reconcile",
	aliases: "/aliases",
	cleanup: "/cleanup",
	cards: "/cards",
	tags: "/tags",
	recurring: "/recurring",
	moneyMovements: "/money-movements",
	settings: "/settings",
	setup: "/setup",
	account: "/account",
	/** Report a problem: under the avatar menu, for both roles. */
	report: "/report",
	help: "/help",
	emergency: "/emergency",
	/** A developer page: in the routes table, but never linked to from the app. */
	gallery: "/gallery",
} as const;

/** The route that shows one envelope's charges: `/envelopes/:id`. Reached by a link from an envelope, never from the menu. */
export const ENVELOPE_CHARGES_ROUTE = "/envelopes/:id";

/** The address of one envelope's charges: `/envelopes/groceries`. The id is encoded (an id is opaque, so anything goes). */
export function envelopeChargesPath(id: string): string {
	return `${PATHS.envelopes}/${encodeURIComponent(id)}`;
}
