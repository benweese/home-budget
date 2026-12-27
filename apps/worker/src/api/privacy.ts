/**
 * Private envelopes. Only the person who created a private envelope may see what it is: everyone else, an Admin
 * included, gets an opaque id (`private-1`, `private-2`, ... in id order, the same in one response), the name
 * "Private", no tag, and `#private` where a note carried its `#tag`. Built from EVERY envelope row, archived ones too:
 * archiving a private envelope never un-hides it. Every route builds its answer through one `Privacy`.
 */

import {
	envelopeNameFor,
	NOTE_TAG_PATTERN,
	PRIVATE_DESCRIPTION,
	tagSpellings,
	type Envelope,
} from "@home-budget/core";
import { everyTagAlias } from "../db/settings.ts";
import type { Viewer } from "./env.ts";
import type { Household } from "./load.ts";

/** What a private envelope's name reads as to everyone but its creator. */
export const PRIVATE_NAME = "Private";

/** What a private savings plan's envelope reads as to everyone but its maker: the line says what it is, and nothing about it. */
export const PRIVATE_PLAN_LABEL = "Private plan";

/** The name another person sees for a hidden envelope. */
export const hiddenNameOf = (envelope: Pick<Envelope, "plan"> | undefined): string =>
	envelope?.plan === true ? PRIVATE_PLAN_LABEL : PRIVATE_NAME;

/**
 * Another person's private plan that has been closed: it holds nothing, so it is on no list of envelopes at all, and where it
 * must stay (the snapshots' envelope list, which the forecast reads) the day it was closed is not told: see `masked` in snapshots.ts.
 */
export const isHiddenClosedPlan = (privacy: Pick<Privacy, "hides">, envelope: Envelope): boolean =>
	envelope.plan === true && envelope.closedOn !== undefined && privacy.hides(envelope.id);

/** What a hidden envelope's tag reads as in a note. */
export const PRIVATE_TAG = "#private";

// Notes are read with core's own pattern (`NOTE_TAG_PATTERN`), never a copy: a hidden tag is masked wherever the app reads one.
const normalizeTag = (name: string): string => name.toLowerCase().replace(/[_-]/g, "");
const WORD = /\w/;

/** `note` with each whole-word `#tag` (any case, exact text) turned into `#private`; an `:amount` after it stays. */
function maskLiteral(note: string, tags: readonly string[]): string {
	let result = note;
	for (const tag of tags) {
		const needle = `#${tag.toLowerCase()}`;
		for (let at = 0; at + needle.length <= result.length; at++) {
			if (result.slice(at, at + needle.length).toLowerCase() !== needle) continue;
			const before = at === 0 ? "" : result.charAt(at - 1);
			if (WORD.test(before) || before === "#" || WORD.test(result.charAt(at + needle.length))) continue;
			result = `${result.slice(0, at)}${PRIVATE_TAG}${result.slice(at + needle.length)}`;
			at += PRIVATE_TAG.length - 1;
		}
	}
	return result;
}

/**
 * What one viewer may see of private envelopes and Private transactions; every answer that carries either goes
 * through it.
 */
export interface Privacy {
	/** True for a private envelope the viewer didn't create. */
	readonly hides: (envelopeId: string) => boolean;
	/** The id to show: the real one, or an opaque `private-N` for a hidden envelope. */
	readonly id: (envelopeId: string) => string;
	/** A note with every hidden envelope's `#tag` turned into `#private` (any `:amount` kept). */
	readonly note: (note: string) => string;
	/**
	 * An entry's note as the viewer may read it: a Private transaction ticked by someone else reads "Private transaction"
	 * (the whole note, not even the Admin sees it), anything else as {@link Privacy.note} says.
	 */
	readonly entryNote: (entryId: string, note: string) => string;
	/** True for a Private transaction ticked by someone else: nothing that says what it was (a description, a merchant) may leave. */
	readonly entryHidden: (entryId: string) => boolean;
}

/** The privacy rules for one viewer, from every envelope row (archived included). */
export function privacyFor(
	household: Pick<Household, "everyEnvelope" | "settingRows" | "entries">,
	viewer: Viewer,
): Privacy {
	const hidden: Envelope[] = household.everyEnvelope.filter(
		(e) => envelopeNameFor(e, viewer.id) === undefined,
	);
	const opaque = new Map(hidden.map((e, i) => [e.id, `private-${String(i + 1)}`]));
	// Another spelling of a hidden envelope's tag (a Settings row) hides it just the same.
	const aliases = everyTagAlias(household.settingRows);
	const hiddenTags = hidden.flatMap((e) => [e.tag, ...tagSpellings(aliases, e.tag)]);
	const names = new Set(hiddenTags.map(normalizeTag));
	const privateTo = new Set(
		household.entries.filter((e) => e.privateBy !== undefined && e.privateBy !== viewer.id).map((e) => e.id),
	);
	const maskNote = (note: string): string => {
		if (hidden.length === 0) return note;
		const read = note.replace(
			NOTE_TAG_PATTERN,
			(whole, before: string, name: string, amount: string | undefined) =>
				names.has(normalizeTag(name)) ? `${before}${PRIVATE_TAG}${amount ?? ""}` : whole,
		);
		// A tag the pattern can't read (digits, say) is still masked, by its exact text.
		return maskLiteral(read, hiddenTags);
	};
	return {
		hides: (envelopeId) => opaque.has(envelopeId),
		id: (envelopeId) => opaque.get(envelopeId) ?? envelopeId,
		note: maskNote,
		entryNote: (entryId, note) => (privateTo.has(entryId) ? PRIVATE_DESCRIPTION : maskNote(note)),
		entryHidden: (entryId) => privateTo.has(entryId),
	};
}
