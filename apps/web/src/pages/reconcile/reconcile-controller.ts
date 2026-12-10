/**
 * Everything the Reconcile page does, as signals: loading, the run filter, and the buttons on the items that need the
 * admin. It reads and writes only through a {@link DataSource} and hands every rule to `@home-budget/core`
 * (`reconcilePage` words the page; the source runs `planReconcileAction`). Nothing here adds, compares or rounds money.
 * The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	dateInZone,
	HISTORY_PAGE,
	needsItemIds,
	reconcilePage,
	runFilterOf,
	type ReconcileAction,
	type ReconcilePageView,
	type ReconcileSnapshot,
	type RunFilter,
} from "@home-budget/core";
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

/** Where focus goes after a press: a status box, a row (its first button), or "No, keep it". */
export interface FocusTarget {
	/** "status" (the status box in Needs you), "pull-status" (the box under Pull now), an item id (its row's first button) or `<item id>#no` (the "No, keep it" button). */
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
	/** How many runs the history shows: a page, then more each time "Show more" is pressed. */
	const historyLimit = signal(HISTORY_PAGE);
	/** The item and button whose answer is on its way. */
	const pressed = signal<{ readonly itemId: string; readonly action: ReconcileAction } | undefined>(
		undefined,
	);
	/** The item that is asking "Drop this?" before it goes through. */
	const confirming = signal<string | undefined>(undefined);
	/** What the last press on an item said (shown in Needs you). */
	const notice = signal<Notice | undefined>(undefined);
	/** What the last "Pull now" said. It has its own box right under the button, so on a phone the answer isn't a screen away. */
	const pullNotice = signal<Notice | undefined>(undefined);
	/** "Pull now" has been pressed and its answer is on its way (it can take a while: the bank is asked). */
	const pulling = signal(false);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	/** After a press whose list couldn't be read again: the rows shown may be out of date. */
	const staleList = signal(false);
	/** The request id of each item + button press that hasn't been answered yet: a retry of it reuses it, so it writes once. */
	const requestIds = new Map<string, string>();

	/** The last view built, kept for as long as nothing it reads has changed (a press or a keystroke elsewhere re-renders). */
	let memo:
		| {
				readonly snapshot: ReconcileSnapshot;
				readonly filter: RunFilter;
				readonly limit: number;
				readonly today: string;
				readonly view: ReconcilePageView;
		  }
		| undefined;

	const view = (snapshot: ReconcileSnapshot): ReconcilePageView => {
		const now = source.now();
		const today = dateInZone(now, snapshot.timeZone);
		const limit = historyLimit.value;
		if (
			memo?.snapshot === snapshot &&
			memo.filter === filter.value &&
			memo.limit === limit &&
			memo.today === today
		) {
			return memo.view;
		}
		const built = reconcilePage(snapshot, now, filter.value, limit);
		memo = { snapshot, filter: filter.value, limit, today, view: built };
		return built;
	};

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
		batch(() => {
			filter.value = runFilterOf(value);
			historyLimit.value = HISTORY_PAGE;
		});
	};

	/** Shows another page of runs. Focus stays on the button that asked: it is still there, and says how many are shown. */
	const showMore = (): void => {
		historyLimit.value += HISTORY_PAGE;
	};

	const cancelConfirm = (itemId: string): void => {
		confirming.value = undefined;
		// The question's buttons are gone: the Drop this? button that asked is the place to be.
		moveFocus(itemId);
	};

	/** A button press. Drop this? asks first: the first press shows "Yes, drop it" / "No, keep it", the second goes through. */
	const press = async (itemId: string, action: ReconcileAction, confirmed = false): Promise<void> => {
		const current = load.value;
		if (current.kind !== "ready" || pressed.value !== undefined || pulling.value) return;
		if (action === "drop" && !confirmed) {
			confirming.value = itemId;
			// "No, keep it" is the safe place to land.
			moveFocus(`${itemId}#no`);
			return;
		}
		const key = `${itemId}|${action}`;
		const requestId = requestIds.get(key) ?? makeRequestId();
		requestIds.set(key, requestId);
		batch(() => {
			confirming.value = undefined;
			pressed.value = { itemId, action };
			pullNotice.value = undefined;
			notice.value = { kind: "working", text: "Saving…" };
		});
		try {
			const result = await source.reconcileAction({ itemId, action, requestId });
			// The press was answered (done or refused): the next press of this button is a new one.
			requestIds.delete(key);
			const fresh = await refresh();
			// Worked out once for this press, from the list as it is now.
			const still = fresh !== undefined && needsItemIds(fresh).includes(itemId);
			const words = result.message;
			batch(() => {
				notice.value =
					result.kind === "done"
						? { kind: "done", text: fresh === undefined ? `${words}${BEHIND}` : words }
						: { kind: "refused", text: words };
				if (result.kind === "done" || !still) {
					// The words are in the status box, and the pressed button is usually gone: read them there.
					moveFocus("status");
				} else if (action === "drop") {
					// Refused, but the item is still listed: its "Yes, drop it" question is gone, so go back to "Drop this?".
					moveFocus(itemId);
				}
			});
		} catch (error) {
			batch(() => {
				notice.value = { kind: "problem", text: messageOf(error, UNREACHABLE) };
				// Nothing changed and the item is still listed; a failed "Yes, drop it" took its question away.
				if (action === "drop") moveFocus(itemId);
			});
		} finally {
			pressed.value = undefined;
		}
	};

	/**
	 * "Pull now": the server runs the bank pull in the mode Settings say. One press at a time (a second is ignored while one is
	 * on its way, and the server refuses a second within two minutes). Whatever the answer, the page is read again so the run shows.
	 */
	const pullNow = async (): Promise<void> => {
		if (load.value.kind !== "ready" || pulling.value || pressed.value !== undefined) return;
		batch(() => {
			confirming.value = undefined;
			pulling.value = true;
			notice.value = undefined;
			pullNotice.value = { kind: "working", text: "Pulling the bank…" };
		});
		try {
			const result = await source.pullNow();
			const fresh = await refresh();
			const words = result.message;
			batch(() => {
				pullNotice.value =
					result.kind === "done"
						? { kind: "done", text: fresh === undefined ? `${words}${BEHIND}` : words }
						: result.kind === "refused"
							? { kind: "refused", text: words }
							: { kind: "problem", text: words };
				moveFocus("pull-status");
			});
		} catch (error) {
			batch(() => {
				pullNotice.value = { kind: "problem", text: messageOf(error, UNREACHABLE) };
				moveFocus("pull-status");
			});
		} finally {
			pulling.value = false;
		}
	};

	return {
		pulling,
		pullNow,
		load,
		filter,
		historyLimit,
		pressed,
		confirming,
		notice,
		pullNotice,
		focusTarget,
		staleList,
		view,
		start,
		refresh,
		setFilter,
		showMore,
		cancelConfirm,
		press,
	};
}

export type ReconcileController = ReturnType<typeof createReconcileController>;
