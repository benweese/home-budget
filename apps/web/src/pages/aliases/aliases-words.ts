/**
 * Every word the Aliases page says besides core's own (the list's counts and problems, the form's per-field errors, what a Match
 * catches, what a bank line makes). Plain sentences, no sentence over 25 words, no money, no names but the ones passed in: never
 * inline words in a component. A word that takes a name or a number is a function of it.
 */

export const ALIASES_WORDS = {
	title: "Aliases",
	intro: "Bank words that name a merchant, and the envelope and owner it usually goes to.",
	howRead:
		"Which alias wins: the longest Match that fits. A money movement always beats an alias. Two aliases of the same length for different merchants tie, and nothing is guessed. There is no order to arrange.",
	forAdminTitle: "This page is for the admin",
	forAdminBody: "It isn't available to you. You can check a purchase on the Can I spend this? page.",
	loadErrorTitle: "Couldn't load the page",
	unreadable: "Can't load the Aliases page right now. Check the connection and try again.",
	unreachable: "Couldn't reach the server, so nothing changed. Try again.",

	// The list
	listHeading: "The list",
	filterLabel: "Find an alias (Match, merchant or notes)",
	showLegend: "Show",
	showAll: "All",
	showFixing: "Needs fixing",
	showProblems: "Show the ones that need fixing",
	noneFixing: "Nothing needs fixing.",
	noneFixingMatching: "Nothing that matches needs fixing.",
	showAllButton: "Show all",
	showAllMatching: "Show all that match",
	noneShown: "No match. No alias has those words.",
	clearFilter: "Clear the search",
	listCaption: "Aliases",
	actionsHeader: "Actions",
	add: "Add an alias",
	emptyTitle: "No aliases yet",
	emptyBody:
		"An alias tells the app that a word on a bank line, like \u201cMaple\u201d, means a merchant, like Maple Market. Add one to start.",
	needsFixing: "Needs fixing",
	staleTitle: "The list may be out of date",
	staleBody: "It couldn't be read again just now. Try again to see what is saved.",
	tryAgain: "Try again",

	// One row
	matchTerm: "Match",
	merchantTerm: "Merchant",
	envelopeTerm: "Envelope",
	ownerTerm: "Owner",
	cardTerm: "Card payment",
	cardYes: "A payment to a household credit card",
	cardNo: "No",
	notesTerm: "Notes",
	recentTerm: "Recent lines",
	statusTerm: "Status",
	savedNow: "Saved now",
	edit: "Edit",
	remove: "Remove",
	yesRemove: "Yes, remove it",
	noKeep: "No, keep it",
	removing: "Removing…",

	// The form
	formAddHeading: "New alias",
	formEditHeading: "Change an alias",
	matchLabel: "Match",
	matchHint:
		"The words the bank puts on the line. Capital letters and punctuation don't matter. If the bank spells the place more than one way, put a | between the spellings.",
	merchantLabel: "Canonical merchant",
	merchantHint: "The one name the app uses for this merchant.",
	envelopeLabel: "Default envelope",
	ownerLabel: "Default owner",
	cardLabel: "This is a payment to a household credit card",
	varyingDay: "Day",
	varyingSpent: "Spent",
	varyingMonth: "Month",
	notesLabel: "Notes",
	notesHint: "Optional. They are for you; the app doesn't read them.",
	save: "Save alias",
	saving: "Saving…",
	savingLabel: "Saving alias",
	cancel: "Cancel",
	warningsTitle: "Heads up",

	// What a Match catches
	catchesHeading: "What this would catch",
	catchesIntro: "The recent bank lines these words fit, and what each becomes once the alias is saved.",
	catchesNone: "No recent lines fit yet.",

	// Try a bank line
	tryHeading: "Try a bank line",
	trySummary: "Paste a line from the bank",
	tryIntro: "Paste a line from the bank to see what the aliases make of it, the way reconcile reads it.",
	tryLabel: "Bank line",
	tryMoneyIn: "This was money coming in",
	tryButton: "Try it",
	tryResultLabel: "What the aliases make of it",

	// Also apply to earlier entries
	workingCheck: "Checking the earlier entries…",
	workingApply: "Saving and applying…",
	askHeading: "What would change",
	askIntro:
		"Entries keep what the alias said when they were added. Yes changes the earlier ones to match. Locked entries and anything set by hand stay as they are.",
	askSampleLabel: "A few of the changes",
	askMergeIntro:
		"Entries keep what the alias said when they were added. Yes changes the earlier ones to the merged name, envelope and owner. Locked entries and anything set by hand stay as they are.",
	yesApply: (count: number): string => `Yes, apply to ${String(count)}`,
	noSaveAlone: "No, save only the alias",
	backToForm: "Back to the form",
	backToList: "Back to the list",
	notNow: "Not now",
	savedAlone: "The earlier entries were not changed.",
	nothingEarlier: "No earlier entries needed changing.",
	nothingMoreTitle: "Nothing more to apply.",
	applyTheRest: (count: number): string => `Apply the rest (${String(count)} more)`,
	restHint: "The most that is applied at once is the newest entries. The rest wait for this.",

	// Merge aliases (MR-175)
	mergeStart: "Merge aliases",
	mergeBarHeading: "Merge aliases",
	mergeBarIntro:
		"Tick the aliases that are really one company. Then choose the one name, envelope and owner they all get.",
	mergePickShown: "Pick the ones shown",
	mergeClearPicks: "Clear the picks",
	mergeCancelPicking: "Cancel the merge",
	pickedCount: (count: number): string =>
		count === 1 ? "1 alias picked." : `${String(count)} aliases picked.`,
	mergeOpen: (count: number): string => `Merge ${String(count)} aliases`,
	mergePickedGroup: "The aliases picked for this merge",
	mergeNeedTwo: "Pick at least two aliases to merge.",
	pickShort: "Pick",
	pickLabel: (match: string): string => `Pick ${match}`,
	pickColumn: "Pick for the merge",
	pickCompact: "Pick for the merge",
	mergeHeading: (count: number): string => `Merge ${String(count)} aliases into one`,
	mergeNameLabel: "One name for all of them",
	mergeNameHint: "The merchant name every picked alias will give.",
	mergeKeepLabel: "Keep these words",
	mergeKeepHint:
		"The Match that stays. The words of the others are added to it after a |, unless it already catches them.",
	mergeEnvelopeLabel: "Envelope for all of them",
	mergeOwnerLabel: "Owner for all of them",
	mergeRemoveLabel: "Remove the other aliases once the kept one catches their words",
	mergeRemoveHint:
		"They are archived, not deleted. One that can't go without changing how a line reads stays, with the new name, and then needs fixing.",
	mergeSameName: (count: number, merchant: string): string =>
		`Merge the ${String(count)} aliases called ${merchant}`,
	mergeSameNameLabel: (count: number, merchant: string, match: string): string =>
		`Merge the ${String(count)} aliases called ${merchant} (this one: ${match})`,
	mergePlanHeading: "What would happen",
	mergeSave: "Merge",
	mergeSaving: "Merging…",
	mergeSavingLabel: "Merging aliases",
	mergeBackToPicking: "Back to the list",
	workingMerge: "Merging…",
	mergeRefusedTitle: "Nothing was merged",
	noMergeAlone: "No, only merge the aliases",
	backToMerge: "Back to the merge",
	mergedAlone: "The earlier entries were not changed.",
	merged: (count: number, merchant: string): string => `Merged ${String(count)} aliases into ${merchant}.`,
	mergedRemoved: (removed: number): string =>
		`${String(removed)} ${removed === 1 ? "alias was" : "aliases were"} removed. They are kept in the history, not deleted.`,
	mergeFate: {
		kept: "Kept",
		stays: "Stays",
		removed: "Removed",
	},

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
		`Remove "${match}"? It stops matching bank lines. The row is kept in the history, not deleted.`,
	removeGroup: (match: string): string => `Remove ${match}?`,
	saved: (merchant: string): string => `Saved ${merchant}.`,
	// Undo after a change (the change notice's own words)
	undoneSave: (merchant: string): string => `${merchant} is back as it was.`,
	undoneCreate: (merchant: string): string => `${merchant} is removed again.`,
	undoneRemove: (match: string): string =>
		`${match} is back on the list, as a new row with the same details.`,
	cantUndoApplied: "It also changed earlier entries, and those stay as they are.",
	cantUndoMerge: "The rows it merged were archived and the earlier entries it changed stay as they are.",
	removed: (match: string): string => `Removed ${match}.`,
	catchesToday: (today: string): string => `Today it reads as: ${today}.`,
	catchesMore: (shown: number, caught: number): string =>
		`Showing the first ${String(shown)} of ${String(caught)} lines.`,
	tryEnvelopeOwner: (envelope: string, owner: string): string => `Envelope: ${envelope}. Owner: ${owner}.`,
	tryCardPayment: "It is a payment to a household credit card.",
} as const;

/**
 * One of core's problem phrases as a sentence ("no such envelope" becomes "No such envelope."): a capital letter first and a full
 * stop last, whatever it had.
 */
export function sentence(phrase: string): string {
	const text = phrase.trim();
	if (text === "") return "";
	const first = text.charAt(0).toUpperCase() + text.slice(1);
	return /[.!?]$/.test(first) ? first : `${first}.`;
}
