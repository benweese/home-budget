/**
 * What a suggested group looks like on the page, in words (pure: the controller holds the signals, core says what a group would
 * do). Members are listed by their saved names and Matches from the alias list as it is now; an alias that is no longer in the list
 * says so. The note under a card is core's own reason when the group, with the name as it is typed now, could not be applied.
 */

import {
	aliasCleanupFacts,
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

/** One name inside a suggested group. */
export interface CardMember {
	readonly kind: "alias" | "bank";
	readonly text: string;
}

/** One of Bob's suggested groups as its card draws it. */
export interface CardView {
	readonly id: string;
	readonly name: string;
	readonly ticked: boolean;
	readonly heading: string;
	readonly members: readonly CardMember[];
	/** True when the group holds only bank names: ticking it makes a new alias. */
	readonly onlyBank: boolean;
	/**
	 * Set when the group's aliases do not agree on envelope, owner or Card payment: a merge would change one of them without the
	 * admin choosing it, so the card says so (what the merge would pick is named) and "Tick every group" leaves it alone.
	 */
	readonly disagree?: { readonly title: string; readonly body: string };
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
	// By what the card holds (a half-done group is rewritten under the same id), not by its id alone.
	const key = JSON.stringify([card.group.aliasIds, card.group.bankNames, card.group.keepId ?? "", card.name]);
	const hit = known.get(key);
	if (hit !== undefined) return hit;
	const made = aliasCleanupPlan(snapshot, approvalOf(card));
	known.set(key, made);
	return made;
}

/** Puts Bob's suggestions into words, using the admin's own alias list (never sent to the model). */
export function cardViews(cards: readonly TidyCard[], snapshot: AliasesSnapshot | undefined): CardView[] {
	return cards.map((card, index) => {
		// The facts are drawn from the admin's own list here, never sent to the model.
		const facts = snapshot === undefined ? undefined : aliasCleanupFacts(snapshot, card.group.aliasIds);
		const members: CardMember[] = [
			...card.group.aliasIds.map((id): CardMember => {
				const row = snapshot?.aliases.find((a) => a.id === id);
				const fact = facts?.members.find((m) => m.id === id);
				return {
					kind: "alias",
					text:
						row === undefined || fact === undefined
							? W.goneMember
							: W.aliasMember(row.merchant, row.match, fact.envelope, fact.owner, fact.cardPayment),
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
			...(facts === undefined || facts.disagree.length === 0
				? {}
				: {
						disagree: {
							title: W.disagreeTitle(facts.disagree),
							body: W.disagreeBody(facts.disagree, facts.envelope, facts.owner),
						},
					}),
			...(plan === undefined || plan.ok ? {} : { problem: W.cantApply(reasonSentence(plan.reason)) }),
		};
	});
}
