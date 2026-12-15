/**
 * The Addams household's spending history for the Insights page: about four months of everyday spending ending on the day
 * given, built from day counts back from it (so the demo can follow today and every month keeps its shape). Every merchant,
 * name and amount is made up. It holds, on purpose: weekly groceries at one store with a second store joining this month,
 * eating out and shopping, a split by tag, a purchase with no envelope, Gomez's own private train set, one of Morticia's
 * private envelopes (shown to Gomez as "Private"), a purchase Morticia ticked Private, and what is not spending (the
 * paychecks and dividends, transfers to the trust, a mortgage set-aside, a fund's money coming back).
 */

import {
	addDays,
	addMonths,
	compareDates,
	daysBetween,
	envelopeNameFor,
	monthOf,
	PRIVATE_DESCRIPTION,
	monthStart,
	pickerTagOf,
	type Envelope,
	type ForecastEntry,
	type InsightsInput,
	type IsoDate,
	type LedgerEntryFacts,
} from "@home-budget/core";
import { aliases, bankLineWords, envelopes, movementRows, settings } from "./addams.ts";
import { definedTagRecords, tagWords } from "./tags.ts";

/** How many whole months before this one the history starts (this month and the three before it). */
export const INSIGHTS_HISTORY_MONTHS_BACK = 3;

export type InsightsScenario = "history" | "one-month" | "partial" | "empty";

/** One of Morticia's private envelopes: Gomez sees it only as "Private". */
const surpriseEnvelope: Envelope = {
	id: "surprise",
	name: "Surprise gifts",
	tag: "surprise",
	kind: "budget",
	cadence: { kind: "weekly", amounts: [] },
	private: true,
	createdBy: "morticia",
	builtIn: false,
};

/** Every envelope the history spends from: the household's own (Gomez's train set is private too) and Morticia's. */
export const insightsEnvelopes: readonly Envelope[] = [...envelopes, surpriseEnvelope];

/** What the Worker does for a viewer: another person's private envelope gets an opaque id and the name "Private". */
function maskedFor(viewerId: string): {
	readonly envelopes: readonly Envelope[];
	readonly id: (envelopeId: string) => string;
} {
	const hidden = insightsEnvelopes.filter((e) => envelopeNameFor(e, viewerId) === undefined);
	const opaque = new Map(hidden.map((e, i) => [e.id, `private-${String(i + 1)}`]));
	const id = (envelopeId: string): string => opaque.get(envelopeId) ?? envelopeId;
	return {
		id,
		envelopes: insightsEnvelopes.map((e) =>
			opaque.has(e.id) ? { ...e, id: id(e.id), name: "Private", tag: id(e.id) } : e,
		),
	};
}

/** A deterministic wobble in whole dollars (0 to span - 1) so no two weeks cost the same. */
const wobble = (k: number, step: number, span: number): number => ((k * step) % span) * 100;

interface Built {
	readonly entries: ForecastEntry[];
	readonly facts: LedgerEntryFacts[];
}

/** The history, ending on `today`: entries with ids `insights-001` on, and the facts that mark Private and money movements. */
function history(today: IsoDate, first: IsoDate): Built {
	const reach = daysBetween(first, today);
	const entries: ForecastEntry[] = [];
	const facts: LedgerEntryFacts[] = [];
	let n = 0;
	const add = (
		back: number,
		cents: number,
		note: string,
		envelopeIds: readonly (readonly [string, number])[],
		extra: Partial<ForecastEntry> = {},
		fact?: Partial<LedgerEntryFacts>,
	): void => {
		if (back < 0 || back > reach) return;
		n += 1;
		const id = `insights-${String(n).padStart(3, "0")}`;
		entries.push({
			id,
			date: addDays(today, -back),
			amountCents: cents,
			status: "posted",
			note,
			parts: envelopeIds.map(([envelopeId, share]) => ({ envelopeId, cents: share })),
			...extra,
		});
		if (fact !== undefined) facts.push({ entryId: id, source: "bank", confirmed: true, ...fact });
	};

	for (let back = reach; back >= 0; back--) {
		if (back % 4 === 1) {
			const cents = 7_800 + wobble(back, 37, 17);
			add(back, -cents, "Graveside Grocer", [["groceries", cents]]);
		}
		if (back % 6 === 2) {
			const cents = 2_400 + wobble(back, 13, 9);
			add(back, -cents, "The Raven's Roost #subscription", [["eatingout", cents]]);
		}
		if (back % 9 === 4) {
			const cents = 3_100 + wobble(back, 7, 12) * 2;
			add(back, -cents, "Hemlock & Co.", [["shopping", cents]]);
		}
		if (back % 11 === 5 && back < 40) {
			const cents = 2_900 + wobble(back, 11, 8);
			add(back, -cents, "Cellar Market", [["groceries", cents]]);
		}
		if (back % 23 === 7) add(back, -12_900, "Model Rail Emporium #trains", [["trains", 12_900]]);
		if (back % 31 === 3) {
			add(back, -4_200, "Hemlock & Co. #groceries:30 #shopping", [
				["groceries", 3_000],
				["shopping", 1_200],
			]);
		}
		if (back % 29 === 11) add(back, -3_500, "Thing's manicure #gift", []);
		if (back % 17 === 6) add(back, -5_400, "Secret admirer florist #gift", [["surprise", 5_400]]);
		if (back % 37 === 13) {
			add(back, -6_100, "Hush Hush Gifts", [["shopping", 6_100]], {}, { privateBy: "morticia" });
		}
		// Not spending: income, a transfer to the trust, a mortgage set-aside, money back from a fund.
		if (back % 14 === 0) add(back, 310_000, "Gomez's dividends", []);
		if (back % 14 === 7) add(back, -20_000, "Transfer to trust", []);
		if (back % 30 === 9) add(back, -72_500, "Mortgage set-aside", [], { mortgage: "set-aside" });
		if (back % 45 === 20)
			add(back, -2_000, "Check back to Fester #fester", [["fester", 2_000]], { fundReturn: true });
	}
	return { entries, facts };
}

/**
 * What Insights reads for the Addams household on `today`, for Gomez (the admin) or Morticia (the member), each with the
 * other's private things masked the way the Worker masks them. `scenario` shapes the history:
 * `history` is the ordinary four months, `one-month` has only this month, `partial` has a first month that began part-way
 * through, and `empty` has nothing spent.
 */
export function insightsInput(
	today: IsoDate,
	scenario: InsightsScenario = "history",
	viewerId: "gomez" | "morticia" = "gomez",
	/** The first day of the history, for a caller that needs longer than the usual four months (the year in review). */
	firstDay?: IsoDate,
): InsightsInput {
	const thisMonth = monthOf(today);
	const first = firstDay ?? monthStart(addMonths(thisMonth, -INSIGHTS_HISTORY_MONTHS_BACK));
	const built = history(today, first);
	const from: IsoDate =
		scenario === "one-month"
			? monthStart(thisMonth)
			: scenario === "partial"
				? addDays(monthStart(addMonths(thisMonth, -1)), 17)
				: first;
	const kept = built.entries.filter((entry) => compareDates(entry.date, from) >= 0);
	const keptIds = new Set(kept.map((entry) => entry.id));
	const mask = maskedFor(viewerId);
	const ticked = new Map(built.facts.map((fact) => [fact.entryId, fact.privateBy]));
	return {
		viewerId,
		timeZone: settings.timeZone,
		envelopes: mask.envelopes,
		entries:
			scenario === "empty"
				? []
				: kept.map((entry) => ({
						...entry,
						// A purchase someone else ticked Private reads "Private transaction", as the Worker words it.
						note:
							ticked.get(entry.id) === undefined || ticked.get(entry.id) === viewerId
								? entry.note
								: PRIVATE_DESCRIPTION,
						parts: entry.parts.map((p) => ({ ...p, envelopeId: mask.id(p.envelopeId) })),
					})),
		entryFacts: scenario === "empty" ? [] : built.facts.filter((fact) => keptIds.has(fact.entryId)),
		aliases: [...aliases, { match: "Cellar Market", merchant: "Cellar Market", envelopeId: "groceries" }].map(
			(alias) =>
				alias.envelopeId === undefined ? alias : { ...alias, envelopeId: mask.id(alias.envelopeId) },
		),
		movements: movementRows,
		words: bankLineWords,
		historyStart: from,
		// The tag totals card: the tag list, and the lines this person may not read (counted as Private, never sorted by tag).
		tags: {
			defined: definedTagRecords().map(pickerTagOf),
			words: tagWords(),
			hiddenEntryIds: built.entries
				.filter(
					(entry) =>
						(ticked.get(entry.id) !== undefined && ticked.get(entry.id) !== viewerId) ||
						entry.parts.some((p) => mask.id(p.envelopeId) !== p.envelopeId),
				)
				.filter((entry) => keptIds.has(entry.id))
				.map((entry) => entry.id),
		},
	};
}
