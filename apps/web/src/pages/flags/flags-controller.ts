/**
 * The warning flags, as signals: what is raised, the two answers (It's fine, Remind me in a week) and the Undo line. The dashboard's
 * Flags card and the Lynx Ledger's line flags share the shape: each page makes one controller from the data source and draws it.
 * It reads and writes only through the source; which flags are raised, in what order and in whose words is core's (`flagsFor`), and
 * the day a reminder comes back is core's (`remindInAWeek`), so nothing here compares or adds money or counts days.
 */

import { batch, computed, signal } from "@preact/signals";
import { formatDay, remindInAWeek, type Flag, type FlagsView, type IsoDate } from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { flagsGeneration, readFlagsShared, reportOpenFlags } from "./flags-count.ts";

/** What the controller reads and writes through. */
export type FlagsSource = Pick<DataSource, "flagsSnapshot" | "dismissFlag" | "undoDismissFlag">;

export type FlagsLoad =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly view: FlagsView };

/** The words the cards and lines use (in one place so the tests and the gallery read the same). */
export const FLAG_WORDS = {
	unreadable: "Can't check for flags right now. Check the connection and try again.",
	dismissFailed: "Couldn't save that answer, so the flag is still here. Try again.",
	undoFailed: "Couldn't bring that back. Try again.",
	/** A reminder's day was refused (the page was left open for days): the flags are read again so the next press has today's. */
	remindStale: "That reminder's day is out of date. The flags were checked again: try once more.",
	/** The Undo line after "It's fine". */
	fine: (title: string): string => `It's fine: ${title}.`,
	/** The Undo line after "Remind me in a week", with the day it comes back. */
	reminded: (title: string, comesBackOn: IsoDate): string =>
		`Reminded in a week: ${title}. It comes back on ${formatDay(comesBackOn)}.`,
	restored: (title: string): string => `Brought back: ${title}.`,
} as const;

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** The two answers to a flag: "It's fine" (hidden for good) and "Remind me in a week" (hidden, then raised again). */
export type FlagAnswerKind = "fine" | "week";

/** A flag answered in this visit, kept for its Undo line. */
export interface DismissedLine {
	readonly flag: Flag;
	/** Which answer was given. */
	readonly answer: FlagAnswerKind;
	/** "It's fine: Bigger than usual." or "Reminded in a week: Bigger than usual. It comes back on Sat, Dec 19." */
	readonly text: string;
}

/**
 * `onView` hears every view the controller reads or changes (the sidebar's count of open flags); a gallery or a test that doesn't
 * care leaves it out and it feeds the shell's count, which is what a page wants.
 */
export function createFlagsController(
	source: FlagsSource,
	makeRequestId: () => string = newRequestId,
	onView: (view: FlagsView, since?: number) => void = reportOpenFlags,
) {
	const load = signal<FlagsLoad>({ kind: "loading" });
	/** Flags answered in this visit, newest first, each with an Undo. */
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
	 * Where focus goes after a press (a new `seq` each time, so it moves again): an answer takes its button away, so focus goes to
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

	/** `since` is {@link flagsGeneration} from before the read or press: if the person has changed meanwhile, the count isn't written. */
	const setReady = (view: FlagsView, since: number): void => {
		load.value = { kind: "ready", view };
		onView(view, since);
	};

	/** Reads the flags. On a first load or a retry the card says "Checking…" until they arrive. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		const since = flagsGeneration();
		try {
			setReady(await readFlagsShared(source), since);
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, FLAG_WORDS.unreadable) };
		}
	};

	/** Reads again without hiding the card. A failure keeps what is on screen. */
	const refresh = async (): Promise<void> => {
		const since = flagsGeneration();
		try {
			setReady(await source.flagsSnapshot(), since);
		} catch {
			// What is on screen stays: it was right a moment ago.
		}
	};

	/** The household's day right now, from a fresh read of the flags; `loaded` (the view on screen) when that read fails. */
	const todayFor = async (loaded: IsoDate): Promise<IsoDate> => {
		try {
			return (await source.flagsSnapshot()).today;
		} catch {
			return loaded;
		}
	};

	/** Hides a flag for both people: for good ("fine") or through the 6 days after today ("week"; today is read again first), then raised again. */
	const answer = async (flag: Flag, kind: FlagAnswerKind): Promise<void> => {
		if (busy.value.has(flag.id)) return;
		const current = load.value;
		if (current.kind !== "ready") return;
		const since = flagsGeneration();
		setBusy(flag.id, true);
		failure.value = undefined;
		try {
			// A page left open overnight has an old `today`, so a week would be a day short: ask for today again before counting
			// (one more read). If that read fails, the loaded day is the best there is and the press still goes through.
			const reminder = kind === "week" ? remindInAWeek(await todayFor(current.view.today)) : undefined;
			// A reminder's id is kept for a retry only for the same last day: a retry on a later day is a new press, because the
			// server replays the first answer under an id and would keep the old day.
			const idKey = reminder === undefined ? "dismiss" : `remind@${reminder.hiddenThrough}`;
			const written = await source.dismissFlag(flag.id, idFor(idKey, flag.id), reminder?.hiddenThrough);
			pendingIds.delete(`${idKey}:${flag.id}`);
			const now = load.value;
			batch(() => {
				if (now.kind === "ready") {
					setReady(
						{
							...now.view,
							flags: now.view.flags.filter((f) => f.id !== flag.id),
							dismissedCount: now.view.dismissedCount + (written.kind === "done" ? 1 : 0),
						},
						since,
					);
				}
				if (written.kind === "done") {
					const text =
						reminder === undefined
							? FLAG_WORDS.fine(flag.title)
							: FLAG_WORDS.reminded(flag.title, reminder.comesBackOn);
					dismissedLines.value = [
						{ flag, answer: kind, text },
						...dismissedLines.value.filter((l) => l.flag.id !== flag.id),
					];
					say.value = text;
					focusOn("undo", flag.id);
				} else {
					say.value = written.message;
				}
			});
			// A flag the server no longer raises: read again so the card is what the server has.
			if (written.kind === "unknown") await refresh();
		} catch (error) {
			const stale = kind === "week" && error instanceof DataSourceError && error.status === 400;
			const text = stale ? FLAG_WORDS.remindStale : messageOf(error, FLAG_WORDS.dismissFailed);
			batch(() => {
				say.value = text;
				failure.value = { flagId: flag.id, kind: "dismiss", text };
			});
			if (stale) await refresh();
		} finally {
			setBusy(flag.id, false);
		}
	};

	/** "It's fine": hidden for good. */
	const dismiss = (flag: Flag): Promise<void> => answer(flag, "fine");
	/** "Remind me in a week": hidden through 6 days, raised again on the 7th. */
	const remind = (flag: Flag): Promise<void> => answer(flag, "week");

	const undo = async (flagId: string): Promise<void> => {
		const line = dismissedLines.value.find((l) => l.flag.id === flagId);
		if (line === undefined || busy.value.has(flagId)) return;
		setBusy(flagId, true);
		failure.value = undefined;
		try {
			const written = await source.undoDismissFlag(flagId, idFor("undo", flagId));
			pendingIds.delete(`undo:${flagId}`);
			batch(() => {
				dismissedLines.value = dismissedLines.value.filter((l) => l.flag.id !== flagId);
				say.value = written.kind === "done" ? FLAG_WORDS.restored(line.flag.title) : written.message;
			});
			await refresh();
			if (written.kind === "done") focusOn("item", flagId);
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
		remind,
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
