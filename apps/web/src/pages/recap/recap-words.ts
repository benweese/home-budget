import { RECAP_FLEX_NAME } from "@home-budget/core";

/** "1 purchase", "3 purchases". */
const count = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/**
 * Every fixed word of the Monthly recap page. The sentences about the household's money (what changed, who spent most) and every
 * figure are core's (`buildMonthlyRecap`); these are the page's own headings, labels and notes.
 */
export const RECAP_PAGE_WORDS = {
	title: "Monthly recap",
	intro:
		"How a month went, set against the average of the months before it, and who spent it. Worked out from your own entries: every sentence comes from the figures beside it.",
	loadErrorTitle: "Couldn't load the monthly recap",
	tryAgain: "Try again",
	loadErrorBody: "Check the connection and try again.",
	loadingMonth: (label: string | undefined): string =>
		label === undefined ? "Loading the monthly recap…" : `Loading ${label}…`,
	shownMonth: (label: string, who: string): string => `Showing ${label}, ${who}.`,

	// The two filters.
	monthLabel: "Month",
	monthHint: "Choose a month to look back on.",
	monthOption: (label: string, current: boolean): string => (current ? `${label} (so far)` : label),
	ownerLabel: "Whose spending",
	ownerHint: "Everyone, one person, or the household's own.",
	everyone: "Everyone",
	householdOption: "Household",
	showingOwner: "Showing only",

	// The page's own state notes.
	noHistoryTitle: "No history for this month",
	noHistoryBody:
		"Nothing is on record this far back, so there is nothing to recap. Pick a later month, or check back once purchases come in.",
	nothingSpentTitle: "Nothing was spent",
	nothingSpentBody: "No purchases were spent in this month, so there is nothing to set out.",
	partialTitle: "This history starts part-way through the month",
	partialBody: "Every figure covers the days on record, and never stretches them into a whole month.",
	currentTitle: "This month is still going",
	currentBody: (days: number, span: string): string =>
		`The figures cover the first ${String(days)} days (${span}), and the average covers the same days of each earlier month.`,
	notEnoughTitle: "Not enough earlier months to compare",
	notEnoughBody:
		"The recap sets a month against the average of the months before it, and needs at least two of them on record. Until then it shows this month on its own.",

	// The summary.
	summaryHeading: (label: string, current: boolean): string => (current ? `${label}, so far` : label),
	spent: "Spent",
	average: (label: string): string => `Against the ${label}`,
	averageIs: (label: string): string => `The ${label}`,
	purchases: "Purchases",
	purchaseCount: (n: number): string => count(n, "purchase", "purchases"),
	summaryHint: "Money out only: paychecks, transfers and money a fund gives back are not spending.",

	// The sections, in the order they come.
	envelopesHeading: "By envelope",
	envelopesIntro: "Each envelope's spending this month against its own average, biggest first.",
	envelopesEmpty: "No envelope took any money this month.",
	storesHeading: "By store",
	storesIntro: "The stores you spent most at, against their own averages.",
	storesEmpty: "No store is named: every purchase was private or had no store words.",
	otherStores: (n: number): string => `Other stores (${String(n)})`,
	flexHeading: RECAP_FLEX_NAME,
	flexIntro: "Money that no envelope took.",
	flexEmpty: "Every purchase was in an envelope.",
	flexName: "No envelope",
	whoHeading: "Who spent it",
	whoIntro: "Each person's spending, and the household's own, against their own averages.",
	whoEmpty: "Nobody spent anything this month.",
	whoOnly: "Showing one person's spending only, so there is nothing to split.",

	// Figures on a row.
	share: (percent: number): string => `${String(percent)}% of the month`,
	averageFigure: "Average",
	purchasesOn: (n: number): string => count(n, "purchase", "purchases"),
	privateEnvelope: "Private",
	privateStores: "Private purchases",
	privateStoresNote: "Spent on purchases you may not read, counted and never named",
	cardLimitHeading: "What the recap can't say",
} as const;
