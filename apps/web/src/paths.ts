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
	envelopes: "/envelopes",
	reconcile: "/reconcile",
	aliases: "/aliases",
	cards: "/cards",
	recurring: "/recurring",
	moneyMovements: "/money-movements",
	settings: "/settings",
	account: "/account",
	help: "/help",
	emergency: "/emergency",
	/** A developer page: in the routes table, but never linked to from the app. */
	gallery: "/gallery",
} as const;
