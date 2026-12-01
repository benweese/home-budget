/**
 * The Sheet export: the wire format of the one JSON file the Sheet's export script writes and `sheet:compare` reads.
 * It is the contract between the two sides, so every object is strict (an unknown or missing field is an error, not a
 * guess). All money is whole cents; all dates are `'YYYY-MM-DD'` in the household time zone.
 *
 * - `sheet` holds the numbers the Sheet itself computes for `today` (the Sheet's own code, not the app's).
 * - `ledger` holds what the app needs to compute the same numbers: entries, recurring items, envelopes and their
 *   moves, the settings that matter, the bank's posted balance and the bank-pull facts.
 * - `warnings` lists whatever the exporter could not map, so nothing is guessed.
 *
 * Version 1. A breaking change bumps `schemaVersion`.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";

const isoDate = z.string().refine((value): value is IsoDate => isIsoDate(value), "Not a YYYY-MM-DD date");
const cents = z.number().int();
const count = z.number().int().min(0);
const ownerRole = z.enum(["admin", "member", "household"]);

const dated = z.strictObject({ date: isoDate, cents });
const effective = z.strictObject({ from: isoDate, cents });

const schedule = z.discriminatedUnion("unit", [
	z.strictObject({
		unit: z.literal("week"),
		every: z.number().int().min(1),
		start: isoDate,
		end: isoDate.nullable(),
		shift: z.enum(["before", "after", "none"]),
		/** Sunday = 0 through Saturday = 6. */
		weekday: z.number().int().min(0).max(6),
	}),
	z.strictObject({
		unit: z.enum(["month", "year"]),
		every: z.number().int().min(1),
		start: isoDate,
		end: isoDate.nullable(),
		shift: z.enum(["before", "after", "none"]),
		day: z.union([z.number().int().min(1).max(31), z.literal("last")]),
	}),
]);

const entry = z.strictObject({
	/** Stable within one export: the cell's address, e.g. `December 2026!J12`. */
	id: z.string().min(1),
	date: isoDate,
	/** Signed: negative = money out. Never 0. */
	amountCents: cents.refine((c) => c !== 0, "An entry is never $0"),
	/** The cell's note as typed (tags included). */
	note: z.string(),
	/** Planned (future, no fill), Charged (typed, not at the bank yet), Pending (bank pending), Posted (cleared). */
	status: z.enum(["planned", "charged", "pending", "posted"]),
	/** `bank` = added by reconcile; `typed` = typed by a person. */
	source: z.enum(["typed", "bank"]),
	/** Reconcile confirmed it at the bank (the cleared fill). */
	confirmed: z.boolean(),
	/** Reconcile changed the amount to the bank's (the yellow fill). */
	amountChanged: z.boolean(),
	/** The owner tag in the note; none = no tag. */
	owner: ownerRole.nullable(),
	/** What the Sheet drew from each envelope (money out only; tags win over the alias). */
	envelopeParts: z.array(
		z.strictObject({ key: z.string().min(1), cents: z.number().int().min(1), how: z.enum(["tag", "alias"]) }),
	),
	/** The Sheet's own reading of a mortgage pot entry. */
	mortgage: z.enum(["set-aside", "borrow", "payback"]).nullable(),
});

const recurringItem = z.strictObject({
	/** `recurring-<row>`: the Recurring tab's row number. */
	id: z.string().min(1),
	name: z.string().min(1),
	/** Signed: negative = money out. */
	amountCents: cents,
	/** The Kind column (upper case), or "" when not set. */
	kind: z.string(),
	paycheck: z.enum(["paycheck", "mortgage paycheck"]).nullable(),
	/** The mortgage set-aside: its amount comes from the set_aside setting. */
	setAside: z.boolean(),
	schedule,
});

const envelope = z.strictObject({
	/** The Settings key, e.g. `envelope_groceries`. */
	key: z.string().min(1),
	label: z.string().min(1),
	/** The note tag (no `#`), e.g. `groceries`. */
	tag: z.string().min(1),
	/** The weekly amount history, effective-dated. */
	weekly: z.array(effective),
});

const move = z.strictObject({
	/** The envelope week's first day. */
	periodStart: isoDate,
	from: z.string().min(1),
	to: z.string().min(1),
	cents: z.number().int().min(1),
	by: z.enum(["admin", "member"]),
	madeOn: isoDate,
});

export const sheetSnapshotSchema = z.strictObject({
	schemaVersion: z.literal(1),
	/** When the export ran, an ISO 8601 moment with an offset. */
	generatedAt: z.iso.datetime({ offset: true }),
	/** The household time zone (an IANA name). */
	timeZone: z.string().min(1),
	today: isoDate,
	sheet: z.strictObject({
		/** Today's end-of-day balance cell (pending and planned items included): "Checking today". */
		checkingTodayCents: cents.nullable(),
		/** The lowest end-of-day balance from today on (earliest on a tie). */
		scariestDay: dated.nullable(),
		verdict: z.strictObject({ tone: z.enum(["good", "tight", "bad"]), belowZeroDays: count }),
		/** The first payday after today. */
		nextPayday: z.strictObject({ date: isoDate, cents, checks: z.number().int().min(1) }).nullable(),
		/** The last day the Sheet's open month tabs reach: the comparison stops there. */
		timelineThrough: isoDate,
		envelopes: z.array(
			z.strictObject({
				key: z.string().min(1),
				label: z.string().min(1),
				budgetCents: cents.nullable(),
				spentCents: cents,
				movedCents: cents,
				/** Negative = over. */
				leftCents: cents.nullable(),
			}),
		),
		needsNote: z.strictObject({
			count,
			items: z.array(
				z.strictObject({
					id: z.string().min(1),
					date: isoDate,
					amountCents: cents,
					app: z.enum(["Venmo", "Zelle"]),
				}),
			),
		}),
		mortgage: z.strictObject({
			potCents: cents,
			escrowCents: cents.nullable(),
			locked: z.boolean(),
			lockedUntil: isoDate.nullable(),
		}),
		/** The Sheet's job-health line, as words. */
		jobHealth: z.strictObject({ ok: z.boolean(), text: z.string() }),
	}),
	ledger: z.strictObject({
		bank: z.strictObject({
			/** The bank's posted checking balance (the Accounts tab); none = never pulled. */
			checkingPostedCents: cents.nullable(),
			/** When the bank updated it, as the Accounts tab says. */
			asOf: z.string().nullable(),
		}),
		freshness: z.strictObject({
			mode: z.enum(["live", "dry-run", "off"]),
			/** Epoch milliseconds; none = never. */
			lastLiveOkAt: z.number().int().nullable(),
			lastGoodPullAt: z.number().int().nullable(),
			lastFailedAt: z.number().int().nullable(),
			needsReauth: z.boolean(),
			bankDate: isoDate.nullable(),
		}),
		settings: z.strictObject({
			cushionCents: cents,
			sanityCapCents: cents,
			setAside: z.array(effective),
			escrow: z.array(effective),
		}),
		entries: z.array(entry),
		recurring: z.array(recurringItem),
		envelopes: z.array(envelope),
		moves: z.array(move),
		tagVocabulary: z.strictObject({
			envelopes: z.array(z.strictObject({ tag: z.string().min(1), key: z.string().min(1) })),
			owners: z.array(z.strictObject({ tag: z.string().min(1), owner: ownerRole })),
		}),
		aliases: z.array(
			z.strictObject({
				match: z.string(),
				merchant: z.string(),
				envelope: z.string().nullable(),
				owner: ownerRole.nullable(),
			}),
		),
		/** What the exporter left out on purpose, so the counts add up. */
		excluded: z.strictObject({ envelopePlaceholderCells: count, envelopeRecurringItems: count }),
	}),
	/** Anything the exporter could not map. Never empty by accident: an unmapped field is listed, not guessed. */
	warnings: z.array(z.string()),
});

export type SheetSnapshot = z.infer<typeof sheetSnapshotSchema>;
export type SheetEntry = SheetSnapshot["ledger"]["entries"][number];
export type SheetRecurringItem = SheetSnapshot["ledger"]["recurring"][number];

/** Parses and checks an export. Throws a RangeError naming each problem path when it doesn't fit. */
export function parseSheetSnapshot(json: unknown): SheetSnapshot {
	const result = sheetSnapshotSchema.safeParse(json);
	if (result.success) return result.data;
	const lines = result.error.issues.slice(0, 20).map((i) => `${i.path.join(".") || "(top)"}: ${i.message}`);
	throw new RangeError(`Not a Sheet export (schema version 1):\n${lines.join("\n")}`);
}
