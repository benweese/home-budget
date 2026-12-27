/**
 * Who buys Christmas gifts (MR-530, MR-531, MR-580, MR-581): a list the admin keeps. Each buyer has a name and, if wanted, a Ledger tag
 * (`christmas-tags.ts`). Santa, Family, Fund and Secret Santa are there to start with. A removed buyer is archived, never deleted:
 * it leaves the pickers, and what was recorded under it still shows. No name or tag of a household's is written in the code. Pure:
 * the Worker stores what a check passes.
 */

import { tagNameProblem, tidyTagName, wordOwnerText, type TagWord } from "./defined-tags.ts";
import { plainText } from "./christmas-text.ts";
import { tagKey } from "./tags.ts";

/** A buyer's id: one of the four built-in words, or one made when the buyer was added. It never changes. */
export type ChristmasBuyer = string;

/** One buyer on the list the admin keeps (MR-581). */
export interface ChristmasBuyerInfo {
	readonly id: ChristmasBuyer;
	readonly name: string;
	/** Without the `#`. Only the admin is sent it. */
	readonly tag?: string;
	/** Removed from the list. */
	readonly archived: boolean;
}

/** The buyers a database starts with (migration 0062), in order. `fund` is the one whose gifts may name a fund envelope. */
export const CHRISTMAS_BUILT_IN_BUYERS = [
	{ id: "santa", name: "Santa" },
	{ id: "family", name: "Family" },
	{ id: "fund", name: "Fund" },
	{ id: "secret_santa", name: "Secret Santa" },
] as const;

/** The starting buyers as a list, none removed. */
export const builtInChristmasBuyers = (): ChristmasBuyerInfo[] =>
	CHRISTMAS_BUILT_IN_BUYERS.map((b) => ({ id: b.id, name: b.name, archived: false }));

/** The longest a buyer's name may be. */
export const CHRISTMAS_BUYER_NAME_MAX = 30;
/** The most buyers ever listed, removed ones counted (they can be restored). */
export const CHRISTMAS_BUYERS_MAX = 30;

/** Refuses a buyer change made from an out-of-date page. */
export const CHRISTMAS_BUYER_STALE_WORDS =
	"That buyer changed since you opened the page. Reload it and try again.";
/** Refuses a change to a buyer that isn't listed. */
export const CHRISTMAS_BUYER_GONE_WORDS = "That buyer isn't on the list any more.";
/** Refuses a new buyer once the list is full. */
export const CHRISTMAS_BUYERS_FULL_WORDS = `The list holds at most ${String(CHRISTMAS_BUYERS_MAX)} buyers, removed ones included. Restore one and rename it.`;

/** What a buyer is called; "A buyer" for an id the list doesn't have. */
export const buyerLabel = (buyer: ChristmasBuyer, buyers: readonly ChristmasBuyerInfo[]): string =>
	buyers.find((b) => b.id === buyer)?.name ?? "A buyer";

/** The buyers there now, by id: the ones a new gift, card or budget may take. */
export const activeBuyerIds = (buyers: readonly ChristmasBuyerInfo[]): ReadonlySet<ChristmasBuyer> =>
	new Set(buyers.filter((b) => !b.archived).map((b) => b.id));

/** Every buyer's tag, removed buyers' too: words used on purpose, so they are no typos and no debt may take them. */
export const christmasBuyerTags = (buyers: readonly { readonly tag?: string }[]): string[] =>
	buyers.flatMap((b) => (b.tag === undefined ? [] : [b.tag]));

/** What a page read of a buyer: it changes when the buyer does. */
export const christmasBuyerBasis = (buyer: ChristmasBuyerInfo): string =>
	JSON.stringify([buyer.name, buyer.tag ?? null, buyer.archived]);

/** The buyer form's fields that can carry an error. */
export type ChristmasBuyerField = "name" | "tag";
/** One message per buyer form field that has a mistake. */
export type ChristmasBuyerErrors = Readonly<Partial<Record<ChristmasBuyerField, string>>>;

/** A buyer typed on the page. `id` and `basis` name the one to change (none = a new one). */
export interface ChristmasBuyerRequest {
	readonly id?: string;
	readonly basis?: string;
	readonly name: string;
	/** With or without the `#`; blank or null for none. */
	readonly tag: string | null;
}

/** What saving a buyer will write. */
export type ChristmasBuyerPlan =
	| { readonly kind: "create"; readonly name: string; readonly tag: string | null }
	| {
			readonly kind: "edit";
			readonly id: string;
			readonly before: { readonly name: string; readonly tag: string | null };
			readonly name: string;
			readonly tag: string | null;
	  }
	| { readonly kind: "same"; readonly id: string };

/** A buyer save that may be written, or why not. */
export type ChristmasBuyerSaveCheck =
	| { readonly ok: true; readonly plan: ChristmasBuyerPlan; readonly warnings: readonly string[] }
	| {
			readonly ok: false;
			readonly kind: "refused";
			readonly errors: ChristmasBuyerErrors;
			readonly first: ChristmasBuyerField;
	  }
	| { readonly ok: false; readonly kind: "stale" | "gone" | "full"; readonly message: string };

function nameProblem(name: string, others: readonly ChristmasBuyerInfo[]): string | undefined {
	const taken = others.find((b) => b.name.toLowerCase() === name.toLowerCase());
	if (taken === undefined) return undefined;
	return taken.archived
		? "A removed buyer has that name. Restore them instead."
		: "Another buyer already has that name.";
}

/**
 * A tag (MR-531): the tag list's shape, and never a person's, a debt's, `#none`, `#private` or another buyer's (a removed one's
 * still counts its own spending). An envelope's or a fund's word is allowed, because counting it moves nothing.
 */
function tagProblem(
	tag: string,
	words: readonly TagWord[],
	others: readonly ChristmasBuyerInfo[],
): string | undefined {
	const shape = tagNameProblem(tag);
	if (shape !== undefined) return shape;
	const same = (other: string): boolean => tagKey(other) === tagKey(tag);
	if (tag === "none" || tag === "private") return `#${tag} already means something. Pick another word.`;
	const word = words.find((w) => (w.kind === "owner" || w.kind === "debt") && same(w.tag));
	if (word !== undefined) {
		return `#${tag} is already ${wordOwnerText(word.kind)}, and that meaning stays. Pick another word.`;
	}
	const other = others.find((b) => b.tag !== undefined && same(b.tag));
	return other === undefined ? undefined : `#${tag} is already ${other.name}'s tag. Pick another word.`;
}

/** Decides an add or a change of a buyer on the Worker's own rows. A removed buyer is restored before it is changed. */
export function christmasBuyerSaveCheck(
	buyers: readonly ChristmasBuyerInfo[],
	words: readonly TagWord[],
	request: ChristmasBuyerRequest,
): ChristmasBuyerSaveCheck {
	const stored = request.id === undefined ? undefined : buyers.find((b) => b.id === request.id);
	if (request.id !== undefined) {
		if (stored === undefined || stored.archived) {
			return { ok: false, kind: "gone", message: CHRISTMAS_BUYER_GONE_WORDS };
		}
		if (request.basis !== christmasBuyerBasis(stored)) {
			return { ok: false, kind: "stale", message: CHRISTMAS_BUYER_STALE_WORDS };
		}
	}
	const others = buyers.filter((b) => b.id !== request.id);
	const errors: Partial<Record<ChristmasBuyerField, string>> = {};
	const read = plainText(request.name, CHRISTMAS_BUYER_NAME_MAX, "Enter the buyer's name.");
	const name = "problem" in read ? "" : read.text;
	const bad = "problem" in read ? read.problem : nameProblem(name, others);
	if (bad !== undefined) errors.name = bad;
	const typed = (request.tag ?? "").trim();
	const tag = typed === "" ? null : tidyTagName(typed);
	const badTag = tag === null ? undefined : tagProblem(tag, words, others);
	if (badTag !== undefined) errors.tag = badTag;
	if (bad !== undefined || badTag !== undefined) {
		return { ok: false, kind: "refused", errors, first: bad === undefined ? "tag" : "name" };
	}
	const shared =
		tag === null
			? undefined
			: words.find((w) => (w.kind === "envelope" || w.kind === "fund") && tagKey(w.tag) === tagKey(tag));
	const warnings =
		shared === undefined || tag === null
			? []
			: [
					`#${tag} is also ${wordOwnerText(shared.kind)}. Lines with it still draw on it, and count for this buyer too.`,
				];
	if (stored !== undefined) {
		const before = { name: stored.name, tag: stored.tag ?? null };
		if (before.name === name && before.tag === tag) {
			return { ok: true, plan: { kind: "same", id: stored.id }, warnings };
		}
		return { ok: true, plan: { kind: "edit", id: stored.id, before, name, tag }, warnings };
	}
	if (buyers.length >= CHRISTMAS_BUYERS_MAX) {
		return { ok: false, kind: "full", message: CHRISTMAS_BUYERS_FULL_WORDS };
	}
	return { ok: true, plan: { kind: "create", name, tag }, warnings };
}

/** A request to remove or restore a buyer. */
export interface ChristmasBuyerArchiveRequest {
	readonly id: string;
	readonly basis: string;
	/** True removes the buyer; false restores it. */
	readonly archived: boolean;
}

/** Whether a remove or restore may go ahead, and whether it changes anything. */
export type ChristmasBuyerArchiveCheck =
	| { readonly ok: true; readonly same: boolean }
	| { readonly ok: false; readonly kind: "stale" | "gone"; readonly message: string };

/** Removes or restores a buyer (MR-581): one that is on the list, as the page read it. Nothing recorded under it changes. */
export function christmasBuyerArchiveCheck(
	buyers: readonly ChristmasBuyerInfo[],
	request: ChristmasBuyerArchiveRequest,
): ChristmasBuyerArchiveCheck {
	const stored = buyers.find((b) => b.id === request.id);
	if (stored === undefined) return { ok: false, kind: "gone", message: CHRISTMAS_BUYER_GONE_WORDS };
	if (stored.archived === request.archived) return { ok: true, same: true };
	if (request.basis !== christmasBuyerBasis(stored)) {
		return { ok: false, kind: "stale", message: CHRISTMAS_BUYER_STALE_WORDS };
	}
	return { ok: true, same: false };
}

/** The buyers as a role is sent them: only the admin gets the tags; a Member reads the names. */
export function christmasBuyersFor(
	role: "admin" | "member",
	buyers: readonly ChristmasBuyerInfo[],
): readonly ChristmasBuyerInfo[] {
	return role === "admin" ? buyers : buyers.map(({ id, name, archived }) => ({ id, name, archived }));
}
