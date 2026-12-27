/**
 * What the bot posts, with buttons (ADR 0030): a message's text and, when Bob proposed something to confirm, its button row. A
 * button's `custom_id` is `bobp:ok:<proposal id>` or `bobp:no:<proposal id>` and nothing else: the id names a proposal the Worker
 * holds, so no number or word can be changed in the button. Button text is never more than the 80 characters Discord allows.
 */

import { BOB_CANCEL_LABEL, BOB_CONFIRM_LABEL, bobCleanText, type BobProposalChoice } from "@home-budget/core";

/** Discord's component numbers: an action row holds up to five buttons. */
const ACTION_ROW = 1;
const BUTTON = 2;
const PRIMARY = 1;
const SECONDARY = 2;
const SUCCESS = 3;

/** One button under a message. */
export interface DiscordButton {
	readonly type: typeof BUTTON;
	readonly style: number;
	readonly label: string;
	readonly custom_id: string;
}

/** A row of buttons. */
export interface DiscordRow {
	readonly type: typeof ACTION_ROW;
	readonly components: readonly DiscordButton[];
}

/** One message: its text (at most 2,000 characters once posted) and its buttons, if any. */
export interface DiscordMessage {
	readonly content: string;
	readonly components?: readonly DiscordRow[];
}

/** `bobp:ok:bp_...` and `bobp:no:bp_...` (Discord allows 100 characters; these are 34). */
export const BUTTON_ID = /^bobp:(ok|no):(bp_[A-Za-z0-9_-]{22})$/;
/** The `custom_id` of a proposal's Confirm (or Undo) button. */
export const confirmId = (id: string): string => `bobp:ok:${id}`;
/** The `custom_id` of a proposal's Cancel button. */
export const cancelId = (id: string): string => `bobp:no:${id}`;

const button = (style: number, label: string, customId: string): DiscordButton => ({
	type: BUTTON,
	style,
	label: label.slice(0, 80),
	custom_id: customId,
});

/** Confirm and Cancel for one proposal, or one button for each of several choices and one Cancel (which cancels them all). */
export function proposalButtons(choices: readonly BobProposalChoice[]): readonly DiscordRow[] {
	const [first] = choices;
	if (first === undefined) return [];
	const confirms =
		choices.length === 1
			? [button(SUCCESS, BOB_CONFIRM_LABEL, confirmId(first.id))]
			: choices.map((c) => button(PRIMARY, c.label, confirmId(c.id)));
	return [
		{ type: ACTION_ROW, components: [...confirms, button(SECONDARY, BOB_CANCEL_LABEL, cancelId(first.id))] },
	];
}

/** An Undo offer as a one-button row. */
export const undoButtons = (undoId: string, label: string): readonly DiscordRow[] => [
	{ type: ACTION_ROW, components: [button(SECONDARY, label, confirmId(undoId))] },
];

/** The text of a proposal message: Bob's sentences, then exactly what would be saved (a choice's words under its name). */
export function proposalText(intro: string, choices: readonly BobProposalChoice[]): string {
	const details =
		choices.length === 1 ? (choices[0]?.text ?? "") : choices.map((c) => `${c.label}: ${c.text}`).join("\n");
	const full = bobCleanText(`${intro}\n\n${details}`);
	// A long list of choices keeps Bob's own sentences (they carry every option's figures) and drops the repeats.
	return full.length <= 1900 ? full : bobCleanText(intro);
}
