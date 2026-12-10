/**
 * The tag a plan's envelope gets (MR-205): the short word typed after # in a note. A shared plan's tag is its name's letters, as
 * for any envelope; a PRIVATE plan's tag is made of its id alone, so it never says what the plan is. A taken tag gets a letter
 * added until it is free.
 */

import { ENVELOPE_MAX_TAG, normalizeEnvelopeTag, suggestEnvelopeTag } from "../envelopes-page.ts";

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

/** Six letters made from the last characters of an id: the same id always gives the same letters. */
export function lettersOfId(id: string): string {
	const tail = id
		.replace(/[^a-z0-9]/gi, "")
		.split("")
		.slice(-6);
	return tail.map((c) => LETTERS.charAt(c.charCodeAt(0) % 26)).join("");
}

/** 0 is nothing, then a, b ... z, aa, ab ... (letters only: a tag takes no digits). */
function suffixOf(n: number): string {
	let suffix = "";
	let rest = n;
	while (rest > 0) {
		rest -= 1;
		suffix = `${LETTERS.charAt(rest % 26)}${suffix}`;
		rest = Math.floor(rest / 26);
	}
	return suffix;
}

/** A tag no envelope has: `name`'s letters (or "plan" and letters of the id for a private plan), plus letters if taken. */
export function planTag(
	name: string,
	isPrivate: boolean,
	id: string,
	taken: readonly { readonly tag: string }[],
): string {
	const used = new Set(taken.map((t) => normalizeEnvelopeTag(t.tag)));
	const wanted = isPrivate ? `plan${lettersOfId(id)}` : suggestEnvelopeTag(name) || "plan";
	for (let extra = 0; extra <= 702; extra++) {
		const suffix = suffixOf(extra);
		const tag = `${wanted.slice(0, ENVELOPE_MAX_TAG - suffix.length)}${suffix}`;
		if (!used.has(normalizeEnvelopeTag(tag))) return tag;
	}
	throw new RangeError("No free tag for a plan");
}
