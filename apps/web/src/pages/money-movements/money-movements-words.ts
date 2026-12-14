/**
 * Every word the Money movements page says besides core's own (the list's counts and problems, the form's per-field errors, what a
 * Match catches, what a bank line makes). Plain sentences, no sentence over 25 words, no money, no names but the ones passed in:
 * never inline words in a component. A word that takes a name or a number is a function of it.
 */

export const MOVEMENTS_WORDS = {
	title: "Money movements",
	intro:
		"Words that mean money moving between the household's own pots and people, such as a transfer to savings. The kinds are built in; the words are yours.",
	howRead:
		"Which one wins: a money movement always beats an alias when a line fits both. Between money movements, the longest Match that fits and has a kind for the way the money went wins. There is no order to arrange.",
	forAdminTitle: "This page is for the admin",
	forAdminBody: "It isn't available to you. You can check a purchase on the Can I spend this? page.",
	loadErrorTitle: "Couldn't load the page",
	unreadable: "Can't load the Money movements page right now. Check the connection and try again.",
	unreachable: "Couldn't reach the server, so nothing changed. Try again.",

	// Plan a borrow (MR-285)
	borrowTitle: "Plan a borrow",
	borrowIntro:
		"See what taking money out of the mortgage pot would do before you save it. The paychecks still to come put it back.",
	borrowLoading: "Loading the pot.",
	borrowUnreadable: "Can't read the pot right now. Check the connection and reload the page.",
	borrowAmount: "Amount to borrow",
	borrowAmountHint: "In dollars and cents, like 150 or 150.00.",
	borrowDay: "Day to borrow",
	borrowDayHint: "Today or a later day.",
	borrowSeen: "I have read this and want to plan it anyway",
	borrowCommit: "Plan this borrow",
	borrowFixFirst: "Fill in the amount and the day first.",
	borrowBlocked: "This borrow isn't allowed. The reason is above.",
	borrowSeeWarning: "Tick the box above to plan it anyway.",
	borrowRefused: "Nothing was saved. The numbers changed, so look at the plan again.",
	borrowSaved: "Borrow planned",
	borrowSavedBody: "It is on the Lynx Ledger as a planned Mortgage borrow. Undo takes it back.",
	borrowUndo: "Undo the planned borrow",
	borrowUndone: "The planned borrow was taken back.",

	// The list
	listHeading: "The list",
	filterLabel: "Find a money movement (Match, kind or person)",
	showLegend: "Show",
	showAll: "All",
	showFixing: "Needs fixing",
	showProblems: "Show the ones that need fixing",
	noneFixing: "Nothing needs fixing.",
	noneFixingMatching: "Nothing that matches needs fixing.",
	showAllButton: "Show all",
	showAllMatching: "Show all that match",
	noneShown: "No match. No money movement has those words.",
	clearFilter: "Clear the search",
	listCaption: "Money movements",
	actionsHeader: "Actions",
	add: "Add a money movement",
	emptyTitle: "No money movements yet",
	emptyBody:
		"A money movement tells the app that words on a bank line, like \u201cto savings\u201d, mean money moving between the household's own pots or people. It is not spending. Add one to start.",
	needsFixing: "Needs fixing",
	staleTitle: "The list may be out of date",
	staleBody: "It couldn't be read again just now. Try again to see what is saved.",
	tryAgain: "Try again",

	// One row
	matchTerm: "Match",
	moneyInTerm: "Money in",
	moneyOutTerm: "Money out",
	personTerm: "Allowance for",
	recentTerm: "Recent lines",
	statusTerm: "Status",
	savedNow: "Saved now",
	editingNow: "Editing now",
	edit: "Edit",
	remove: "Remove",
	yesRemove: "Yes, remove it",
	noKeep: "No, keep it",
	removing: "Removing…",

	// The form
	formAddHeading: "New money movement",
	formEditHeading: "Change a money movement",
	matchLabel: "Match",
	matchHint: "The words the bank or the note shows. Capital letters and punctuation don't matter.",
	moneyInLabel: "When the money comes in, it is",
	moneyOutLabel: "When the money goes out, it is",
	kindHint: "Leave it unused if these words only mean the other direction.",
	personLabel: "The allowance is for",
	personHint: "An allowance only goes out, and it is always for one person.",
	save: "Save money movement",
	saving: "Saving…",
	savingLabel: "Saving money movement",
	cancel: "Cancel",
	warningsTitle: "Heads up",

	// What a Match catches
	catchesHeading: "What this would catch",
	catchesIntro: "The recent lines these words fit, and what each becomes once the money movement is saved.",

	// Try a bank line
	tryHeading: "Try a bank line",
	tryIntro:
		"Paste a line from the bank or a note, and say which way the money went, to see what the money movements make of it.",
	tryLabel: "Bank line",
	tryMoneyIn: "This was money coming in",
	tryButton: "Try it",

	// What a press says (in the status box)
	workingSave: "Saving…",
	refusedTitle: "Nothing was saved",
	refusedBody: "Fix the fields marked below, then save again.",
	problemTitle: "Nothing changed",
	goneTitle: "Already gone",
	removedBody: "It no longer matches anything.",

	editLabel: (match: string): string => `Edit ${match}`,
	removeLabel: (match: string): string => `Remove ${match}`,
	removeQuestion: (match: string): string =>
		`Remove "${match}"? It stops matching lines. The row is kept in the history, not deleted.`,
	removeGroup: (match: string): string => `Remove ${match}?`,
	saved: (match: string): string => `Saved ${match}.`,
	removed: (match: string): string => `Removed ${match}.`,
	catchesToday: (today: string): string => `Today it reads as: ${today}.`,
	catchesMore: (shown: number, caught: number): string =>
		`Showing the first ${String(shown)} of ${String(caught)} lines.`,
} as const;

/**
 * One of core's problem phrases as a sentence ("no such person" becomes "No such person."): a capital letter first and a full stop
 * last, whatever it had.
 */
export function sentence(phrase: string): string {
	const text = phrase.trim();
	if (text === "") return "";
	const first = text.charAt(0).toUpperCase() + text.slice(1);
	return /[.!?]$/.test(first) ? first : `${first}.`;
}
