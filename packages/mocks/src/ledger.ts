/**
 * The Lynx Ledger for the Addams household: the snapshot the page reads (Gomez, the admin, is the one using it; Morticia the
 * member can open it too) at the demo's Thursday Dec 3, and the changes that put it in each state the page has to show.
 * Every name, merchant and amount here is made up.
 *
 * The ledger is its own household money story, apart from the dashboard's: bills and everyday spending that rise and fall
 * around the paydays in a gentle sawtooth (about $360 to $4,250), one small purchase a day, bills spread through the month so
 * there are no cliffs. It dips under the $500 cushion on a day and never below zero; `redLedgerSnapshot` does go below.
 *
 * What it holds, on purpose: twenty-eight days of history (bank rows the bank confirmed, so locked; typed rows the person
 * set to Posted that the bank hasn't confirmed yet (and a bank row it hasn't confirmed); a pending charge; an amount the bank changed; a Venmo that needs a note;
 * Thanksgiving's Thursday and a weekend that fold into the next business day), today's charge, planned spending and
 * recurring bills ahead, income, and a Private gift of Morticia's that Gomez sees only as "Private transaction".
 */

import {
	HOUSEHOLD,
	addDays,
	buildForecast,
	dateInZone,
	parseIsoDate,
	redactLedgerFor,
	type DashboardSnapshot,
	type Envelope,
	type ForecastEntry,
	type ForecastRecurring,
	type RecurringItemKind,
	type IsoDate,
	type LedgerEntryFacts,
	type LedgerSnapshot,
} from "@home-budget/core";
import { envelopes } from "./addams.ts";
import { withDashboardFacts } from "./dashboard.ts";
import { forecastRecurring } from "./forecast.ts";
import { demoNow, partnerSnapshot, redactPrivate } from "./partner.ts";

const d = parseIsoDate;

/** The demo's today: Thu Dec 3, the same day as the other pages. */
export const ledgerToday: IsoDate = d("2026-12-03");

/**
 * The bank's posted checking balance at the end of today (made up). The gift fund's money is in savings, so none of it is in this
 * balance and the forecast holds none of it back (MR-135).
 */
export const ledgerOpeningCents = 156_800;

/** Bills on top of the household's paychecks and standing items, each on a day of the month (shift none). */
const monthly = (
	id: string,
	name: string,
	cents: number,
	day: number,
	kind: RecurringItemKind,
): ForecastRecurring => ({
	id,
	name,
	amountCents: -cents,
	kind,
	schedule: { unit: "month", every: 1, day, start: d("2026-01-01"), shift: "none" },
});

/** The recurring items the ledger forecasts: the household's own, plus bills spread through the month. */
export const ledgerRecurring: readonly ForecastRecurring[] = [
	...forecastRecurring,
	monthly("hearse-insurance", "Hearse insurance", 23_000, 2, "fixed"),
	monthly("hearse-payment", "Hearse payment", 61_200, 10, "fixed"),
	monthly("internet-and-phone", "Internet and phone", 23_400, 11, "fixed"),
	monthly("water", "Water", 7_800, 13, "variable bill"),
	monthly("credit-card-first", "Credit card payment", 45_000, 14, "fixed"),
	monthly("credit-card-second", "Credit card payment", 45_000, 28, "fixed"),
	monthly("school-first", "School lunches and supplies", 35_000, 6, "flex"),
	monthly("school-second", "School lunches and supplies", 35_000, 20, "flex"),
	monthly("streaming", "Streaming and music", 30_000, 15, "subscription"),
	monthly("family-payback", "Paying back the family", 30_000, 27, "transfer"),
];

/** One line of the ledger household, as it is written down here. */
export interface Row {
	/** A fixed id, for a row something else points at (a receipt); others are numbered by their place. */
	readonly id?: string;
	readonly date: string;
	readonly cents: number;
	readonly note: string;
	readonly status?: ForecastEntry["status"];
	/** Brought in by the bank (default: typed by a person). */
	readonly bank?: boolean;
	/** Reconcile confirmed it (only means anything when Posted). */
	readonly confirmed?: boolean;
	readonly was?: number;
	/** The day the bank posted it, when the row sits on another day (older data, a line moved by hand, a closed day). */
	readonly postedOn?: string;
	readonly owner?: string;
	readonly by?: string;
	readonly envelope?: string;
	readonly privateBy?: string;
	/** Money pulled from savings into checking (the "Savings in" movement): its note box asks why (MR-402). */
	readonly savingsIn?: boolean;
	/** The recurring item and scheduled day this entry stands for. */
	readonly stands?: readonly [string, string];
}

/** A bank row, Posted and confirmed. */
export const bankPosted = (date: string, cents: number, note: string, rest: Partial<Row> = {}): Row => ({
	date,
	cents,
	note,
	status: "posted",
	bank: true,
	confirmed: true,
	...rest,
});

/** Two weeks of everyday spending, one small purchase a day, from a fixed seed so every run is the same. */
function everyday(from: string, to: string, seed: number, posted: boolean): Row[] {
	const shops: readonly (readonly [string, string, string | undefined])[] = [
		["Graveside Grocer", "morticia", "groceries"],
		["Gloom Coffee", "gomez", "eatingout"],
		["Raven Eats", HOUSEHOLD, "eatingout"],
		["Lurch Hardware", "gomez", "shopping"],
		["Nevermore Pharmacy", "morticia", undefined],
	];
	const rows: Row[] = [];
	let state = seed;
	const next = (): number => {
		state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
		return state / 2_147_483_648;
	};
	for (let day = d(from), i = 0; day <= d(to); day = addDays(day, 1), i++) {
		const [note, owner, envelope] = shops[i % shops.length] ?? ["Shop", HOUSEHOLD, undefined];
		const cents = -(Math.round((1_400 + next() * 3_400) / 5) * 5);
		rows.push(
			posted
				? bankPosted(day, cents, note, { owner, ...(envelope === undefined ? {} : { envelope }) })
				: { date: day, cents, note, owner },
		);
	}
	return rows;
}

const without = (rows: Row[], dates: readonly string[]): Row[] => rows.filter((r) => !dates.includes(r.date));

/** Twenty-eight days back through today: what the bank confirmed, what a person set by hand, what is still pending. */
const history: Row[] = [
	// Paydays and the bills of the month (all the bank's, confirmed, so locked).
	bankPosted("2026-11-06", 310_000, "Gomez's dividends", {
		owner: "gomez",
		stands: ["gomez-s-dividends", "2026-11-06"],
	}),
	bankPosted("2026-11-06", -72_500, "Mortgage set-aside"),
	bankPosted("2026-11-06", -35_000, "School lunches and supplies"),
	bankPosted("2026-11-02", -23_000, "Hearse insurance"),
	bankPosted("2026-11-09", -52_000, "Hearse tires", { owner: "gomez" }),
	bankPosted("2026-11-10", -61_200, "Hearse payment"),
	bankPosted("2026-11-11", -23_400, "Internet and phone"),
	bankPosted("2026-11-12", 4_200, "Refund from Hemlock & Co.", { owner: "gomez" }),
	bankPosted("2026-11-13", 145_000, "Morticia's gallery", { owner: "morticia" }),
	bankPosted("2026-11-13", -7_800, "Water"),
	bankPosted("2026-11-15", -30_000, "Streaming and music"),
	bankPosted("2026-11-16", -45_000, "Credit card payment"),
	bankPosted("2026-11-17", -30_000, "Crypt Dental", { owner: HOUSEHOLD }),
	bankPosted("2026-11-20", 310_000, "Gomez's dividends", {
		owner: "gomez",
		stands: ["gomez-s-dividends", "2026-11-20"],
	}),
	bankPosted("2026-11-20", -72_500, "Mortgage set-aside"),
	bankPosted("2026-11-20", -21_350, "Electric (Fester's light bulbs)"),
	bankPosted("2026-11-20", -35_000, "School lunches and supplies"),
	bankPosted("2026-11-24", -28_000, "School book fair", { owner: "morticia" }),
	bankPosted("2026-11-27", -30_000, "Paying back the family", { owner: "gomez" }),
	bankPosted("2026-11-30", -9_800, "Crypt insurance", { postedOn: "2026-11-30" }),
	// Everyday spending: Thanksgiving's Thursday and its Friday are all the bank's, so that day is posted and locked.
	...without(everyday("2026-11-05", "2026-11-30", 11, true), [
		"2026-11-26",
		"2026-11-27",
		"2026-11-28",
		"2026-11-29",
		"2026-11-30",
	]),
	bankPosted("2026-11-26", -5_830, "Raven Eats", { owner: HOUSEHOLD, envelope: "eatingout" }),
	// Left on Friday Nov 27, though the bank posted it on Wednesday Dec 2: the ledger says so in words.
	bankPosted("2026-11-27", -11_240, "Graveside Grocer", {
		owner: "morticia",
		envelope: "groceries",
		postedOn: "2026-12-02",
	}),
	// The weekend folded into Monday Nov 30, with a bit of everything.
	bankPosted("2026-11-28", -585, "Gloom Coffee", { owner: "gomez", envelope: "eatingout" }),
	bankPosted("2026-11-29", -2_315, "Nevermore Pharmacy", { owner: "morticia", postedOn: "2026-11-30" }),
	bankPosted("2026-11-29", -1_800, "Venmo", { owner: "morticia" }),
	{
		date: "2026-11-30",
		cents: -1_875,
		note: "Fester's Bulb Barn",
		status: "posted",
		bank: true,
		owner: "gomez",
		by: "gomez",
		envelope: "shopping",
	},
	bankPosted("2026-11-30", -6_490, "Graveside Grocer", {
		owner: "morticia",
		envelope: "groceries",
		was: -6_200,
	}),
	// Set to Posted by hand and not confirmed yet. It sits on the first day of the history on purpose: a hand-set Posted isn't
	// the bank's own, so every earlier day's balance parts from the bank's and can't lock (nothing comes before this day).
	{
		date: "2026-11-05",
		cents: -1_200,
		note: "Fester's car wash",
		status: "posted",
		owner: "gomez",
		by: "gomez",
	},
	// This week: Dec 1 through today.
	bankPosted("2026-12-02", -23_000, "Hearse insurance"),
	bankPosted("2026-12-01", -8_740, "Graveside Grocer", { owner: "morticia", envelope: "groceries" }),
	bankPosted("2026-12-01", -4_200, "Hemlock & Co.", { owner: "morticia", envelope: "shopping" }),
	bankPosted("2026-12-02", -3_480, "Nevermore Pharmacy", { owner: "morticia" }),
	{
		date: "2026-12-02",
		cents: -2_650,
		note: "The Raven's Roost",
		status: "pending",
		bank: true,
		owner: HOUSEHOLD,
		envelope: "eatingout",
	},
	{
		date: "2026-12-03",
		cents: -3_210,
		note: "Lurch Hardware",
		status: "charged",
		owner: "gomez",
		by: "gomez",
		envelope: "shopping",
	},
	{
		date: "2026-12-03",
		cents: -1_950,
		note: "Gloom Coffee",
		status: "charged",
		owner: "gomez",
		by: "gomez",
		envelope: "eatingout",
	},
];

/** From tomorrow: a plan for the next weeks, one small purchase a day, and what people typed for later. */
const ahead: Row[] = [
	...everyday("2026-12-04", "2027-03-02", 23, false).map((r) => ({ ...r, by: "morticia" })),
	{ date: "2026-12-04", cents: -6_000, note: "Pugsley's school trip", owner: HOUSEHOLD, by: "gomez" },
	{
		date: "2026-12-04",
		cents: -4_800,
		note: "Birthday present for Gomez",
		owner: "morticia",
		by: "morticia",
		envelope: "shopping",
		privateBy: "morticia",
	},
	{
		date: "2026-12-07",
		cents: -4_500,
		note: "Raven Eats",
		owner: HOUSEHOLD,
		by: "gomez",
		envelope: "eatingout",
	},
	{ date: "2026-12-11", cents: -25_000, note: "Winter coats", owner: HOUSEHOLD, by: "morticia" },
	{ date: "2026-12-24", cents: -30_000, note: "Holiday dinner and gifts", owner: HOUSEHOLD, by: "morticia" },
	{ date: "2027-01-07", cents: -60_000, note: "Property tax", owner: HOUSEHOLD, by: "gomez" },
	{ date: "2027-01-08", cents: 129_000, note: "Morticia's commission", owner: "morticia", by: "morticia" },
	{ date: "2027-01-28", cents: -22_000, note: "Crypt Dental", owner: HOUSEHOLD, by: "gomez" },
	{ date: "2027-02-14", cents: -9_000, note: "Dinner out", owner: HOUSEHOLD, by: "morticia" },
	// A $250.00 transfer from savings on the first day of the history, with no envelope: internal (MR-135). Uncle Fester's gift fund
	// starts with its own $250.00 in savings, so the fund is never in the Ledger. The balances are worked back from today's, so a
	// row on the first day moves no day's balance. It is the last row so no other row's id moves.
	{
		date: "2026-11-05",
		cents: 25_000,
		note: "Transfer from savings",
		savingsIn: true,
		status: "posted",
		owner: HOUSEHOLD,
		by: "gomez",
	},
];

const rowEntries = (rows: readonly Row[]): { entries: ForecastEntry[]; facts: LedgerEntryFacts[] } => {
	const entries: ForecastEntry[] = [];
	const facts: LedgerEntryFacts[] = [];
	rows.forEach((row, i) => {
		const id = row.id ?? `led-${String(i + 1).padStart(3, "0")}`;
		const envelope = row.envelope;
		entries.push({
			id,
			date: d(row.date),
			amountCents: row.cents,
			status: row.status ?? (d(row.date) <= ledgerToday ? "charged" : "planned"),
			note: row.note,
			parts: envelope === undefined ? [] : [{ envelopeId: envelope, cents: Math.abs(row.cents) }],
			...(row.stands === undefined
				? {}
				: { recurring: { itemId: row.stands[0], scheduled: d(row.stands[1]) } }),
		});
		facts.push({
			entryId: id,
			source: row.bank === true ? "bank" : "typed",
			confirmed: row.confirmed === true,
			...(row.was === undefined ? {} : { previousAmountCents: row.was }),
			...(row.postedOn === undefined ? {} : { postedOn: d(row.postedOn) }),
			...(row.owner === undefined || row.owner === HOUSEHOLD ? {} : { ownerId: row.owner }),
			...(row.by === undefined ? {} : { createdBy: row.by }),
			...(row.privateBy === undefined ? {} : { privateBy: row.privateBy }),
			...(row.savingsIn === true ? { savingsIn: true } : {}),
		});
	});
	return { entries, facts };
};

/** What the public demo adds to the ledger household (`showcase.ts`). Every row goes on the end, so no id moves. */
export interface LedgerExtras {
	readonly openingCents: number;
	readonly rows: readonly Row[];
	readonly envelopes: readonly Envelope[];
}

const NO_EXTRAS: LedgerExtras = { openingCents: 0, rows: [], envelopes: [] };

/** The ledger Gomez (or Morticia, as `viewerId`) reads at `demoNow`, redacted for that person. */
export function ledgerSnapshot(
	viewerId: "gomez" | "morticia" = "gomez",
	extras: LedgerExtras = NO_EXTRAS,
): LedgerSnapshot {
	const base: DashboardSnapshot = withDashboardFacts(partnerSnapshot(viewerId));
	const { entries, facts } = rowEntries([...history, ...ahead, ...extras.rows]);
	const unredacted: LedgerSnapshot = {
		...base,
		viewerId,
		ledger: {
			openingCents: ledgerOpeningCents + extras.openingCents,
			entries,
			recurring: ledgerRecurring,
			envelopes: [...envelopes, ...extras.envelopes],
			moves: [],
		},
		entryFacts: facts,
	};
	// Another person's private envelope is hidden first (as the Worker does), then the Private entries' descriptions.
	const hidden = redactPrivate(unredacted);
	return redactLedgerFor(
		{ ...unredacted, tagVocabulary: hidden.tagVocabulary, ledger: hidden.ledger },
		viewerId,
	);
}

// ---------------------------------------------------------------------------------------------------------------
// Scenarios: the same household in each state the page has to show.

/** The snapshot with one more typed entry (and its facts) on top. */
function withEntry(
	snapshot: LedgerSnapshot,
	entry: ForecastEntry,
	facts: Omit<LedgerEntryFacts, "entryId" | "source" | "confirmed"> = {},
): LedgerSnapshot {
	return {
		...snapshot,
		ledger: { ...snapshot.ledger, entries: [...snapshot.ledger.entries, entry] },
		entryFacts: [...snapshot.entryFacts, { entryId: entry.id, source: "typed", confirmed: false, ...facts }],
	};
}

/** A $700 roof repair on Thu Dec 10 takes the balance below zero on the low days of December, January and February. */
export function redLedgerSnapshot(snapshot: LedgerSnapshot): LedgerSnapshot {
	return withEntry(
		snapshot,
		{
			id: "led-roof",
			date: d("2026-12-10"),
			amountCents: -70_000,
			status: "planned",
			note: "Roof repair",
			parts: [],
		},
		{ createdBy: "gomez" },
	);
}

/** Nothing ahead and nothing behind: no entries, no bills, no paychecks, no envelopes, so no day under the cushion. */
export function emptyLedgerSnapshot(snapshot: LedgerSnapshot): LedgerSnapshot {
	return {
		...snapshot,
		ledger: {
			...snapshot.ledger,
			openingCents: 300_000,
			entries: [],
			recurring: [],
			envelopes: [],
			moves: [],
		},
		entryFacts: [],
		added: [],
	};
}

/** Groceries are $12.40 over for the week (Shopping and Eating out still hold money): a typed charge on Wed Dec 2. */
export function overLedgerSnapshot(snapshot: LedgerSnapshot): LedgerSnapshot {
	return withEntry(
		snapshot,
		{
			id: "led-over",
			date: d("2026-12-02"),
			amountCents: -15_000,
			status: "charged",
			note: "Cobweb Mart",
			parts: [{ envelopeId: "groceries", cents: 15_000 }],
		},
		{ ownerId: "morticia", createdBy: "morticia" },
	);
}

/**
 * The balance on `day` ends exactly at the cushion (not under it): every balance moves by the same amount, so only the
 * opening balance changes. `day` must be a forecast day (today through 89 days on).
 */
export function atCushionLedgerSnapshot(snapshot: LedgerSnapshot, day: IsoDate): LedgerSnapshot {
	const today = dateInZone(demoNow, snapshot.timeZone);
	const forecast = buildForecast({ ...snapshot.ledger, today });
	const end = forecast.days.find((f) => f.date === day)?.endingCents;
	if (end === undefined) throw new RangeError(`${day} is not a forecast day`);
	return {
		...snapshot,
		ledger: { ...snapshot.ledger, openingCents: snapshot.ledger.openingCents + snapshot.cushionCents - end },
	};
}

/** $5,000 more in the bank: every balance clears the cushion, so no day is under it and the Danger zone button is hidden. */
export function clearLedgerSnapshot(snapshot: LedgerSnapshot): LedgerSnapshot {
	return {
		...snapshot,
		ledger: { ...snapshot.ledger, openingCents: snapshot.ledger.openingCents + 500_000 },
	};
}
