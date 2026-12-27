/**
 * `/bill name amount` (MR-258): sets what a bill will be this time. It is the Lynx Ledger's "Edit this one" for the bill's next planned
 * date (core's `nextBillOccurrence` finds the date, `occurrenceEditCheck` checks it, the route's own `occurrenceWrite` saves it), so the
 * check, the audit line and the Put it back are the app's. It never changes the recurring amount. It is the one command that writes:
 * the Discord user must be one of the two people the Settings name (`people.ts`), because the audit line needs a person; anyone else
 * gets a private line and nothing is saved. The household sees the reply (what was set and for which day).
 */

import {
	BOB_DISCORD_NO_PERSON_WORDS,
	formatDay,
	nextBillOccurrence,
	occurrenceEditCheck,
	signedMoney,
} from "@home-budget/core";
import { occurrenceWrite } from "../api/routes/ledger.ts";
import { readInput } from "../api/routes/pages.ts";
import { ledgerSnapshotOf } from "../api/snapshots.ts";
import { createDb } from "../db/index.ts";
import { parseDollars } from "./format.ts";
import { clockFor } from "./household.ts";
import { discordPerson } from "./people.ts";
import { say, type Handler } from "./reply.ts";

/** Said when `/bill` could not save. */
export const BILL_FAILED = "I couldn't set that just now, so nothing changed. Try again in a bit.";
/** Added to a `/bill` reply to say how to take it back. */
export const BILL_UNDO_HINT = "To undo it, open the Lynx Ledger and press Put it back on that date.";
/** Said when the typed amount is what the date already says. */
export const BILL_SAME = "That is what is planned already, so nothing changed.";

const dollarsText = (cents: number): string =>
	`${String(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`;

/** The `/bill` command: sets one planned date's amount, for a Discord user mapped to a person (MR-258). */
export const bill: Handler = async ({ env, now, options, userId }) => {
	const typed = options.get("name");
	const amount = parseDollars(options.get("amount"));
	if ("problem" in amount) return say(amount.problem, true);
	try {
		const db = createDb(env.DB);
		const clock = await clockFor(db, now);
		const person = await discordPerson(db, clock, userId);
		if (person === undefined) return say(BOB_DISCORD_NO_PERSON_WORDS, true);
		const viewer = { id: person.id, name: person.name, role: person.role };
		const snapshot = ledgerSnapshotOf(await readInput(db, clock, viewer));
		const found = nextBillOccurrence(snapshot, typeof typed === "string" ? typed : "", now);
		if (!found.ok) return say(found.message, true);
		// Already what that date says (a change made before, or the schedule's own): nothing to write.
		if (found.amountCents === -amount.cents) return say(BILL_SAME, true);
		const request = {
			...found.ref,
			amountText: dollarsText(amount.cents),
			name: found.name,
			date: found.date,
		};
		const answer = await occurrenceWrite(
			db,
			viewer,
			clock,
			`discord-bill-${crypto.randomUUID()}`,
			"edit",
			found.ref,
			(snap, at) => occurrenceEditCheck(snap, request, at),
		);
		if (!answer.ok) {
			if (answer.kind === "same") return say(BILL_SAME, true);
			return say(answer.kind === "fields" ? answer.summary : answer.message, true);
		}
		const size = signedMoney(found.amountCents < 0 ? -amount.cents : amount.cents).text;
		return say(
			`Set ${found.name} to ${size} for ${formatDay(found.date)} only. The recurring amount is unchanged. ${BILL_UNDO_HINT}`,
		);
	} catch {
		return say(BILL_FAILED, true);
	}
};
