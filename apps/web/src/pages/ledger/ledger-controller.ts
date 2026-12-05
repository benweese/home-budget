/**
 * Everything the Lynx Ledger page does, as signals: loading, which day is shown (the focus), the Danger zone jump, the
 * "Add a transaction" form and its Undo. It reads and writes only through a {@link DataSource} and hands every money
 * rule to `@home-budget/core` (`ledgerView`, `ledgerDangerJump`, `ledgerAddForm`, `ledgerAddCheck`); nothing here adds,
 * compares or rounds money. The components only show these signals, so this is also what the tests drive.
 *
 * Focus and announcements are signals too, so a test can see them without a screen reader: `moved` counts up each time
 * the day on show changes (the page moves focus to that day's heading) and `announcement` is what the live region says.
 */

import { batch, signal } from "@preact/signals";
import {
	isIsoDate,
	ledgerAddCheck,
	ledgerAddForm,
	ledgerDangerJump,
	ledgerView,
	shortDay,
	type AddField,
	type IsoDate,
	type LedgerAddForm,
	type LedgerAddRequest,
	type LedgerDirection,
	type LedgerSnapshot,
	type LedgerView,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| {
			readonly kind: "ready";
			readonly snapshot: LedgerSnapshot;
			readonly view: LedgerView;
			readonly form: LedgerAddForm;
	  };

/** What the last press of Add transaction or Undo told the person (in words, announced as a status). */
export type Notice =
	| {
			readonly kind: "added";
			readonly text: string;
			/** The transaction just written: the notice offers Undo for it. */
			readonly entryId: string;
			/** What Undo's name says: "Undo adding Gloom Coffee" (the note as written). */
			readonly undoName: string;
	  }
	| { readonly kind: "undone"; readonly text: string }
	| { readonly kind: "undo-refused"; readonly text: string }
	| { readonly kind: "problem"; readonly text: string };

/** The field with a mistake on it, in the form's words; each `field` is one of core's. */
export type FieldErrors = Readonly<Partial<Record<AddField, string>>>;

export const UNREADABLE = "Can't load the ledger right now. Check the connection and try again.";
export const UNWRITABLE = "Couldn't reach the server, so nothing was added. Try again.";
export const UNDO_UNWRITABLE = "Couldn't reach the server, so nothing was undone. Try again.";
export const BEHIND = " The numbers on this page may be out of date: reload the page.";
/** What "Pick a day" says when there is no day to show. */
export const PICK_NONE = "Pick a day.";

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

const withBehind = (text: string): string => `${text}${text.endsWith(".") ? "" : "."}${BEHIND}`;

export function createLedgerController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	/** The day the person asked to see: none = today's column. Held inside the ledger's days by core. */
	const focusDate = signal<IsoDate | undefined>(undefined);
	/** Counts up each time the day on show changes by a press (not on load), so the page can move focus to its heading. */
	const moved = signal(0);
	/** What the live region says: the day, its balance and its state, or a Danger zone jump ("1 of 2"). */
	const announcement = signal("");
	/** After "Pick a day" had no usable day: what is wrong, in words. */
	const pickError = signal<string | undefined>(undefined);
	/** The column the Danger zone button last jumped to; the next press goes to the one after it, then wraps. */
	let dangerAfter: IsoDate | undefined;

	// The form.
	const addOpen = signal(false);
	/** Counts up each time the form opens (by either Add button), so the page can move focus to its first field. */
	const openSeq = signal(0);
	const direction = signal<LedgerDirection>("out");
	const amount = signal("");
	const note = signal("");
	const day = signal("");
	const envelopeId = signal("");
	const isPrivate = signal(false);
	const errors = signal<FieldErrors>({});
	/** "Nothing was added. Fix the 2 marked fields and try again." (core's words), or "" */
	const summary = signal("");
	/** After an Add that couldn't run: the field to move focus to (a new `seq` each time, so it moves again). */
	const invalid = signal<{ readonly field: AddField; readonly seq: number } | undefined>(undefined);
	let invalidSeq = 0;
	const adding = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	/** Counts up on each notice, so the page can move focus to it. */
	const noticeSeq = signal(0);
	/** The entry whose Undo is on its way: a second press does nothing. */
	const undoing = signal<string | undefined>(undefined);
	/** The id of the Add on screen: a retry of the same form reuses it, so a double tap writes once. */
	let requestId = makeRequestId();
	/** The id of the Undo press still waiting for an answer, by entry: a retry of it reuses the id. */
	const pendingUndos = new Map<string, string>();

	const readyData = (): Extract<LoadState, { kind: "ready" }> | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state : undefined;
	};

	const make = (snapshot: LedgerSnapshot, focus: IsoDate | undefined) => {
		const view = ledgerView(snapshot, source.now(), focus);
		return {
			kind: "ready" as const,
			snapshot,
			view,
			form: ledgerAddForm(snapshot, source.now(), view.addDefaultDate),
		};
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const snapshot = await source.ledgerSnapshot();
			load.value = make(snapshot, focusDate.value);
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, UNREADABLE) };
		}
	};

	/** Reads again without hiding the page (after a write). A failure keeps what is on screen and says so by returning false. */
	const refresh = async (): Promise<boolean> => {
		try {
			load.value = make(await source.ledgerSnapshot(), focusDate.value);
			return true;
		} catch {
			return false;
		}
	};

	/** Shows the day holding `date` (core holds it inside the ledger's days), moves focus to its heading and says where we are. */
	const go = (date: IsoDate, announce?: string): void => {
		const current = readyData();
		if (current === undefined) return;
		const next = make(current.snapshot, date);
		batch(() => {
			focusDate.value = date;
			pickError.value = undefined;
			load.value = next;
			moved.value += 1;
			announcement.value = announce ?? next.view.columns.at(next.view.focusAt)?.announcement ?? "";
		});
	};

	/** The Danger zone button: the first day under the cushion, then the next, then back to the first. */
	const jumpDanger = (): void => {
		const current = readyData();
		if (current === undefined) return;
		const jump = ledgerDangerJump(current.view.danger, dangerAfter);
		if (jump === undefined) return;
		dangerAfter = jump.item.columnKey;
		go(jump.focusDate, jump.item.announcement);
	};

	/** Typing in "Pick a day" takes its mistake away (the next press of Show checks again). */
	const typePick = (): void => {
		pickError.value = undefined;
	};

	/** "Pick a day": any day in the ledger; anything else is said on the field. */
	const pick = (value: string): void => {
		const current = readyData();
		if (current === undefined) return;
		const { min, max } = current.view.nav.pick;
		if (!isIsoDate(value)) {
			pickError.value = PICK_NONE;
			return;
		}
		if (value < min || value > max) {
			pickError.value = `Pick a day from ${shortDay(min)} to ${shortDay(max)}.`;
			return;
		}
		go(value);
	};

	const edit = (field: { value: string }, value: string): void => {
		field.value = value;
		requestId = makeRequestId();
	};
	const clearError = (field: AddField): void => {
		if (errors.value[field] !== undefined) {
			errors.value = Object.fromEntries(Object.entries(errors.value).filter(([key]) => key !== field));
		}
	};

	/** Opens the form on `date` (the focus column's day when none): one form, so opening it again just moves it to that day. */
	const openAdd = (date?: IsoDate): void => {
		const current = readyData();
		if (current === undefined) return;
		batch(() => {
			addOpen.value = true;
			openSeq.value += 1;
			day.value = date ?? current.view.addDefaultDate;
			errors.value = {};
			summary.value = "";
			notice.value = undefined;
			requestId = makeRequestId();
		});
	};
	/** Close does nothing while an add is out: the form's status box is where its outcome (or a lost connection) is said. */
	const closeAdd = (): void => {
		if (adding.value) return;
		addOpen.value = false;
	};
	const toggleAdd = (): void => {
		if (addOpen.value) closeAdd();
		else openAdd();
	};

	const say = (next: Notice): void => {
		notice.value = next;
		noticeSeq.value += 1;
	};

	const refuse = (
		problems: readonly { field: AddField; message: string }[],
		text: string,
		first: AddField,
	): void => {
		invalidSeq += 1;
		batch(() => {
			errors.value = Object.fromEntries(problems.map((p) => [p.field, p.message]));
			summary.value = text;
			invalid.value = { field: first, seq: invalidSeq };
			notice.value = undefined;
		});
	};

	/** Add transaction: core checks the form (each mistake on its own field), then the source writes it. */
	const add = async (): Promise<void> => {
		const current = readyData();
		if (current === undefined || adding.value) return;
		const money = direction.value === "out";
		const request: LedgerAddRequest = {
			direction: direction.value,
			amountText: amount.value,
			note: note.value,
			date: day.value,
			private: isPrivate.value,
			...(money && envelopeId.value !== "" ? { envelopeId: envelopeId.value } : {}),
		};
		const checked = ledgerAddCheck(current.snapshot, request, source.now());
		if (!checked.ok) {
			refuse(checked.problems, checked.summary, checked.firstField);
			return;
		}
		adding.value = true;
		batch(() => {
			errors.value = {};
			summary.value = "";
			notice.value = undefined;
		});
		// What was sent: a field the person has edited while the write was out is theirs, and is kept.
		const sent = {
			amount: amount.value,
			note: note.value,
			day: day.value,
			envelope: envelopeId.value,
			private: isPrivate.value,
			direction: direction.value,
		};
		try {
			const result = await source.addTransaction({ ...request, requestId });
			if (!result.ok) {
				refuse(result.problems, result.summary, result.firstField);
				return;
			}
			const fresh = await refresh();
			batch(() => {
				if (amount.value === sent.amount) amount.value = "";
				if (note.value === sent.note) note.value = "";
				if (envelopeId.value === sent.envelope) envelopeId.value = "";
				if (day.value === sent.day) day.value = current.view.addDefaultDate;
				if (isPrivate.value === sent.private) isPrivate.value = false;
				if (direction.value === sent.direction) direction.value = "out";
				requestId = makeRequestId();
				say({
					kind: "added",
					text: fresh ? result.plan.confirmation : withBehind(result.plan.confirmation),
					entryId: result.entryId,
					undoName: result.plan.entry.note,
				});
			});
		} catch (error) {
			say({ kind: "problem", text: messageOf(error, UNWRITABLE) });
		} finally {
			adding.value = false;
		}
	};

	/** Undo for the transaction just added: deleted for good, in the source's words. */
	const undo = async (entryId: string): Promise<void> => {
		if (readyData() === undefined || undoing.value !== undefined) return;
		const press = pendingUndos.get(entryId) ?? makeRequestId();
		pendingUndos.set(entryId, press);
		undoing.value = entryId;
		try {
			const result = await source.undoTransaction(entryId, press);
			pendingUndos.delete(entryId);
			const fresh = await refresh();
			say(
				result.kind === "undone"
					? { kind: "undone", text: fresh ? result.message : withBehind(result.message) }
					: { kind: "undo-refused", text: result.message },
			);
		} catch (error) {
			say({ kind: "problem", text: messageOf(error, UNDO_UNWRITABLE) });
		} finally {
			undoing.value = undefined;
		}
	};

	return {
		load,
		start,
		focusDate,
		moved,
		announcement,
		pickError,
		go,
		jumpDanger,
		pick,
		typePick,
		addOpen,
		openSeq,
		openAdd,
		closeAdd,
		toggleAdd,
		direction,
		amount,
		note,
		day,
		envelopeId,
		isPrivate,
		errors,
		summary,
		invalid,
		adding,
		notice,
		noticeSeq,
		undoing,
		setDirection: (value: LedgerDirection) => {
			direction.value = value;
			// Income has no envelope: choosing it clears the envelope and its mistake.
			if (value === "in") envelopeId.value = "";
			clearError("envelope");
			requestId = makeRequestId();
		},
		setAmount: (value: string) => {
			clearError("amount");
			edit(amount, value);
		},
		setNote: (value: string) => {
			clearError("note");
			edit(note, value);
		},
		setDay: (value: string) => {
			clearError("day");
			edit(day, value);
		},
		setEnvelope: (value: string) => {
			clearError("envelope");
			edit(envelopeId, value);
		},
		setPrivate: (value: boolean) => {
			isPrivate.value = value;
			requestId = makeRequestId();
		},
		add,
		undo,
	};
}

export type LedgerController = ReturnType<typeof createLedgerController>;
