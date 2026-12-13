/**
 * Every word the Cards page says besides core's own (the list's counts and problems, the form's per-field errors, what a
 * look-up answers). Plain sentences, no sentence over 25 words, no money, no names but the ones passed in: never inline words in
 * a component. A word that takes a name or a number is a function of it.
 */

export const CARDS_WORDS = {
	title: "Cards",
	intro: "Which card ends in which four digits, who it belongs to, and from which day to which day.",
	forAdminTitle: "This page is for the admin",
	forAdminBody: "It isn't available to you. You can check a purchase on the Can I spend this? page.",
	loadErrorTitle: "Couldn't load the page",
	unreadable: "Can't load the Cards page right now. Check the connection and try again.",
	unreachable: "Couldn't reach the server, so nothing changed. Try again.",

	// The list
	listHeading: "The list",
	filterLabel: "Find a card (digits, owner or notes)",
	showLegend: "Show",
	showAll: "All",
	showFixing: "Needs fixing",
	showEndedChoice: "Ended",
	showProblems: "Show the ones that need fixing",
	noneFixing: "Nothing needs fixing.",
	noneFixingMatching: "Nothing that matches needs fixing.",
	noneEnded: "No card has ended.",
	noneEndedMatching: "No ended card has those words.",
	showAllButton: "Show all",
	showAllMatching: "Show all that match",
	noneShown: "No card has those words.",
	clearFilter: "Clear the search",
	listCaption: "Cards, with whose each is and the days it covers",
	back: "Back to the list",
	editingNow: "Editing now",
	savedNow: "Saved now",
	actionsHeader: "Actions",
	cardTerm: "Card",
	showEnded: "Show ended cards",
	add: "Add a card",
	emptyTitle: "No cards yet",
	emptyBody: "Add one so a bank line with its last four digits goes to the right person.",
	needsFixing: "Needs fixing",
	staleTitle: "The list may be out of date",
	staleBody: "It couldn't be read again just now. Try again to see what is saved.",
	tryAgain: "Try again",

	/** The list's count while "Needs fixing" is picked: against the cards in use or yet to start, the same base as "All". */
	countShowing: (shown: number, of: number): string => `Showing ${String(shown)} of ${String(of)}.`,
	/** The list's count while "Ended" is picked: against the ended cards. */
	countEnded: (shown: number, of: number): string =>
		`Showing ${String(shown)} of ${String(of)} ended ${of === 1 ? "card" : "cards"}.`,

	// One row
	ownerTerm: "Belongs to",
	daysTerm: "Days",
	statusTerm: "Status",
	notesTerm: "Notes",
	edit: "Edit",
	end: "End",
	remove: "Remove",
	yesRemove: "Yes, remove it",
	noKeep: "No, keep it",
	removing: "Removing…",

	// The form
	moreHeading: "End or remove this card",
	moreHint:
		"End sets the last day it is used; earlier days keep it. Remove takes it out of the list; its row is kept in the history. Both close this form, so save any change first.",
	formAddHeading: "New card",
	formEditHeading: "Change a card",
	last4Label: "Last 4 digits",
	last4Hint: "The four digits the bank shows. Keep a zero at the start if there is one.",
	ownerLabel: "Belongs to",
	fromLabel: "First day",
	fromHint: "Leave it empty for since always.",
	toLabel: "Last day",
	toHint: "Leave it empty while the card is still in use.",
	notesLabel: "Notes",
	notesHint: "Optional. They are for you; the app doesn't read them.",
	save: "Save card",
	saving: "Saving…",
	savingLabel: "Saving card",
	cancel: "Cancel",
	warningsTitle: "Heads up",

	// Ending a card
	endDayLabel: "Day it ends",
	endDayHint: "The last day the card is used. A replacement can start the day after.",
	endConfirm: "End on this day",
	ending: "Ending…",
	endingLabel: "Ending card",
	endClear: "No last day",
	endClearHint: "Takes the last day away, so the card is in use again.",
	endCancel: "Cancel ending",
	endNeedsDay: "Pick the last day.",
	endBadDay: "Pick a real day.",

	// Look up a card owner
	lookHeading: "Check who a bank line belongs to",
	lookIntro:
		"Paste a line from the bank to see which person it belongs to, the way Reconcile decides. The line is only read here: it is never saved.",
	lookLabel: "Bank line",
	lookDayLabel: "Day",
	lookDayHint: "Leave it empty for today. A card can change hands, so the day matters.",
	lookMoneyIn: "This was money coming in",
	lookButton: "Look it up",
	lookClear: "Clear",
	lookCard: "Card",
	lookOwner: "Owner",
	lookRule: "Because",
	lookDay: "Day",
	lookResultLabel: "Who the line belongs to",

	// What a press says (in the status box)
	workingSave: "Saving…",
	workingEnd: "Ending the card…",
	refusedTitle: "Nothing was saved",
	refusedBody: "Fix the fields marked below, then save again.",
	endRefusedTitle: "Nothing was changed",
	problemTitle: "Nothing changed",
	goneTitle: "Already gone",
	staleNoticeTitle: "That card changed",
	removedBody: "It no longer maps its card. Entries already placed keep their owner.",

	editLabel: (card: string, days: string): string => `Edit ${card}, ${days}`,
	endLabel: (card: string, days: string): string => `End ${card}, ${days}`,
	removeLabel: (card: string, days: string): string => `Remove ${card}, ${days}`,
	removeQuestion: (card: string): string =>
		`Remove ${card}? Bank lines for it on these days will have no owner of their own. The row is kept in the history, not deleted.`,
	removeGroup: (card: string): string => `Remove ${card}?`,
	endGroup: (card: string): string => `End ${card}`,
	saved: (card: string): string => `Saved ${card}.`,
	// Undo after a change (the change notice's own words)
	undoneSave: (card: string): string => `${card} is back as it was.`,
	undoneCreate: (card: string): string => `${card} is removed again.`,
	undoneEnd: (card: string): string => `${card} has its old last day back.`,
	undoneRemove: (card: string): string => `${card} is back on the list, as a new row with the same details.`,
	ended: (card: string, days: string): string => `Ended ${card}. It now covers: ${days}.`,
	endedSame: (card: string): string => `${card} already ended on that day. Nothing changed.`,
	cleared: (card: string): string => `${card} has no last day now.`,
	clearedSame: (card: string): string => `${card} already has no last day. Nothing changed.`,
	removed: (card: string): string => `Removed ${card}.`,
} as const;

/** One of core's problem phrases as a sentence: a capital letter first and a full stop last, whatever it had. */
export function sentence(phrase: string): string {
	const text = phrase.trim();
	if (text === "") return "";
	const first = text.charAt(0).toUpperCase() + text.slice(1);
	return /[.!?]$/.test(first) ? first : `${first}.`;
}
