import { YEAR_INSIGHT_TITLES, type YearInsightState } from "@home-budget/core";

/** "1 purchase", "3 purchases". */
const count = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** The fixed words of the dashboard's Year in review card; its lines are core's (`yearReviewCard`). */
export const YEAR_CARD_WORDS = {
	loadErrorTitle: "Couldn't load the year in review",
	loading: "Loading…",
	/** Said under the lines: the page has all seven, and no card links to it (the Account page is the one way in). */
	more: "The whole review, with all seven insights, is on the Account page, under Year in review.",
} as const;

/**
 * Every fixed word of the Year in review page. The sentences about the household's money (what an insight found, what the funds
 * saved, how much history there is) are core's; these are the page's own headings, labels and notes.
 */
export const YEAR_REVIEW_WORDS = {
	title: "Year in review",
	intro:
		"Where the year's money went, worked out from your own entries. No guesses: every sentence below comes from the figures beside it.",
	loadErrorTitle: "Couldn't load the year in review",
	loadErrorBody: "Check the connection and try again.",
	loadingYear: (year: number): string => `Loading ${String(year)}…`,
	shownYear: (label: string): string => `Showing ${label}.`,
	yearLabel: "Year",
	yearHint: "Choose a year to look back on.",
	yearOption: (year: number, current: boolean): string =>
		current ? `${String(year)} (so far)` : String(year),

	// The page's own state notes.
	emptyTitle: "No history yet",
	emptyBody: (coverText: string): string =>
		`Nothing is on record ${coverText}, so there is nothing to add up yet. The cards below say what each one needs.`,
	partialTitle: "This history starts part-way through",
	partialBody: (sinceText: string): string =>
		`Every figure covers the days on record, ${sinceText}, and never stretches them into a whole year.`,

	// The headline numbers.
	headlineHeading: "The year in numbers",
	spent: (label: string): string => `Spent ${label}`,
	perMonth: "An average month",
	perMonthNeeds: "Needs 28 days of history before an average month means anything.",
	purchases: "Purchases",
	purchaseCount: (n: number): string => count(n, "purchase", "purchases"),
	headlineHint: "Money out only: paychecks, transfers and money a fund gives back are not spending.",

	// The seven insights.
	insightsHeading: "Seven things the year shows",
	insightsIntro: "Each card says it in a sentence first, then shows the figures it is made from.",
	insightTitles: YEAR_INSIGHT_TITLES,
	stateWords: {
		figures: "",
		"needs-setting": "Needs a setting",
		"not-enough-history": "Not enough history yet",
	} satisfies Record<YearInsightState, string>,
	needsSettingHow:
		"An admin sets the hours a week in Settings, under Household, in the row called Hours worked in a week. You reach Settings from the Account page. Once it is set, both people see this card with figures.",
	needsSettingWho: "Only an admin can set it.",
	notEnoughHow: "This fills in by itself as more days are on record.",

	// Figures inside the insight cards.
	hourly: {
		perHour: "Take-home pay for an hour of work",
		spendHours: "Spending cost, in hours of work",
		biggest: "The biggest envelopes, in hours of work",
		hours: "Hours a week",
	},
	leak: {
		stores: "Stores with small purchases",
		inAll: "In all",
		year: "A year at this pace",
		private: "Private small purchases, names hidden",
		purchases: (n: number): string => count(n, "small purchase", "small purchases"),
	},
	subscriptions: {
		items: "Each subscription, for a year",
		total: "All of them, for a year",
		perYear: "a year",
	},
	runway: {
		spendable: "Money you can spend",
		weekly: "Average spending a week",
		lasts: "Lasts about",
		days: (n: number): string => `from the last ${count(n, "day", "days")}`,
	},
	drift: {
		first: "Paycheck money in an average month, first half",
		second: "Paycheck money in an average month, last half",
		raise: "The change",
		toSavings: "Of the change, to savings and funds",
		toSpending: "Of the change, to spending",
		percentOf: (percent: number): string => `${String(percent)}% of the change`,
		percent: (percent: number): string => `${String(percent)}%`,
	},
	honesty: {
		months: (over: number, of: number): string =>
			`Over in ${String(over)} of ${count(of, "month", "months")}`,
		typical: "A typical month",
		budget: "Its weekly amounts, in an average month",
	},
	weeks: {
		cheap: "The cheapest weeks",
		costly: "The costliest weeks",
		weekOf: (days: string): string => `Weeks of ${days}`,
		average: "A week on average",
		purchases: "Purchases",
		small: "Small purchases",
		differed: "The envelope that differed most",
		inCheap: "In the cheapest weeks",
		inCostly: "In the costliest weeks",
	},

	// The totals.
	envelopesHeading: "Spending by envelope",
	envelopesNote: "Biggest first. A purchase split across envelopes is counted in each.",
	share: (percent: number): string => `${String(percent)}% of all spending`,
	envelopesEmpty: "Nothing was spent in an envelope.",
	storesHeading: "Top stores",
	storesNote: "The stores you spent most at, named the way the Aliases table names them.",
	storesEmpty: "No stores to name yet.",
	privateStores: "Private purchases, names hidden",
	unnamedStores: "Purchases with no words in the note",
	fundsHeading: "What the funds saved",
	fundsEmpty: "No funds yet.",
	fund: {
		putIn: "Put in",
		spent: "Spent",
		returned: "Given back",
		paidBack: "Paid back into checking",
		net: "Saved",
		paidBackNote: "Paid back is shown, and never counted as saved.",
	},
	allFunds: "All funds",
	savingsHeading: "Why money came out of savings",
	savingsOther: "Other reasons",
	savingsNoReason: "No reason written",
	savingsPrivate: "Private transactions, reasons hidden",
	savingsTimes: (n: number): string => count(n, "time", "times"),
	tryAgain: "Try again",
} as const;
