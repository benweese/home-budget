/**
 * The mock's "Tidy up with Bob" (dev, the public demo and tests only: there is no model here). It builds the batch the Worker would
 * build from the mock's own aliases and bank names (core's `aliasCleanupInput`), then answers with a CANNED reply about made-up
 * Addams-household places, written as the model would write it (refs and JSON) and read by core's own `parseAliasProposal`, so
 * the page sees exactly what it would see from the real thing. Nothing here calls anything or stores anything.
 */

import {
	aliasCleanupBankNames,
	aliasCleanupInput,
	parseAliasProposal,
	type AliasesSnapshot,
	type CleanupInput,
} from "@home-budget/core";
import type { AliasCleanupBody, AliasCleanupResult } from "@home-budget/core/wire";

/** Bank names the demo's recent lines don't hold but a real household's would: made up, and caught by no alias. */
export const MOCK_TIDY_BANK_NAMES: readonly string[] = [
	"HMLK CO 8812",
	"Hemlock Cafe 12",
	"Raven Roost Cafe 4",
	"Wednesday Wigs 12",
	"WEDNESDAY WIGS 14",
];

/** Places the canned model thinks are one: the names it was shown, the first alias (when there is one) the one to keep. */
const CANNED: readonly {
	readonly name: string;
	readonly keep?: string;
	readonly members: readonly string[];
}[] = [
	{
		name: "Hemlock & Co.",
		keep: "Hemlock & Co.",
		members: ["Hemlock & Co.", "HMLK CO 8812", "Hemlock Cafe 12"],
	},
	{
		name: "The Raven's Roost",
		keep: "The Raven's Roost",
		members: ["The Raven's Roost", "Raven Roost Diner", "Raven Roost Cafe 4"],
	},
	{ name: "Wednesday Wigs", members: ["Wednesday Wigs 12", "WEDNESDAY WIGS 14"] },
];

/** The canned reply for a batch: the model's JSON text, naming only refs the batch holds. */
export function cannedReply(input: CleanupInput): string {
	const refOf = (name: string): string | undefined => input.items.find((item) => item.name === name)?.ref;
	const groups = CANNED.flatMap((group) => {
		const members = group.members.flatMap((name) => refOf(name) ?? []);
		const keep = group.keep === undefined ? undefined : refOf(group.keep);
		return members.length < 2 ? [] : [{ keep: keep ?? null, name: group.name, members }];
	});
	return JSON.stringify({ groups });
}

/** One batch, as the Worker answers it, from the mock's table. */
export function mockCleanupProposal(snapshot: AliasesSnapshot, body: AliasCleanupBody): AliasCleanupResult {
	const input = aliasCleanupInput(
		snapshot.aliases,
		[...aliasCleanupBankNames(snapshot), ...MOCK_TIDY_BANK_NAMES],
		body.cursor === undefined ? {} : { after: body.cursor },
	);
	if (input.items.length < 2) {
		return { kind: "proposal", groups: [], dropped: 0, looked: input.items.length, remaining: 0 };
	}
	const read = parseAliasProposal(cannedReply(input), input);
	if (!read.ok)
		return { kind: "junk", text: "Bob couldn't read his own answer: try again. Nothing was changed." };
	return {
		kind: "proposal",
		groups: read.groups,
		dropped: read.dropped,
		looked: input.items.length,
		remaining: input.remaining,
		...(input.next === undefined ? {} : { next: input.next }),
	};
}
