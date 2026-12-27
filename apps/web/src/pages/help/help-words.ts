/**
 * Every word of the Help and Emergency pages, in one place (headings, links and load messages too). Plain, short
 * sentences; no puns. Nothing here is a name or a number: the admin's name comes in as `admin` (from settings, or
 * "the admin" when none is named) and the app's name as `app`. Where a sentence starts with the admin, `upperFirst`
 * gives it a capital. The words depend on who is looking (`role`) and on how that person can reach the admin
 * (`contact`); a Node test holds the rules for every combination.
 */

import type { PartnerHelp } from "@home-budget/core";
import type { Tone } from "../../components/AnswerCard.tsx";
import type { IconName } from "../../components/Icon.tsx";

/** "the admin" at the start of a sentence: "The admin". A name already starts with a capital. */
export const upperFirst = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** The page the Help pages talk about, as its own title says it. */
export const SPEND_PAGE = "Can I spend this?";
const spend = `“${SPEND_PAGE}”`;

/**
 * How the person can reach the admin: `link` (a Text button), `copy` (no number set: a message to copy), `none` (no
 * admin is named, or no message to give) or `self` (the person is the admin, so there is no one to text).
 */
export type Contact = "link" | "copy" | "none" | "self";

/** Who is reading Help or Emergency and how they can reach the admin; the sentences are chosen from it. */
export interface Facts {
	readonly admin: string;
	readonly app: string;
	readonly role: "admin" | "member";
	readonly contact: Contact;
}

/** What the words need to know, from the page's facts. Any admin has no one to text, whatever the data holds. */
export function factsOf(help: PartnerHelp, app: string): Facts {
	const role = help.viewer.isAdmin ? "admin" : "member";
	const contact: Contact = help.viewer.isAdmin
		? "self"
		: help.textAdmin === undefined
			? "none"
			: help.textAdmin.smsHref === undefined
				? "copy"
				: "link";
	return { admin: help.admin.name, app, role, contact };
}

/** One spend answer as Help explains it, drawn as an example card. */
export interface AnswerMeaning {
	readonly id: "yes" | "ask" | "no" | "unknown" | "over";
	/** The answer's heading exactly as the page shows it. */
	readonly heading: string;
	readonly tone: Tone;
	readonly icon: IconName;
	readonly body: readonly string[];
}

/** What each answer on the spend page means, in the order a person meets them. */
export function answerMeanings(f: Facts): readonly AnswerMeaning[] {
	const askNext =
		f.role === "admin"
			? "You are the admin, so the decision is yours."
			: f.contact === "link"
				? `Ask ${f.admin} first. The page can start a text for you.`
				: f.contact === "copy"
					? `Ask ${f.admin} first. The page gives you a message to copy.`
					: `Ask ${f.admin} first.`;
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
			heading: `Ask ${f.admin}`,
			tone: "tight",
			icon: "alert",
			body: [
				"It would only work with money from the mortgage pot, or the numbers are old. Do not buy it yet.",
				askNext,
			],
		},
		{
			id: "no",
			heading: "No",
			tone: "bad",
			icon: "cross",
			body: [
				"The money is not there right now.",
				"If you already spent it, press Add it. The page asks: “Already spent it? Log it anyway?” Log it anyway saves it so the list is true. It does not change the answer.",
			],
		},
		{
			id: "unknown",
			heading: "Unknown",
			tone: "neutral",
			icon: "question",
			body: [`The budget does not reach that far ahead yet. Ask ${f.admin}.`],
		},
		{
			id: "over",
			heading: "Over the envelope",
			tone: "tight",
			icon: "alert",
			body: [
				"The envelope you picked is short. The page offers to take the missing money from another envelope.",
				"You choose. Press the Yes button to take it, or No thanks to leave it.",
			],
		},
	];
}

/** A button's name and what it does, as Help lists them. */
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
				"Saves the purchase on the list. If you took money from another envelope, that move is saved with it.",
			],
		},
		{
			term: "Log it anyway",
			meaning: [
				"Shows after you press Add it on a No. Use it when you already spent the money. It saves the purchase. It does not change the answer.",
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
				"A move counts for this week only. To take it back, move the money the other way, if the numbers are fresh.",
			],
		},
	];
}

/** Who to ask: the sentence depends on who is looking and how they can reach the admin. */
export function whoToAsk(f: Facts): readonly string[] {
	const who = `${upperFirst(f.admin)} is the person to ask.`;
	switch (f.contact) {
		case "self":
			return [
				"You are the admin, so the others ask you.",
				`They ask you from ${spend}, or in person. They see this page too.`,
			];
		case "link":
			return [`${who} On a phone, the Text button opens your messages with the words ready.`];
		case "copy":
			return [`${who} Copy the message and send it the way you usually do.`];
		case "none":
			return [`${who} Ask in person, or by phone, the way you usually do.`];
	}
}

/** The words of the Help page. */
export function helpWords(f: Facts) {
	const waitFor = f.contact === "link" ? `Text ${f.admin}` : `Ask ${f.admin}`;
	return {
		title: "Help",
		intro: `This page explains ${spend} in plain words.`,
		jumpTo: "Jump to",
		answers: {
			heading: "What each answer means",
			intro:
				"These cards show what each answer looks like. They are examples, not an answer about a purchase.",
			exampleLabel: "Example",
		},
		buttons: { heading: "What the buttons do" },
		outOfDate: {
			heading: "If the numbers may be out of date",
			body: [
				`Near the top of ${spend} there is a line that starts with Updated. It tells you when the numbers last came from the bank.`,
				"If an amber notice says “Numbers may be out of date”, the bank has not been checked lately. The cards show the last numbers we have.",
				`While the notice is on, Check says Ask ${f.admin}, with no offer to take money from another envelope. Move money does not work either. Add it still saves what you buy.`,
				`${waitFor} and wait for the numbers to catch up.`,
			],
		},
		needsNote: {
			heading: "Payments that need a note",
			body:
				f.role === "admin"
					? [
							"Members add the notes. Some Venmo payments come in with no note.",
							"The dashboard says how many need one. A member types what each was for.",
						]
					: [
							"Some Venmo payments come in with no note. They show under Needs a note.",
							"Type what the payment was for and press Save. Only the note changes.",
						],
		},
		ask: { heading: "Who to ask", body: whoToAsk(f) },
		cannot: {
			heading: "What it cannot do",
			intro: `${f.app} keeps the list and gives answers. It is not a bank.`,
			items: [
				"It does not move money at the bank. It keeps a list and gives answers.",
				"It does not pay anyone, and it does not send a message for you. Where there is a Text button, it opens your messages on a phone with the words ready, and you press send.",
				"It cannot see a purchase until you add it or the bank reports it. The answers are only as good as the list.",
				"It cannot undo an entry after the bank has posted it.",
				`It does not decide for the household. When it says Ask ${f.admin}, a person decides.`,
			],
		},
	};
}

/** The Help page's sections; each heading's element id is made from one. */
export type HelpSectionId =
	"answers" | "buttons" | "out-of-date" | "needs-note" | "ask" | "cannot" | "breaks";

/** One section of the Help page as its "Jump to" list names it. */
export interface HelpSectionLink {
	readonly id: HelpSectionId;
	/** The link's short words in the "Jump to" list. */
	readonly label: string;
	/** The section's own heading, exactly as the page draws it. */
	readonly heading: string;
}

/** The Help page's sections in page order, with a short label for each "Jump to" link. */
export function helpSections(f: Facts): readonly HelpSectionLink[] {
	const words = helpWords(f);
	return [
		{ id: "answers", label: "Answers", heading: words.answers.heading },
		{ id: "buttons", label: "Buttons", heading: words.buttons.heading },
		{ id: "out-of-date", label: "Old numbers", heading: words.outOfDate.heading },
		{ id: "needs-note", label: "Notes", heading: words.needsNote.heading },
		{ id: "ask", label: "Who to ask", heading: words.ask.heading },
		{ id: "cannot", label: "Limits", heading: words.cannot.heading },
		{ id: "breaks", label: "If it breaks", heading: breaksWords(f).title },
	];
}

/** The Emergency page: what to do when the admin cannot be reached. It points to the vault, it holds nothing. */
export function emergencyWords(f: Facts) {
	const vault =
		"If your household has one, open the household emergency password vault. It is the shared place the household keeps what it needs in an emergency.";
	const plan =
		"In the vault, find the household emergency plan, if the household has written one. Follow its steps in order.";
	const noGuess = `Do not guess. Do not move money at the bank because ${f.app} looks wrong.`;
	// For a household with no vault or no plan: nothing here touches money.
	const fallback =
		f.role === "admin"
			? "If there is no vault or no plan, write down what you see and what you did. Ask another person in the household to look with you."
			: `If there is no vault or no plan, keep trying ${f.admin}. Until you reach ${f.admin}, do not spend from an envelope that says Ask.`;
	return {
		title: "Emergency",
		intro:
			f.role === "admin"
				? "Use this page if something is wrong and you need the household emergency plan."
				: `Use this page if something is wrong and ${f.admin} cannot be reached.`,
		safety:
			"This page is for money and app trouble. If someone is in danger, call your local emergency number first.",
		steps: {
			heading:
				f.role === "admin" ? "If you need the household emergency plan" : `If ${f.admin} cannot be reached`,
			items:
				f.role === "admin"
					? [vault, plan, fallback, noGuess]
					: [`Try ${f.admin} again. Text, then call. Give it a little time.`, vault, plan, fallback, noGuess],
		},
		why: {
			heading: "Why the vault, and not this page",
			body: [
				"This page only points to the vault. If the app is down, you cannot read this page.",
				"The vault is kept apart from the app, so it works when the app does not. Make sure you can open it on your phone before you need it.",
				"If someone is hurt or in danger, call your local emergency number. Do not look for the vault first.",
			],
		},
		cannot: {
			heading: "What this page cannot do",
			items: ["It holds no passwords and no plan.", "It cannot reach anyone for you."],
		},
	};
}

/** One step of "If the app breaks"; `id` lets the card add its own controls or links to some steps. */
export interface BreaksStep {
	readonly id: "reload" | "connection" | "updated" | "text" | "plan";
	readonly title: string;
	readonly body: string;
}

/** "If the app breaks": what to do, in order. The text step depends on who is looking. */
export function breaksWords(f: Facts) {
	const text: BreaksStep =
		f.role === "admin"
			? {
					id: "text",
					title: "Check for a failed pull.",
					body: "The same line says if the last pull failed, and why.",
				}
			: f.contact === "none"
				? { id: "text", title: `Ask ${f.admin}.`, body: "Say what you see." }
				: {
						id: "text",
						title: `Text ${f.admin}.`,
						body: `Say what you see. ${upperFirst(f.admin)} can fix most things.`,
					};
	const steps: readonly BreaksStep[] = [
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
		f.role === "admin"
			? {
					id: "updated",
					title: "Look at the Bank line.",
					body: "It is on your dashboard, and says when the last good bank pull was. If it shows an old day, or a warning, the numbers are old. Wait for the next bank pull.",
				}
			: {
					id: "updated",
					title: "Look at the Updated line.",
					body: `On the ${spend} page, find it near the top. If it shows an old day, or says Not updated yet, the numbers are old. Ask ${f.admin} before you spend.`,
				},
		text,
		{
			id: "plan",
			title: "Use the household emergency plan.",
			body:
				f.role === "admin"
					? "If the household has written one, it is in the household emergency password vault."
					: `If ${f.admin} cannot be reached, look in the household emergency password vault for the plan, if the household has written one.`,
		},
	];
	return {
		title: `If ${f.app} breaks`,
		intro: "If the page will not load, or it looks wrong, do these in order.",
		steps,
		emergencyLink: "Open the Emergency page",
	};
}

/**
 * Links between the two help pages and the footer links on Partner's page and the dashboard. There is no "Back" link: the
 * sidebar is the one way between pages.
 */
export function linkWords() {
	return {
		footerLabel: "Help and emergency",
		help: "Help",
		emergency: "Emergency",
		moreLabel: "More help",
	};
}

/** The box that says the admin's name could not be read (the words below it still help). */
export function loadWords(adminFallback: string) {
	return {
		errorTitle: "Couldn't read the admin's name",
		errorMessage: `The words below still help. They say "${adminFallback}" until the page can load.`,
	};
}
