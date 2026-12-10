/**
 * What a suggested group looks like on the page, in words (pure: the controller holds the signals, core says what a group would
 * do). Members are listed by their saved names and Matches from the alias list as it is now; an alias that is no longer in the list
 * says so. The note under a card is core's own reason when the group, with the name as it is typed now, could not be applied.
 */

import {
	aliasCleanupPlan,
	type AliasesSnapshot,
	type CleanupApproval,
	type CleanupPlan,
	type TidyGroup,
} from "@home-budget/core";
import { reasonSentence, TIDY_WORDS as W } from "./tidy-words.ts";

/** A suggested group as the page holds it: what Bob said, the name as the admin has it, and whether it is ticked. */
export interface TidyCard {
	readonly group: TidyGroup;
	readonly name: string;
	readonly ticked: boolean;
}

export interface CardMember {
	readonly kind: "alias" | "bank";
	readonly text: string;
}

export interface CardView {
	readonly id: string;
	readonly name: string;
	readonly ticked: boolean;
	readonly heading: string;
	readonly members: readonly CardMember[];
	/** True when the group holds only bank names: ticking it makes a new alias. */
	readonly onlyBank: boolean;
	/** Why the group can't be applied with this name, in a sentence; none when it can (or when the list isn't known yet). */
	readonly problem?: string;
}

/** What the admin approved for a card: the group's own ids and bank names with the name as typed. */
export const approvalOf = (card: TidyCard): CleanupApproval => ({
	...(card.group.keepId === undefined ? {} : { keepId: card.group.keepId }),
	name: card.name,
	aliasIds: card.group.aliasIds,
	bankNames: card.group.bankNames,
});

/** Plans already worked out, per table and per (group, name): typing in one card's name doesn't redo every other card's check. */
const memo = new WeakMap<AliasesSnapshot, Map<string, CleanupPlan>>();

function planFor(snapshot: AliasesSnapshot, card: TidyCard): CleanupPlan {
	const known = memo.get(snapshot) ?? new Map<string, CleanupPlan>();
	memo.set(snapshot, known);
	const key = `${card.group.id}\u0000${card.name}`;
	const hit = known.get(key);
	if (hit !== undefined) return hit;
	const made = aliasCleanupPlan(snapshot, approvalOf(card));
	known.set(key, made);
	return made;
}

export function cardViews(cards: readonly TidyCard[], snapshot: AliasesSnapshot | undefined): CardView[] {
	return cards.map((card, index) => {
		const members: CardMember[] = [
			...card.group.aliasIds.map((id): CardMember => {
				const row = snapshot?.aliases.find((a) => a.id === id);
				return {
					kind: "alias",
					text: row === undefined ? W.goneMember : W.aliasMember(row.merchant, row.match),
				};
			}),
			...card.group.bankNames.map((name): CardMember => ({ kind: "bank", text: W.bankMember(name) })),
		];
		const plan: CleanupPlan | undefined = snapshot === undefined ? undefined : planFor(snapshot, card);
		return {
			id: card.group.id,
			name: card.name,
			ticked: card.ticked,
			heading: W.groupHeading(index + 1, cards.length),
			members,
			onlyBank: card.group.aliasIds.length === 0,
			...(plan === undefined || plan.ok ? {} : { problem: W.cantApply(reasonSentence(plan.reason)) }),
		};
	});
}
