/**
 * The words of the Ledger's Search page (MR-196 to MR-199), in one place so a test can hold them and the page never writes its
 * own. Plain English, no jargon. Money is never in a sentence made here: core's counts line sends parts, and each amount is drawn
 * by the page's own `Money`.
 */

export const SEARCH_WORDS = {
	/** The Ledger's link, and the page's own title. */
	link: "Search",
	title: "Search the Ledger",
	intro: "Search every transaction, old ones too. Type a word, or open More filters to narrow it down.",
	/** The form's own heading (an h2 under the page title) and the name of its search landmark. */
	form: "Find a transaction",
	find: "Find in names and notes",
	search: "Search",
	searching: "Searching…",
	clear: "Clear",
	moreFilters: "More filters",
	from: "From",
	to: "To",
	min: "Smallest amount",
	max: "Largest amount",
	moneyLegend: "Which way did the money go?",
	envelope: "Envelope",
	owner: "Owner",
	status: "Status",
	tag: "Tag",
	tagHint: "A word from a #tag",
	/** Under both amount fields: the unit, the point and the missing minus sign. */
	amountHint: "In dollars, with a point for the cents, like 12.50. No minus sign.",
	recurring: "Only recurring items",
	idle: "Nothing searched yet. Press Search to list every transaction, newest first, or narrow it down first.",
	loadingTitle: "Couldn't open the search",
	loadingMessage: "Check the connection and try again.",
	errorTitle: "Couldn't search",
	errorMessage: "Can't reach the server right now. Check the connection and try again.",
	emptyTitle: "No transactions yet",
	emptyBody: "Nothing has been added to the Ledger yet. Add a transaction there and it will show up here.",
	noMatch: "No transactions match. Try fewer words, a wider range of days, or a different envelope.",
	clearSearch: "Clear the search",
	more: "Show more",
	loadingMore: "Loading more…",
	moreFailed: "Couldn't load more. Try again.",
	tryAgain: "Try again",
	privateNote: " (the description is private)",
	recurringTag: "Recurring",
} as const;

/** "Showing 50 of 140." */
export const showingText = (shown: number, count: number): string =>
	`Showing ${String(shown)} of ${String(count)}.`;
