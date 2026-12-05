/**
 * Every word the Envelopes page says besides core's own (the list's rows and counts, the form's per-field errors). Plain
 * sentences, no sentence over 25 words, no money, no names but the ones passed in: never inline words in a component. A word
 * that takes a name is a function of it.
 */

export const ENVELOPES_WORDS = {
	title: "Envelopes",
	intro:
		"Envelopes for one purpose, like a trip or a gift fund. Both of you can make, change and close them. The three weekly envelopes are fixed.",
	backToDashboard: "Back to the dashboard",
	backToSpend: "Back to Can I spend this?",
	loadErrorTitle: "Couldn't load the page",
	unreadable: "Can't load the Envelopes page right now. Check the connection and try again.",
	unreachable: "Couldn't reach the server, so nothing changed. Try again.",

	// The list
	listHeading: "Your envelopes",
	add: "Add an envelope",
	emptyTitle: "No custom or fund envelopes yet",
	emptyBody: "Add one for a trip, a party or a gift fund. Charges tagged with its word come out of it.",
	openHeading: "Open",
	closedHeading: "Closed",
	weeklyHeading: "Weekly envelopes",
	noneOpen: "Nothing is open right now.",
	staleTitle: "The list may be out of date",
	staleBody: "It couldn't be read again just now. Try again to see what is saved.",
	tryAgain: "Try again",

	// One row
	edit: "Edit",
	close: "Close",
	reopen: "Reopen",
	yesClose: "Yes, close it",
	noKeep: "No, keep it open",
	closing: "Closing…",
	reopening: "Reopening…",
	closeQuestion: (name: string): string =>
		`Close "${name}"? What is left goes back to your cash flow. You can reopen it later.`,
	closeGroup: (name: string): string => `Close ${name}?`,
	editLabel: (name: string): string => `Edit ${name}`,
	closeLabel: (name: string): string => `Close ${name}`,
	reopenLabel: (name: string): string => `Reopen ${name}`,

	// The form
	formAddHeading: "New envelope",
	formEditHeading: "Change an envelope",
	nameLabel: "Name",
	nameHint: "What you will see on the list.",
	tagLabel: "Tag",
	tagHint: "The short word you type after # in a note to charge this envelope. Letters only.",
	tagLockedHint: "The tag can't change once the envelope is made, because notes already use it.",
	kindLegend: "Kind",
	kindBudget: "Budget",
	kindFund: "Fund",
	kindNote:
		"A budget comes out of the household's cash flow. A fund is money someone gave for a purpose; how its deposits are recorded isn't set up yet.",
	startLabel: "First day",
	endLabel: "Last day",
	amountLabel: "Total",
	amountHint: "In dollars, like 250 or 250.00.",
	privateLabel: "Make this envelope private",
	privateHint:
		"Only you see its name and tag. The other person sees that it exists, with its total, spent and left.",
	privateLockedHint: (name: string): string => `Only ${name} can change whether this envelope is private.`,
	closedNote: "This envelope is closed. Saving doesn't reopen it.",
	save: "Save envelope",
	saving: "Saving…",
	savingLabel: "Saving envelope",
	cancel: "Cancel",
	warningsTitle: "Heads up",

	// What a press says (in the status box)
	workingSave: "Saving…",
	refusedTitle: "Nothing was saved",
	refusedBody: "Fix the fields marked below, then save again.",
	problemTitle: "Nothing changed",
	goneTitle: "Already gone",
	staleDoneTitle: "It changed first",
	blockedTitle: "Not for you to change",

	added: (name: string): string => `Added ${name}.`,
	saved: (name: string): string => `Saved ${name}.`,
	closed: (name: string): string => `Closed ${name}.`,
	closedBody: "What was left goes back to your cash flow.",
	reopened: (name: string): string => `Reopened ${name}.`,
	reopenedBody: "What it has left is held back again.",
	openWeekly: "The weekly envelopes can't be closed or renamed.",
	forTheMaker: "Another person's private envelope",
} as const;

/** One of core's phrases as a sentence: a capital letter first and a full stop last, whatever it had. */
export function sentence(phrase: string): string {
	const text = phrase.trim();
	if (text === "") return "";
	const first = text.charAt(0).toUpperCase() + text.slice(1);
	return /[.!?]$/.test(first) ? first : `${first}.`;
}
