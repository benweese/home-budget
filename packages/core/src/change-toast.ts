/**
 * The little notices that follow an edit or a delete ("Saved Graveside." with an Undo button), as pure data. A page offers a
 * change (what happened, and whether it can be undone); this module keeps the stack of notices and says what each one reads.
 * It never undoes anything: the app holds each notice's own way back (the call that reverses the write) and reports how it went
 * as a {@link UndoOutcome}. Nothing here has a clock: a notice stays until it is dismissed, pushed out by newer ones, or its Undo
 * has been tried (WCAG 2.2.1: no timer to beat), so a keyboard or screen reader person always has time to reach it.
 */

/** What happened: the verb a notice starts with. */
export type ChangeKind = "saved" | "deleted";

/** What a page offers: the change, what it was about (may be empty), and whether the person may undo it (`cant` is why not, in words). */
export interface ChangeOffer {
	readonly kind: ChangeKind;
	readonly subject: string;
	readonly undo: "available" | { readonly cant: string };
}

/**
 * How an Undo ended, from the app: the way back worked, was refused in words (it changed since, so it would overwrite someone's
 * work: an answer, final) or failed (no connection: it can be tried again).
 */
export type UndoOutcome =
	| { readonly kind: "undone"; readonly message: string }
	| { readonly kind: "refused"; readonly message: string }
	| { readonly kind: "failed"; readonly message: string };

/** `offered`: Undo is there. `final`: can't be undone, said in words. `undoing`: working. `undone`, `failed`: how it ended. */
export type ChangeToastPhase = "offered" | "final" | "undoing" | "undone" | "failed";

export interface ChangeToast {
	readonly id: number;
	readonly kind: ChangeKind;
	readonly subject: string;
	readonly phase: ChangeToastPhase;
	/** The words on the notice, whole (the Undo and Dismiss buttons are the page's). */
	readonly text: string;
	/** A failed Undo that may be pressed again (it was the connection, not a refusal). */
	readonly canRetry: boolean;
}

export interface ChangeToasts {
	/** The id the next notice gets. */
	readonly next: number;
	/** Oldest first. */
	readonly toasts: readonly ChangeToast[];
}

export type ChangeToastAction =
	| { readonly type: "push"; readonly offer: ChangeOffer }
	| { readonly type: "undoing"; readonly id: number }
	| { readonly type: "result"; readonly id: number; readonly outcome: UndoOutcome }
	| { readonly type: "dismiss"; readonly id: number }
	| { readonly type: "clear" };

/** How many notices are kept: a longer run of changes pushes the oldest out, so the stack never takes over a small screen. */
export const MAX_CHANGE_TOASTS = 3;

/** Said on a notice for a change that has no way back. Never a greyed-out Undo: the words are the answer. */
export const CANT_UNDO_WORDS = "It can't be undone.";

export const emptyChangeToasts: ChangeToasts = { next: 1, toasts: [] };

const verbOf = (kind: ChangeKind): string => (kind === "saved" ? "Saved" : "Deleted");

/** "Saved Graveside." / "Deleted." */
export function changeToastText(kind: ChangeKind, subject: string): string {
	return subject === "" ? `${verbOf(kind)}.` : `${verbOf(kind)} ${subject}.`;
}

const change = (
	stack: ChangeToasts,
	id: number,
	edit: (toast: ChangeToast) => ChangeToast | undefined,
): ChangeToasts => {
	const at = stack.toasts.find((toast) => toast.id === id);
	if (at === undefined) return stack;
	const edited = edit(at);
	if (edited === undefined) return stack;
	return { ...stack, toasts: stack.toasts.map((toast) => (toast.id === id ? edited : toast)) };
};

/** The one transition function: the stack after an action. An action that doesn't apply returns the same stack. */
export function changeToastReduce(stack: ChangeToasts, action: ChangeToastAction): ChangeToasts {
	switch (action.type) {
		case "push": {
			const { offer } = action;
			const base = changeToastText(offer.kind, offer.subject);
			const cant = offer.undo === "available" ? undefined : offer.undo.cant;
			const toast: ChangeToast = {
				id: stack.next,
				kind: offer.kind,
				subject: offer.subject,
				phase: cant === undefined ? "offered" : "final",
				text:
					cant === undefined
						? base
						: cant === ""
							? `${base} ${CANT_UNDO_WORDS}`
							: `${base} ${CANT_UNDO_WORDS} ${cant}`,
				canRetry: false,
			};
			return { next: stack.next + 1, toasts: [...stack.toasts, toast].slice(-MAX_CHANGE_TOASTS) };
		}
		case "undoing":
			return change(stack, action.id, (toast) =>
				toast.phase === "offered" || (toast.phase === "failed" && toast.canRetry)
					? { ...toast, phase: "undoing", text: "Undoing…", canRetry: false }
					: undefined,
			);
		case "result":
			return change(stack, action.id, (toast) => {
				if (toast.phase !== "undoing") return undefined;
				const { outcome } = action;
				return outcome.kind === "undone"
					? { ...toast, phase: "undone", text: `Undone. ${outcome.message}`, canRetry: false }
					: {
							...toast,
							phase: "failed",
							text: `Couldn't undo. ${outcome.message}`,
							canRetry: outcome.kind === "failed",
						};
			});
		case "dismiss":
			return stack.toasts.some((toast) => toast.id === action.id)
				? { ...stack, toasts: stack.toasts.filter((toast) => toast.id !== action.id) }
				: stack;
		case "clear":
			return { ...stack, toasts: [] };
	}
}

/**
 * The notice focus goes to after `id` is dismissed (its buttons are gone): the one that was after it, else the one before it, else
 * nothing (the page takes it back).
 */
export function focusAfterDismiss(stack: ChangeToasts, id: number): number | undefined {
	const at = stack.toasts.findIndex((toast) => toast.id === id);
	if (at < 0) return undefined;
	const before = at === 0 ? undefined : stack.toasts.at(at - 1);
	return (stack.toasts.at(at + 1) ?? before)?.id;
}
