/**
 * Venmo payments always need a note saying what they were for. An entry needs one while its note (tags
 * don't count) names the app and has no other real words. Partner's page lists the last 45 days' payments, both
 * directions, oldest first; saving writes "<App> - <what>" into the note, keeping the entry's tags.
 */

import { addDays, daysBetween, type IsoDate } from "./dates.ts";
import { noteTags, stripNoteTags, type TagVocabulary } from "./tags.ts";

/** How far back the "needs a note" list looks, in days. */
export const NEEDS_NOTE_LOOKBACK_DAYS = 45;

/** The longest note a person can save (characters). */
export const NOTE_MAX_LENGTH = 100;

/** A payment app whose bank lines don't say what they were for. */
export type PaymentApp = "Venmo";

/** Words that say nothing about what a payment was for. */
const FILLER = new Set([
	"venmo",
	"payment",
	"payments",
	"pmt",
	"instant",
	"transfer",
	"cashout",
	"cash",
	"out",
	"sent",
	"received",
	"from",
	"to",
	"the",
	"and",
]);

const words = (text: string): string[] =>
	stripNoteTags(text)
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((w) => w !== "");

/** "Venmo" when the text names it as a whole word, else undefined. */
export function paymentAppOf(text: string): PaymentApp | undefined {
	const found = words(text);
	if (found.includes("venmo")) return "Venmo";
	return undefined;
}

/** True when the note names Venmo and has no other real words ("Venmo", "Venmo payment 1234"). */
export function needsPaymentNote(note: string): boolean {
	if (paymentAppOf(note) === undefined) return false;
	return words(note).every((w) => FILLER.has(w) || /^\d+$/.test(w));
}

/** An entry as the needs-a-note list reads it. Money out is negative. */
export interface PaymentCandidate {
	readonly id: string;
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly note: string;
}

/** A payment still waiting for a note. */
export interface NeedsNoteRow {
	readonly entryId: string;
	readonly app: PaymentApp;
	readonly date: IsoDate;
	readonly direction: "sent" | "received";
	/** What it was, always positive. */
	readonly cents: number;
	/** The entry's signed amount: saving checks the entry still holds exactly this. */
	readonly amountCents: number;
}

/** The entries that need a note, dated in the last 45 days through `today`, oldest first (then in given order). */
export function needsNoteRows(entries: readonly PaymentCandidate[], today: IsoDate): NeedsNoteRow[] {
	const from = addDays(today, -NEEDS_NOTE_LOOKBACK_DAYS);
	return entries
		.flatMap((entry) => {
			const app = paymentAppOf(entry.note);
			if (app === undefined || !needsPaymentNote(entry.note)) return [];
			if (daysBetween(from, entry.date) < 0 || daysBetween(entry.date, today) < 0) return [];
			const row: NeedsNoteRow = {
				entryId: entry.id,
				app,
				date: entry.date,
				direction: entry.amountCents < 0 ? "sent" : "received",
				cents: Math.abs(entry.amountCents),
				amountCents: entry.amountCents,
			};
			return [row];
		})
		.sort((a, b) => daysBetween(b.date, a.date));
}

/**
 * The note to write when someone says what a payment was for: "<App> - <what>", then the old note's tags that
 * the new text doesn't already have (an owner tag in the new text replaces the old owner tag). An empty or
 * too-long reason comes back as a plain-English problem; `what` is tidied (spaces) first.
 */
export function paymentNote(
	oldNote: string,
	what: string,
	vocabulary: TagVocabulary,
): { readonly note: string } | { readonly problem: string } {
	const text = what.replace(/\s+/g, " ").trim();
	if (text === "") return { problem: "Type what it was for." };
	if (text.length > NOTE_MAX_LENGTH)
		return { problem: `Keep it under ${String(NOTE_MAX_LENGTH)} characters.` };
	const base = `${paymentAppOf(oldNote) ?? "Payment"} - ${text}`;
	const isOwner = (name: string): boolean =>
		vocabulary.owners.some((o) => o.tag.toLowerCase() === name.toLowerCase());
	const have = noteTags(base);
	const seen = new Set(have.map((t) => t.text.toLowerCase()));
	const newHasOwner = have.some((t) => isOwner(t.name));
	const kept: string[] = [];
	for (const tag of noteTags(oldNote)) {
		if (newHasOwner && isOwner(tag.name)) continue;
		if (seen.has(tag.text.toLowerCase())) continue;
		seen.add(tag.text.toLowerCase());
		kept.push(tag.text);
	}
	return { note: [base, ...kept].join(" ") };
}
