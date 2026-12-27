/**
 * Everything the Monthly recap page does, as signals: reading the recap of a month for everyone or one owner, and stepping to another
 * month or owner. It reads only through a {@link DataSource} (`getRecap`) and hands every figure and sentence over as core made them:
 * the months and owners on offer come from the view itself. Nothing here adds up money. The components only show these signals, so
 * this is also what the tests drive.
 */

import { signal } from "@preact/signals";
import type { RecapChoice, RecapOwnerChoice, RecapView } from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { RECAP_PAGE_WORDS as W } from "./recap-words.ts";

/** Where reading the recap stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly view: RecapView };

/** What the page asks for: a month (none = last month) and an owner (none = everyone). */
export interface Asked {
	readonly month?: string | undefined;
	readonly ownerId?: string | undefined;
}

const messageOf = (error: unknown): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : W.loadErrorBody;

/** The months to offer: the view's own, and the month showing when the history doesn't reach it (so the picker never lies), newest first. */
export function monthsToOffer(view: RecapView): readonly RecapChoice[] {
	return view.choices.some((c) => c.month === view.month)
		? view.choices
		: [...view.choices, { month: view.month, label: view.label, current: false }].sort((a, b) =>
				a.month < b.month ? 1 : a.month > b.month ? -1 : 0,
			);
}

/** The state and actions behind the Monthly recap page. */
export function createRecapController(source: DataSource) {
	const state = signal<LoadState>({ kind: "loading" });
	const asked = signal<Asked>({});
	/** The months and owners a person may pick. Kept from the last recap that came, so the pickers stay through a reload or an error. */
	const choices = signal<readonly RecapChoice[]>([]);
	const owners = signal<readonly RecapOwnerChoice[]>([]);
	/** What a screen reader is told: loading a month, or the month now showing. */
	const status = signal("");
	/** The count of the latest read: an answer that is no longer the latest is dropped, so a quick second pick wins. */
	let latest = 0;

	async function load(next: Asked = {}): Promise<void> {
		const mine = ++latest;
		asked.value = next;
		state.value = { kind: "loading" };
		status.value = W.loadingMonth(choices.value.find((c) => c.month === next.month)?.label);
		try {
			const view = await source.getRecap(next);
			if (mine !== latest) return;
			choices.value = monthsToOffer(view);
			owners.value = view.owners;
			state.value = { kind: "ready", view };
			status.value = W.shownMonth(view.label, view.ownerName);
		} catch (error) {
			if (mine !== latest) return;
			state.value = { kind: "error", message: messageOf(error) };
			status.value = "";
		}
	}

	return {
		state,
		asked,
		choices,
		owners,
		status,
		load,
		/** Steps to another month, keeping who is looked at. */
		pickMonth: (month: string): Promise<void> => load({ month, ownerId: asked.value.ownerId }),
		/** Looks at another owner (`null`: everyone), keeping the month. */
		pickOwner: (ownerId: string | null): Promise<void> =>
			load({ month: asked.value.month, ownerId: ownerId ?? undefined }),
		/** Try again after an error: the same ask again. */
		retry: (): Promise<void> => load(asked.value),
	};
}

/** What the Monthly recap page is wired to. */
export type RecapController = ReturnType<typeof createRecapController>;
