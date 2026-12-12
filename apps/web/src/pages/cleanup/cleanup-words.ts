/**
 * Every word the Merchant cleanup page says besides core's own (`cleanupWizardView`'s progress, summary and empty words, and a
 * step's plan errors). Plain sentences, none over 25 words, no money, no names but the ones passed in: never inline words in a
 * component. A word that takes a name or a number is a function of it.
 */

export const CLEANUP_WORDS = {
	title: "Merchant cleanup",
	intro:
		"The bank writes the same place many ways. Name each one once here, and later bank lines with those words get that name. Nothing changes until you press Save.",
	forAdminTitle: "This page is for the admin",
	forAdminBody: "It isn't available to you.",
	loadErrorTitle: "Couldn't load the page",
	unreadable: "Can't load the Merchant cleanup page right now. Check the connection and try again.",
	unreachable: "Couldn't reach the server, so nothing changed. Try again.",

	// A step
	stepHeading: (progress: string): string => `Name ${progress}`,
	seenOn: (count: number): string => `Seen on ${String(count)} ${count === 1 ? "line" : "lines"}.`,
	examplesHeading: "Some of the lines",
	exampleMore: (more: number): string => `And ${String(more)} more.`,
	choiceLegend: "What is this place?",
	choiceNew: "A new place",
	choiceExisting: "A place I already have",
	nameLabel: "Name for this place",
	nameHint: "A short name people say out loud, like Moonlit Market.",
	existingLabel: "Place",
	existingNone: "Pick a place",
	existingHint: "The bank words are added to this place. Its envelope and owner stay as they are.",
	matchLabel: "Bank words to look for",
	matchHint: "Later bank lines with these words get the name. Change them if they are too long or too short.",
	applyLabel: "Also apply to earlier entries",
	applyHint:
		"Asks first, and shows what would change. It can change the name, the envelope and the owner of any earlier entry these words catch, not only the last year. Locked entries and ones you changed by hand are left alone.",
	back: "Back",
	skip: "Skip",
	next: "Next",
	saving: "Saving…",
	savedStatus: (name: string): string => `Saved as ${name}.`,
	skippedStatus: "You skipped this one. You can name it now, or skip it again.",
	bobHeading: "Ideas from Bob",
	bobAsk: "Ask Bob for name ideas",
	bobHint: "Bob only suggests a name. You still press Save. It uses the same daily allowance as Ask Bob.",
	bobRunning: "Asking Bob…",
	bobNone: "Bob had no name idea for these lines.",
	bobDone: "Bob has read the names. Where he has an idea, it shows on the step.",
	bobChip: (name: string): string => `Bob suggests: ${name}`,
	bobUse: (name: string): string => `Use ${name}`,

	// "Also apply to N earlier entries?" (MR-123): asked before anything is written
	askIntroNew:
		"Nothing is written until you press Yes. A new place has no envelope and no owner, so an entry it catches loses the envelope it has now. Locked, split, tagged and hand-changed entries are left alone.",
	askIntroExisting: (name: string): string =>
		`Nothing is written until you press Yes. An entry these words catch takes the name of ${name} and, where that place has them, its envelope and owner.`,
	askSaving: (name: string, words: string): string => `Saving ${name} for the bank words ${words}.`,
	askSampleLabel: "Some of the changes",
	askYes: (count: number): string => `Yes, apply to ${String(count)}`,
	askNo: "No, save only the place",
	askBack: "Back to the form",

	// What a press says
	working: "Saving…",
	saved: (name: string): string => `Saved ${name}.`,
	savedAlone: "No earlier entries were changed.",
	nothingEarlier: "No earlier entries needed changing.",
	refusedTitle: "That wasn't saved",
	refusedBody: "Fix the words shown and try again.",
	goneTitle: "That place is gone",
	problemTitle: "Nothing was saved",
	checkAgain: "Check again",

	// The end
	doneHeading: "All done",
	doneBody: "Names you skipped come back the next time you open this page.",
	review: "Go over the skipped ones",
	lookAgain: "Check again",

	// The names this wizard can't fix
	elsewhereIntro: "An alias can't fix these, so they are not steps. Each says what to do.",
	elsewhereLine: (count: number): string => `${String(count)} ${count === 1 ? "line" : "lines"}`,
} as const;
