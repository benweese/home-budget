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
	/**
	 * The tags of debts on the Debts page (MR-484), left out when there are none. A debt's tag in a note is a part of a split like `#none`: it
	 * takes its amount out of the envelopes and, in `debtParts`, moves that debt's balance (MR-485).
	 */
	readonly debts?: readonly { readonly tag: string; readonly debtId: string }[];
}

/**
 * Other spellings of tags, as data (a Settings row, never code): each key is a tag a household already uses (an
 * envelope's or a person's) and its value is the other ways people type it, such as `grocery` for `groceries`.
 */
export type TagAliases = Readonly<Record<string, readonly string[]>>;

/** A tag that looks like a known one but isn't, with the tag it probably meant. */
export interface LookAlikeTag {
	readonly text: string;
	readonly suggestion: string;
}

/** The part of a payment or charge a debt's tag takes, in positive cents. */
export interface DebtPart {
	readonly debtId: string;
	readonly cents: number;
}

/** What `readNoteTags` finds in a note, with what is wrong with it. */
export interface NoteTags {
	/** The owner tag's owner, when exactly one owner tag is used correctly. */
	readonly owner?: OwnerId;
	/** The envelope parts the tags give (no parts for `#none`), when the envelope tags work out. */
	readonly envelopeParts?: EnvelopePart[];
	/** What each debt's tag takes of the amount (MR-486); left out when no debt tag is used or the split doesn't work out. */
	readonly debtParts?: DebtPart[];
	/** Envelope tags that don't work out (they block a save; the import lists them for review). */
	readonly splitProblems: string[];
	/** An owner tag with an amount, or two owners. */
	readonly ownerProblems: string[];
	/** Tags that look like known ones (a save warns and offers the fix; the text stays a plain note). */
	readonly lookAlikes: LookAlikeTag[];
}

/**
 * A `#tag`, optionally `:amount`, not inside a word. Tags start with a letter and may hold `_` and `-`, and nothing else: a digit
 * ends the word (`#groceries-2` is `#groceries`, `#A123` and `#xmas2` are plain text). This is how every note has always been read,
 * so it never changes: a change here changes what a saved note means (its envelope, its owner, what the bank match strips). The
 * Worker's privacy mask reads notes with this same pattern.
 */
// eslint-disable-next-line security/detect-unsafe-regex -- no nested repetition; runs on one short note
export const NOTE_TAG_PATTERN = /(^|[^\w#])#([a-z][a-z_-]*)(:[^\s#]*)?(?!\w)/gi;
const TAG = NOTE_TAG_PATTERN;

/** A tag name for comparing: lower case, without `_` or `-` (so `#eating-out` = `#eatingout`). */
const normalize = (name: string): string => name.toLowerCase().replace(/[_-]/g, "");

/** The key two spellings of one tag share (`eating-out`, `Eating_Out` and `eatingout` are one): what the defined tag list compares too. */
export const tagKey = normalize;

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

/**
 * The note without the `#tags` whose word `drop` says yes to (with their `:amount`), and nothing else touched: the space before a
 * removed tag goes with it, so "Coffee #bill #gift" without `#bill` is "Coffee #gift". A note that loses nothing comes back as it was.
 */
export function removeNoteTags(note: string, drop: (name: string) => boolean): string {
	const out = note.replace(TAG, (whole, lead: string, name: string) =>
		drop(name) ? (/\s/.test(lead) ? "" : lead) : whole,
	);
	return out === note ? note : out.trimStart();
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
export function partCents(part: string): number | undefined {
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
	const debtByTag = new Map<string, { id: string; tag: string }>();
	for (const debt of vocabulary.debts ?? []) {
		const key = normalize(debt.tag);
		if (!debtByTag.has(key)) debtByTag.set(key, { id: debt.debtId, tag: debt.tag });
	}
	const known: { key: string; tag: string }[] = [
		...[...envelopeByTag].map(([key, e]) => ({ key, tag: e.tag })),
		...[...debtByTag].map(([key, d]) => ({ key, tag: d.tag })),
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
	const debtByLabel = new Map<string, string>();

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
		const debt = isNone || envelope !== undefined ? undefined : debtByTag.get(name);
		if (isNone || envelope !== undefined || debt !== undefined) {
			const label = `#${tag.name}`;
			idByLabel.set(label, envelope?.id);
			if (debt !== undefined) debtByLabel.set(label, debt.id);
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
	let debtParts: DebtPart[] | undefined;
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
			const owed = new Map<string, number>();
			for (const part of resolved.parts) {
				const debtId = debtByLabel.get(part.envelopeId);
				if (debtId !== undefined) owed.set(debtId, (owed.get(debtId) ?? 0) + part.cents);
			}
			if (owed.size > 0) debtParts = [...owed].map(([debtId, cents]) => ({ debtId, cents }));
		}
	}

	const owner = owners.length === 1 && ownerProblems.length === 0 ? owners[0] : undefined;
	return {
		...(owner === undefined ? {} : { owner }),
		...(envelopeParts === undefined ? {} : { envelopeParts }),
		...(debtParts === undefined ? {} : { debtParts }),
		splitProblems,
		ownerProblems,
		lookAlikes,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Other spellings of tags (data)

const SPELLING = /^[a-z][a-z_-]*$/i;
const UNREADABLE =
	'The tag spellings in Settings can\'t be read. Use a JSON list like {"tag": ["spelling"]}.';

const isStringList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((word) => typeof word === "string");

/**
 * Reads the stored list of other tag spellings (JSON text). A list that can't be read gives no spellings and one
 * problem in plain words; a spelling that couldn't be a tag is left out with a problem naming it. Never throws.
 */
export function parseTagAliases(json: string): { aliases: TagAliases; problems: string[] } {
	let parsed: unknown;
	try {
		parsed = JSON.parse(json);
	} catch {
		return { aliases: {}, problems: [UNREADABLE] };
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return { aliases: {}, problems: [UNREADABLE] };
	}
	const entries: [string, unknown][] = Object.entries(parsed);
	const kept: [string, string[]][] = [];
	const problems: string[] = [];
	for (const [tag, list] of entries) {
		if (!isStringList(list)) return { aliases: {}, problems: [UNREADABLE] };
		kept.push([
			tag,
			list.filter((word) => {
				if (SPELLING.test(word)) return true;
				problems.push(`"${word}" can't be a tag spelling: use letters, "_" or "-", starting with a letter.`);
				return false;
			}),
		]);
	}
	return { aliases: Object.fromEntries(kept), problems };
}

/** The other spellings of an envelope tag (found ignoring case, `_` and `-`, like a note's tags), in list order. */
export function tagSpellings(aliases: TagAliases, tag: string): string[] {
	const key = normalize(tag);
	return Object.entries(aliases).flatMap(([name, words]) => (normalize(name) === key ? [...words] : []));
}

/**
 * The vocabulary with each other spelling added beside its tag, so `readNoteTags` reads `#grocery` as the groceries
 * envelope. A spelling that repeats its tag (or one already listed for it) is skipped quietly; one already used for a
 * different tag, or a tag nothing uses, is skipped with a problem in plain words (the problem never names the other tag,
 * which may be a private envelope's). The input is left alone.
 */
export function withTagAliases(
	vocabulary: TagVocabulary,
	aliases: TagAliases,
): { vocabulary: TagVocabulary; problems: string[] } {
	const envelopes = [...vocabulary.envelopes];
	const owners = [...vocabulary.owners];
	const problems: string[] = [];
	for (const [tag, words] of Object.entries(aliases)) {
		const envelopeIds = new Set(
			envelopes.filter((e) => normalize(e.tag) === normalize(tag)).map((e) => e.envelopeId),
		);
		const ownerIds = new Set(
			owners.filter((o) => o.tag.toLowerCase() === tag.toLowerCase()).map((o) => o.ownerId),
		);
		if (envelopeIds.size === 0 && ownerIds.size === 0) {
			problems.push(`Nothing is tagged #${tag}, so its spellings are ignored.`);
			continue;
		}
		for (const word of words) {
			const sameEnvelope = envelopes.filter((e) => normalize(e.tag) === normalize(word));
			const sameOwner = owners.filter((o) => o.tag.toLowerCase() === word.toLowerCase());
			const mine =
				sameEnvelope.every((e) => envelopeIds.has(e.envelopeId)) &&
				sameOwner.every((o) => ownerIds.has(o.ownerId)) &&
				normalize(word) !== NO_ENVELOPE_TAG;
			if (!mine) {
				problems.push(`#${word} is already a tag or another tag's spelling, so it is ignored.`);
			} else if (sameEnvelope.length === 0 && sameOwner.length === 0) {
				// Added to every kind the tag belongs to, so a spelling reads the same as the tag.
				for (const envelopeId of envelopeIds) envelopes.push({ tag: word, envelopeId });
				for (const ownerId of ownerIds) owners.push({ tag: word, ownerId });
			}
		}
	}
	return {
		vocabulary: { envelopes, owners, ...(vocabulary.debts === undefined ? {} : { debts: vocabulary.debts }) },
		problems,
	};
}
