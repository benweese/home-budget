/**
 * Everything the Reconcile page does, as signals: loading, the run filter, and the buttons on the items that need the
 * admin. It reads and writes only through a {@link DataSource} and hands every rule to `@home-budget/core`
 * (`reconcilePage` words the page; the source runs `planReconcileAction`). Nothing here adds, compares or rounds money.
 * The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import { reconcilePage, runFilterOf, type ReconcileAction, type RunFilter } from "@home-budget/core";
import type { ReconcileSnapshot } from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: ReconcileSnapshot };

/** What the last press told the admin (in words, announced as a status). */
export type Notice =
	| { readonly kind: "working"; readonly text: string }
	| { readonly kind: "done"; readonly text: string }
	| { readonly kind: "refused"; readonly text: string }
	| { readonly kind: "problem"; readonly text: string };

/** Where focus goes after an item leaves the list: a row (its first button), or the status box. */
export interface FocusTarget {
	/** An item id (its row), `<item id>#no` (the "No, keep it" button) or "status" (the status box). */
	readonly id: string;
	/** Counts up each time, so the page moves focus again even to the same place. */
	readonly seq: number;
}

const UNREADABLE = "Can't load the Reconcile page right now. Check the connection and try again.";
const UNREACHABLE = "Couldn't reach the server, so nothing changed. Try again.";
const BEHIND = " The list below may be out of date: use Try again to read it again.";

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

export function createReconcileController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const filter = signal<RunFilter>("all");
	/** The item and button whose answer is on its way. */
	const pressed = signal<{ readonly itemId: string; readonly action: ReconcileAction } | undefined>(
		undefined,
	);
	/** The item that is asking "Drop this?" before it goes through. */
	const confirming = signal<string | undefined>(undefined);
	const notice = signal<Notice | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	/** After a press whose list couldn't be read again: the rows shown may be out of date. */
	const staleList = signal(false);
	/** The request id of each item + button press that hasn't been answered yet: a retry of it reuses it, so it writes once. */
	const requestIds = new Map<string, string>();

	const view = (snapshot: ReconcileSnapshot) => reconcilePage(snapshot, source.now(), filter.value);

	/** The ids of the items on screen, in the order they show. */
	const itemIds = (snapshot: ReconcileSnapshot): string[] =>
		reconcilePage(snapshot, source.now()).needs.groups.flatMap((g) => g.items.map((i) => i.id));

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const snapshot = await source.reconcileSnapshot();
			batch(() => {
				load.value = { kind: "ready", snapshot };
				staleList.value = false;
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, UNREADABLE) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so by returning undefined. */
	const refresh = async (): Promise<ReconcileSnapshot | undefined> => {
		try {
			const snapshot = await source.reconcileSnapshot();
			batch(() => {
				load.value = { kind: "ready", snapshot };
				staleList.value = false;
			});
			return snapshot;
		} catch {
			staleList.value = true;
			return undefined;
		}
	};

	const setFilter = (value: string): void => {
		filter.value = runFilterOf(value);
	};

	const cancelConfirm = (itemId: string): void => {
		confirming.value = undefined;
		// The question's buttons are gone: the Drop this? button that asked is the place to be.
		moveFocus(itemId);
	};

	/** A button press. Drop this? asks first: the first press shows "Yes, drop it" / "No, keep it", the second goes through. */
	const press = async (itemId: string, action: ReconcileAction, confirmed = false): Promise<void> => {
		const current = load.value;
		if (current.kind !== "ready" || pressed.value !== undefined) return;
		if (action === "drop" && !confirmed) {
			confirming.value = itemId;
			// "No, keep it" is the safe place to land.
			moveFocus(`${itemId}#no`);
			return;
		}
		const key = `${itemId}|${action}`;
		const requestId = requestIds.get(key) ?? makeRequestId();
		requestIds.set(key, requestId);
		const before = itemIds(current.snapshot);
		batch(() => {
			confirming.value = undefined;
			pressed.value = { itemId, action };
			notice.value = { kind: "working", text: "Saving…" };
		});
		try {
			const result = await source.reconcileAction({ itemId, action, requestId });
			// The press was answered (done or refused): the next press of this button is a new one.
			requestIds.delete(key);
			const fresh = await refresh();
			const still = fresh !== undefined && itemIds(fresh).includes(itemId);
			const words = result.message;
			batch(() => {
				notice.value =
					result.kind === "done"
						? { kind: "done", text: fresh === undefined ? `${words}${BEHIND}` : words }
						: { kind: "refused", text: words };
				if (fresh === undefined) {
					moveFocus("status");
				} else if (!still) {
					// The item is gone: on to the next one down, else the one before, else the status box.
					const after = before.slice(before.indexOf(itemId) + 1).find((id) => itemIds(fresh).includes(id));
					const earlier = before
						.slice(0, before.indexOf(itemId))
						.reverse()
						.find((id) => itemIds(fresh).includes(id));
					moveFocus(after ?? earlier ?? "status");
				}
			});
		} catch (error) {
			notice.value = { kind: "problem", text: messageOf(error, UNREACHABLE) };
		} finally {
			pressed.value = undefined;
		}
	};

	return {
		load,
		filter,
		pressed,
		confirming,
		notice,
		focusTarget,
		staleList,
		view,
		start,
		refresh,
		setFilter,
		cancelConfirm,
		press,
	};
}

export type ReconcileController = ReturnType<typeof createReconcileController>;
