/**
 * The spending lines Insights adds up: one per envelope share of each counted entry, with the store it was at. This is
 * where "what is spending" is decided (MR-230):
 *
 * - Money out only. Income, refunds and every money movement (the entry's saved movement fact, a mortgage pot entry, or a
 *   name the Money movements table reads as one) never count, and neither does a fund's money given back (not spending).
 * - It counts on its spend day (`spendDay`: a Charged or Pending line the bank pull rolled forward stays in the month it was
 *   spent, MR-050), and only up to today.
 * - Splits and tags follow the entry's parts: each part is its envelope's share; what the parts leave over (a `#none` part, or no
 *   envelope at all) is "No envelope". A part past the entry's own amount is cut back, so one entry never counts more than it cost.
 * - A fund's spending counts (it was paid from checking, MR-135) and the row is marked as a fund.
 * - Another person's private envelope and a Private purchase keep their amount; the name of the store is withheld
 *   (MR-056, MR-113).
 */

import { compareDates, type IsoDate } from "../dates.ts";
import { envelopeNameFor, spendDay, type Envelope } from "../envelopes.ts";
import type { ForecastEntry } from "../forecast.ts";
import { defaultFacts, isWithheldFrom, PRIVATE_DESCRIPTION } from "../ledger.ts";
import { canonicalKey, resolveMerchant } from "../merchants.ts";
import { stripNoteTags } from "../tags.ts";
import { monthOf, type MonthKey } from "./months.ts";
import { compareText } from "./words.ts";
import {
	NO_ENVELOPE_ROW_ID,
	NO_ENVELOPE_ROW_NAME,
	PRIVATE_ENVELOPE_NAME,
	PRIVATE_STORE_NAME,
	type EnvelopeKindWord,
	type InsightsInput,
} from "./types.ts";

/** One share of one entry's spending, in one envelope, at one store. */
export interface SpendLine {
	readonly entryId: string;
	readonly day: IsoDate;
	readonly month: MonthKey;
	readonly envelopeId: string;
	readonly storeKey: string;
	readonly cents: number;
}

/** What is known about an envelope row or a store, by id or key. */
export interface EnvelopeLabel {
	readonly name: string;
	readonly hidden: boolean;
	readonly kind: EnvelopeKindWord;
}
/** How a store may be named to this viewer. */
export interface StoreLabel {
	readonly name: string;
	readonly hidden: boolean;
}

/** The counted spending with the names of the envelopes and stores it falls in. */
export interface SpendLines {
	readonly lines: readonly SpendLine[];
	readonly envelopes: ReadonlyMap<string, EnvelopeLabel>;
	readonly stores: ReadonlyMap<string, StoreLabel>;
}

const PRIVATE_STORE_KEY = "\u0000private";
/** The store of a note with no words in it. */
export const UNNAMED_STORE_KEY = "\u0000unnamed";
const UNNAMED_STORE_NAME = "No name";

const kindWord = (envelope: Envelope): EnvelopeKindWord =>
	envelope.kind === "fund" ? "fund" : envelope.cadence.kind === "weekly" ? "weekly" : "custom";

/** The label of an envelope as the viewer may read it: a hidden one is "Private". */
function labelOf(envelope: Envelope, viewerId: string): EnvelopeLabel {
	const name = envelopeNameFor(envelope, viewerId);
	// Another person's private envelope shows its amount and nothing else: not even whether it is a fund.
	return name === undefined
		? { name: PRIVATE_ENVELOPE_NAME, hidden: true, kind: "none" }
		: { name, hidden: false, kind: kindWord(envelope) };
}

const NO_ENVELOPE_LABEL: EnvelopeLabel = { name: NO_ENVELOPE_ROW_NAME, hidden: false, kind: "none" };

const byDayThenId = (a: ForecastEntry, b: ForecastEntry): number =>
	compareDates(a.date, b.date) || compareText(a.id, b.id);

/**
 * Every spending line of the entries on or before `today`. The stores are named from the aliases and the Money movements
 * table the way reconcile reads a line (`resolveMerchant`); a name nothing resolves keeps its own words, and two names are one
 * store when their words are the same once case and punctuation are ignored (`canonicalKey`).
 */
export function spendLines(input: InsightsInput, today: IsoDate): SpendLines {
	const envelopeLabels = new Map<string, EnvelopeLabel>();
	for (const envelope of input.envelopes) envelopeLabels.set(envelope.id, labelOf(envelope, input.viewerId));
	const envelopes = new Map<string, EnvelopeLabel>();
	const stores = new Map<string, StoreLabel>();
	const lines: SpendLine[] = [];
	const factsById = new Map(input.entryFacts.map((f) => [f.entryId, f]));

	for (const entry of [...input.entries].sort(byDayThenId)) {
		if (entry.amountCents >= 0 || entry.mortgage !== undefined || entry.fundReturn === true) continue;
		const day = spendDay(entry);
		if (compareDates(day, today) > 0) continue;
		const entryFacts = factsById.get(entry.id) ?? defaultFacts(entry.id);
		if (entryFacts.movement === true) continue;

		// Each part is its envelope's share (cut back to what the entry cost); what the parts leave is "No envelope".
		const total = -entry.amountCents;
		const shares = new Map<string, number>();
		const add = (envelopeId: string, cents: number): void => {
			shares.set(envelopeId, (shares.get(envelopeId) ?? 0) + cents);
		};
		let left = total;
		for (const part of entry.parts) {
			const cents = Math.min(part.cents, left);
			if (cents <= 0) continue;
			add(envelopeLabels.has(part.envelopeId) ? part.envelopeId : NO_ENVELOPE_ROW_ID, cents);
			left -= cents;
		}
		if (left > 0) add(NO_ENVELOPE_ROW_ID, left);

		const hiddenEnvelope = entry.parts.some((p) => envelopeLabels.get(p.envelopeId)?.hidden === true);
		const withheld =
			isWithheldFrom(entryFacts, input.viewerId) || entry.note === PRIVATE_DESCRIPTION || hiddenEnvelope;
		let storeKey = PRIVATE_STORE_KEY;
		const resolved = withheld
			? undefined
			: resolveMerchant(stripNoteTags(entry.note), input.aliases, input.movements, {
					amountCents: entry.amountCents,
					words: input.words,
					note: entry.note,
				});
		// A name the Money movements table reads as a transfer or loan is not spending.
		if (resolved?.resolved === true && resolved.source === "movement") continue;
		// An alias made for another person's private envelope would give away what that envelope is for: its name is withheld too.
		const aliasEnvelope = resolved?.resolved === true ? resolved.alias?.envelopeId : undefined;
		const aliasHidden = aliasEnvelope !== undefined && envelopeLabels.get(aliasEnvelope)?.hidden === true;
		if (resolved === undefined || aliasHidden) {
			stores.set(PRIVATE_STORE_KEY, { name: PRIVATE_STORE_NAME, hidden: true });
		} else {
			const name = (resolved.resolved ? resolved.canonical : resolved.name).trim();
			const key = canonicalKey(name);
			storeKey = key === "" ? UNNAMED_STORE_KEY : key;
			if (!stores.has(storeKey)) {
				stores.set(storeKey, { name: key === "" ? UNNAMED_STORE_NAME : name, hidden: false });
			}
		}

		for (const [envelopeId, cents] of shares) {
			if (!envelopes.has(envelopeId)) {
				envelopes.set(envelopeId, envelopeLabels.get(envelopeId) ?? NO_ENVELOPE_LABEL);
			}
			lines.push({ entryId: entry.id, day, month: monthOf(day), envelopeId, storeKey, cents });
		}
	}
	return { lines, envelopes, stores };
}
