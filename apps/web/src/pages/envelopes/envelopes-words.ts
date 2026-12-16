/**
 * Every word the Envelopes page says besides core's own (the list's rows and counts, the form's per-field errors). Plain
 * sentences, no sentence over 25 words, no money, no names but the ones passed in: never inline words in a component. A word
 * that takes a name is a function of it.
 */

export const ENVELOPES_WORDS = {
	title: "Envelopes",
	intro:
		"Envelopes for one purpose, like a trip or a gift fund. You and the admin can make, change and close them. The three weekly envelopes are fixed.",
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

	// One row, and the table from 56rem
	listCaption: "Open envelopes",
	closedCaption: "Closed envelopes",
	weeklyCaption: "Weekly envelopes",
	nameTerm: "Envelope",
	leftTerm: "Left",
	spentTerm: "Spent",
	amountTerm: "Amount",
	statusTerm: "Status and details",
	actionsHeader: "Actions",
	/** The fold in a compact row that holds its dates, tag and who made it; the rest of its name is for a screen reader. */
	details: "Details",
	detailsFor: (name: string): string => ` for ${name}`,
	editingNow: "Editing now",
	backToList: "Back to the list",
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
	/** The link from a row to the envelope's charges: the visible words, and the rest of its name for a screen reader. */
	seeCharges: "See the charges",
	seeChargesFor: (name: string): string => ` for ${name}`,
	closeLabel: (name: string): string => `Close ${name}`,
	// A weekly envelope closed for the week only (MR-184, MR-185)
	closeWeek: "Close this week",
	closeWeekLabel: (name: string): string => `Close this week, ${name}`,
	reopenWeekLabel: (name: string): string => `Reopen ${name} for this week`,
	closingWeek: "Closing for this week…",
	reopeningWeek: "Reopening…",
	weekClosed: (name: string): string => `${name} is closed for this week.`,
	weekClosedBody: (opens: string): string => `Nothing is held back for it. It opens again on ${opens}.`,
	weekReopened: (name: string): string => `Reopened ${name}.`,
	weekReopenedBody: "What it has left is held back again this week.",
	reopenLabel: (name: string): string => `Reopen ${name}`,

	// What the open envelope's form holds besides its fields: the buttons that change the envelope itself
	moreHeading: "More for this envelope",
	moreHint: "Close or reopen it, or record a fund's money. These leave this form, so save any change first.",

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
		"A budget comes out of the household's cash flow. A fund is money someone gave for a purpose: you add what comes in, and it keeps a tally of what is left.",
	startLabel: "First day",
	endLabel: "Last day",
	amountLabel: "Total",
	amountHint: "In dollars, like 250 or 250.00.",
	amountFundLabel: "Starting amount",
	amountFundHint:
		"What the fund starts with, in dollars. It sits in savings, so it is not in your checking balance.",
	privateLabel: "Make this envelope private",
	privateHint:
		"Only you see its name and tag. The other person sees that it exists, with its total, spent and left.",
	fundSharedNote: "A fund is always shared: everyone sees its name and its money.",
	privateLockedHint: (name: string): string => `Only ${name} can change whether this envelope is private.`,
	closedNote: "This envelope is closed. Saving doesn't reopen it.",
	save: "Save envelope",
	saving: "Saving…",
	savingLabel: "Saving envelope",
	cancel: "Cancel",
	warningsTitle: "Heads up",

	// A fund's money back from savings and its check back
	addMoney: "Money back from savings",
	giveBack: "Give money back",
	addMoneyLabel: (name: string): string => `Money back from savings for ${name}`,
	giveBackLabel: (name: string): string => `Give money back from ${name}`,
	depositHeading: (name: string): string => `Money back from savings for ${name}`,
	returnHeading: (name: string): string => `Give money back from ${name}`,
	moneyAmountLabel: "Amount",
	depositAmountHint: "Money that came from savings to pay checking back, in dollars, like 100 or 100.00.",
	returnAmountHint: "A check back, from what the fund holds now, in dollars.",
	moneyDayLabel: "Day",
	depositDayHint: "The day the money came back.",
	returnDayHint: "The day it went back.",
	moneyNoteLabel: "Note (optional)",
	moneyNoteHint: "A few words, like who it was from.",
	saveDeposit: "Save money back",
	saveReturn: "Save check back",
	savingDeposit: "Saving money back",
	savingReturn: "Saving check back",
	cancelMoney: "Cancel",
	workingMoney: "Saving…",
	deposited: (name: string): string => `Recorded money back from savings for ${name}.`,
	depositedBody:
		"Checking owes less now. It is in your balance as money in, and the fund's own amount didn't change.",
	givenBack: (name: string): string => `Recorded a check back from ${name}.`,
	givenBackBody: "The fund's amount went down by what was given back. It is in your balance as money out.",
	moneyRefusedBody: "Fix the field marked below, then save again.",

	// A fund's correction of what is left (MR-138)
	correct: "Correct what's left",
	correctLabel: (name: string): string => `Correct what's left in ${name}`,
	correctHeading: (name: string): string => `Correct what's left in ${name}`,
	correctAmountLabel: "What should be left?",
	correctAmountHint:
		"In dollars. Type a minus first if the fund should be over, like -35.00. It can't be more than the fund started with.",
	correctDayLabel: "Counts from",
	correctDayHint:
		"The day the fix counts from. Checking doesn't change: only what is left and what is owed to checking.",
	correctNoteLabel: "Note (optional)",
	correctNoteHint: "A few words for the history, like what was typed wrong.",
	saveCorrection: "Save correction",
	savingCorrection: "Saving correction",
	corrected: (name: string): string => `Corrected what's left in ${name}.`,
	undoCorrection: "Undo this correction",
	undoCorrectionLabel: (name: string): string => `Undo this correction in ${name}`,
	workingUndo: "Undoing…",
	undone: "Undid the correction.",

	// A fund's goal (MR-320)
	setGoal: "Set a goal",
	changeGoal: "Change the goal",
	setGoalLabel: (name: string): string => `Set a goal for ${name}`,
	changeGoalLabel: (name: string): string => `Change the goal for ${name}`,
	goalHeading: (name: string): string => `Goal for ${name}`,
	goalAmountLabel: "Amount to reach",
	goalAmountHint:
		"In dollars, like 600 or 600.00. Leave this and the day empty to clear the goal. The fund's own money doesn't change: to add money, raise its starting amount.",
	goalDayLabel: "Day to reach it by (optional)",
	goalDayHint: "Today or later. With a day, the page says if you are ahead, on track or behind.",
	saveGoal: "Save goal",
	savingGoal: "Saving goal",
	goalSaved: (name: string): string => `Saved the goal for ${name}.`,
	goalCleared: (name: string): string => `Cleared the goal for ${name}.`,
	goalTerm: "Goal",
	goalPace: "Pace",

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
	forTheMaker: "Another person's private envelope",
} as const;

/** One of core's phrases as a sentence: a capital letter first and a full stop last, whatever it had. */
export function sentence(phrase: string): string {
	const text = phrase.trim();
	if (text === "") return "";
	const first = text.charAt(0).toUpperCase() + text.slice(1);
	return /[.!?]$/.test(first) ? first : `${first}.`;
}
