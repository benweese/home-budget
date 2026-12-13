/**
 * Every word the Settings editor says besides core's own (the values, the per-field mistakes, the live-mode question). Plain
 * sentences, no sentence over 25 words, no money and no phone digits: never inline words in a component. A word that takes
 * a name or a day is a function of it.
 */

export const VALUES_WORDS = {
	heading: "Household settings",
	intro:
		"The numbers and choices the app runs on. A change adds a new value from a day you pick. It never rewrites the past.",
	unreadable: "Can't load the household settings right now. Check the connection and try again.",
	unreachable: "Couldn't reach the server, so nothing changed. Try again.",
	loadErrorTitle: "Couldn't load the household settings",
	featuredHeading: "The ones you change most",
	groupsHeading: "Everything else",
	missingTitle: "Some settings have no value yet",
	missingBody: (names: readonly string[]): string => `The app needs a value for: ${names.join(", ")}.`,
	staleTitle: "The settings may be out of date",
	staleBody: "They couldn't be read again just now. Try again to see what is saved.",
	tryAgain: "Try again",

	// A key
	nowTerm: "Now",
	laterTerm: "Starting later",
	helpTerm: "What it does",
	notSet: "Not set",
	historySummary: (count: number): string => `What it does, and history (${String(count)})`,
	historyTitle: "History",
	historyLine: (from: string, value: string): string => `${from}: ${value}`,
	noHistory: "Nothing has been saved for this setting yet.",
	change: "Change",
	changeLabel: (name: string): string => `Change ${name}`,
	turnOff: "Turn off",
	edit: "Edit",
	remove: "Remove",
	turnedOffLine: "Turned off",

	// The form
	formHeading: (name: string): string => `Change ${name}`,
	editHeading: (name: string): string => `Edit the change to ${name}`,
	offHeading: (name: string): string => `Turn off ${name}`,
	stopsLabel: "Stops on",
	stopsHint: "Today, or a later day within a year. It stays as it is until then.",
	fixedDay: (day: string): string =>
		`Starts on ${day}. The day can't change here: remove this change and make a new one.`,
	saveEdit: "Save edit",
	saveOff: "Turn off",
	previewOffTitle: "If you turn it off",
	startsLabel: "Starts on",
	startsHint: "Today, or a later day within a year. A day that has passed can't be changed.",
	pickOne: "Pick one",
	save: "Save change",
	saving: "Saving…",
	savingLabel: "Saving the change",
	cancel: "Cancel",
	previewTitle: "If you save",
	currentHidden: "The saved number isn't shown here. Type the new one.",

	// Removing a change that waits
	removeGroup: "Remove this change?",
	yesRemove: "Yes, remove it",
	noRemove: "No, keep it",
	workingRemove: "Removing…",
	removedTitle: (name: string): string => `${name}: change removed`,
	removedLine: "It is kept in the activity log. The setting carries on as it was.",
	goneTitle: "That change has gone or has started",
	goneBody: "The page has been read again. Look at what is there now.",

	// Live mode
	liveGroup: "Turn on live bank writes?",
	yesLive: "Yes, turn on live",
	noLive: "No, go back",

	// What a press says
	workingSave: "Saving…",
	savedTitle: (name: string): string => `${name} saved`,
	/** The change notice's own words: why a change to a setting has no Undo, and the way back. */
	cantUndoSave:
		"Every change is kept in the history. To go back, save the old value again, or remove a change that is still waiting for its day.",
	cantUndoRemove: "To bring it back, make the same change again.",
	turnedOffTitle: (name: string): string => `${name} turned off`,
	editedTitle: (name: string): string => `${name} change edited`,
	refusedTitle: "Nothing was saved",
	refusedBody: "Fix the words under the field and try again.",
	staleNoticeTitle: "Someone changed this setting",
	unknownTitle: "That isn't a setting you can change",
	problemTitle: "Nothing changed",
} as const;

/** The page's sections, in the order they are shown, each with a name and one line on what is in it. */
export const SECTION_WORDS = {
	money: { title: "Money", intro: "Amounts the dashboard and the checks use." },
	bank: { title: "Bank", intro: "The connection to the bank, and when the app reads it." },
	jobs: {
		title: "Jobs",
		intro: "When the app's daily jobs run, and how long a bill may be late before it is listed.",
	},
	people: { title: "People", intro: "Who the app texts and who owns what." },
	words: { title: "Words the app looks for", intro: "Words in notes and bank lines that mean something." },
	household: {
		title: "Household",
		intro: "The household itself, and any setting that has no section of its own yet.",
	},
	risky: {
		title: "Risky changes",
		intro:
			"These change what the app does with the bank, or switch a setting off. Going live and Disconnect ask you to confirm; turning a setting off asks for the day it stops.",
	},
} as const;

/** The page's own words (the sections, the index, the search, the summary rows). */
export const PAGE_WORDS = {
	jumpTo: "Jump to",
	jumpToLabel: "Jump to a section",
	findLabel: "Find a setting",
	noMatchText: "No setting matches that. Clear the search to see them all.",
	clearSearch: "Clear the search",
	showing: (shown: number, total: number): string => `Showing ${String(shown)} of ${String(total)}.`,
	startsBadge: (from: string, value: string): string => `Starts ${from}: ${value}`,
	meanwhileTerm: "Meanwhile",
	missingLinkLabel: (name: string): string => `Go to ${name}`,
	connectionHeading: "SimpleFIN bank connection",
	reconcilePointer: "Reconcile mode",
	reconcileWhere: "It is under Risky changes, because going live changes the record.",
	reconcileLink: "Go to reconcile mode",
	bankWordsTitle: "How the bank words its lines",
	riskyLiveHeading: "Live bank writes",
	riskyOffHeading: "Turn off a setting",
	riskyOffIntro:
		"A setting you can do without can be switched off from a day. The app then does what it does with no value.",
	riskyNothingToOff: "Nothing can be turned off: every optional setting is already off.",
	// The list of sections: each is a button that opens it (a phone shows it as a page of its own, a wide screen beside the list).
	sectionsHeading: "Sections",
	sectionsLabel: "Settings sections",
	backToSections: "Back to Settings",
	backBusy: "Saving. Back works again when the save is done.",
	summaryItem: (label: string, value: string): string => `${label}: ${value}`,
	summaryMore: (count: number): string => `and ${String(count)} more`,
	flagMissing: "Needs a value",
	flagAttention: "Needs a look",
	bankFact: (state: string): string => `Bank connection: ${state}`,
	riskyDisconnectHeading: "Disconnect the bank",
	riskyNotConnected: "Nothing to disconnect: the bank is not connected.",
} as const;
