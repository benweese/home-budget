/**
 * The words of the Help and Emergency pages, in one place. Plain, short sentences; no puns. Nothing here is a
 * name or a number: the admin's name comes in as `admin` (from settings, or "the admin" when none is named) and the
 * app's name as `app`. Where a sentence starts with the admin, `Admin` is the same words with a capital first letter.
 */

import type { Tone } from "../../components/AnswerCard.tsx";
import type { IconName } from "../../components/Icon.tsx";

/** "the admin" at the start of a sentence: "The admin". A name already starts with a capital. */
export const upperFirst = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

export interface AnswerMeaning {
	readonly id: "yes" | "ask" | "no" | "unknown" | "over";
	/** The answer's heading exactly as the page shows it. */
	readonly heading: string;
	readonly tone: Tone;
	readonly icon: IconName;
	readonly body: readonly string[];
}

/** What each answer on "Can I spend this?" means, in the order a person meets them. */
export function answerMeanings(admin: string): readonly AnswerMeaning[] {
	return [
		{
			id: "yes",
			heading: "Yes",
			tone: "good",
			icon: "check",
			body: ["There is room for it. Press Add it to put it on the list."],
		},
		{
			id: "ask",
			heading: `Ask ${admin}`,
			tone: "tight",
			icon: "alert",
			body: [
				"It is a close call, or the numbers are old. Do not buy it yet.",
				`Ask ${admin} first. The page can start a text for you.`,
			],
		},
		{
			id: "no",
			heading: "No",
			tone: "bad",
			icon: "cross",
			body: [
				"The money is not there right now.",
				"If you already spent it, the page asks: Already spent it? Log it anyway? Log it anyway saves it so the list is true. It does not change the answer.",
			],
		},
		{
			id: "unknown",
			heading: "Unknown",
			tone: "neutral",
			icon: "question",
			body: [`The budget does not reach that far ahead yet. Ask ${admin}.`],
		},
		{
			id: "over",
			heading: "Over the envelope",
			tone: "tight",
			icon: "alert",
			body: [
				"The envelope you picked is short. The page offers to take the missing money from another envelope.",
				"You choose. Say Yes to take it, or No thanks to leave it.",
			],
		},
	];
}

export interface Term {
	readonly term: string;
	readonly meaning: readonly string[];
}

/** What the buttons do. */
export function buttonMeanings(): readonly Term[] {
	return [
		{ term: "Check", meaning: ["Gives you the answer. It saves nothing."] },
		{
			term: "Add it",
			meaning: [
				"Saves the purchase on this week's list. If you took money from another envelope, that move is saved with it.",
			],
		},
		{
			term: "Log it anyway",
			meaning: [
				"Shows only after a No. Use it when you already spent the money. It saves the purchase. It does not change the answer.",
			],
		},
		{
			term: "Undo",
			meaning: [
				"Takes back something you added. It is next to the Added message, and in the Recently added list.",
				"It works until the bank posts the entry or someone changes it. After that, a line beside the entry says why.",
				"An undone entry is kept in the archive. It is not erased.",
			],
		},
		{
			term: "Move money",
			meaning: [
				"Moves money from one envelope to another. Pick the From envelope and the To envelope, type how much, and press Move money.",
				"A move counts for this week only. To take it back, move the money the other way.",
			],
		},
	];
}

/** The page's own sections that are plain paragraphs. */
export function helpSections(admin: string) {
	return {
		intro: "This page explains Can I spend this? in plain words.",
		outOfDate: {
			heading: "If the numbers may be out of date",
			body: [
				"Near the top of Can I spend this? there is a line that starts with Updated. It tells you when the numbers last came from the bank.",
				"If a yellow notice says Numbers may be out of date, the bank has not been checked lately. The cards show the last numbers we have.",
				`While the notice is on, Check says Ask ${admin}. Add it still saves what you buy. Text ${admin} and wait for the numbers to catch up.`,
			],
		},
		needsNote: {
			heading: "Payments that need a note",
			body: [
				"Some Venmo payments come in with no note. They show under Needs a note.",
				"Type what the payment was for and press Save. Only the note changes.",
			],
		},
		cannot: {
			heading: "What it cannot do",
			items: [
				"It does not move money at the bank. It keeps a list and gives answers.",
				"It does not pay anyone. It does not send a message for you. The Text button opens your messages with the words ready, and you press send.",
				"It cannot see a purchase until you add it or the bank reports it. The answers are only as good as the list.",
				"It cannot undo an entry after the bank has posted it.",
				`It does not decide for the household. When it says Ask ${admin}, a person decides.`,
			],
		},
	} as const;
}

/** Who to ask: the sentence depends on who is looking and whether there is a text link. */
export function whoToAsk(admin: string, viewerIsAdmin: boolean, hasText: boolean): readonly string[] {
	if (viewerIsAdmin) {
		return [
			"You are the admin, so the others ask you.",
			"They text you from their page. They see this page too.",
		];
	}
	return hasText
		? [`${upperFirst(admin)} is the person to ask. The button opens your messages with the words ready.`]
		: [`${upperFirst(admin)} is the person to ask. Ask in person, or by phone, the way you usually do.`];
}

export interface EmergencyWords {
	readonly intro: string;
	readonly steps: readonly string[];
	readonly why: readonly string[];
	readonly cannot: readonly string[];
}

/** The Emergency page: what to do when the admin cannot be reached. It points to the vault, it holds nothing. */
export function emergencyWords(admin: string, app: string): EmergencyWords {
	return {
		intro: `Use this page if something is wrong and ${admin} cannot be reached.`,
		steps: [
			`Try ${admin} again. Text, then call. Give it a little time.`,
			"Open the household emergency password vault. It is the shared place the household keeps what it needs in an emergency.",
			"In the vault, find the household emergency plan. Follow its steps in order.",
			`Do not guess. Do not move money at the bank because ${app} looks wrong.`,
		],
		why: [
			"This page only points to the vault. If the app is down, you cannot read this page.",
			"The vault is kept apart from the app, so it works when the app does not. Make sure you can open it on your phone before you need it.",
		],
		cannot: ["It holds no passwords and no plan.", "It cannot reach anyone for you."],
	};
}

export interface BreaksStep {
	readonly id: "reload" | "connection" | "updated" | "text" | "plan";
	readonly title: string;
	readonly body: string;
}

/**
 * "If the app breaks": what to do, in order. The text step depends on who is looking: the admin has no one to text.
 */
export function breaksSteps(admin: string, viewerIsAdmin: boolean): readonly BreaksStep[] {
	return [
		{
			id: "reload",
			title: "Reload the page.",
			body: "Close it and open it again. On an iPhone, close the app and open it again.",
		},
		{
			id: "connection",
			title: "Check your connection.",
			body: "Open any other website. If it does not load, fix the connection first, then reload.",
		},
		{
			id: "updated",
			title: "Look at the Updated line.",
			body: "It is near the top of Can I spend this? If it shows an old day, or says Not updated yet, the numbers are old. Do not rely on a Yes.",
		},
		viewerIsAdmin
			? {
					id: "text",
					title: "Check the bank pull line.",
					body: "It is on your dashboard. It says if the last pull failed.",
				}
			: {
					id: "text",
					title: `Text ${admin}.`,
					body: `Say what you see. ${upperFirst(admin)} can fix most things.`,
				},
		{
			id: "plan",
			title: "Use the household emergency plan.",
			body: `If ${admin} cannot be reached, the plan is in the household emergency password vault.`,
		},
	];
}
