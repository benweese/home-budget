/**
 * Every word the weekly amount form says besides core's own (the per-field errors, the start choices and the saved sentence).
 * Plain sentences, no sentence over 25 words, no money, no names but the ones passed in: never inline words in a component.
 */

export const WEEKLY_AMOUNT_WORDS = {
	/** The change notice's own words: why a new weekly amount has no Undo. */
	cantUndo: "The old amount stays in the history. Set it again from the same day to go back.",
	/** The row's button: the visible words, and the whole name for a screen reader (the visible words come first). */
	change: "Change amount",
	changeLabel: (name: string): string => `Change amount for ${name}`,
	heading: (name: string): string => `Change the weekly amount for ${name}`,
	amountLabel: "New weekly amount",
	amountHint: "Dollars and cents, like 225.00. Enter 0 to hold nothing back each week.",
	startLegend: "Starts",
	startHint: "Weeks before it keep the amount they had.",
	save: "Save amount",
	saving: "Saving…",
	savingLabel: "Saving the amount",
	cancel: "Cancel",
	warningsTitle: "Heads up",

	// What a press says
	working: "Saving the amount…",
	pastWeeks: "Weeks before it keep the amount they had.",
	refusedTitle: "That amount can't be saved",
	refusedBody: "Fix the field marked below and save again.",
	goneTitle: "That envelope is gone",
	staleTitle: "It changed first",
	blockedTitle: "Nothing changed",
	problemTitle: "Nothing changed",
	unreachable: "Couldn't reach the server, so nothing changed. Try again.",
} as const;
