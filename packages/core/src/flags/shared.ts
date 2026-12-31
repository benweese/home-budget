/**
 * What the flag rules share: the stable id, the name a charge goes by, the charges the rules read, and the one place a
 * {@link RawFlag} is put together (so the masked copy can never keep a name the full one has).
 */

import { compareDates, daysBetween, type IsoDate } from "../dates.ts";
import { formatMoney } from "../format.ts";
import { canonicalKey } from "../merchants.ts";
import { matchWords } from "../matching.ts";
import { stripNoteTags } from "../tags.ts";
import type { Envelope } from "../envelopes.ts";
import type {
	FlagEntry,
	FlagFacts,
	FlagLimits,
	FlagRecurring,
	FlagRule,
	FlagSeverity,
	FlagSubject,
	RawFlag,
} from "./types.ts";

/**
 * A short stable hash (cyrb53) of text, 53 bits, in base 36. Not a secret: an id is only a name that never changes for the same
 * rule, subject and period. The Worker never trusts an id from outside; it checks it against the flags it works out.
 */
export function stableHash(text: string): string {
	let h1 = 0xdeadbeef;
	let h2 = 0x41c6ce57;
	for (let i = 0; i < text.length; i++) {
		const ch = text.charCodeAt(i);
		h1 = Math.imul(h1 ^ ch, 0x9e3779b1);
		h2 = Math.imul(h2 ^ ch, 0x5f356495);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 0x85ebca6b) ^ Math.imul(h2 ^ (h2 >>> 13), 0xc2b2ae35);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 0x85ebca6b) ^ Math.imul(h1 ^ (h1 >>> 13), 0xc2b2ae35);
	return (0x100000000 * (0x1fffff & h2) + (h1 >>> 0)).toString(36).padStart(11, "0");
}

/** A flag's id: the rule, then a hash of what it is about and the period it is about, so a dismissal sticks. */
export const flagId = (rule: FlagRule, ...subject: readonly string[]): string =>
	`flag-${rule}-${stableHash([rule, ...subject].join("|"))}`;

/** Names that say how the money moved, not who was paid: one "Venmo" line is many different people, so no store habit is read. */
const GENERIC_NAMES: ReadonlySet<string> = new Set([
	"venmo",
	"zelle",
	"cashapp",
	"paypal",
	"atm",
	"check",
	"cash",
	"transfer",
	"payment",
	"purchase",
]);

/** The name a charge goes by: the canonical merchant when the aliases read one, else the note without its #tags. */
export const nameOf = (entry: Pick<FlagEntry, "merchant" | "note">): string =>
	(entry.merchant ?? stripNoteTags(entry.note)).trim();

/**
 * The key two charges share when they are the same store: the canonical name's words run together, or (for a name no alias
 * read) the note's first three words without digits, as the cleanup list groups them. Undefined for a name that can't tell a
 * store (under three characters, or a payment app's own word).
 */
export function merchantKeyOf(entry: Pick<FlagEntry, "merchant" | "note">): string | undefined {
	const key =
		entry.merchant !== undefined
			? canonicalKey(entry.merchant)
			: matchWords(stripNoteTags(entry.note))
					.filter((w) => !/\d/.test(w))
					.slice(0, 3)
					.join("");
	return key.length < 3 || GENERIC_NAMES.has(key) ? undefined : key;
}

/**
 * Whether two name keys are the same place: equal, or (when both are at least five characters, so "gym" is not "gymnasium")
 * one inside the other, as "Streaming" is inside "Streaming and music". Empty never matches.
 */
export const keysMatch = (a: string, b: string): boolean =>
	a !== "" &&
	b !== "" &&
	(a === b || (Math.min(a.length, b.length) >= 5 && (a.includes(b) || b.includes(a))));

/** A charge the rules read: money out that happened (not a plan), at a store whose name is known. Cents are positive. */
export interface Charge {
	readonly entry: FlagEntry;
	readonly key: string;
	readonly name: string;
	readonly cents: number;
	readonly owners: readonly string[];
}

/** How many words of a note make a store key when no alias read the charge (see {@link merchantKeyOf}). */
const NOTE_KEY_WORDS = 3;

/**
 * How well a store key fits an item's name, for choosing between items: 0 when the store is not the item's place, else higher is
 * more specific. The same name beats a longer store name that holds the item's name ("Gargoyle Plus Annual" holds "Gargoyle Plus"
 * and "Gargoyle"), and the longer item name wins. The store must hold the item's whole name: a plain "Gargoyle" charge is never a
 * "Gargoyle Plus" charge, however alike they look. The one reverse case is a store key cut to the first words of a note: it is the
 * start of an item name of more words than that ("Electric (Fester's light bulbs)"), the weakest fit.
 */
export function matchScore(itemName: string, storeKey: string): number {
	const words = matchWords(itemName);
	const itemKey = words.join("");
	if (itemKey === "" || storeKey === "") return 0;
	if (itemKey === storeKey) return 1_000_000;
	// Held inside a longer store name only from five characters, so "gym" is not "gymnasium".
	if (itemKey.length >= 5 && storeKey.includes(itemKey)) return itemKey.length;
	const cut = words
		.filter((w) => !/\d/.test(w))
		.slice(0, NOTE_KEY_WORDS)
		.join("");
	return words.length > NOTE_KEY_WORDS && storeKey.length >= 5 && storeKey === cut ? 1 : 0;
}

/**
 * Whether a charge stands for a Recurring item: it is linked to the item (the entry's `recurring` link), or it is linked to no
 * item and is at a store with the item's name. A charge linked to another item never stands for this one.
 *
 * When `items` (every item the household keeps) is given, an unlinked charge stands only for the most specific item that fits it
 * (see {@link matchScore}): "Gargoyle Plus" is the Plus item's, never plain Gargoyle's, and plain Gargoyle gets only what no
 * longer name claims. Items with the same name share a charge. No name is special: it is the length of the match that decides.
 */
export function chargeStandsForItem(
	item: Pick<FlagRecurring, "id" | "name">,
	charge: Charge,
	items: readonly Pick<FlagRecurring, "id" | "name">[] = [],
): boolean {
	const link = charge.entry.recurring;
	if (link !== undefined) return link.itemId === item.id;
	return keyStandsForItem(item, charge.key, items);
}

/** {@link chargeStandsForItem}'s name test alone, for a store key: the item fits it and no other item fits it better. */
export function keyStandsForItem(
	item: Pick<FlagRecurring, "name">,
	key: string,
	items: readonly Pick<FlagRecurring, "name">[] = [],
): boolean {
	const mine = canonicalKey(item.name);
	const own = matchScore(item.name, key);
	if (own === 0) return false;
	return items.every((other) => {
		const theirKey = canonicalKey(other.name);
		const theirs = matchScore(other.name, key);
		// A tie between different names (two items the charge holds equally) is a guess: neither takes it.
		return theirs < own || (theirs === own && theirKey === mine);
	});
}

/** The people a private part of an entry belongs to: whoever ticked it Private, and the maker of any private envelope it draws on. */
export function privateOwnersOf(entry: FlagEntry, envelopes: readonly Envelope[]): string[] {
	const owners = new Set<string>();
	if (entry.privateBy !== undefined) owners.add(entry.privateBy);
	for (const part of entry.parts) {
		const envelope = envelopes.find((e) => e.id === part.envelopeId);
		if (envelope?.private === true) owners.add(envelope.createdBy);
	}
	return [...owners].sort();
}

/**
 * The charges the store rules read, oldest first (then by id): money out, not Planned (a plan is not a charge), not after today,
 * not a money movement, mortgage entry or fund return, with a store name. A refund or money in is never one.
 */
export function chargesOf(
	entries: readonly FlagEntry[],
	envelopes: readonly Envelope[],
	today: IsoDate,
): Charge[] {
	const out: Charge[] = [];
	for (const entry of entries) {
		if (entry.amountCents >= 0 || entry.status === "planned") continue;
		if (entry.movement === true || entry.mortgage !== undefined || entry.fundReturn === true) continue;
		if (compareDates(entry.date, today) > 0) continue;
		const key = merchantKeyOf(entry);
		if (key === undefined) continue;
		out.push({
			entry,
			key,
			name: nameOf(entry),
			cents: -entry.amountCents,
			owners: privateOwnersOf(entry, envelopes),
		});
	}
	return out.sort((a, b) => compareDates(a.entry.date, b.entry.date) || (a.entry.id < b.entry.id ? -1 : 1));
}

/** Whether a day is within the recent window the charge rules look at. */
export const isRecent = (date: IsoDate, today: IsoDate, limits: FlagLimits): boolean => {
	const age = daysBetween(date, today);
	return age >= 0 && age <= limits.recentDays;
};

/** The middle one of the amounts (the lower middle's average with the upper, rounded down, when there is an even number). */
export function median(values: readonly number[]): number {
	const sorted = values.toSorted((a, b) => a - b);
	const mid = sorted.length >> 1;
	const hi = sorted.at(mid) ?? 0;
	return sorted.length % 2 === 1 ? hi : Math.floor(((sorted.at(mid - 1) ?? 0) + hi) / 2);
}

/** "3x", "3.1x": tenths as a multiple. */
export const timesText = (tenths: number): string =>
	tenths % 10 === 0 ? `${String(tenths / 10)}x` : `${(tenths / 10).toFixed(1)}x`;

/** Money as the flag sentences say it. */
export const money = (cents: number): string => formatMoney(cents);

/** Plural by count: `plural(3, "day")` is "3 days". */
export const plural = (n: number, one: string, many = `${one}s`): string =>
	`${String(n)} ${n === 1 ? one : many}`;

const SEVERITY_RANK: Record<FlagSeverity, number> = { low: 0, medium: 1, high: 2 };

/** Highest first, then newest day, then id (so the order never depends on how the rules ran). */
export function compareFlags(a: RawFlag, b: RawFlag): number {
	return (
		SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
		compareDates(b.date, a.date) ||
		(a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
	);
}

/** The words each rule's heading and Ledger chip go by. */
export const RULE_WORDS: Readonly<Record<FlagRule, { readonly title: string; readonly chip: string }>> = {
	"big-charge": { title: "Bigger than usual", chip: "Flag: bigger than usual" },
	"double-charge": { title: "Possible double charge", chip: "Flag: possible double charge" },
	"new-subscription": { title: "Looks like a new subscription", chip: "Flag: new subscription?" },
	"missing-bill": { title: "A bill hasn't shown up", chip: "Flag: bill hasn't shown up" },
	"envelope-pace": { title: "Envelope may run out", chip: "Flag: envelope may run out" },
	"canary-hit": { title: "A canary token was caught", chip: "Flag: canary token caught" },
	"look-later": { title: "Marked to look at later", chip: "Flag: look at this later" },
	"price-up": { title: "The price went up", chip: "Flag: price went up" },
	"large-deposit": { title: "Large deposit", chip: "Flag: large deposit" },
	"big-bill": { title: "A big bill is coming", chip: "Flag: big bill coming" },
	"probably-ended": { title: "Probably ended?", chip: "Flag: probably ended?" },
	"bank-account": { title: "Fix this account", chip: "Flag: fix this account" },
	"debt-payment": { title: "A debt payment hasn't shown up", chip: "Flag: debt payment missing" },
	"closed-card-charge": { title: "Charge on a closed card", chip: "Flag: closed card charged" },
};

/** What a rule hands {@link rawFlag}: the facts, the name, the subject, and the sentence for a name or for none. */
export interface FlagDraft {
	readonly rule: FlagRule;
	readonly severity: FlagSeverity;
	readonly id: string;
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly subject: FlagSubject;
	readonly facts: FlagFacts;
	/** The store, bill or envelope it is about. */
	readonly name: string;
	readonly privateOwners: readonly string[];
	/** The reason, for a name or (undefined) with the name withheld ("this store"). */
	readonly reasonFor: (name: string | undefined) => string;
}

/** The longest name a reason carries: a note can run to a paragraph, and a reason is one sentence. */
export const MAX_NAME_LENGTH = 80;

/** A name kept to {@link MAX_NAME_LENGTH}, with "…" where it was cut. */
export const shortName = (name: string): string =>
	name.length <= MAX_NAME_LENGTH ? name : `${name.slice(0, MAX_NAME_LENGTH - 1).trimEnd()}…`;

/** Puts a flag together from a draft: the full reading and the masked one, from the same numbers. */
export function rawFlag(draft: FlagDraft): RawFlag {
	const name = shortName(draft.name);
	return {
		id: draft.id,
		rule: draft.rule,
		severity: draft.severity,
		title: RULE_WORDS[draft.rule].title,
		chip: RULE_WORDS[draft.rule].chip,
		reason: draft.reasonFor(name),
		amountCents: draft.amountCents,
		date: draft.date,
		subject: draft.subject,
		facts: draft.facts,
		name,
		privateOwners: draft.privateOwners,
		masked: {
			reason: draft.reasonFor(undefined),
			// The entries and the recurring item are not private; a private envelope's id goes with its name.
			subject: {
				entryIds: draft.subject.entryIds,
				...(draft.subject.recurringId === undefined ? {} : { recurringId: draft.subject.recurringId }),
			},
		},
	};
}
