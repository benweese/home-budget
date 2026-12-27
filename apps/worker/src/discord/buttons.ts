/**
 * A press on a Confirm, Cancel or Undo button under something Bob proposed (ADR 0030). Discord sends a MESSAGE_COMPONENT
 * interaction, signed and guild-checked exactly like a slash command; its `custom_id` names the proposal and nothing else.
 *
 * Who pressed: the Discord user id is mapped to a person (`people.ts`); no person, or a person who is not the one the proposal
 * was made for, gets a private line and nothing happens. The write is the app's own (`confirmProposal`): the same checks, the same
 * audit line, the same request id, so a retry of this interaction, or a second press, answers the first result and writes once.
 * The message is updated in place with what was saved (and an Undo button when there is one), or with why not; the buttons go away.
 */

import { BOB_DISCORD_NO_PERSON_WORDS, bobCleanText } from "@home-budget/core";
import { clockAt } from "../api/clock.ts";
import type { Bindings } from "../api/env.ts";
import { cancelProposal, confirmProposal } from "../bob/proposals.ts";
import { createDb, settingColumns, settings } from "../db/index.ts";
import { SETTING_KEYS } from "../db/settings.ts";
import { eq } from "drizzle-orm";
import { fitToDiscord } from "./ask-bob.ts";
import { BUTTON_ID, undoButtons } from "./message.ts";
import { discordPerson } from "./people.ts";

/** What this file answers with; `interactions.ts` owns the wire shape. */
export type ButtonReply =
	/** Replace the message (type 7). */
	| { readonly kind: "update"; readonly text: string; readonly components: readonly unknown[] }
	/** A line only the person who pressed sees; the message stays as it was. */
	| { readonly kind: "private"; readonly text: string };

/** Said for a button id the bot did not make. */
export const BUTTON_UNKNOWN_WORDS = "I don't know that button. Ask me again.";
/** Said when a press failed partway; pressing again is safe. */
export const BUTTON_FAILED_WORDS =
	"Something went wrong and I can't tell whether it saved. Press the button again: it never saves twice.";

/** Carries out a Confirm, Cancel or Undo press for the person the Discord user maps to. */
export async function respondToButton(
	env: Bindings,
	customId: string | undefined,
	userId: string | undefined,
	now: Date,
): Promise<ButtonReply> {
	const match = BUTTON_ID.exec(customId ?? "");
	const verb = match?.[1];
	const id = match?.[2];
	if (verb === undefined || id === undefined) return { kind: "private", text: BUTTON_UNKNOWN_WORDS };
	try {
		const db = createDb(env.DB);
		const rows = await db
			.select(settingColumns)
			.from(settings)
			.where(eq(settings.key, SETTING_KEYS.timeZone));
		const clock = clockAt(now, false, rows);
		const person = await discordPerson(db, clock, userId);
		if (person === undefined) return { kind: "private", text: BOB_DISCORD_NO_PERSON_WORDS };
		const who = { id: person.id, name: person.name, role: person.role };
		const result =
			verb === "ok"
				? await confirmProposal(db, clock, who, "discord", id)
				: await cancelProposal(db, clock, who, "discord", id);
		switch (result.result) {
			case "saved":
				return {
					kind: "update",
					text: fitToDiscord(bobCleanText(`Saved. ${result.message}`)),
					components: result.undo === undefined ? [] : undoButtons(result.undo.id, result.undo.label),
				};
			case "cancelled":
				return { kind: "update", text: result.message, components: [] };
			case "refused":
			case "expired":
			case "gone":
				// Decided or dead: the buttons are of no more use (a write that Core refused is shown as it was said).
				return { kind: "update", text: fitToDiscord(bobCleanText(result.message)), components: [] };
			case "not-yours":
				return { kind: "private", text: result.message };
		}
	} catch {
		return { kind: "private", text: BUTTON_FAILED_WORDS };
	}
}
