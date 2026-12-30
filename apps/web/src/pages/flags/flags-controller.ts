/**
 * The warning flags, as signals: what is raised, the two answers (It's fine, Remind me in a week) and the Undo line. The dashboard's
 * To do card and the Lynx Ledger's line flags share the shape: each page makes one controller from the data source and draws it.
 * It reads and writes only through the source; which flags are raised, in what order and in whose words is core's (`flagsFor`), and
 * the day a reminder comes back is core's (`remindInAWeek`), so nothing here compares or adds money or counts days.
 */

import { batch, computed, signal } from "@preact/signals";
import {
	endDayFor,
	formatDay,
	formatMoney,
	recurringBasis,
	dueRemindersForFlags,
	remindInAWeek,
	reminderSnoozeRequest,
	reminderUnsnoozeRequest,
	retirementReminder,
	ruleAmountRequest,
	type Flag,
	type FlagsReminderRow,
	type FlagsRemindersView,
	type FlagsView,
	type IsoDate,
	type RemindersData,
	type RetirementReminder,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import {
	readRemindersShared,
	remindersGeneration,
	reportDueReminders,
} from "../reminders/reminders-count.ts";
import { flagsGeneration, readFlagsShared, reportOpenFlags } from "./flags-count.ts";

/** What the controller reads and writes through. */
export type FlagsSource = Pick<
	DataSource,
	"flagsSnapshot" | "dismissFlag" | "undoDismissFlag" | "markEntryForLater"
> &
	/** A Member's "Ask the admin to update it" on a price that went up (MR-282) needs this; a source without it offers no such button. */
	Partial<Pick<DataSource, "askAdminToUpdateFlag">> &
	/** The admin's "Yes, update the recurring amount" on a price that went up (MR-256), and "Yes, it ended" on a bill that probably ended (MR-390), need these; a source without them offers no such button. */
	Partial<Pick<DataSource, "session" | "recurringSnapshot" | "saveRecurring" | "endRecurring">> &
	/** The To do card (MR-475) reads the household's reminders, and ticks or moves one; a source without them shows none. */
	Partial<Pick<DataSource, "reminders" | "setReminderDone" | "saveReminder">> &
	/** The same section asks the admin for this year's Social Security estimates (MR-548); a source without it asks nothing. */
	Partial<Pick<DataSource, "retirement">>;

/** A reminder ticked off or moved in this visit, kept for its Undo line. */
export interface ReminderLine {
	readonly row: FlagsReminderRow;
	/** The day "Remind me in a week" moved it to; absent when it was ticked off. */
	readonly movedTo?: IsoDate;
	readonly text: string;
}

/** A source that can read the reminders. */
const readsReminders = (source: FlagsSource): source is FlagsSource & Pick<DataSource, "reminders"> =>
	source.reminders !== undefined;

/** Where reading the warning flags stands. */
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
	/** The Undo line after "Mark done" on a reminder. */
	done: (text: string): string => `Done: ${text}.`,
	/** The Undo line after "Remind me in a week" on a reminder, with the day it now has. */
	moved: (text: string, day: IsoDate): string => `Moved to ${formatDay(day)}: ${text}.`,
	/** A moved reminder undone that falls past the card's five. */
	backInReminders: (text: string): string => `Brought back: ${text}. It is due today, listed in Reminders.`,
	reminderFailed: "Couldn't save that, so the reminder is still here. Try again.",
	/** The Edit form's "Look at this later" line after a mark is put on, and after it is taken off. */
	markedOn: "Marked to look at later. It shows on the To do card and under the line.",
	markedOff: "The mark is off. Nothing about the transaction changed.",
	markFailed: "Couldn't save the mark, so nothing changed. Try again.",
	/** The line after "Yes, update the recurring amount": nothing to undo here, the Recurring page changes it back. */
	ruleUpdated: (name: string, chargeCents: number, from: IsoDate): string =>
		`${name} is now ${formatMoney(chargeCents)} from ${formatDay(from)}. To change it back, use the Recurring page.`,
	/** The line (and the status) after a Member's "Ask the admin to update it": it stays on the flag, for both people. */
	askedYou: "You asked the admin to update the recurring amount.",
	/** What the admin reads on the flag a Member asked about, and what another Member reads. */
	askedAdmin: (name: string): string => `${name} asked you to update the recurring amount.`,
	askedOther: (name: string): string => `${name} asked the admin to update the recurring amount.`,
	askFailed: "Couldn't ask the admin, so nothing was sent. Try again.",
	ruleRefused: (why: string): string => `Couldn't update the recurring amount, so nothing changed. ${why}`,
	ruleFailed: "Couldn't update the recurring amount, so nothing changed. Try again.",
	ruleStale: "That recurring item changed or is gone, so nothing was saved. The flags were checked again.",
	/** The line after "Yes, it ended" on a bill that probably ended: nothing to undo here, the Recurring page clears the last day. */
	ended: (name: string, last: IsoDate): string =>
		`${name} now ends on ${formatDay(last)}. To bring it back, clear its last day on the Recurring page.`,
	endRefused: (why: string): string => `Couldn't give it a last day, so nothing changed. ${why}`,
	endFailed: "Couldn't give it a last day, so nothing changed. Try again.",
} as const;

/** A recurring amount updated in this visit: the line that says so (it has no Undo). */
export interface RuleLine {
	readonly flagId: string;
	readonly text: string;
}

/** What the Edit form's "Look at this later" line says about the last press for one Ledger line. */
export interface MarkStatus {
	readonly entryId: string;
	readonly text: string;
	/** The press didn't go through: the words say so (and an icon repeats it). */
	readonly failed: boolean;
}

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
	/**
	 * The open reminders that are due or overdue (MR-475), once {@link startReminders} has read them; `undefined` while the read is
	 * out, when it failed, when this source has none to read, and when nothing is due: the card then draws no section.
	 */
	const dueReminders = signal<FlagsRemindersView | undefined>(undefined);
	/** This year's Social Security estimates are still to be entered (MR-548): the admin's, read with the reminders. */
	const retirementNudge = signal<RetirementReminder | undefined>(undefined);
	/** Reminders ticked off or moved in this visit, newest first, each with an Undo. */
	const reminderLines = signal<readonly ReminderLine[]>([]);
	/** False while the reminders read is out or after it failed: the card then doesn't claim there is nothing to do. */
	const remindersKnown = signal(true);
	/** A reminder brought back that falls past the card's cap: the line that says where it went. */
	const reminderBack = signal<{ readonly id: string; readonly text: string } | undefined>(undefined);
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
		| {
				readonly where: "undo" | "item" | "rule" | "ask" | "failure";
				readonly flagId: string;
				readonly seq: number;
		  }
		| undefined
	>(undefined);
	/** Whether this person may change the Recurring page's amount (an admin, on a source that can). Read when the flags start. */
	const canChangeRule = signal(false);
	/** Whether this person may give a Recurring item a last day (an admin, on a source that can): "Yes, it ended" on a bill that probably ended. */
	const canEndRule = signal(false);
	/** Whether this person is a Member on a source that can ask the admin (the "Ask the admin to update it" button). Read when the flags start. */
	const canAsk = signal(false);
	/** Whether the signed-in person is the admin (so the line on an asked flag says "Morticia asked you"); false until the session is read. */
	const isAdmin = signal(false);
	/** Recurring amounts updated in this visit, newest first. */
	const ruleLines = signal<readonly RuleLine[]>([]);
	/** Ledger lines with a mark press in flight (their button waits), and what the last press for a line said. */
	const markBusy = signal<ReadonlySet<string>>(new Set());
	const markStatus = signal<MarkStatus | undefined>(undefined);
	/**
	 * What the server last answered for a line's mark, until the flags are read again (every good read replaces it): the answer says
	 * the new state, so the state line agrees with the status line even when the read after the press fails.
	 */
	const markSaid = signal<ReadonlyMap<string, boolean>>(new Map());
	let focusSeq = 0;
	const focusOn = (where: "undo" | "item" | "rule" | "ask" | "failure", flagId: string): void => {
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

	const readRole = async (): Promise<void> => {
		if (source.session === undefined) return;
		try {
			const role = (await source.session()).role;
			batch(() => {
				isAdmin.value = role === "admin";
				canChangeRule.value =
					role === "admin" && source.recurringSnapshot !== undefined && source.saveRecurring !== undefined;
				canEndRule.value =
					role === "admin" && source.recurringSnapshot !== undefined && source.endRecurring !== undefined;
				canAsk.value = role !== "admin" && source.askAdminToUpdateFlag !== undefined;
			});
		} catch {
			batch(() => {
				isAdmin.value = false;
				canChangeRule.value = false;
				canEndRule.value = false;
				canAsk.value = false;
			});
		}
	};

	/** Reads the flags. On a first load or a retry the card says "Checking…" until they arrive. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		void readRole();
		const since = flagsGeneration();
		try {
			setReady(await readFlagsShared(source), since);
			markSaid.value = new Map();
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, FLAG_WORDS.unreadable) };
		}
	};

	/** A read that fails says nothing: the Retirement page shows the same reminder and its own words for a failure. */
	const readRetirementNudge = async (): Promise<void> => {
		retirementNudge.value = undefined;
		if (source.retirement === undefined) return;
		try {
			const response = await source.retirement();
			retirementNudge.value = response.canEdit ? retirementReminder(response.snapshot) : undefined;
		} catch {
			retirementNudge.value = undefined;
		}
	};

	/** The household's day of the latest reminders read, for a card left open overnight. */
	let remindersDay: IsoDate | undefined;

	/** Takes a read of the reminders: the card's due rows and the sidebar's count. */
	const takeReminders = (data: RemindersData, since: number): void => {
		if (since !== remindersGeneration()) return;
		reportDueReminders(data, since);
		remindersDay = data.today;
		remindersKnown.value = true;
		const view = dueRemindersForFlags(data.reminders, data.today);
		dueReminders.value = view.rows.length === 0 ? undefined : view;
	};

	/**
	 * Reads the reminders for the To do card (the dashboard's only: a Ledger line has no use for them). It joins a read that is
	 * already out (the shell's, for the sidebar's count). A failure shows nothing and says nothing: the Reminders page has its own
	 * words for it.
	 */
	const startReminders = async (): Promise<void> => {
		void readRetirementNudge();
		dueReminders.value = undefined;
		if (!readsReminders(source)) return;
		remindersKnown.value = false;
		const since = remindersGeneration();
		try {
			takeReminders(await readRemindersShared(source), since);
		} catch {
			dueReminders.value = undefined;
		}
	};

	/** Reads the reminders afresh after a press. A failure keeps what is on screen. */
	const refreshReminders = async (): Promise<void> => {
		if (!readsReminders(source)) return;
		const since = remindersGeneration();
		try {
			takeReminders(await source.reminders(), since);
		} catch {
			// What is on screen stays.
		}
	};

	/** The household's day right now, from a fresh read of the reminders; the last one read when that fails. */
	const reminderDay = async (): Promise<IsoDate | undefined> => {
		if (!readsReminders(source)) return remindersDay;
		try {
			return (await source.reminders()).today;
		} catch {
			return remindersDay;
		}
	};

	const failed = (id: string, kind: "dismiss" | "undo", text: string): void => {
		batch(() => {
			say.value = text;
			failure.value = { flagId: id, kind, text };
		});
	};

	const isListed = (id: string): boolean => dueReminders.value?.rows.some((r) => r.id === id) === true;

	/** A refused press: its words stay on screen, and focus goes to them when the row they were about has left the list. */
	const refused = async (id: string, kind: "dismiss" | "undo", text: string): Promise<void> => {
		failed(id, kind, text);
		await refreshReminders();
		if (!isListed(id)) focusOn("failure", id);
	};

	/** A reminder leaves the list at once, with its Undo line and focus on it. */
	const putAway = (line: ReminderLine): void => {
		const due = dueReminders.value;
		batch(() => {
			if (due !== undefined) {
				dueReminders.value = { ...due, rows: due.rows.filter((r) => r.id !== line.row.id) };
			}
			reminderLines.value = [line, ...reminderLines.value.filter((l) => l.row.id !== line.row.id)];
			reminderBack.value = undefined;
			say.value = line.text;
			focusOn("undo", line.row.id);
		});
	};

	/** "Mark done" on a due reminder. */
	const reminderDone = async (row: FlagsReminderRow): Promise<void> => {
		if (source.setReminderDone === undefined || busy.value.has(row.id)) return;
		setBusy(row.id, true);
		failure.value = undefined;
		try {
			const result = await source.setReminderDone(row.id, { requestId: idFor("done", row.id), done: true });
			pendingIds.delete(`done:${row.id}`);
			if (result.kind === "done") {
				putAway({ row, text: FLAG_WORDS.done(row.text) });
				await refreshReminders();
			} else await refused(row.id, "dismiss", result.message);
		} catch (error) {
			failed(row.id, "dismiss", messageOf(error, FLAG_WORDS.reminderFailed));
		} finally {
			setBusy(row.id, false);
		}
	};

	/** "Remind me in a week" on a due reminder: its day moves to a week from today. */
	const reminderSnooze = async (row: FlagsReminderRow): Promise<void> => {
		if (source.saveReminder === undefined || busy.value.has(row.id)) return;
		setBusy(row.id, true);
		failure.value = undefined;
		try {
			const today = await reminderDay();
			if (today === undefined) return;
			const request = reminderSnoozeRequest(row, today);
			// The id is kept for a retry only for the same day, as for a flag's reminder.
			const idKey = `move@${request.date}`;
			const result = await source.saveReminder({ ...request, requestId: idFor(idKey, row.id) });
			pendingIds.delete(`${idKey}:${row.id}`);
			if (result.kind === "saved") {
				putAway({ row, movedTo: request.date, text: FLAG_WORDS.moved(row.text, request.date) });
			} else {
				failed(row.id, "dismiss", result.kind === "refused" ? FLAG_WORDS.reminderFailed : result.message);
			}
			await refreshReminders();
		} catch (error) {
			failed(row.id, "dismiss", messageOf(error, FLAG_WORDS.reminderFailed));
		} finally {
			setBusy(row.id, false);
		}
	};

	/** The Undo of either press on a reminder. */
	const reminderUndo = async (id: string): Promise<void> => {
		const line = reminderLines.value.find((l) => l.row.id === id);
		if (line === undefined || busy.value.has(id)) return;
		setBusy(id, true);
		failure.value = undefined;
		try {
			let refusal: string | undefined;
			if (line.movedTo === undefined) {
				if (source.setReminderDone === undefined) return;
				const result = await source.setReminderDone(id, { requestId: idFor("undone", id), done: false });
				pendingIds.delete(`undone:${id}`);
				if (result.kind !== "done") refusal = result.message;
			} else {
				if (source.saveReminder === undefined) return;
				const today = await reminderDay();
				if (today === undefined) return;
				const request = reminderUnsnoozeRequest(line.row, line.movedTo, today);
				const idKey = `unmove@${request.date}`;
				const result = await source.saveReminder({ ...request, requestId: idFor(idKey, id) });
				pendingIds.delete(`${idKey}:${id}`);
				if (result.kind !== "saved") {
					refusal = result.kind === "refused" ? FLAG_WORDS.undoFailed : result.message;
				}
			}
			reminderLines.value = reminderLines.value.filter((l) => l.row.id !== id);
			if (refusal !== undefined) {
				await refused(id, "undo", refusal);
				return;
			}
			say.value = FLAG_WORDS.restored(line.row.text);
			await refreshReminders();
			// Due today now, so with many due it can sort past the card's five: say where it is, and put focus there.
			if (line.movedTo !== undefined && !isListed(id)) {
				reminderBack.value = { id, text: FLAG_WORDS.backInReminders(line.row.text) };
			}
			focusOn("item", id);
		} catch (error) {
			failed(id, "undo", messageOf(error, FLAG_WORDS.undoFailed));
		} finally {
			setBusy(id, false);
		}
	};

	/** Reads again without hiding the card. A failure keeps what is on screen. */
	const refresh = async (): Promise<void> => {
		const since = flagsGeneration();
		try {
			setReady(await source.flagsSnapshot(), since);
			markSaid.value = new Map();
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

	/**
	 * "Yes, update the recurring amount" on a price that went up (MR-256), the admin's only: the same save the Recurring page
	 * sends for a new amount (core's `ruleAmountRequest`), so the old row ends the day before, the new one starts on the charge's day
	 * and the audit line is the page's own. The flag is then answered (it has been dealt with) and the flags are read again.
	 */
	const updateRule = async (flag: Flag): Promise<void> => {
		const facts = flag.facts;
		if (facts.rule !== "price-up" || busy.value.has(flag.id) || !canChangeRule.value) return;
		const { recurringSnapshot, saveRecurring } = source;
		if (recurringSnapshot === undefined || saveRecurring === undefined) return;
		setBusy(flag.id, true);
		failure.value = undefined;
		try {
			const snapshot = await recurringSnapshot.call(source);
			const record = snapshot.items.find((item) => item.id === facts.recurringId);
			if (record === undefined) {
				batch(() => {
					say.value = FLAG_WORDS.ruleStale;
					failure.value = { flagId: flag.id, kind: "dismiss", text: FLAG_WORDS.ruleStale };
				});
				await refresh();
				return;
			}
			const request = ruleAmountRequest(record, facts.chargeCents, flag.date, snapshot.today);
			const result = await saveRecurring.call(source, { ...request, requestId: idFor("rule", flag.id) });
			pendingIds.delete(`rule:${flag.id}`);
			if (result.kind !== "saved") {
				// A refusal says why (for example the item ended before today): the person is told, not left with "Try again".
				const why = result.kind === "refused" ? result.errors[result.first] : undefined;
				const text =
					result.kind === "refused"
						? why === undefined
							? FLAG_WORDS.ruleFailed
							: FLAG_WORDS.ruleRefused(why)
						: FLAG_WORDS.ruleStale;
				batch(() => {
					say.value = text;
					failure.value = { flagId: flag.id, kind: "dismiss", text };
				});
				await refresh();
				return;
			}
			// The rule now says what the bank charged: the price flag is dealt with, so it leaves (no Undo line, the Recurring page changes it back).
			try {
				await source.dismissFlag(flag.id, idFor("ruledone", flag.id));
			} catch {
				// Left on the card if this fails: the amount is saved, and "No, just this time" still works.
			} finally {
				pendingIds.delete(`ruledone:${flag.id}`);
			}
			const text = FLAG_WORDS.ruleUpdated(flag.name ?? "The bill", facts.chargeCents, request.schedule.start);
			batch(() => {
				ruleLines.value = [{ flagId: flag.id, text }, ...ruleLines.value.filter((l) => l.flagId !== flag.id)];
				say.value = text;
			});
			await refresh();
			focusOn("rule", flag.id);
		} catch (error) {
			const text = messageOf(error, FLAG_WORDS.ruleFailed);
			batch(() => {
				say.value = text;
				failure.value = { flagId: flag.id, kind: "dismiss", text };
			});
		} finally {
			setBusy(flag.id, false);
		}
	};

	/**
	 * "Yes, it ended" on a bill that probably ended (MR-390), the admin's only: the Recurring page's own End save, with the last day
	 * the day before the first one missed (core's `endDayFor`). The item then has a last day, so the rules stop raising the flag by
	 * themselves (no answer is written) and the flags are read again. A refusal says why; a changed or missing item is read again.
	 */
	const endRule = async (flag: Flag): Promise<void> => {
		const facts = flag.facts;
		if (facts.rule !== "probably-ended" || busy.value.has(flag.id) || !canEndRule.value) return;
		const { recurringSnapshot, endRecurring } = source;
		if (recurringSnapshot === undefined || endRecurring === undefined) return;
		setBusy(flag.id, true);
		failure.value = undefined;
		const fail = async (text: string): Promise<void> => {
			batch(() => {
				say.value = text;
				failure.value = { flagId: flag.id, kind: "dismiss", text };
			});
			await refresh();
		};
		try {
			const snapshot = await recurringSnapshot.call(source);
			const record = snapshot.items.find((item) => item.id === facts.recurringId);
			if (record === undefined) {
				await fail(FLAG_WORDS.ruleStale);
				return;
			}
			const last = endDayFor(record, facts.firstScheduledDate);
			const result = await endRecurring.call(
				source,
				record.id,
				idFor("end", flag.id),
				recurringBasis(record),
				last,
			);
			pendingIds.delete(`end:${flag.id}`);
			if (result.kind === "ended") {
				const text = FLAG_WORDS.ended(flag.name ?? "The bill", last);
				batch(() => {
					ruleLines.value = [
						{ flagId: flag.id, text },
						...ruleLines.value.filter((l) => l.flagId !== flag.id),
					];
					say.value = text;
				});
				await refresh();
				focusOn("rule", flag.id);
			} else if (result.kind === "refused") {
				await fail(FLAG_WORDS.endRefused(result.message));
			} else {
				await fail(FLAG_WORDS.ruleStale);
			}
		} catch (error) {
			await fail(messageOf(error, FLAG_WORDS.endFailed));
		} finally {
			setBusy(flag.id, false);
		}
	};

	/**
	 * A Member's "Ask the admin to update it" on a price that went up (MR-282): one press, kept once per flag by the server (a second
	 * press, by anyone, writes nothing), and the flag then says "You asked the admin to update the recurring amount." to them and
	 * "Morticia asked you to update the recurring amount." to the admin. It changes nothing on the Recurring page. A press that
	 * fails keeps its request id, so pressing again writes once. The flags are read again so the line is what the server has, and
	 * focus goes to that line (the press took its own button away).
	 */
	const askAdmin = async (flag: Flag): Promise<void> => {
		const ask = source.askAdminToUpdateFlag;
		if (flag.facts.rule !== "price-up" || flag.asked !== undefined || busy.value.has(flag.id)) return;
		if (ask === undefined || !canAsk.value) return;
		setBusy(flag.id, true);
		failure.value = undefined;
		try {
			const written = await ask.call(source, flag.id, idFor("ask", flag.id));
			pendingIds.delete(`ask:${flag.id}`);
			say.value = written.kind === "done" ? FLAG_WORDS.askedYou : written.message;
			await refresh();
			if (written.kind === "done") focusOn("ask", flag.id);
		} catch (error) {
			const text = messageOf(error, FLAG_WORDS.askFailed);
			batch(() => {
				say.value = text;
				failure.value = { flagId: flag.id, kind: "dismiss", text };
			});
		} finally {
			setBusy(flag.id, false);
		}
	};

	/** What the line on an asked flag says to this person, or none when nobody asked. */
	const askedText = (flag: Flag): string | undefined => {
		const asked = flag.asked;
		if (asked === undefined) return undefined;
		if (asked.byYou) return FLAG_WORDS.askedYou;
		return isAdmin.value ? FLAG_WORDS.askedAdmin(asked.byName) : FLAG_WORDS.askedOther(asked.byName);
	};

	/** The shown flags that point at this Ledger line, highest first (a marked line can carry its mark and a flag the rules raised). */
	const forEntry = (entryId: string): readonly Flag[] => {
		const current = load.value;
		return current.kind === "ready"
			? current.view.flags.filter((f) => f.subject.entryIds.includes(entryId))
			: [];
	};

	/** The answered flags of this Ledger line, so the Ledger can offer Undo where the chip was. */
	const dismissedForEntry = (entryId: string): readonly DismissedLine[] =>
		dismissedLines.value.filter((l) => l.flag.subject.entryIds.includes(entryId));

	/**
	 * Whether the flags read says this Ledger line carries a "look at this later" mark: true, false, or none while the flags are not
	 * read (the Edit form then draws no button: the state is not known, and a button that says the wrong thing is worse than none).
	 */
	const isMarked = (entryId: string): boolean | undefined => {
		const current = load.value;
		if (current.kind !== "ready") return undefined;
		return markSaid.value.get(entryId) ?? current.view.markedEntryIds.includes(entryId);
	};

	/**
	 * Puts the mark on a Ledger line or takes it off (MR-248), for both people. It never changes the line. Then the flags are read
	 * again, so the card, the line's chip and the sidebar's count say what the server has. A press that fails keeps its request id, so
	 * pressing again writes once. Focus stays where it is: the button is the same button with other words. The status and the state
	 * line both come from the answer, so if the read after the press fails they still agree (the next read sets the state right).
	 */
	const setMark = async (entryId: string, marked: boolean): Promise<void> => {
		if (markBusy.value.has(entryId) || load.value.kind !== "ready") return;
		markBusy.value = new Set(markBusy.value).add(entryId);
		const kind = marked ? "mark" : "unmark";
		try {
			const answer = await source.markEntryForLater(entryId, marked, idFor(kind, entryId));
			pendingIds.delete(`${kind}:${entryId}`);
			batch(() => {
				markStatus.value =
					answer.kind === "done"
						? { entryId, text: answer.marked ? FLAG_WORDS.markedOn : FLAG_WORDS.markedOff, failed: false }
						: { entryId, text: answer.message, failed: true };
				if (answer.kind === "done") markSaid.value = new Map(markSaid.value).set(entryId, answer.marked);
			});
			await refresh();
		} catch (error) {
			markStatus.value = { entryId, text: messageOf(error, FLAG_WORDS.markFailed), failed: true };
		} finally {
			const next = new Set(markBusy.value);
			next.delete(entryId);
			markBusy.value = next;
		}
	};

	return {
		load,
		start,
		startReminders,
		dueReminders,
		retirementNudge,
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
		isMarked,
		setMark,
		canChangeRule,
		ruleLines,
		updateRule,
		canEndRule,
		endRule,
		canAsk,
		askAdmin,
		askedText,
		markBusy,
		markStatus,
		remindersKnown,
		reminderBack,
		reminderDone,
		reminderSnooze,
		reminderUndo,
		reminderLines,
		/** The shown flags (empty until loaded). */
		shown: computed(() => (load.value.kind === "ready" ? load.value.view.flags : [])),
	};
}

/** What the To do card and the Ledger's line flags are wired to. */
export type FlagsController = ReturnType<typeof createFlagsController>;
