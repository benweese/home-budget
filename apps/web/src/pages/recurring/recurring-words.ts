/**
 * Every word the Recurring items page says besides core's own (the list's counts and problems, the form's per-field errors, the
 * preview, the plan in words). Plain sentences, no sentence over 25 words, no money, no names but the ones passed in: never inline
 * words in a component. A word that takes a name or a number is a function of it.
 */

export const RECURRING_WORDS = {
	title: "Recurring items",
	intro:
		"Bills, paychecks and transfers that repeat. The forecast places each one on the days its schedule says.",
	forAdminTitle: "This page is for the admin",
	forAdminBody: "It isn't available to you. You can check a purchase on the Can I spend this? page.",
	loadErrorTitle: "Couldn't load the page",
	unreadable: "Can't load the Recurring items page right now. Check the connection and try again.",
	unreachable: "Couldn't reach the server, so nothing changed. Try again.",

	// The two views
	viewLegend: "View",
	viewUpcoming: "Upcoming",
	viewAll: "All items",
	upcomingHeading: "Coming up",
	/** Under the Upcoming heading: how far ahead it looks. */
	upcomingIntro: (days: number): string =>
		`Every time an item falls in the next ${String(days)} days, nearest first. Press Edit to change one.`,
	upcomingNone: "Nothing falls in that time. Open All items to see every item.",
	upcomingCaption: (heading: string): string => `${heading}, nearest first`,
	dayTerm: "Day",
	/** The Edit button of an upcoming line: the day tells one time of a weekly item from the next. */
	editOnLabel: (name: string, day: string): string => `Edit ${name}, ${day}`,
	/** What a phone shows over the list while a form is open: a way out at the top, not only at the foot of a long form. */
	back: "Back to the list",
	/** The status a row that runs without end says nothing about: only a start, an end or a problem is worth a chip. */
	runningStatus: "Running",

	// The list
	listHeading: "The list",
	filterLabel: "Find an item (by name)",
	showLegend: "Show",
	showAll: "All",
	showFixing: "Needs fixing",
	showEndedChoice: "Ended",
	showProblems: "Show the ones that need fixing",
	noneFixing: "Nothing needs fixing.",
	noneFixingMatching: "Nothing that matches needs fixing.",
	noneEnded: "No item has ended.",
	noneEndedMatching: "No ended item has those words.",
	showAllButton: "Show all",
	showAllMatching: "Show all that match",
	kindFilterLabel: "Show only",
	noneShown: "No match. No item has those words.",
	noneShownKind: "No match. No item is of that kind.",
	noneShownBoth: "No match. No item of that kind has those words.",
	clearFilter: "Clear the search",
	add: "Add an item",
	emptyTitle: "No recurring items yet",
	emptyBody:
		"This is the list of what repeats: paychecks, bills and transfers. The forecast places each one on the days its schedule says. Add a paycheck or a bill to start.",
	/** The table's caption for one group, which the heading above already shows. */
	groupCaption: (heading: string): string => `${heading}, soonest first`,
	/** The list's count while "Needs fixing" is picked: against the open items, the same base as "All". */
	countShowing: (shown: number, of: number): string => `Showing ${String(shown)} of ${String(of)}.`,
	/** The list's count while "Ended" is picked: against the ended items. */
	countEnded: (shown: number, of: number): string =>
		`Showing ${String(shown)} of ${String(of)} ended ${of === 1 ? "item" : "items"}.`,
	groupShowing: (shown: number, of: number): string => `Showing ${String(shown)} of ${String(of)}.`,
	nameTerm: "Name",
	nextTerm: "Next",
	actionsHeader: "Actions",
	noNext: "None",
	editingNow: "Editing now",
	savedNow: "Saved now",
	sameNameEdit: "Edit this one",
	sameNameEnd: "End this one",
	/** `detail` is what tells twins apart: the amount and the schedule. */
	sameNameEditLabel: (name: string, detail: string): string => `Edit this one: ${name}, ${detail}`,
	sameNameEndLabel: (name: string, detail: string): string => `End this one: ${name}, ${detail}`,
	sameNameHint: "Change one name, or end this one.",
	needsFixing: "Needs fixing",
	staleTitle: "The list may be out of date",
	staleBody: "It couldn't be read again just now. Try again to see what is saved.",
	tryAgain: "Try again",
	showEnded: "Show ended items",
	showEndedHint: "An ended item keeps the rule it had, so the past stays as it was.",
	tableNotes: "About the whole table",

	// One row
	amountTerm: "Amount",
	kindTerm: "Kind",
	paycheckTerm: "Paycheck",
	repeatsTerm: "Repeats",
	statusTerm: "Status",
	comingTerm: "Coming up",
	edit: "Edit",
	end: "End",
	remove: "Remove",
	yesRemove: "Yes, remove it",
	noKeep: "No, keep it",
	removing: "Removing…",

	// The form
	moreHeading: "End or remove this item",
	moreHint:
		"End stops it falling after a day you pick; earlier days keep it. Remove takes it out of the list and the forecast.",
	formAddHeading: "New item",
	formEditHeading: "Change an item",
	nameLabel: "Name",
	nameHint: "What you will see in the ledger and on the forecast.",
	directionLegend: "Which way the money goes",
	amountLabel: "Amount",
	amountHint: "Dollars and cents, like 725.00. Leave the sign to the choice above.",
	kindLabel: "Kind",
	paycheckLabel: "Paycheck",
	paycheckHint: "A mortgage paycheck also sets the day lock: it runs from the month's last one.",
	unitLabel: "Repeats every",
	everyLabel: "How many",
	weekdayLabel: "On this day of the week",
	dayLabel: "On this day of the month",
	shiftLabel: "When the bank is closed",
	startLabel: "Starts",
	startHint: "The first day it can fall on.",
	effectiveLabel: "New rule starts",
	effectiveHint:
		"Used only when you change the amount, the schedule or the paycheck flag. Today or later. The old rule ends the day before.",
	endLabel: "Last day (optional)",
	endHint: "Leave it empty for no end.",
	save: "Save item",
	saving: "Saving…",
	savingLabel: "Saving item",
	cancel: "Cancel",
	warningsTitle: "Heads up",
	planHeading: "What saving does",

	// The preview
	previewHeading: "When it falls",
	previewIntro: "The next five times, the way the forecast places them.",

	// End
	endGroup: (name: string): string => `End ${name}`,
	endDayLabel: "End on this day",
	endDayHint: "Nothing after this day falls. Earlier days keep the rule.",
	endIt: "End it",
	noEnd: "No end",
	noEndHint: "Takes the last day away, so the item keeps falling.",
	endWorking: "Ending…",
	endCancel: "Cancel ending",

	// What a press says (in the status box)
	workingSave: "Saving…",
	refusedTitle: "Nothing was saved",
	refusedBody: "Fix the fields marked below, then save again.",
	problemTitle: "Nothing changed",
	staleNoticeTitle: "That item changed first",
	goneTitle: "Already gone",
	removedBody: "It is out of the list and the forecast. The row is kept in the history.",
	endRefusedTitle: "It wasn't ended",

	editLabel: (name: string): string => `Edit ${name}`,
	endLabelFor: (name: string): string => `End ${name}`,
	endItLabel: (name: string): string => `End it for ${name}`,
	endingLabel: (name: string): string => `Ending ${name}`,
	noEndLabel: (name: string): string => `No end for ${name}`,
	removeLabel: (name: string): string => `Remove ${name}`,
	removeQuestion: (name: string): string =>
		`Remove "${name}"? It leaves the list and the forecast. The row is kept in the history, not deleted.`,
	removeGroup: (name: string): string => `Remove ${name}?`,
	saved: (name: string): string => `Saved ${name}.`,
	// Undo after a change (the change notice's own words)
	undoneSave: (name: string): string => `${name} is back as it was.`,
	undoneCreate: (name: string): string => `${name} is removed again.`,
	undoneEnd: (name: string): string => `${name} has its old last day back.`,
	cantUndoChanged: "A new rule was started from a date and the old one ended; change it again to go back.",
	cantUndoRemove:
		"Its entries stay where they are, and nothing is kept to bring it back. Add it again by hand.",
	removed: (name: string): string => `Removed ${name}.`,
	ended: (name: string, day: string): string => `${name} now ends ${day}.`,
	endedSame: (name: string, day: string): string => `${name} already ends ${day}. Nothing changed.`,
	cleared: (name: string): string => `${name} no longer has a last day.`,
	clearedSame: (name: string): string => `${name} already has no last day. Nothing changed.`,
	savedSame: "Nothing was different, so nothing changed.",
	savedCreated: (start: string): string => `The new item starts ${start}.`,
	savedEdited: "The item was changed where it is. Its history stays as it was.",
	savedChanged: (endedOn: string): string =>
		`The old rule ended ${endedOn}. The new rule has its own row, so earlier days keep the old rule.`,
} as const;

/**
 * One of core's problem phrases as a sentence: a capital letter first and a full stop last, whatever it had.
 */
export function sentence(phrase: string): string {
	const text = phrase.trim();
	if (text === "") return "";
	const first = text.charAt(0).toUpperCase() + text.slice(1);
	return /[.!?]$/.test(first) ? first : `${first}.`;
}
