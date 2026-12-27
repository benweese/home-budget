/**
 * Which envelope a person meant by what they typed after `/spend`: its name (any case) or its tag (with or without the `#`,
 * `_` and `-` ignored like a note's tags are). Pure. It only ever looks at the envelopes it is handed, and the caller hands it
 * the ones the Member may use, so another person's private envelope can't be matched by name, tag or id.
 */

import { normalizeEnvelopeTag } from "@home-budget/core";

/** An envelope `/spend` may match by name or tag. */
export interface Choice {
	readonly id: string;
	readonly name: string;
	readonly tag: string;
}

/** What the typed text matched: one envelope, none, or more than one. */
export type Pick =
	| { readonly kind: "found"; readonly choice: Choice }
	| { readonly kind: "none" }
	| { readonly kind: "several" };

/** Lower case, trimmed, with a curly apostrophe (as a phone keyboard types it) made straight, so "Fester’s" and "Fester's" are one name. */
const lower = (text: string): string =>
	text
		.trim()
		.toLowerCase()
		.replace(/[\u2018\u2019]/g, "'");

const outcome = (matches: readonly Choice[]): Pick | undefined => {
	const [first, second] = matches;
	if (first === undefined) return undefined;
	return second === undefined ? { kind: "found", choice: first } : { kind: "several" };
};

/** The one envelope `typed` names. A name match comes before a tag match (a leading `#` is dropped for the tag only); two envelopes that fit equally well are "several". */
export function pickEnvelope(typed: string, choices: readonly Choice[]): Pick {
	const wanted = lower(typed);
	const tagWanted = normalizeEnvelopeTag(wanted.startsWith("#") ? wanted.slice(1) : wanted);
	const byName = outcome(choices.filter((c) => lower(c.name) === wanted));
	if (byName !== undefined) return byName;
	if (tagWanted === "") return { kind: "none" };
	return outcome(choices.filter((c) => normalizeEnvelopeTag(c.tag) === tagWanted)) ?? { kind: "none" };
}
