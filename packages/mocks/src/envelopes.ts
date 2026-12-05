/**
 * What the Envelopes page reads for the Addams household (MR-130 to MR-133): every envelope with its numbers, the way the
 * Worker reads them from the envelope rules, and the snapshot each person may see (Gomez, the admin, and Morticia, the member,
 * both use the page). The weekly envelopes, Halloween 2026 (closed), Gomez's private train set and Uncle Fester's gift fund come
 * from `addams.ts`; "Family reunion" is the one extra, made by Gomez and shared. Every name and amount here is made up. Each
 * call builds a fresh copy.
 */

import {
	envelopeSummary,
	type EnvelopeEntry,
	envelopesSnapshotOf,
	normalizeEnvelopeTag,
	type EnvelopeFacts,
	type EnvelopesSnapshot,
	type IsoDate,
	type TakenTag,
	parseIsoDate,
} from "@home-budget/core";
import { demoToday, entries, envelopes, moves, people, settings } from "./addams.ts";

/** The states the page shows: the usual household, and one with no custom or fund envelope yet. */
export type EnvelopesScenario = "list" | "empty";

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

/**
 * What Uncle Fester's gift fund has seen in the demo, for the Envelopes page only (the household's other numbers don't move): a
 * $250.00 deposit typed in on Dec 2 and a $64.00 gift bought on Dec 3. The Addams ledger itself keeps the fund empty.
 */
const festerEntries: readonly EnvelopeEntry[] = [
	{ date: parseIsoDate("2026-12-02"), amountCents: 25_000, parts: [{ envelopeId: "fester", cents: 25_000 }] },
	{ date: parseIsoDate("2026-12-03"), amountCents: -6_400, parts: [{ envelopeId: "fester", cents: 6_400 }] },
];

/** The household's envelopes as facts, numbers from the envelope rules on the demo's entries and moves. */
export function envelopeFacts(scenario: EnvelopesScenario = "list"): EnvelopeFacts[] {
	const facts = envelopes.flatMap((envelope): EnvelopeFacts[] => {
		if (scenario === "empty" && !envelope.builtIn) return [];
		const at: IsoDate = envelope.cadence.kind === "custom" ? envelope.cadence.start : demoToday;
		const summary = envelopeSummary(
			envelope,
			at,
			demoToday,
			envelope.id === "fester" ? [...entries, ...festerEntries] : entries,
			moves,
			envelopes,
		);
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
				amountCents: summary.budget ?? null,
				spentCents: summary.spent,
				leftCents: summary.left ?? null,
				...(envelope.closedOn === undefined ? {} : { closedOn: envelope.closedOn }),
				private: envelope.private,
				createdBy: envelope.createdBy,
				builtIn: envelope.builtIn,
				version: 0,
				...(summary.fund === undefined || cadence.kind !== "custom"
					? {}
					: {
							fund: {
								putInCents: summary.fund.putIn,
								spentCents: summary.fund.spent,
								returnedCents: summary.fund.returned,
								expectedCents: cadence.cents,
							},
						}),
			},
		];
	});
	return scenario === "empty" ? facts : [...facts, reunionFacts()];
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
