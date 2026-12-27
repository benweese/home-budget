/**
 * What the answer card shows for a checked answer and the choice made on a pull offer. Pure: the words, the
 * offers and the plan all come from core's `partnerCheck`; this only picks which of them is on screen now.
 */

import type {
	AcceptedPull,
	AddPlan,
	AdminText,
	AnswerIcon,
	PartnerCheckAnswer,
	PriceBreakdown,
	PullOffer,
} from "@home-budget/core";
import type { Tone } from "../../components/AnswerCard.tsx";

/** Where the person is with a pull offer: still deciding, took one, or said "No thanks". */
export type PullChoice =
	| { readonly kind: "open" }
	| { readonly kind: "accepted"; readonly offer: PullOffer }
	| { readonly kind: "declined" };

/** What the answer card under Check shows right now. */
export interface ResultView {
	readonly tone: Tone;
	readonly icon: AnswerIcon;
	readonly heading: string;
	readonly reason: string;
	/** The price, its sales tax and the total the answer is about (MR-182); `none` when the household adds no tax. */
	readonly price: PriceBreakdown;
	/** The offers to choose from (only while a pull is open). */
	readonly offers: readonly PullOffer[];
	/** What Add it writes; none while an offer waits for a choice. */
	readonly plan?: AddPlan;
	/** The accepted pull, sent with Add it. */
	readonly pull?: AcceptedPull;
	readonly addProblems: readonly string[];
	readonly warnings: readonly string[];
	/** The Add it press asks "Already spent it? Log it anyway?" first (the answer was No). */
	readonly confirmFirst: boolean;
	readonly textAdmin?: AdminText;
}

const toneOf = (answer: PartnerCheckAnswer): Tone => {
	switch (answer.answer) {
		case "yes":
			return "good";
		case "no":
			return "bad";
		case "unknown":
			return "neutral";
		case "ask":
		case "pull":
			return "tight";
	}
};

/** Picks what to show from core's answer and what the person chose about a pull offer. */
export function resultView(answer: PartnerCheckAnswer, choice: PullChoice): ResultView {
	const shared = { addProblems: answer.addProblems, warnings: answer.warnings, price: answer.price };
	const noOffers = choice.kind === "open" && answer.pulls.length === 0;
	if (answer.answer === "pull" && answer.declined !== undefined && (choice.kind === "declined" || noOffers)) {
		// "No thanks" (or nothing to pull from): cash flow already took the overage, so the answer is Yes.
		return {
			...shared,
			tone: "good",
			icon: "check",
			heading: "Yes",
			reason: answer.declined.reason,
			offers: [],
			plan: answer.declined.add,
			confirmFirst: false,
		};
	}
	const base = {
		...shared,
		tone: toneOf(answer),
		icon: answer.icon,
		heading: answer.headline,
		confirmFirst: answer.offerLogAnyway,
		...(answer.textAdmin === undefined ? {} : { textAdmin: answer.textAdmin }),
	};
	if (answer.answer !== "pull") {
		return {
			...base,
			reason: answer.reason,
			offers: [],
			...(answer.add === undefined ? {} : { plan: answer.add }),
		};
	}
	if (choice.kind === "accepted") {
		const { offer } = choice;
		return {
			...base,
			reason: offer.acceptedText,
			offers: [],
			plan: offer.add,
			pull: { fromEnvelopeId: offer.fromEnvelopeId, cents: offer.cents },
		};
	}
	return { ...base, reason: answer.reason, offers: answer.pulls };
}
