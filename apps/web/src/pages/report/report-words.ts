/**
 * Every sentence of the Report a problem page. Plain words, no names, no figures except the counter and the logged number. The
 * rules about what a report may hold are core's (`BUG_REPORT_PRIVACY_NOTE`, `BUG_REPORT_OUTCOME_WORDS`, `bugLoggedLine`); this
 * file only adds what the page itself says.
 */

import {
	BUG_REPORT_LIMITS,
	BUG_REPORT_OUTCOME_WORDS,
	BUG_REPORT_PRIVACY_NOTE,
	bugLoggedLine,
} from "@home-budget/core";

export const REPORT_WORDS = {
	title: "Report a problem",
	intro: "Something broken, confusing or missing? Say what went wrong and it is sent to be fixed.",
	/** Core's own sentence, shown beside the field so it is read with it. */
	privacy: BUG_REPORT_PRIVACY_NOTE,
	privacyMore:
		"Numbers, amounts, emails and links are taken out before it is sent, but it is safest not to type them.",
	textLabel: "What went wrong?",
	counter: (used: number): string => {
		const left = BUG_REPORT_LIMITS.maxChars - used;
		return left === 0
			? `You've reached the limit of ${String(BUG_REPORT_LIMITS.maxChars)} characters.`
			: `${String(left)} ${left === 1 ? "character" : "characters"} left.`;
	},
	pageLabel: "What page were you on? (optional)",
	pageHint: "Filled in from the page you came from. Change it if it's wrong.",
	send: "Send report",
	sending: "Sending…",
	sendingStatus: "Sending your report…",
	/** The sent state: core's own sentence with the number. */
	sent: (number: number): string => bugLoggedLine(number),
	sentTitle: "Report sent",
	another: "Report another problem",
	demoNote: "This is the demo, so nothing is sent anywhere.",
	offTitle: "Reporting isn't set up yet",
	offBody: "Nothing can be sent from here until it is set up. Tell whoever looks after the app.",
	limitTitle: "That's enough reports for now",
	limitBody: BUG_REPORT_OUTCOME_WORDS.limit,
	failedTitle: "The report wasn't sent",
	failedBody: BUG_REPORT_OUTCOME_WORDS.failed,
	keptWords: "What you typed is still in the box.",
	unreachableTitle: "Can't reach the server",
	unreachableBody: "Check the connection and try again. What you typed is still in the box.",
	loadError: "Couldn't load the page",
	loadErrorBody: "Check the connection and try again.",
} as const;
