/** The words the Net worth card says around core's figures and sentences. */

export const NET_WORTH_WORDS = {
	loading: "Loading net worth…",
	loadErrorTitle: "Net worth didn't load",
	empty: "Nothing to add up yet. Net worth fills in once a balance is known.",
	what: "What you have, less what you owe. No house or car.",
	since: (day: string): string => `Change since ${day}`,
	trend: "Over time",
	/** Today alone: there is no trend to draw yet. */
	notYet: "The trend fills in from here: today, then each month end.",
} as const;
