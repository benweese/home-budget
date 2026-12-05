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
	scheduledLine: (from: string, value: string): string => `From ${from}: ${value}`,
	historySummary: (count: number): string => `History (${String(count)})`,
	historyLine: (from: string, value: string): string => `${from}: ${value}`,
	noHistory: "Nothing has been saved for this setting yet.",
	change: "Change",
	changeLabel: (name: string): string => `Change ${name}`,

	// The form
	formHeading: (name: string): string => `Change ${name}`,
	startsLabel: "Starts on",
	startsHint: "Today, or a later day within a year. A day that has passed can't be changed.",
	pickOne: "Pick one",
	save: "Save change",
	saving: "Saving…",
	savingLabel: "Saving the change",
	cancel: "Cancel",
	previewTitle: "If you save",
	currentHidden: "The saved number isn't shown here. Type the new one.",

	// Live mode
	liveGroup: "Turn on live bank writes?",
	yesLive: "Yes, turn on live",
	noLive: "No, go back",

	// What a press says
	workingSave: "Saving…",
	savedTitle: (name: string): string => `${name} saved`,
	refusedTitle: "Nothing was saved",
	refusedBody: "Fix the words under the field and try again.",
	staleNoticeTitle: "Someone changed this setting",
	unknownTitle: "That isn't a setting you can change",
	problemTitle: "Nothing changed",
} as const;
