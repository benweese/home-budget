/**
 * The warning flags' input for the Addams household at the demo's Thursday Dec 3: the Lynx Ledger's own history (so a flag on a
 * Ledger line is a real line there) with a few extra rows that plant one flag of each kind, and the near-misses that must not raise
 * one. Everything here is made up. `flagsInput` feeds core's `computeFlags` in the demo and in tests; the Worker builds the same
 * input from its database.
 *
 * Planted, by what the flag should say:
 * - a big charge: the Graveside Grocer line of Nov 27 (about $112) against its usual $20 to $50 (the Ledger's own row, so its chip shows there);
 * - a big charge that is Private: Morticia's gift at Hemlock & Co., which Gomez sees as an amount with no name;
 * - a double charge: two Crypt Coffee Cart lines for the same amount a day apart;
 * - a new subscription: Ghoulflix, the same $12.99 every month since October, not on the Recurring list;
 * - a price that went up: Gargoyle Gazette, a Recurring subscription that posted $9.99 on Oct 2 and Nov 2, then $12.99 on Dec 2 (MR-280);
 * - a missing bill: Moat cleaning, a Recurring item whose November day passed with no charge;
 * - a bill that probably ended: Vulture club dues, a Recurring subscription that has not posted for three months running (MR-390);
 * - an envelope on pace to run out: Groceries and Gomez's train set (which only Gomez sees by name);
 * - a "look at this later" mark: Morticia's, on the Nevermore Pharmacy line of Dec 2 (MR-248 to MR-250).
 * Near-misses: a second Moat Cleaners line a day later for another amount, and a monthly Gloom Coffee that is not for one amount.
 */

import {
	addDays,
	parseIsoDate,
	type FlagEntry,
	type FlagMark,
	type FlagRecurring,
	type FlagsInput,
	type IsoDate,
	type LedgerSnapshot,
} from "@home-budget/core";
import { envelopes } from "./addams.ts";
import { recurringRecords } from "./recurring.ts";
import { ledgerRecurring, ledgerSnapshot, ledgerToday } from "./ledger.ts";

const d = parseIsoDate;

/** The Gargoyle Gazette's id on the Recurring page, so the price flag is linked to the item "Yes, update the recurring amount" changes. */
const gazetteId = recurringRecords().find((item) => item.name === "Gargoyle Gazette")?.id ?? "recurring-008";

/** The day the flags are worked out for: the demo's Thursday. */
export const flagsToday: IsoDate = ledgerToday;

let counter = 0;
const planted = (date: string, cents: number, note: string, over: Partial<FlagEntry> = {}): FlagEntry => {
	counter += 1;
	return {
		id: `flag-demo-${String(counter).padStart(3, "0")}`,
		date: d(date),
		amountCents: -cents,
		status: "posted",
		note,
		parts: [],
		...over,
	};
};

/** The one "look at this later" mark the demo starts with: Morticia's, on a Ledger line (its id is the mark's own, as the Worker's is a log row's). */
export const demoMarks: readonly FlagMark[] = [
	{
		id: "demo-mark-1",
		entryId: "led-053",
		markedBy: "morticia",
		markedByName: "Morticia",
		markedOn: d("2026-12-02"),
	},
];

/** The rows added to the Ledger's history. Built fresh each call so the ids are the same every time. */
function extraEntries(): FlagEntry[] {
	counter = 0;
	return [
		// An older record, so "new" means new and not "the record is short".
		planted("2026-09-04", 3_100, "Raven Eats"),
		planted("2026-09-12", 2_800, "Graveside Grocer"),
		planted("2026-09-25", 4_100, "Graveside Grocer"),
		planted("2026-10-09", 3_600, "Graveside Grocer"),
		// New subscription: the same amount about a month apart, three times.
		planted("2026-10-05", 1_299, "Ghoulflix"),
		planted("2026-11-04", 1_299, "Ghoulflix"),
		planted("2026-12-03", 1_299, "Ghoulflix"),
		// Double charge: the same amount at the same place a day apart.
		planted("2026-12-01", 2_350, "Crypt Coffee Cart"),
		planted("2026-12-02", 2_350, "Crypt Coffee Cart"),
		// Near-miss: the same place a day apart, but not the same amount.
		planted("2026-12-01", 1_900, "Moat Cleaners"),
		planted("2026-12-02", 4_800, "Moat Cleaners"),
		// A Private big charge: three usual ones, then one far above.
		planted("2026-09-18", 4_000, "Hemlock & Co.", { privateBy: "morticia" }),
		planted("2026-10-16", 4_300, "Hemlock & Co.", { privateBy: "morticia" }),
		planted("2026-11-10", 3_900, "Hemlock & Co.", { privateBy: "morticia" }),
		planted("2026-12-02", 21_000, "Hemlock & Co.", { privateBy: "morticia" }),
		// A large unusual deposit (MR-401): a refund nobody expected. Money in, so the amount is negative here (these builders take money out).
		planted("2026-12-02", -150_000, "Crypt Revenue Refund"),
		// Near-miss: the same amount from the same place each month is the usual, not a surprise.
		planted("2026-10-05", -120_000, "Gargoyle Annuity"),
		planted("2026-11-04", -120_000, "Gargoyle Annuity"),
		planted("2026-12-02", -120_000, "Gargoyle Annuity"),
		// Moat cleaning paid in September and October, so only November is late (three misses in a row would read "Probably ended?").
		planted("2026-09-24", 15_500, "Moat cleaning", {
			recurring: { itemId: "moat-cleaning", scheduled: d("2026-09-24") },
		}),
		planted("2026-10-24", 15_500, "Moat cleaning", {
			recurring: { itemId: "moat-cleaning", scheduled: d("2026-10-24") },
		}),
		// A price that went up: a Recurring subscription's two posted charges at $9.99, then the first at $12.99.
		planted("2026-10-02", 999, "Gargoyle Gazette", {
			recurring: { itemId: gazetteId, scheduled: d("2026-10-02") },
		}),
		planted("2026-11-02", 999, "Gargoyle Gazette", {
			recurring: { itemId: gazetteId, scheduled: d("2026-11-02") },
		}),
		planted("2026-12-02", 1_299, "Gargoyle Gazette", {
			recurring: { itemId: gazetteId, scheduled: d("2026-12-02") },
		}),
	];
}

/** The Recurring items the flags read: the Ledger's own (the Gargoyle Gazette is a subscription), plus one bill that has not shown up. */
const flagRecurring = (): FlagRecurring[] => [
	// An allowance is money moved to a child, not a bill that can go missing.
	...ledgerRecurring.map((item): FlagRecurring => {
		// The Gazette goes by its Recurring page id here, so the flag points at the item "Yes, update the recurring amount" changes.
		if (item.name === "Gargoyle Gazette") return { ...item, id: gazetteId, kind: "subscription" };
		return { ...item, kind: /allowance/i.test(item.name) ? "transfer" : "fixed" };
	}),
	{
		id: "moat-cleaning",
		name: "Moat cleaning",
		amountCents: -15_500,
		schedule: { unit: "month", every: 1, day: 24, start: d("2026-01-01"), shift: "none" },
		kind: "fixed",
	},
	{
		// Nothing has posted for it since the summer: Sep 14, Oct 14 and Nov 14 all passed (MR-390).
		id: "vulture-club",
		name: "Vulture club dues",
		amountCents: -6_125,
		schedule: { unit: "month", every: 1, day: 14, start: d("2026-01-01"), shift: "none" },
		kind: "subscription",
	},
];

/** The Ledger's entries as the flags read them (who ticked Private carried over from its facts). */
function ledgerEntries(snapshot: LedgerSnapshot): FlagEntry[] {
	const privateBy = new Map(
		snapshot.entryFacts.flatMap((f) =>
			f.privateBy === undefined ? [] : [[f.entryId, f.privateBy] as const],
		),
	);
	return snapshot.ledger.entries.map((entry): FlagEntry => {
		const by = privateBy.get(entry.id);
		return by === undefined ? entry : { ...entry, privateBy: by };
	});
}

/**
 * The flags' input, unredacted (core's `flagsFor` withholds what is private to the viewer). The Ledger's rows are the unredacted
 * ones: the viewer is Gomez only so the snapshot can be built, and nothing here is read through his view.
 */
export function flagsInput(): FlagsInput {
	const snapshot = ledgerSnapshot("gomez");
	return {
		today: flagsToday,
		entries: [...ledgerEntries(snapshot), ...extraEntries()],
		recurring: flagRecurring(),
		envelopes,
		moves: snapshot.ledger.moves,
		marks: demoMarks,
	};
}

/** A day `days` after the demo's Thursday (for tests that move the clock). */
export const flagsDay = (days: number): IsoDate => addDays(flagsToday, days);
