/**
 * Tags typed in a note: `#groceries` puts the whole entry in an envelope, `#groceries:62 #shopping` splits it
 * (one part may leave its amount off and take the rest), `#none` takes it out of the envelopes, and an owner tag
 * sets the owner. In the app envelope and owner are fields; tags are read when the history is imported and
 * checked when a note is saved. Which tags exist comes from the envelopes and settings, never from code.
 */

import { resolveSplit, type EnvelopePart } from "./envelopes.ts";
import type { OwnerId } from "./owners.ts";

/** The tag that takes an entry (or a part of one) out of the envelopes. */
export const NO_ENVELOPE_TAG = "none";

/** The tags a household uses: each envelope tag (and any other spelling of it) and each owner tag. */
export interface TagVocabulary {
	readonly envelopes: readonly { readonly tag: string; readonly envelopeId: string }[];
	readonly owners: readonly { readonly tag: string; readonly ownerId: OwnerId }[];
}

/** A tag that looks like a known one but isn't, with the tag it probably meant. */
export interface LookAlikeTag {
	readonly text: string;
	readonly suggestion: string;
}

export interface NoteTags {
	/** The owner tag's owner, when exactly one owner tag is used correctly. */
	readonly owner?: OwnerId;
	/** The envelope parts the tags give (no parts for `#none`), when the envelope tags work out. */
	readonly envelopeParts?: EnvelopePart[];
	/** Envelope tags that don't work out (they block a save; the import lists them for review). */
	readonly splitProblems: string[];
	/** An owner tag with an amount, or two owners. */
	readonly ownerProblems: string[];
	/** Tags that look like known ones (a save warns and offers the fix; the text stays a plain note). */
	readonly lookAlikes: LookAlikeTag[];
}

/** A `#tag`, optionally `:amount`, not inside a word. Tags start with a letter and may hold `_` and `-`. */
// eslint-disable-next-line security/detect-unsafe-regex -- no nested repetition; runs on one short note
const TAG = /(^|[^\w#])#([a-z][a-z_-]*)(:[^\s#]*)?(?!\w)/gi;

/** A tag name for comparing: lower case, without `_` or `-` (so `#eating-out` = `#eatingout`). */
const normalize = (name: string): string => name.toLowerCase().replace(/[_-]/g, "");

/** Every `#tag` in a note, in order: its name (as typed), the amount part after `:` (or ""), and its text. */
export function noteTags(note: string): { name: string; part: string; text: string }[] {
	const out: { name: string; part: string; text: string }[] = [];
	for (const match of note.matchAll(TAG)) {
		const name = match[2] ?? "";
		const part = match[3] ?? "";
		out.push({ name, part, text: `#${name}${part}` });
	}
	return out;
}

/** The note without its `#tags`, spaces tidied: what's compared with a bank line. */
export function stripNoteTags(note: string): string {
	return note.replace(TAG, "$1").replace(/\s+/g, " ").trim();
}

/**
 * Edit distance between two words, counting a swapped pair of letters as one change. Returns `max + 1` at once
 * when the lengths alone differ by more than `max`; otherwise the full distance.
 */
export function editDistance(a: string, b: string, max: number): number {
	if (Math.abs(a.length - b.length) > max) return max + 1;
	let prevPrev: number[] = [];
	let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		const row = [i];
		for (let j = 1; j <= b.length; j++) {
			const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
			let best = Math.min((prev.at(j) ?? 0) + 1, (row.at(j - 1) ?? 0) + 1, (prev.at(j - 1) ?? 0) + cost);
			if (i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) && a.charAt(i - 2) === b.charAt(j - 1)) {
				best = Math.min(best, (prevPrev.at(j - 2) ?? 0) + 1);
			}
			row.push(best);
		}
		prevPrev = prev;
		prev = row;
	}
	return prev[b.length] ?? max + 1;
}

/** How different a typed tag may be from a known one to count as a look-alike: 1 under 8 letters, else 2. */
const lookAlikeLimit = (known: string): number => (known.length < 8 ? 1 : 2);

/** An amount typed after `:` (`62`, `12.50`, `$12.5`) in whole cents, or undefined when it isn't one. */
function partCents(part: string): number | undefined {
	// eslint-disable-next-line security/detect-unsafe-regex -- anchored and bounded; runs on one short tag
	const match = /^:\$?(\d{1,9})(?:\.(\d{1,2}))?$/.exec(part);
	if (!match) return undefined;
	const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
	return cents > 0 ? cents : undefined;
}

/**
 * Reads the tags in a note for an entry of `amountCents`. Envelope tags win over the alias's default envelope;
 * when they don't work out, `envelopeParts` is left out and the problems say why.
 */
export function readNoteTags(note: string, amountCents: number, vocabulary: TagVocabulary): NoteTags {
	// Envelope tags match ignoring case, _ and -; owner tags only ignore case.
	const envelopeByTag = new Map<string, { id: string; tag: string }>();
	for (const e of vocabulary.envelopes) {
		const key = normalize(e.tag);
		if (!envelopeByTag.has(key)) envelopeByTag.set(key, { id: e.envelopeId, tag: e.tag });
	}
	const ownerByTag = new Map<string, { id: OwnerId; tag: string }>();
	for (const o of vocabulary.owners) {
		const key = o.tag.toLowerCase();
		if (!ownerByTag.has(key)) ownerByTag.set(key, { id: o.ownerId, tag: o.tag });
	}
	const known: { key: string; tag: string }[] = [
		...[...envelopeByTag].map(([key, e]) => ({ key, tag: e.tag })),
		{ key: NO_ENVELOPE_TAG, tag: NO_ENVELOPE_TAG },
		...[...ownerByTag].map(([key, o]) => ({ key, tag: o.tag })),
	];

	const owners: OwnerId[] = [];
	const ownerProblems: string[] = [];
	const lookAlikes: LookAlikeTag[] = [];
	const splitProblems: string[] = [];
	// Split parts are labelled with the tag as typed, so problems name it; `undefined` id = #none.
	const split: { label: string; cents?: number }[] = [];
	const idByLabel = new Map<string, string | undefined>();

	for (const tag of noteTags(note)) {
		const owner = ownerByTag.get(tag.name.toLowerCase());
		if (owner !== undefined) {
			if (tag.part) ownerProblems.push(`${tag.text}: an owner tag can't take an amount`);
			else if (!owners.includes(owner.id)) owners.push(owner.id);
			continue;
		}
		const name = normalize(tag.name);
		const isNone = name === NO_ENVELOPE_TAG;
		const envelope = isNone ? undefined : envelopeByTag.get(name);
		if (isNone || envelope !== undefined) {
			const label = `#${tag.name}`;
			idByLabel.set(label, envelope?.id);
			if (!tag.part) {
				split.push({ label });
				continue;
			}
			const cents = partCents(tag.part);
			if (cents === undefined)
				splitProblems.push(`${tag.text}: the amount after ":" must be like 62 or 12.50`);
			else split.push({ label, cents });
			continue;
		}
		const near = known.find((k) => editDistance(name, k.key, 2) <= lookAlikeLimit(k.key));
		if (near !== undefined) lookAlikes.push({ text: `#${tag.name}`, suggestion: `#${near.tag}` });
	}
	if (owners.length > 1) ownerProblems.push("two owners in one note: keep one");

	let envelopeParts: EnvelopePart[] | undefined;
	if (split.length > 0 && splitProblems.length === 0) {
		const resolved = resolveSplit(
			amountCents,
			split.map((p) =>
				p.cents === undefined ? { envelopeId: p.label } : { envelopeId: p.label, cents: p.cents },
			),
		);
		if ("problems" in resolved) {
			splitProblems.push(...resolved.problems);
		} else {
			const totals = new Map<string, number>();
			for (const part of resolved.parts) {
				const id = idByLabel.get(part.envelopeId);
				if (id !== undefined) totals.set(id, (totals.get(id) ?? 0) + part.cents);
			}
			envelopeParts = [...totals].map(([envelopeId, cents]) => ({ envelopeId, cents }));
		}
	}

	const owner = owners.length === 1 && ownerProblems.length === 0 ? owners[0] : undefined;
	return {
		...(owner === undefined ? {} : { owner }),
		...(envelopeParts === undefined ? {} : { envelopeParts }),
		splitProblems,
		ownerProblems,
		lookAlikes,
	};
}
