/**
 * The notices that follow an edit or a delete ("Saved Graveside." with Undo): one signal holding core's stack
 * (`changeToastReduce`), and the way back each notice carries. A page calls {@link announceChange} once a write worked, with a call
 * that reverses it (always through the data source's own writes, never a second kind of write), or says it can't be undone. The
 * host (`ToastHost`) draws the stack once for the whole app, so no page draws its own box.
 *
 * Nothing here has a timer: a notice stays until it is dismissed, pushed out by newer ones, or its Undo has been tried.
 */

import { signal } from "@preact/signals";
import {
	changeToastReduce,
	emptyChangeToasts,
	focusAfterDismiss,
	type ChangeKind,
	type ChangeToasts,
	type UndoOutcome,
} from "@home-budget/core";
import { DataSourceError } from "../data/data-source.ts";
import { TOAST_WORDS } from "./toast-words.ts";

/** The call that reverses a write. It answers how it went; a thrown error is read as a failure to try again. */
export type WayBack = () => Promise<UndoOutcome>;

/** What a page says about a write that worked: a way back, or `{ cant }` (why not, in words; may be empty). */
export type ChangeUndo = WayBack | { readonly cant: string };

export const changeToasts = signal<ChangeToasts>(emptyChangeToasts);

/** Where focus goes next (a notice's button, or the page when none is left); counts up so the same place is asked for again. */
export const toastFocus = signal<{ readonly id: number | undefined; readonly seq: number }>({
	id: undefined,
	seq: 0,
});

const waysBack = new Map<number, WayBack>();
let seq = 0;

const moveFocus = (id: number | undefined): void => {
	seq += 1;
	toastFocus.value = { id, seq };
};

/** Forgets the way back of every notice that is no longer in the stack. */
const tidy = (): void => {
	const kept = new Set(changeToasts.value.toasts.map((toast) => toast.id));
	for (const id of [...waysBack.keys()]) if (!kept.has(id)) waysBack.delete(id);
};

/** Says a write worked. Returns the notice's id. */
export function announceChange(kind: ChangeKind, subject: string, undo: ChangeUndo): number {
	const id = changeToasts.value.next;
	changeToasts.value = changeToastReduce(changeToasts.value, {
		type: "push",
		offer: { kind, subject, undo: typeof undo === "function" ? "available" : undo },
	});
	if (typeof undo === "function") waysBack.set(id, undo);
	tidy();
	return id;
}

/** A press on a notice's Undo. A second press while it works does nothing. */
export async function pressUndo(id: number): Promise<void> {
	const way = waysBack.get(id);
	if (way === undefined) return;
	const before = changeToasts.value;
	changeToasts.value = changeToastReduce(before, { type: "undoing", id });
	if (changeToasts.value === before) return;
	let outcome: UndoOutcome;
	try {
		outcome = await way();
	} catch (error) {
		outcome = {
			kind: "failed",
			message: error instanceof DataSourceError && error.message !== "" ? error.message : FAILED_WORDS,
		};
	}
	changeToasts.value = changeToastReduce(changeToasts.value, { type: "result", id, outcome });
	if (outcome.kind === "undone") waysBack.delete(id);
	// The Undo button leaves with its words: the notice's Dismiss button is where the answer is.
	moveFocus(id);
}

/** Dismisses one notice; focus goes to the next one, or back to the page. */
export function dismissToast(id: number): void {
	const after = focusAfterDismiss(changeToasts.value, id);
	changeToasts.value = changeToastReduce(changeToasts.value, { type: "dismiss", id });
	waysBack.delete(id);
	moveFocus(after);
}

/** For the tests and the gallery: an empty stack. */
export function clearToasts(): void {
	changeToasts.value = changeToastReduce(changeToasts.value, { type: "clear" });
	waysBack.clear();
}

export const FAILED_WORDS = "No connection. Try again.";

/**
 * How the answer to a reversing write reads as the notice's outcome. `worked` are the answer kinds that mean it went through
 * (`saved`, `ended` ...): they say `done`. A changed row and a missing one have the shared words; any other refusal says its own
 * `message` when it has one (the server's words for the field), else the shared "no longer allowed".
 */
export function outcomeOfResult(
	result: { readonly kind: string },
	done: string,
	worked: readonly string[],
): UndoOutcome {
	if (worked.includes(result.kind)) return { kind: "undone", message: done };
	if (result.kind === "stale") return { kind: "refused", message: TOAST_WORDS.changedSince };
	if (result.kind === "gone") return { kind: "refused", message: TOAST_WORDS.gone };
	// A refusal that names its fields (`errors` and `first`) says the first field's own words.
	const first =
		"errors" in result && "first" in result && typeof result.first === "string" && isTextMap(result.errors)
			? result.errors[result.first]
			: undefined;
	const said =
		first !== undefined && first !== ""
			? first
			: "message" in result && typeof result.message === "string" && result.message !== ""
				? result.message
				: undefined;
	return { kind: "refused", message: said ?? TOAST_WORDS.refused };
}

const isTextMap = (value: unknown): value is Readonly<Record<string, string | undefined>> =>
	typeof value === "object" && value !== null;
