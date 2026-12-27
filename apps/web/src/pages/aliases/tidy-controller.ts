/**
 * "Tidy up with Bob" on the Aliases page, as signals: ask for a batch of proposals, hold them in memory (never saved), let the
 * admin tick, rename and skip groups, check the ticked ones, and apply them. It reads and writes only through a {@link DataSource}
 * and hands every rule to core: `aliasCleanupPlan` says what a group does (merge MR-175, then spellings or a new alias MR-200) and
 * why it can't, and the writes are the Aliases page's own routes, `previewAliasMerge`, `mergeAliases` and `saveAlias`: the model's
 * answer never reaches a write except through the admin's ticks and core's checks. Nothing is applied by `start`.
 */

import { batch, signal } from "@preact/signals";
import {
	aliasCleanupPlan,
	aliasCleanupSpellings,
	aliasCleanupTotals,
	type AliasesSnapshot,
	type CleanupPlan,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { approvalOf, cardViews, type CardView, type TidyCard } from "./tidy-cards.ts";
import { reasonSentence, TIDY_WORDS as W } from "./tidy-words.ts";

/** One group the admin ticked, checked and ready to apply (or refused, with core's or the server's reason). */
export interface ConfirmItem {
	readonly id: string;
	readonly name: string;
	readonly plan: CleanupPlan;
}

/** How one ticked group went. `partial`: the aliases were merged but the bank names could not be added. */
export interface Outcome {
	readonly id: string;
	readonly name: string;
	readonly status: "done" | "partial" | "failed" | "not-tried";
	readonly archived: number;
	readonly added: number;
	readonly created: boolean;
	readonly reason?: string;
	/** `partial` only: the bank names that were not added, and the alias that now holds the place (the group goes back to the page as these). */
	readonly leftover?: readonly string[];
	readonly keepId?: string;
}

/** Where "Tidy up with Bob" is: idle, asking for suggestions, Bob resting, a problem, nothing to tidy, reviewing them, checking, confirming, applying or applied. */
export type TidyPhase =
	| { readonly kind: "idle" }
	| { readonly kind: "running"; readonly next: boolean }
	| { readonly kind: "resting"; readonly text: string }
	| { readonly kind: "problem"; readonly why: "unavailable" | "junk" | "unreachable"; readonly text: string }
	| { readonly kind: "nothing" }
	| { readonly kind: "proposals" }
	| { readonly kind: "checking" }
	| { readonly kind: "confirm"; readonly items: readonly ConfirmItem[] }
	| { readonly kind: "applying"; readonly at: number; readonly of: number }
	| { readonly kind: "applied"; readonly outcomes: readonly Outcome[] };

/** What the last batch said about the rest. */
export interface TidyBatch {
	readonly looked: number;
	readonly dropped: number;
	readonly remaining: number;
	readonly next?: string;
}

/** Where focus goes next: `start`, `status`, `heading`, `apply`, `card:<id>`. `seq` counts up so focus moves even to the same place. */
export interface TidyFocus {
	readonly id: string;
	readonly seq: number;
}

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/**
 * The signals and actions behind "Tidy up with Bob". Suggestions live only in memory, and nothing is written until the
 * admin confirms the ticked groups.
 */
export function createTidyController(
	source: DataSource,
	/** Called after something was written, so the page reads its list again. */
	onChanged: () => void | Promise<void> = () => undefined,
	makeRequestId: () => string = newRequestId,
) {
	const phase = signal<TidyPhase>({ kind: "idle" });
	const cards = signal<readonly TidyCard[]>([]);
	const batchInfo = signal<TidyBatch | undefined>(undefined);
	/** The alias list as it was when the proposals were read: it names the members and checks each card's name. */
	const snapshot = signal<AliasesSnapshot | undefined>(undefined);
	/** A note on the proposals when a check could not run. */
	const batchProblem = signal<string | undefined>(undefined);
	const focusTarget = signal<TidyFocus>({ id: "", seq: 0 });
	/** Request ids of writes that were sent, so a press sent again writes once. */
	const requestIds = new Map<string, string>();
	let busy = false;

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};
	const requestIdFor = (key: string): string => {
		const known = requestIds.get(key);
		if (known !== undefined) return known;
		const made = makeRequestId();
		requestIds.set(key, made);
		return made;
	};

	const views = (): CardView[] => cardViews(cards.value, snapshot.value);
	const ticked = (): readonly TidyCard[] => cards.value.filter((card) => card.ticked);

	/** Asks for a batch (the first, or the one after `cursor`). Writes nothing. */
	const start = async (cursor?: string): Promise<void> => {
		if (busy) return;
		busy = true;
		batch(() => {
			phase.value = { kind: "running", next: cursor !== undefined };
		});
		moveFocus("status");
		try {
			const answer = await source.proposeAliasCleanup(cursor === undefined ? {} : { cursor });
			if (answer.kind === "resting") {
				phase.value = { kind: "resting", text: answer.text };
			} else if (answer.kind === "unavailable" || answer.kind === "junk") {
				phase.value = { kind: "problem", why: answer.kind, text: answer.text };
			} else {
				const list = answer.groups.length === 0 ? undefined : await source.aliasesSnapshot();
				batch(() => {
					batchInfo.value = {
						looked: answer.looked,
						dropped: answer.dropped,
						remaining: answer.remaining,
						...(answer.next === undefined ? {} : { next: answer.next }),
					};
					snapshot.value = list;
					cards.value = answer.groups.map((group) => ({ group, name: group.name, ticked: false }));
					phase.value = answer.groups.length === 0 ? { kind: "nothing" } : { kind: "proposals" };
				});
			}
			moveFocus(phase.value.kind === "proposals" ? "heading" : "status");
		} catch (error) {
			phase.value = {
				kind: "problem",
				why: "unreachable",
				text: messageOf(error, W.unreachable),
			};
			moveFocus("status");
		} finally {
			busy = false;
		}
	};

	const setName = (id: string, name: string): void => {
		cards.value = cards.value.map((card) => (card.group.id === id ? { ...card, name } : card));
	};
	const setTicked = (id: string, value: boolean): void => {
		cards.value = cards.value.map((card) => (card.group.id === id ? { ...card, ticked: value } : card));
	};
	/** Ticks every group but the ones whose aliases disagree (those are ticked by hand); unticking takes them all. */
	const tickAll = (value: boolean): void => {
		const held = new Set(
			views()
				.filter((view) => view.disagree !== undefined)
				.map((view) => view.id),
		);
		cards.value = cards.value.map((card) =>
			value && held.has(card.group.id) ? card : { ...card, ticked: value },
		);
	};

	/** Leaves the proposals when no card is left: nothing to tidy in this batch (or the next batch to look at). */
	const afterCardsChanged = (focusAfter: string): void => {
		if (cards.value.length === 0) {
			phase.value = { kind: "nothing" };
			moveFocus("status");
		} else moveFocus(focusAfter);
	};

	const skip = (id: string): void => {
		const at = cards.value.findIndex((card) => card.group.id === id);
		if (at < 0) return;
		const left = cards.value.filter((card) => card.group.id !== id);
		const next = left.at(Math.min(at, left.length - 1));
		cards.value = left;
		afterCardsChanged(next === undefined ? "heading" : `card:${next.group.id}`);
	};

	/** Drops every suggestion and goes back to the start. */
	const close = (): void => {
		batch(() => {
			cards.value = [];
			snapshot.value = undefined;
			batchInfo.value = undefined;
			phase.value = { kind: "idle" };
		});
		moveFocus("start");
	};

	/** Reads the alias list fresh, plans each ticked group with core, and asks the server's merge check about each merge. */
	const check = async (): Promise<void> => {
		if (busy || ticked().length === 0) return;
		busy = true;
		phase.value = { kind: "checking" };
		moveFocus("status");
		try {
			const list = await source.aliasesSnapshot();
			const items: ConfirmItem[] = [];
			for (const card of ticked()) {
				let plan = aliasCleanupPlan(list, approvalOf(card));
				if (plan.ok && plan.merge !== undefined) {
					const asked = await source.previewAliasMerge({ ...plan.merge });
					if (asked.kind === "refused") {
						plan = { ok: false, reason: asked.errors[asked.first] ?? W.confirmNothing };
					} else if (asked.kind === "gone") {
						plan = { ok: false, reason: asked.message };
					}
				}
				items.push({ id: card.group.id, name: card.name, plan });
			}
			batch(() => {
				snapshot.value = list;
				phase.value = { kind: "confirm", items };
			});
			moveFocus("heading");
		} catch (error) {
			batch(() => {
				phase.value = { kind: "proposals" };
			});
			batchProblem.value = messageOf(error, W.unreachable);
			moveFocus("apply");
		} finally {
			busy = false;
		}
	};
	const back = (): void => {
		batch(() => {
			batchProblem.value = undefined;
			phase.value = { kind: "proposals" };
		});
		moveFocus("apply");
	};

	/** Applies ONE ticked group, on the alias list as it is now: the merge first, then the spellings or the new alias. */
	const applyOne = async (card: TidyCard): Promise<Outcome> => {
		const base = { id: card.group.id, name: card.name };
		let archived = 0;
		let merged = false;
		let heldBy: string | undefined;
		const fail = (reason: string): Outcome => ({
			...base,
			status: merged ? "partial" : "failed",
			archived,
			added: 0,
			created: false,
			reason: reasonSentence(reason),
			// The merge is written: what is left to do is the bank names, on the alias that now holds the place.
			...(merged
				? { leftover: card.group.bankNames, ...(heldBy === undefined ? {} : { keepId: heldBy }) }
				: {}),
		});
		let list = await source.aliasesSnapshot();
		const plan = aliasCleanupPlan(list, approvalOf(card));
		if (!plan.ok) return fail(plan.reason);
		if (plan.merge !== undefined) {
			const key = `merge|${JSON.stringify(plan.merge)}`;
			const answer = await source.mergeAliases({ ...plan.merge, requestId: requestIdFor(key) });
			if (answer.kind === "refused") return fail(answer.errors[answer.first] ?? W.confirmNothing);
			if (answer.kind === "gone") return fail(answer.message);
			requestIds.delete(key);
			merged = true;
			heldBy = plan.keepId;
			archived = answer.removed;
			list = await source.aliasesSnapshot();
		}
		const spellings = aliasCleanupSpellings(list, {
			...(plan.keepId === undefined ? {} : { aliasId: plan.keepId }),
			name: card.name,
			bankNames: card.group.bankNames,
		});
		if (!spellings.ok) return fail(spellings.reason);
		let added = 0;
		let created = false;
		if (spellings.save !== undefined) {
			const key = `save|${JSON.stringify(spellings.save.request)}`;
			const saved = await source.saveAlias({ ...spellings.save.request, requestId: requestIdFor(key) });
			if (saved.kind === "refused") return fail(saved.errors[saved.first] ?? W.confirmNothing);
			if (saved.kind === "gone") return fail(saved.message);
			requestIds.delete(key);
			added = spellings.save.added.length;
			created = spellings.save.created;
		}
		return { ...base, status: "done", archived, added, created };
	};

	/** The admin said yes: each ticked group that can be applied is, one after another; a group that fails is reported and the rest go on. */
	const confirm = async (): Promise<void> => {
		const current = phase.value;
		if (busy || current.kind !== "confirm") return;
		const todo = current.items
			.filter((item) => item.plan.ok)
			.flatMap((item) => cards.value.filter((c) => c.group.id === item.id));
		if (todo.length === 0) return;
		busy = true;
		const outcomes: Outcome[] = [];
		moveFocus("status");
		let wrote = false;
		let fresh: AliasesSnapshot | undefined;
		try {
			for (const [index, card] of todo.entries()) {
				phase.value = { kind: "applying", at: index + 1, of: todo.length };
				try {
					const outcome = await applyOne(card);
					outcomes.push(outcome);
					if (outcome.status === "done" || outcome.status === "partial") wrote = true;
				} catch (error) {
					// The server could not be reached: stop here, and say which groups were not tried. They stay ticked.
					outcomes.push({
						id: card.group.id,
						name: card.name,
						status: "failed",
						archived: 0,
						added: 0,
						created: false,
						reason: messageOf(error, W.unreachableMidway),
					});
					for (const rest of todo.slice(index + 1)) {
						outcomes.push({
							id: rest.group.id,
							name: rest.name,
							status: "not-tried",
							archived: 0,
							added: 0,
							created: false,
						});
					}
					break;
				}
			}
			// Read the list again so the cards that stay are described by what is there now (best effort: the old list still stands).
			if (wrote) {
				try {
					fresh = await source.aliasesSnapshot();
				} catch {
					fresh = undefined;
				}
			}
		} finally {
			busy = false;
		}
		// A group that went through is finished with. One that failed or wasn't tried stays as it was. One that went half through
		// (merged, the bank names refused) stays as what is left to do: the alias that now holds the place, and the bank names.
		const finished = new Set(outcomes.filter((o) => o.status === "done").map((o) => o.id));
		const halfway = new Map(outcomes.filter((o) => o.status === "partial").map((o) => [o.id, o]));
		batch(() => {
			cards.value = cards.value
				.filter((card) => !finished.has(card.group.id))
				.map((card) => {
					const out = halfway.get(card.group.id);
					if (out === undefined) return card;
					return {
						...card,
						ticked: false,
						group: {
							id: card.group.id,
							...(out.keepId === undefined ? {} : { keepId: out.keepId }),
							name: card.group.name,
							aliasIds: out.keepId === undefined ? [] : [out.keepId],
							bankNames: out.leftover ?? [],
						},
					};
				});
			if (fresh !== undefined) snapshot.value = fresh;
			phase.value = { kind: "applied", outcomes };
		});
		moveFocus("heading");
		if (wrote) await onChanged();
	};

	/** After the summary: back to what is still waiting, or the next batch, or the start. */
	const continueAfter = (): void => {
		if (cards.value.length > 0) {
			phase.value = { kind: "proposals" };
			moveFocus("heading");
		} else {
			phase.value = { kind: "nothing" };
			moveFocus("status");
		}
	};

	const nextBatch = async (): Promise<void> => {
		const next = batchInfo.value?.next;
		if (next === undefined) return;
		cards.value = [];
		await start(next);
	};

	const totals = () => {
		const current = phase.value;
		return current.kind === "confirm"
			? aliasCleanupTotals(current.items.map((item) => item.plan))
			: { groups: 0, archives: 0, spellings: 0, creates: 0 };
	};

	return {
		phase,
		cards,
		batchInfo,
		batchProblem,
		focusTarget,
		views,
		ticked,
		totals,
		start,
		setName,
		setTicked,
		tickAll,
		skip,
		close,
		check,
		back,
		confirm,
		continueAfter,
		nextBatch,
	};
}
