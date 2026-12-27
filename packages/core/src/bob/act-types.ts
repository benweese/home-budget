/**
 * What a typed request that writes turns into (ADR 0030): a PROPOSAL the person confirms with a button. Everything a proposal
 * carries was made by core (`bobAct`), from numbers the question wrote and rules core owns; the Worker holds it, and the button
 * only names it. A model never makes one of these.
 */

import type { IsoDate } from "../dates.ts";
import type { PlanProposal } from "../plans/proposal.ts";

/** The charge a proposal would add: what core's add-a-charge check reads (the owner is whoever confirms, never named here). */
export interface BobChargeRequest {
	readonly amountCents: number;
	/** What the person typed after "at": the store. */
	readonly note: string;
	readonly date: IsoDate;
	readonly envelopeId?: string;
}

/** The one thing a confirm writes, through the app's own validated write path. */
export type BobProposalPayload =
	| { readonly kind: "plan"; readonly proposal: PlanProposal }
	| { readonly kind: "charge"; readonly request: BobChargeRequest }
	/** Takes back the charge a confirm just added (the app's own Undo for an entry). */
	| { readonly kind: "undo-charge"; readonly entryId: string };

/** One thing to confirm: the button's name, the exact words of what would be saved, and what to write. */
export interface BobDraft {
	readonly payload: BobProposalPayload;
	/** "Start the Steady plan". A single proposal's button is "Confirm"; a choice among several carries its own name. */
	readonly label: string;
	/** What would be saved, in core's words (`describeProposal`, or the charge's own summary). The card shows exactly this. */
	readonly text: string;
}

/** How a typed question is treated when it may be a request to write. */
export type BobActOutcome =
	/** Not a request to write: carry on (the spend check, the suggested questions, the model). */
	| { readonly kind: "none" }
	/** A request that can't go ahead (or needs one more word): fixed words, nothing to confirm. */
	| { readonly kind: "say"; readonly tone: "answer" | "refused"; readonly text: string }
	/** One to confirm, or several to choose from. `intro` is core's own sentence(s). */
	| { readonly kind: "propose"; readonly intro: string; readonly drafts: readonly BobDraft[] };

/** The words on the buttons. */
export const BOB_CONFIRM_LABEL = "Confirm";
/** The button that drops a proposal. */
export const BOB_CANCEL_LABEL = "Cancel";
/** The button that takes back what a confirm just added. */
export const BOB_UNDO_LABEL = "Undo";
/** How long a proposal can be confirmed, in minutes. */
export const BOB_PROPOSAL_MINUTES = 15;

/** What the undo of a just-added charge says it will do. */
export const BOB_UNDO_CHARGE_WORDS = "Take back the charge I just added. It is archived, not deleted.";
/** Refuses anything about a private plan asked in Discord, which others can read. */
export const BOB_DISCORD_PRIVATE_WORDS =
	"Discord is shared, so I never make, show or change a private plan here. Use the app for that.";
/** Refuses a write from a Discord user who isn't matched to a person yet. */
export const BOB_DISCORD_NO_PERSON_WORDS =
	"I can't tell who you are in Discord yet, so I can't save anything for you. Ask the admin to add your Discord id in Settings.";

/** What a press on a held proposal says when it can't be saved (the Worker and the demo say the same words). */
export const BOB_PROPOSAL_GONE_WORDS = "I don't have that suggestion any more. Ask me again.";
/** Said when a button is pressed after its proposal has expired. */
export const BOB_PROPOSAL_EXPIRED_WORDS =
	"That suggestion has run out of time (it lasts 15 minutes). Ask me again.";
/** Said when a proposal is cancelled. */
export const BOB_PROPOSAL_CANCELLED_WORDS = "That was cancelled, so nothing was saved.";
/** Refuses anyone but the person who asked from acting on a proposal. */
export const BOB_PROPOSAL_NOT_YOURS_WORDS =
	"That suggestion was made for someone else, so only they can confirm it.";
/** Refuses acting on a proposal from a different channel than the one that showed it. */
export const BOB_PROPOSAL_CHANNEL_WORDS =
	"That suggestion was made somewhere else. Confirm it where I showed it, or ask me again here.";
/** Said when the proposal was already decided, so a second press writes nothing. */
export const BOB_PROPOSAL_DONE_ELSEWHERE_WORDS = "That was already decided, so nothing more was saved.";
