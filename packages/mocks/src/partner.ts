/**
 * Partner's page for the Addams household: the snapshot the page reads (Morticia, the member, is the one using
 * it; Gomez is the admin) at the demo's Thursday Dec 3, and the changes that put it in each state a page has to
 * show. Every name, number and amount here is made up.
 */

import {
	noteTags,
	parseIsoDate,
	smsLinkFor,
	type AddedFact,
	type ForecastEntry,
	type FreshnessFacts,
	type FreshnessInput,
	memberFreshness,
	type PartnerSnapshot,
} from "@home-budget/core";
import { people, settings, tagVocabulary } from "./addams.ts";
import { forecastInput } from "./forecast.ts";

const d = parseIsoDate;
const HOUR = 3_600_000;

/** The demo's clock: 10:00 in the Addams' time zone on Thu Dec 3 (the zone is UTC−5 in December). */
export const demoNow = new Date("2026-12-03T15:00:00Z");

/** Gomez's number for "Text Gomez", built from parts: made up, not a real line. */
export const demoAdminPhone = settings.adminPhone;

/** Venmo payments: some need a note, some have one, and one is too old to list. */
export const paymentEntries: readonly ForecastEntry[] = [
	{
		id: "pay-1",
		date: d("2026-11-28"),
		amountCents: -2_000,
		status: "posted",
		note: "Venmo",
		parts: [],
	},
	{
		id: "pay-2",
		date: d("2026-12-01"),
		amountCents: 6_500,
		status: "posted",
		note: "Venmo payment #household",
		parts: [],
	},
	{
		id: "pay-3",
		date: d("2026-11-20"),
		amountCents: -1_500,
		status: "posted",
		note: "Venmo - Wednesday - swim lessons",
		parts: [],
	},
	{
		id: "pay-4",
		date: d("2026-10-02"),
		amountCents: -900,
		status: "posted",
		note: "Venmo",
		parts: [],
	},
];

/** Fresh numbers: the last live reconcile worked five hours ago, and the bank updated checking yesterday. */
export const freshFacts: FreshnessFacts = {
	mode: "live",
	lastLiveOkAt: demoNow.getTime() - 5 * HOUR,
	needsReauth: false,
	bankDate: d("2026-12-02"),
};

/**
 * What the other person gets of a private envelope: an opaque id and the name "Private", with its tag gone from
 * the tag vocabulary and from the notes of entries drawn on it. Amounts stay (the plan shows them). The API does
 * the same before a snapshot leaves the Worker.
 */
export function redactPrivate(snapshot: PartnerSnapshot): PartnerSnapshot {
	const foreign = snapshot.ledger.envelopes.filter((e) => e.private && e.createdBy !== snapshot.viewerId);
	if (foreign.length === 0) return snapshot;
	const alias = new Map(foreign.map((e, i) => [e.id, `private-${String(i + 1)}`]));
	const idOf = (id: string): string => alias.get(id) ?? id;
	const tags = new Set(foreign.map((e) => e.tag.toLowerCase()));
	const withoutTags = (note: string): string =>
		noteTags(note)
			.filter((t) => tags.has(t.name.toLowerCase()))
			.reduce((text, t) => text.replace(t.text, ""), note)
			.replace(/\s+/g, " ")
			.trim();
	const { ledger } = snapshot;
	return {
		...snapshot,
		tagVocabulary: {
			...snapshot.tagVocabulary,
			envelopes: snapshot.tagVocabulary.envelopes.filter((t) => !alias.has(t.envelopeId)),
		},
		ledger: {
			...ledger,
			envelopes: ledger.envelopes.map((e) =>
				alias.has(e.id) ? { ...e, id: idOf(e.id), name: "Private", tag: idOf(e.id) } : e,
			),
			entries: ledger.entries.map((e) => ({
				...e,
				note: withoutTags(e.note),
				parts: e.parts.map((p) => ({ ...p, envelopeId: idOf(p.envelopeId) })),
			})),
			moves: ledger.moves.map((m) => ({ ...m, from: idOf(m.from), to: idOf(m.to) })),
		},
	};
}

/** The ready-made start of the text-message link: the snapshot never carries the bare number. */
const adminLink = (() => {
	const link = smsLinkFor(demoAdminPhone);
	return link === undefined ? {} : { adminSmsLink: link };
})();

/** What each viewer's snapshot carries about the bank pulls: the Admin all of it, a Member the small shape. */
function freshnessFor(viewerId: string): FreshnessInput {
	return viewerId === "gomez"
		? freshFacts
		: memberFreshness(freshFacts, demoNow, d("2026-12-03"), settings.timeZone);
}

/** The snapshot Morticia (or Gomez, as `viewerId`) reads at `demoNow`. */
export function partnerSnapshot(viewerId: "morticia" | "gomez" = "morticia"): PartnerSnapshot {
	const at = (hoursAgo: number): string => new Date(demoNow.getTime() - hoursAgo * HOUR).toISOString();
	const fact = (
		entryId: string,
		addedBy: "gomez" | "morticia",
		hoursAgo: number,
		extra: Partial<AddedFact> = {},
	): AddedFact => ({
		entryId,
		addedBy,
		addedAt: at(hoursAgo),
		updatedAt: at(hoursAgo),
		confirmed: false,
		...extra,
	});
	return redactPrivate({
		viewerId,
		people: people.flatMap((p) =>
			p.role === "kid" ? [] : [{ id: p.id, name: p.name, role: p.role, avatar: p.avatar ?? null }],
		),
		timeZone: settings.timeZone,
		cushionCents: settings.cushionCents,
		salesTaxPlace: settings.salesTaxPlace,
		...adminLink,
		freshness: freshnessFor(viewerId),
		tagVocabulary,
		// "Recently added" has rows in the plain demo: four of the entries above were added through the app (no new
		// money). The Graveside Grocer line came from the bank, so nobody "added" it and it never shows there.
		added: [
			fact("entry-3", "morticia", 20),
			fact("entry-4", "gomez", 26),
			fact("entry-2", "morticia", 48, { confirmed: true, updatedAt: at(24) }),
			fact("pay-2", "gomez", 72, { changedSince: true, updatedAt: at(70) }),
		],
		ledger: {
			openingCents: forecastInput.openingCents,
			entries: [...forecastInput.entries, ...paymentEntries],
			recurring: forecastInput.recurring,
			envelopes: forecastInput.envelopes,
			moves: forecastInput.moves,
		},
	});
}

// ---------------------------------------------------------------------------------------------------------------
// Scenarios: the same household in each state a page has to show.

/** No live reconcile for 40 hours: the numbers may be out of date. */
export function staleSnapshot(snapshot: PartnerSnapshot): PartnerSnapshot {
	return {
		...snapshot,
		freshness: { ...snapshot.freshness, lastLiveOkAt: demoNow.getTime() - 40 * HOUR },
	};
}

/** Nothing to catch up on: no Venmo payments, no custom envelopes, no paychecks set up yet and nothing added lately. */
export function emptySnapshot(snapshot: PartnerSnapshot): PartnerSnapshot {
	const { entries, recurring, envelopes } = snapshot.ledger;
	return {
		...snapshot,
		added: [],
		ledger: {
			...snapshot.ledger,
			entries: entries.filter((e) => !paymentEntries.some((p) => p.id === e.id)),
			recurring: recurring.filter((r) => r.paycheck === undefined),
			envelopes: envelopes.filter((e) => e.cadence.kind === "weekly"),
		},
	};
}

/** Groceries are over for the week: $20 past its amount, with Shopping and Eating out still holding money. */
export function overSnapshot(snapshot: PartnerSnapshot): PartnerSnapshot {
	const weekStart = d("2026-12-01");
	return {
		...snapshot,
		ledger: {
			...snapshot.ledger,
			moves: snapshot.ledger.moves.filter((m) => m.periodStart !== weekStart),
			entries: [
				...snapshot.ledger.entries,
				{
					id: "over-1",
					date: d("2026-12-02"),
					amountCents: -12_000,
					status: "posted",
					note: "Graveside Grocer",
					parts: [{ envelopeId: "groceries", cents: 12_000 }],
				},
			],
		},
	};
}

/**
 * Shopping is closed for this week (MR-184): "we are not shopping this week". Nothing is held back for it and its card says so; its
 * $12.00 already spent still shows. Groceries and Eating out are as usual.
 */
export function closedWeekSnapshot(
	snapshot: PartnerSnapshot,
	closedIds: readonly string[] = ["shopping"],
): PartnerSnapshot {
	const weekStart = d("2026-12-01");
	return {
		...snapshot,
		ledger: {
			...snapshot.ledger,
			envelopes: snapshot.ledger.envelopes.map((e) =>
				closedIds.includes(e.id) ? { ...e, closedWeeks: [weekStart] } : e,
			),
		},
	};
}

/** The checking balance is down to about $450 in the mortgage lock window: almost anything is a No. */
export function lockSnapshot(snapshot: PartnerSnapshot): PartnerSnapshot {
	return {
		...snapshot,
		ledger: { ...snapshot.ledger, openingCents: snapshot.ledger.openingCents - 500_000 },
	};
}

/**
 * "Recently added" has a few rows to show: five entries the two of them added through the app in the last days. Morticia's
 * socks are untouched (she can undo them, and so can Gomez); Gomez's tea is his (Morticia can't undo it); the lunch has
 * been posted and locked by reconcile; the bus pass changed after it was added; Gomez's train-set entry sits in his private
 * envelope, which Morticia sees only as "Private".
 */
export function recentSnapshot(snapshot: PartnerSnapshot): PartnerSnapshot {
	const train = snapshot.ledger.envelopes.find((e) => e.id === "trains" || e.name === "Private");
	const at = (hoursAgo: number): string => new Date(demoNow.getTime() - hoursAgo * HOUR).toISOString();
	const entry = (
		id: string,
		date: string,
		amountCents: number,
		note: string,
		envelopeId: string,
		status: ForecastEntry["status"] = "charged",
	): ForecastEntry => ({
		id,
		date: d(date),
		amountCents,
		status,
		note,
		parts: [{ envelopeId, cents: -amountCents }],
	});
	const fact = (
		entryId: string,
		addedBy: string,
		hoursAgo: number,
		extra: Partial<AddedFact> = {},
	): AddedFact => ({
		entryId,
		addedBy,
		addedAt: at(hoursAgo),
		updatedAt: at(hoursAgo),
		confirmed: false,
		...extra,
	});
	return {
		...snapshot,
		added: [
			fact("recent-socks", "morticia", 1),
			fact("recent-tea", "gomez", 20),
			fact("recent-lunch", "morticia", 48, { confirmed: true, updatedAt: at(24) }),
			fact("recent-bus", "morticia", 96, { changedSince: true, updatedAt: at(90) }),
			...(train === undefined ? [] : [fact("recent-train", "gomez", 120)]),
		],
		ledger: {
			...snapshot.ledger,
			entries: [
				...snapshot.ledger.entries,
				entry("recent-socks", "2026-12-03", -1_500, "socks", "shopping"),
				entry("recent-tea", "2026-12-02", -700, "tea", "groceries"),
				entry("recent-lunch", "2026-12-01", -1_250, "lunch", "eatingout", "posted"),
				entry("recent-bus", "2026-11-30", -3_000, "bus pass", "shopping"),
				...(train === undefined ? [] : [entry("recent-train", "2026-11-29", -2_500, "track", train.id)]),
			],
		},
	};
}
