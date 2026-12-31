/**
 * Every word the Household setup wizard says besides core's own (progress, the step names, each form's per-field errors and the
 * words of a saved change). Plain sentences, no sentence over 25 words, no real names or money: never inline words in a component.
 * A word that takes a name or a number is a function of it.
 */

export const SETUP_WORDS = {
	title: "Household setup",
	intro:
		"A few steps to set up a new household: who is in it, the bank, paydays, envelopes and a few numbers. Skip any step and come back later.",
	forAdminTitle: "This page is for the admin",
	forAdminBody: "It isn't available to you. You can check a purchase on the Can I spend this? page.",
	loadErrorTitle: "Couldn't load the setup steps",
	unreadable: "Can't load the setup steps right now. Check the connection and try again.",
	unreachable: "Couldn't reach the server, so nothing changed. Try again.",
	staleList: "The steps may be out of date. Nothing you typed was lost.",

	progressLabel: "Setup progress",
	stepLabel: (words: string, title: string): string => `${words}: ${title}`,
	checklistHeading: "Where things stand",
	checklistIntro:
		"Each step is saved when you press its Save button, so you can stop at any time. Steps you already did show as done.",
	// The visible word ("Open" or "Review") starts the name, so the name holds what the button says.
	goToStep: (verb: string, number: number, title: string): string =>
		`${verb} step ${String(number)}: ${title}`,
	continueWhere: (title: string): string => `Continue with ${title.toLowerCase()}`,

	back: "Back",
	next: "Next",
	skip: "Skip for now",
	saveNext: "Save and next",
	saving: "Saving…",
	working: "Saving…",
	nothingToSave: "There was nothing new to save, so nothing changed.",

	// Step 1
	welcomeHeading: "Welcome",
	welcomeBody:
		"This sets up Budget Bob for your household. You can do the steps in any order, and run this again whenever something changes.",
	peopleHeading: "Who is in the household",
	peopleBody:
		"These people can sign in. A person is added by the person who runs the app's server, not from here, so ask them if someone is missing.",
	peopleYou: (name: string): string => `${name} (you, the admin)`,
	peopleNone: "Nobody can sign in yet.",
	phoneHeading: "Your phone number (optional)",
	phoneBody:
		"It only builds the Text link on Can I spend this? so a partner can message you. It is never shown to anyone and never written to the activity log.",
	phoneNow: (now: string): string => `Saved now: ${now.replace(/\.$/, "")}.`,
	phoneHint: "7 to 15 digits, with an optional + at the start. Leave it empty to keep what is saved.",
	phoneAccountNote: "Your own name and picture are changed on the Account page.",

	// Step 2
	bankHeading: "Bank connection",
	bankBody:
		"Connecting SimpleFIN lets the app read the bank's latest lines. It is optional: you can type every entry yourself, and connect later from Settings.",
	bankLater:
		"To do this later: open Account, then Settings, then Bank. Paste the setup token there. A token works once.",
	bankDone: "The bank is connected. You can go on.",
	bankNext: "Next",

	// Step 3
	paydaysHeading: "Paydays",
	paydaysBody:
		"A payday tells the forecast when money comes in. Add one paycheck for each person who is paid. A paycheck moves to the business day before when the bank is closed.",
	paydaysNone: "No paycheck is set up yet.",
	paydaysListHeading: "Paychecks so far",
	paydayFormHeading: "Add a paycheck",
	paydayWho: "Who is paid",
	paydayWhoPick: "Pick a person",
	paydayRepeat: "How often",
	paydayNext: "Next payday",
	paydayNextHint: "The first payday to come: today or later.",
	paydayAmount: "Amount of each paycheck",
	paydayAmountHint: "Dollars and cents, like 2100 or 2100.00.",
	paydayMortgage: "This paycheck pays the mortgage",
	paydayMortgageHint:
		"Tick it on the paycheck the mortgage window starts from. It has to come at least once a month. Most households tick one box in total.",
	paydayAdd: "Add this paycheck",
	paydayAdded: (words: string): string => `Added. ${words}`,
	paydayAddedTitle: "Paycheck added",

	// Step 4
	envelopesHeading: "Envelopes",
	envelopesBody:
		"Groceries, Shopping and Eating out are standing weekly envelopes: set what each holds a week. You can also make an envelope for one purpose, like a trip.",
	weeklyHeading: "Weekly envelopes",
	weeklyHint: "Dollars and cents. Leave it empty to skip this envelope.",
	weeklyLabel: (name: string): string => `${name}, each week`,
	weeklyNow: (now: string): string => `Holds ${now} a week now.`,
	weeklyNone: "No amount is set yet.",
	weeklyNoneListed: "This household has no weekly envelopes to set.",
	weeklySave: "Save weekly amounts",
	weeklySaved: (names: readonly string[]): string => `Saved the weekly amount for ${names.join(", ")}.`,
	weeklySavedTitle: "Weekly amounts saved",
	customHeading: "An envelope of your own",
	customBody:
		"It holds a total between today and a last day. Pick an idea to start from, or type your own name. Make as many as you like.",
	customStarters: "Ideas",
	customStarter: (name: string): string => `Use ${name}`,
	customName: "Name",
	customTotal: "Total",
	customTotalHint: "Dollars and cents, more than zero.",
	customLast: "Last day",
	customPrivate: "Make this envelope private",
	customPrivateHint: "Only you will see its name. Everyone sees the amount.",
	customAdd: "Add this envelope",
	customAdded: (name: string): string => `Added the envelope ${name}.`,
	customAddedTitle: "Envelope added",
	customCount: (n: number): string =>
		n === 0
			? "No envelopes of your own yet."
			: `${String(n)} ${n === 1 ? "envelope" : "envelopes"} of your own.`,

	// Step 5
	settingsHeading: "Settings",
	settingsBody:
		"The few numbers the app needs. Each is saved from today. Leave a field empty or unchanged to skip it. You can change any of them later on the Settings page.",
	settingsRequiredHeading: "The app needs these",
	settingsOptionalHeading: "Optional",
	settingsNow: (now: string): string => `Now: ${now}.`,
	settingsEscrowHint: "The mortgage for one month. Enter 0 if there is no mortgage.",
	settingsSave: "Save settings",
	settingsSaved: (summaries: readonly string[]): string => summaries.join(" "),
	settingsSavedTitle: "Settings saved",
	settingsPersonNone: "Not set",

	// Step 6
	doneHeading: "All set",
	doneComplete: "Everything is set up. Use the menu to open Can I spend this? or the Lynx Ledger.",
	doneStepsDone:
		"All five steps are done, but the app is not fully set up yet: some settings still need a value.",
	doneIncomplete: "Some steps are still to do. Open one from the list to finish it, or come back any time.",
	doneOtherSettings: (names: readonly string[]): string =>
		`${String(names.length)} other ${names.length === 1 ? "setting still needs" : "settings still need"} a value: ${names.join(", ")}. Set ${names.length === 1 ? "it" : "them"} on the Settings page.`,

	// Notices
	problemTitle: "Nothing was saved",
	partialTitle: "Some changes were not saved",
	staleTitle: "Someone changed this",
	problemSummary: "There is a problem",
	someSaved: "Some changes were saved and some were not. Fix the fields marked below, then save again.",
	weeklyGone: "That envelope can't be changed any more. The list was read again.",

	// "Don't ask about envelopes", on the envelopes step and the banner
	skipEnvelopes: "Don't ask about envelopes",
	envelopesSkippedTitle: "Saved",
	envelopesSkipped:
		"Setup won't ask about envelopes again. From tomorrow, you can change this on the Settings page.",
	bannerSkipFailed: "That wasn't saved. Try again.",

	// Banner
	bannerLink: "Open the setup steps",
	bannerDismiss: "Not now",
} as const;
