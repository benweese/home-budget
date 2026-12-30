/**
 * Everything the Reconcile page does, as signals: loading, the run filter, and the buttons on the items that need the
 * admin. It reads and writes only through a {@link DataSource} and hands every rule to `@home-budget/core`
 * (`reconcilePage` words the page; the source runs `planReconcileAction`). Nothing here adds, compares or rounds money.
 * The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	auditFilterOf,
	auditHistoryView,
	bankAccountsView,
	dateInZone,
	HISTORY_PAGE,
	needsItemIds,
	reconcilePage,
	runFailed,
	runFilterOf,
	type AuditFilter,
	type AuditHistoryView,
	type AuditLineFacts,
	type BankAccountsView,
	type ReconcileAction,
	type ReconcilePageView,
	type ReconcileSnapshot,
	type RunFilter,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";

/** Where reading the reconcile results stands. */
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

/** The change history under the page: closed until the admin opens it, then what has been read so far. */
export type ActivityState =
	| { readonly kind: "closed" }
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| {
			readonly kind: "ready";
			readonly lines: readonly AuditLineFacts[];
			readonly total: number;
			readonly hasMore: boolean;
			/** The next page is on its way. */
			readonly loadingMore: boolean;
			/** The next page couldn't be read; what is shown is still right. */
			readonly problem?: string;
	  };

/** Where "Undo the last reconcile" is: not asked, asking "are you sure?", or its answer is on its way. */
export type UndoStep = "idle" | "confirming" | "working";

const UNREADABLE = "Can't load the Bank page right now. Check the connection and try again.";
const ACTIVITY_UNREADABLE = "Can't load the change history right now. Check the connection and try again.";
const UNREACHABLE = "Couldn't reach the server, so nothing changed. Try again.";
const BEHIND = " The list below may be out of date: use Try again to read it again.";

/** What the Undo question says, as one key: the run and what it would take back. A read that changes it closes the question. */
const offerKey = (snapshot: ReconcileSnapshot): string | undefined => {
	const offer = snapshot.undo;
	if (offer?.kind !== "ready") return undefined;
	return [offer.run.runId, offer.revertAdded, offer.revertChanged, offer.leftEdited, offer.leftGone].join(
		"|",
	);
};

const UNDO_CLOSED =
	"Reconcile changed while you were looking, so the question was closed. Read the card and ask again.";

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** The state and actions behind the admin's Reconcile page. */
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
	/** "Undo the last reconcile": where the press is, and what the last one said (in the card's own status box). */
	const undoStep = signal<UndoStep>("idle");
	const undoNotice = signal<Notice | undefined>(undefined);
	/** The change history, its filter, and the read that is current (an older answer that arrives late is dropped). */
	const activity = signal<ActivityState>({ kind: "closed" });
	const activityFilter = signal<AuditFilter>("all");
	let activityRead = 0;
	/** The request id of an undo press that hasn't been answered yet: a retry reuses it, so it writes once. */
	let undoRequestId: string | undefined;
	/** The offer the open question was asked about (see `offerKey`), and the run it names. */
	let askedKey: string | undefined;
	let askedRun: string | undefined;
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

	/** The connected accounts in words. A newest run that failed checked none of them. */
	const bankView = (snapshot: ReconcileSnapshot): BankAccountsView => {
		const newest = snapshot.runs.at(0);
		return bankAccountsView(snapshot.bankAccounts, {
			now: source.now(),
			timeZone: snapshot.timeZone,
			mode: snapshot.mode,
			pullFailed: newest !== undefined && runFailed(newest),
		});
	};

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	/**
	 * A read that changed what "Undo the last reconcile" would do closes its open question (the Yes button would otherwise answer
	 * words the admin never read). Focus goes to the card's status box: the button that had it is gone.
	 */
	const settleUndo = (snapshot: ReconcileSnapshot): void => {
		if (undoStep.value !== "confirming" || offerKey(snapshot) === askedKey) return;
		undoRequestId = undefined;
		askedKey = undefined;
		askedRun = undefined;
		undoStep.value = "idle";
		undoNotice.value = { kind: "refused", text: UNDO_CLOSED };
		moveFocus("undo-status");
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const snapshot = await source.reconcileSnapshot();
			batch(() => {
				load.value = { kind: "ready", snapshot };
				staleList.value = false;
				settleUndo(snapshot);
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
				settleUndo(snapshot);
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
		if (
			current.kind !== "ready" ||
			pressed.value !== undefined ||
			pulling.value ||
			undoStep.value === "working"
		)
			return;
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

	/** Reads a page of the change history: the first page again (a new filter, or after an undo) or the next one. */
	const readActivity = async (more: boolean): Promise<void> => {
		const current = activity.value;
		if (more && current.kind !== "ready") return;
		const read = ++activityRead;
		const have = more && current.kind === "ready" ? current.lines : [];
		batch(() => {
			if (current.kind === "ready" && more) {
				activity.value = { ...current, loadingMore: true };
			} else {
				activity.value = { kind: "loading" };
			}
		});
		try {
			const page = await source.auditHistory({ area: activityFilter.value, skip: have.length });
			if (read !== activityRead) return;
			activity.value = {
				kind: "ready",
				lines: [...have, ...page.lines],
				total: page.total,
				hasMore: page.hasMore,
				loadingMore: false,
			};
		} catch (error) {
			if (read !== activityRead) return;
			const message = messageOf(error, ACTIVITY_UNREADABLE);
			activity.value =
				more && current.kind === "ready"
					? { ...current, loadingMore: false, problem: message }
					: { kind: "error", message };
		}
	};

	/** The history is read the first time it is opened (a closed fold costs nothing). */
	const openActivity = (): void => {
		if (activity.value.kind === "closed") void readActivity(false);
	};

	const setActivityFilter = (value: string): void => {
		activityFilter.value = auditFilterOf(value);
		void readActivity(false);
	};

	const moreActivity = (): void => {
		void readActivity(true);
	};

	const retryActivity = (): void => {
		void readActivity(false);
	};

	/** The history in words, on the household's clock. Always built from what has been read so far. */
	const activityView = (timeZone: string): AuditHistoryView | undefined => {
		const state = activity.value;
		if (state.kind !== "ready") return undefined;
		return auditHistoryView(
			{ lines: state.lines, total: state.total, hasMore: state.hasMore },
			activityFilter.value,
			source.now(),
			timeZone,
		);
	};

	/** The first press of "Undo the last reconcile" only asks. Focus goes to the safe answer. */
	const askUndo = (): void => {
		if (
			load.value.kind !== "ready" ||
			undoStep.value !== "idle" ||
			pressed.value !== undefined ||
			pulling.value
		) {
			return;
		}
		const snapshot = load.value.snapshot;
		const offered = snapshot.undo;
		// Only a ready offer has a question to ask.
		if (offered?.kind !== "ready") return;
		askedKey = offerKey(snapshot);
		askedRun = offered.run.runId;
		batch(() => {
			undoNotice.value = undefined;
			undoStep.value = "confirming";
			moveFocus("undo-no");
		});
	};

	const cancelUndo = (): void => {
		batch(() => {
			undoStep.value = "idle";
			moveFocus("undo-ask");
		});
	};

	/** "Yes, undo it": one press, one request id until the server answers. The page is read again either way. */
	const confirmUndo = async (): Promise<void> => {
		if (load.value.kind !== "ready" || undoStep.value !== "confirming" || askedRun === undefined) return;
		const runId = askedRun;
		const requestId = undoRequestId ?? makeRequestId();
		undoRequestId = requestId;
		batch(() => {
			undoStep.value = "working";
			undoNotice.value = { kind: "working", text: "Undoing…" };
		});
		try {
			const result = await source.reconcileUndo({ requestId, runId });
			// Answered (done or refused): the next press is a new one.
			undoRequestId = undefined;
			const fresh = await refresh();
			const words = result.message;
			batch(() => {
				undoNotice.value =
					result.kind === "done"
						? { kind: "done", text: fresh === undefined ? `${words}${BEHIND}` : words }
						: { kind: "refused", text: words };
				undoStep.value = "idle";
				moveFocus("undo-status");
			});
			// The new line (the undo itself) belongs at the top of the history, if it is open.
			if (activity.value.kind !== "closed") void readActivity(false);
		} catch (error) {
			batch(() => {
				undoNotice.value = { kind: "problem", text: messageOf(error, UNREACHABLE) };
				// Nothing changed: back to the question, so the same press can be tried again with its own id.
				undoStep.value = "confirming";
				moveFocus("undo-status");
			});
		}
	};

	return {
		undoStep,
		undoNotice,
		askUndo,
		cancelUndo,
		confirmUndo,
		activity,
		activityFilter,
		activityView,
		openActivity,
		setActivityFilter,
		moreActivity,
		retryActivity,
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
		bankView,
		start,
		refresh,
		setFilter,
		showMore,
		cancelConfirm,
		press,
	};
}

/** What the Reconcile page is wired to. */
export type ReconcileController = ReturnType<typeof createReconcileController>;
