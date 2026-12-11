/**
 * The warning flags, as signals: what is raised, Dismiss and its Undo line. The dashboard's Flags card and the Lynx Ledger's
 * line flags share the shape: each page makes one controller from the data source and draws it. It reads and writes only through
 * the source; which flags are raised, in what order and in whose words is core's (`flagsFor`), so nothing here compares or adds money.
 */

import { batch, computed, signal } from "@preact/signals";
import type { Flag, FlagsView } from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";

/** What the controller reads and writes through. */
export type FlagsSource = Pick<DataSource, "flagsSnapshot" | "dismissFlag" | "undoDismissFlag">;

export type FlagsLoad =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly view: FlagsView };

/** The words the cards and lines use (in one place so the tests and the gallery read the same). */
export const FLAG_WORDS = {
	unreadable: "Can't check for flags right now. Check the connection and try again.",
	dismissFailed: "Couldn't dismiss that, so it is still here. Try again.",
	undoFailed: "Couldn't bring that back. Try again.",
	dismissed: (title: string): string => `Dismissed: ${title}.`,
	restored: (title: string): string => `Brought back: ${title}.`,
} as const;

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** A flag dismissed in this visit, kept for its Undo line. */
export interface DismissedLine {
	readonly flag: Flag;
	/** "Dismissed: Bigger than usual." */
	readonly text: string;
}

export function createFlagsController(source: FlagsSource, makeRequestId: () => string = newRequestId) {
	const load = signal<FlagsLoad>({ kind: "loading" });
	/** Flags dismissed in this visit, newest first, each with an Undo. */
	const dismissedLines = signal<readonly DismissedLine[]>([]);
	/** Ids of flags with a press in flight (the buttons wait). */
	const busy = signal<ReadonlySet<string>>(new Set());
	/** The last thing said, for a status line (announced politely). */
	const say = signal("");
	/** A press that failed, so the line can offer to try again. */
	const failure = signal<
		{ readonly flagId: string; readonly kind: "dismiss" | "undo"; readonly text: string } | undefined
	>(undefined);
	/**
	 * Where focus goes after a press (a new `seq` each time, so it moves again): a Dismiss takes its button away, so focus goes to
	 * that flag's Undo; an Undo brings the flag back, so focus goes to the flag's own control.
	 */
	const focus = signal<
		{ readonly where: "undo" | "item"; readonly flagId: string; readonly seq: number } | undefined
	>(undefined);
	let focusSeq = 0;
	const focusOn = (where: "undo" | "item", flagId: string): void => {
		focusSeq += 1;
		focus.value = { where, flagId, seq: focusSeq };
	};
	/** A press that didn't get an answer keeps its request id, so pressing again writes once. */
	const pendingIds = new Map<string, string>();
	const idFor = (kind: string, flagId: string): string => {
		const key = `${kind}:${flagId}`;
		const kept = pendingIds.get(key);
		if (kept !== undefined) return kept;
		const made = makeRequestId();
		pendingIds.set(key, made);
		return made;
	};

	const setBusy = (flagId: string, on: boolean): void => {
		const next = new Set(busy.value);
		if (on) next.add(flagId);
		else next.delete(flagId);
		busy.value = next;
	};

	/** Reads the flags. On a first load or a retry the card says "Checking…" until they arrive. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			load.value = { kind: "ready", view: await source.flagsSnapshot() };
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, FLAG_WORDS.unreadable) };
		}
	};

	/** Reads again without hiding the card. A failure keeps what is on screen. */
	const refresh = async (): Promise<void> => {
		try {
			load.value = { kind: "ready", view: await source.flagsSnapshot() };
		} catch {
			// What is on screen stays: it was right a moment ago.
		}
	};

	const dismiss = async (flag: Flag): Promise<void> => {
		if (busy.value.has(flag.id)) return;
		setBusy(flag.id, true);
		failure.value = undefined;
		try {
			const answer = await source.dismissFlag(flag.id, idFor("dismiss", flag.id));
			pendingIds.delete(`dismiss:${flag.id}`);
			const current = load.value;
			batch(() => {
				if (current.kind === "ready") {
					load.value = {
						kind: "ready",
						view: {
							...current.view,
							flags: current.view.flags.filter((f) => f.id !== flag.id),
							dismissedCount: current.view.dismissedCount + (answer.kind === "done" ? 1 : 0),
						},
					};
				}
				if (answer.kind === "done") {
					const text = FLAG_WORDS.dismissed(flag.title);
					dismissedLines.value = [
						{ flag, text },
						...dismissedLines.value.filter((l) => l.flag.id !== flag.id),
					];
					say.value = text;
					focusOn("undo", flag.id);
				} else {
					say.value = answer.message;
				}
			});
			// A flag the server no longer raises: read again so the card is what the server has.
			if (answer.kind === "unknown") await refresh();
		} catch (error) {
			const text = messageOf(error, FLAG_WORDS.dismissFailed);
			batch(() => {
				say.value = text;
				failure.value = { flagId: flag.id, kind: "dismiss", text };
			});
		} finally {
			setBusy(flag.id, false);
		}
	};

	const undo = async (flagId: string): Promise<void> => {
		const line = dismissedLines.value.find((l) => l.flag.id === flagId);
		if (line === undefined || busy.value.has(flagId)) return;
		setBusy(flagId, true);
		failure.value = undefined;
		try {
			const answer = await source.undoDismissFlag(flagId, idFor("undo", flagId));
			pendingIds.delete(`undo:${flagId}`);
			batch(() => {
				dismissedLines.value = dismissedLines.value.filter((l) => l.flag.id !== flagId);
				say.value = answer.kind === "done" ? FLAG_WORDS.restored(line.flag.title) : answer.message;
			});
			await refresh();
			if (answer.kind === "done") focusOn("item", flagId);
		} catch (error) {
			const text = messageOf(error, FLAG_WORDS.undoFailed);
			batch(() => {
				say.value = text;
				failure.value = { flagId, kind: "undo", text };
			});
		} finally {
			setBusy(flagId, false);
		}
	};

	/** The shown flag that points at this Ledger line (the first one), if any. */
	const forEntry = (entryId: string): Flag | undefined => {
		const current = load.value;
		return current.kind === "ready"
			? current.view.flags.find((f) => f.subject.entryIds.includes(entryId))
			: undefined;
	};

	/** The dismissed line for this Ledger line's flag, so the Ledger can offer Undo where the chip was. */
	const dismissedForEntry = (entryId: string): DismissedLine | undefined =>
		dismissedLines.value.find((l) => l.flag.subject.entryIds.includes(entryId));

	return {
		load,
		start,
		refresh,
		dismiss,
		undo,
		dismissedLines,
		busy,
		say,
		failure,
		focus,
		forEntry,
		dismissedForEntry,
		/** The shown flags (empty until loaded). */
		shown: computed(() => (load.value.kind === "ready" ? load.value.view.flags : [])),
	};
}

export type FlagsController = ReturnType<typeof createFlagsController>;
