/**
 * What the Tags page reads for the Addams household (Gomez, the admin, is the only one who opens it): the defined tag list, the words that
 * already mean something in notes (every envelope's and fund's tag with its other spellings, and each person's tag), and the unknown
 * words the notes use. Every name here is made up. Each call builds a fresh copy.
 */

import type { DefinedTag, TagWord, TagsSnapshot } from "@home-budget/core";
import { envelopes, tagVocabulary } from "./addams.ts";

/** The states the page shows: the usual list, nothing yet, and a list with a row that needs fixing. */
export type TagsScenario = "list" | "empty" | "problems";

/** The Addams household's defined tags: three on the list, one archived. */
export function definedTagRecords(): DefinedTag[] {
	return [
		{
			id: "tag-1",
			name: "bill",
			label: "Bill",
			note: "Rent, power and the like: it comes due.",
			archived: false,
		},
		{
			id: "tag-2",
			name: "subscription",
			label: "Subscription",
			note: "Streaming, the Raven's Roost box and other things that renew.",
			archived: false,
		},
		{ id: "tag-3", name: "gift", label: "Gift", note: "", archived: false },
		{
			id: "tag-4",
			name: "old-crypt-fees",
			label: "Old crypt fees",
			note: "Not used any more.",
			archived: true,
		},
	];
}

/** The words that already mean something in notes: an envelope's or a fund's tag (each spelling) and a person's tag. */
export function tagWords(): TagWord[] {
	const fundIds = new Set(envelopes.filter((e) => e.kind === "fund").map((e) => e.id));
	return [
		...tagVocabulary.envelopes.map((e): TagWord => ({
			tag: e.tag,
			kind: fundIds.has(e.envelopeId) ? "fund" : "envelope",
		})),
		...tagVocabulary.owners.map((o): TagWord => ({ tag: o.tag, kind: "owner" })),
	];
}

/** The page's data in a state, as plain JSON. */
export function tagsSnapshot(scenario: TagsScenario = "list"): TagsSnapshot {
	const words = tagWords();
	switch (scenario) {
		case "empty":
			return { tags: [], words, unlisted: [] };
		case "problems":
			return {
				tags: [
					...definedTagRecords(),
					// Its word is an envelope's tag, so notes read it as the envelope.
					{ id: "tag-9", name: "science", label: "Science", note: "", archived: false },
				],
				words,
				unlisted: [],
			};
		default:
			return {
				tags: definedTagRecords(),
				words,
				unlisted: [
					{ name: "pumpkins", count: 3 },
					{ name: "cobweb-repair", count: 1 },
				],
			};
	}
}
