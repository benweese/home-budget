/**
 * What the Envelopes page reads for the Addams household (MR-130 to MR-133): every envelope with its numbers, the way the
 * Worker reads them from the envelope rules, and the snapshot each person may see (Gomez, the admin, and Morticia, the member,
 * both use the page). The weekly envelopes, Halloween 2026 (closed), Gomez's private train set and Uncle Fester's gift fund come
 * from `addams.ts`; "Family reunion" is the one extra, made by Gomez and shared. Every name and amount here is made up. Each
 * call builds a fresh copy.
 */

import {
	envelopeSummary,
	type Envelope,
	type EnvelopeEntry,
	type EnvelopeMove,
	envelopesSnapshotOf,
	normalizeEnvelopeTag,
	type EnvelopeFacts,
	type EnvelopesSnapshot,
	type IsoDate,
	type TakenTag,
	parseIsoDate,
} from "@home-budget/core";
import { demoToday, entries, envelopes, moves, people, settings } from "./addams.ts";

/**
 * The states the page shows: the usual household, one with no custom or fund envelope yet, one with fund goals, and a brand new one
 * (`unset`: no custom envelope, and the weekly ones hold no amount yet: the household the setup wizard starts from).
 */
export type EnvelopesScenario = "list" | "empty" | "goals" | "unset";

/** "Family reunion": a shared budget envelope, open now, with some spent. */
export const reunionFacts = (): EnvelopeFacts => ({
	id: "reunion",
	name: "Family reunion",
	tag: "reunion",
	kind: "budget",
	cadence: "custom",
	start: parseIsoDate("2026-12-01"),
	end: parseIsoDate("2027-01-03"),
	amountCents: 60_000,
	spentCents: 14_550,
	leftCents: 45_450,
	private: false,
	createdBy: "gomez",
	builtIn: false,
	version: 0,
});

const goalFund = (
	id: string,
	name: string,
	start: string,
	end: string,
	cents: number,
	leftCents: number,
	goal: NonNullable<NonNullable<EnvelopeFacts["fund"]>["goal"]> | undefined,
): EnvelopeFacts => ({
	id,
	name,
	tag: id,
	kind: "fund",
	cadence: "custom",
	start: parseIsoDate(start),
	end: parseIsoDate(end),
	amountCents: cents,
	spentCents: cents - leftCents,
	leftCents,
	private: false,
	createdBy: "morticia",
	builtIn: false,
	version: 0,
	fund: {
		startCents: cents,
		spentCents: cents - leftCents,
		returnedCents: 0,
		paidBackCents: 0,
		...(goal === undefined ? {} : { goal }),
	},
});

/**
 * The "goals" state (MR-320): Uncle Fester's gift gets a goal it is behind on, and four more funds show the other standings on the
 * demo's day (Thu Dec 3, 2026): ahead, done, no day set, and the day passed. (A fund with no weekly amount is ahead when it
 * holds more than the pace line from nothing on its first day to the amount on the goal's day.)
 */
export const goalFundFacts = (): EnvelopeFacts[] => [
	goalFund("camp", "Summer camp fund", "2026-11-01", "2027-06-30", 48_000, 48_000, {
		cents: 50_000,
		date: parseIsoDate("2027-01-15"),
	}),
	goalFund("piano", "Piano fund", "2026-11-01", "2027-03-01", 20_000, 20_000, { cents: 20_000 }),
	goalFund("bike", "Bike fund", "2026-11-15", "2027-05-01", 12_000, 12_000, { cents: 50_000 }),
	goalFund("skates", "Skates fund", "2026-10-01", "2026-12-31", 30_000, 22_000, {
		cents: 30_000,
		date: parseIsoDate("2026-11-20"),
	}),
];

/** The envelopes and the lines drawn on them: what the numbers are worked out from. */
export interface EnvelopeSource {
	readonly envelopes: readonly Envelope[];
	readonly entries: readonly EnvelopeEntry[];
	readonly moves: readonly EnvelopeMove[];
}

/** The household's envelopes as facts, numbers from the envelope rules on the demo's entries and moves. */
export function envelopeFacts(
	scenario: EnvelopesScenario = "list",
	source: EnvelopeSource = { envelopes, entries, moves },
): EnvelopeFacts[] {
	const facts = source.envelopes.flatMap((envelope): EnvelopeFacts[] => {
		if ((scenario === "empty" || scenario === "unset") && !envelope.builtIn) return [];
		const at: IsoDate = envelope.cadence.kind === "custom" ? envelope.cadence.start : demoToday;
		const summary = envelopeSummary(envelope, at, demoToday, source.entries, source.moves, source.envelopes);
		if (summary === undefined) throw new RangeError(`No period for ${envelope.id}`);
		const cadence = envelope.cadence;
		return [
			{
				id: envelope.id,
				name: envelope.name,
				tag: envelope.tag,
				kind: envelope.kind,
				cadence: cadence.kind,
				...(cadence.kind === "custom" ? { start: cadence.start, end: cadence.end } : {}),
				amountCents: scenario === "unset" ? null : (summary.budget ?? null),
				spentCents: scenario === "unset" ? 0 : summary.spent,
				leftCents: scenario === "unset" ? null : (summary.left ?? null),
				...(envelope.closedOn === undefined ? {} : { closedOn: envelope.closedOn }),
				private: envelope.private,
				createdBy: envelope.createdBy,
				builtIn: envelope.builtIn,
				version: 0,
				...(summary.closed === true ? { closedThisWeek: true as const } : {}),
				...(summary.fund === undefined || cadence.kind !== "custom"
					? {}
					: {
							fund: {
								startCents: summary.fund.start,
								spentCents: summary.fund.spent,
								returnedCents: summary.fund.returned,
								paidBackCents: summary.fund.paidBack,
								...(summary.fund.adjusted === undefined ? {} : { adjustedCents: summary.fund.adjusted }),
								...(envelope.goal === undefined ? {} : { goal: envelope.goal }),
							},
						}),
			},
		];
	});
	if (scenario === "empty" || scenario === "unset") return facts;
	if (scenario === "goals") {
		const withGoal = facts.map((f) =>
			f.id === "fester" && f.fund !== undefined
				? { ...f, fund: { ...f.fund, goal: { cents: 60_000, date: parseIsoDate("2026-12-20") } } }
				: f,
		);
		return [...withGoal, reunionFacts(), ...goalFundFacts()];
	}
	// A source with its own reunion envelope has already worked its numbers out.
	return facts.some((f) => f.id === "reunion") ? facts : [...facts, reunionFacts()];
}

/** Words a note already gives a meaning: `none`, `private`, each person's own tag and the household's, and the tags' other spellings. */
export function envelopeReservedWords(): TakenTag[] {
	const spellings = Object.entries(settings.tagAliases).flatMap(([tag, words]) => [tag, ...words]);
	return [
		...["none", "private", "household", ...people.map((p) => p.id)],
		...spellings.filter(
			(w) => !envelopes.some((e) => normalizeEnvelopeTag(e.tag) === normalizeEnvelopeTag(w)),
		),
	].map((tag) => ({ tag, word: true }));
}

/** The opaque id of the n-th hidden envelope, as the Worker's privacy makes it. */
const opaque = (n: number): string => `private-${String(n)}`;

/**
 * What `viewerId` may read of `facts`: another person's private envelope has no name, tag, kind or dates. `taken` holds the tags the
 * viewer may be told are in use (the hidden ones are left out, as the Worker leaves them out).
 */
export function envelopesSnapshotFromFacts(
	viewerId: string,
	facts: readonly EnvelopeFacts[],
	today: IsoDate,
): EnvelopesSnapshot {
	// Nobody but the maker reads a private envelope by name (MR-132): the admin loses the member's, the member loses the admin's.
	const hidden = facts.filter((f) => f.private && f.createdBy !== viewerId).map((f) => f.id);
	const seen = facts.filter((f) => !hidden.includes(f.id));
	return envelopesSnapshotOf(
		{
			today,
			viewerId,
			people: people.map((p) => ({ id: p.id, name: p.name })),
			facts,
			taken: [
				...seen.map((f) => ({ tag: f.tag, by: f.name })),
				...envelopeReservedWords().filter((w) => !seen.some((f) => f.tag === w.tag)),
			],
		},
		{
			hides: (id) => hidden.includes(id),
			id: (id) => (hidden.includes(id) ? opaque(hidden.indexOf(id) + 1) : id),
		},
	);
}

/** What `viewerId` may read in a state of the page. */
export const envelopesSnapshot = (
	viewerId: string,
	scenario: EnvelopesScenario = "list",
): EnvelopesSnapshot => envelopesSnapshotFromFacts(viewerId, envelopeFacts(scenario), demoToday);
