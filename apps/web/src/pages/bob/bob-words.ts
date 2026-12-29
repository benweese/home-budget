/**
 * Every word around Bob's own answers (those come from core and the Worker and are shown as written).
 * Plain sentences with no names (the numbers are how many characters are left in the field, and the one example amount in the
 * hint): never inline words in a component.
 */

import {
	BOB_CANCEL_LABEL,
	BOB_CONFIRM_LABEL,
	BOB_PROPOSAL_MINUTES,
	BOB_QUESTION_MAX,
	BOB_UNDO_LABEL,
} from "@home-budget/core";

/** Within this many characters of the limit the box's hint shows how many are left. */
export const BOB_COUNTER_FROM = 50;

/** The words around Bob's messages and suggestions. */
export const BOB_WORDS = {
	chipsHeading: "Suggested questions",
	canAsk:
		'Ask about your envelopes, paydays, bills or the checking balance, or whether you can spend something, like "Can I spend $12.50?". Bob can also suggest a charge or a savings plan for you to confirm.',
	thinking: "Bob is thinking…",
	you: "You asked",
	bob: "Bob",
	errorTitle: "Couldn't reach Bob",
	errorBody: "Nothing was lost. Check the connection and try again.",
	limit: (left: number): string =>
		left === 0
			? `You've reached the limit of ${String(BOB_QUESTION_MAX)} characters.`
			: `${String(left)} ${left === 1 ? "character" : "characters"} left.`,
	/** What kind of answer it is, written above Bob's own words when it isn't an answer (colour and the outline only add). */
	kindLine: {
		refused: "Bob can't help with that one",
		unavailable: "Bob couldn't answer",
		resting: "Bob is resting",
		proposal: "Bob suggests",
	},
	/** What Bob suggests that writes: the card's words around core's own text (the text of what would be saved is never written here). */
	proposal: {
		heading: "What would be saved",
		window: `Nothing is saved until you press ${BOB_CONFIRM_LABEL}. This suggestion lasts ${String(BOB_PROPOSAL_MINUTES)} minutes.`,
		pickLegend: "Pick one to save",
		pickFirst: "Pick one first.",
		confirm: BOB_CONFIRM_LABEL,
		cancel: BOB_CANCEL_LABEL,
		undo: BOB_UNDO_LABEL,
		working: "Working on it…",
		saved: "Saved.",
		undone: "Undone.",
		notSaved: "Not saved.",
		unreachable: "Couldn't reach the server, so nothing was changed. Try again.",
		resultLabel: "What happened to the suggestion",
	},
	/** When a resting Bob is back, with the day ("today at 9:00 AM", "Sat, Dec 12 at 9:00 AM"). */
	backAt: (when: string): string => `Bob is back ${when}.`,
	/** The same when his own words already say "tomorrow": only the time, as supporting text. */
	backTime: (time: string): string => `Back at ${time}.`,
	backNow: "Bob should be back now. Try asking again.",
} as const;
