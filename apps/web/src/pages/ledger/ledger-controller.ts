/**
 * Everything the Lynx Ledger page does, as signals: loading, which day is shown (the focus), the Danger zone jump, the
 * "Add a transaction" form and its Undo. It reads and writes only through a {@link DataSource} and hands every money
 * rule to `@home-budget/core` (`ledgerView`, `ledgerDangerJump`, `ledgerAddForm`, `ledgerAddCheck`); nothing here adds,
 * compares or rounds money. The components only show these signals, so this is also what the tests drive.
 *
 * Focus and announcements are signals too, so a test can see them without a screen reader: `moved` counts up each time
 * the day on show changes (the page moves focus to that day's heading) and `announcement` is what the live region says.
 */

import { batch, computed, signal } from "@preact/signals";
import {
	noteOwner,
	aliasNameKey,
	aliasRenameOffer,
	aliasSuggestions,
	isIsoDate,
	ledgerAddCheck,
	ledgerAddForm,
	ledgerDangerJump,
	ledgerEditCheck,
	ledgerEditForm,
	ledgerCanPlace,
	ledgerDrawn,
	ledgerOrderOnto,
	ledgerOrderStep,
	ledgerOrderTo,
	LEDGER_PLACE_WORDS,
	ledgerPlaceCheck,
	ledgerPlaceForm,
	ledgerPlacedWords,
	ledgerPrivateCheck,
	ledgerRelockCheck,
	ledgerRemoveCheck,
	stripNoteTags,
	ledgerUnlockCheck,
	ledgerReorderCheck,
	ledgerView,
	ledgerWithPlaces,
	LEDGER_ORDER_WORDS,
	NOT_THERE,
	shortDay,
	type AddField,
	type AliasName,
	type AliasesSnapshot,
	type PickerTag,
	type EntryStatus,
	type IsoDate,
	type LedgerAddForm,
	type LedgerAddRequest,
	type LedgerDay,
	type LedgerDirection,
	ledgerMoveCheck,
	NOT_MOVED,
	type LedgerEditForm,
	type LedgerEditRequest,
	type LedgerEditResult,
	type LedgerEntryView,
	type LedgerPlaceForm,
	type LedgerSnapshot,
	type LedgerView,
	type RenameOffer,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { createDragState, neighbour } from "../../move/drag-move.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { createRuleOffer, type RuleInput } from "../rule-offer/rule-offer-controller.ts";

/** Where reading the Ledger stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| {
			readonly kind: "ready";
			readonly snapshot: LedgerSnapshot;
			readonly view: LedgerView;
			readonly form: LedgerAddForm;
			/** The edit form of the open transaction (core's words for what is open), none when none is open. */
			readonly edit?: LedgerEditForm;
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

/**
 * What the last Save, Remove or Undo on an open transaction told the person (in words, announced as a status). Saved and
 * removed carry the Undo that is good right after them.
 */
export type EditNotice =
	| {
			readonly kind: "saved" | "removed";
			readonly text: string;
			/** The source's Undo for this change: only good right after it. */
			readonly undoId: string;
			/** What Undo's name says: "Undo editing Gloom Coffee". */
			readonly undoName: string;
	  }
	| { readonly kind: "undone"; readonly text: string }
	/** An unlock or a lock again went through (MR-140): said in words, with no Undo (the other button is the way back). */
	| { readonly kind: "lock"; readonly text: string }
	| { readonly kind: "undo-refused"; readonly text: string }
	| {
			readonly kind: "problem";
			readonly text: string;
			/** Say it without taking focus: a refused move leaves the person where they were, on the entry. */
			readonly quiet?: boolean;
	  };

/** Where focus goes next: an entry's button (after Close or Save), or the status line (after Remove, when the entry is gone). */
export interface EditFocus {
	readonly target: "entry" | "status";
	readonly entryId: string;
	readonly seq: number;
}

/** The field with a mistake on it, in the form's words; each `field` is one of core's. */
export type FieldErrors = Readonly<Partial<Record<AddField, string>>>;

/** A place asked for while a save is still going. */
export const PLACE_BUSY = `${NOT_MOVED} Another change is still saving. Try again in a moment.`;
/** Added to a move's words when the line landed on its day but the place could not be saved (the day is too long to put in order). */
export const PLACE_NOT_TAKEN = "It could not be put in that place.";

/** Said when the Ledger can't be read. */
export const UNREADABLE = "Can't load the ledger right now. Check the connection and try again.";
/** Said when saving an edit got no answer. */
export const UNSAVABLE = "Couldn't reach the server, so nothing was saved. Try again.";
/** Said when removing a line got no answer. */
export const UNREMOVABLE = "Couldn't reach the server, so nothing was removed. Try again.";
/** Said when locking or unlocking a line got no answer. */
export const UNLOCKABLE = "Couldn't reach the server, so the lock was not changed. Try again.";
/** Said when adding a transaction got no answer. */
export const UNWRITABLE = "Couldn't reach the server, so nothing was added. Try again.";
/** Said when a move got no answer. */
export const UNMOVABLE = "Couldn't reach the server, so nothing was moved. Try again.";
/** Said when a move is asked for while an edit form is open. */
export const MOVE_FORM_OPEN = "Not moved. Close the edit form first, or change the day in it.";
/** Said when an Undo got no answer. */
export const UNDO_UNWRITABLE = "Couldn't reach the server, so nothing was undone. Try again.";
/** Added to a result when the write worked but the Ledger couldn't be read again. */
export const BEHIND = " The numbers on this page may be out of date: reload the page.";
/** What "Pick a day" says when there is no day to show. */
export const PICK_NONE = "Pick a day.";

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

const withBehind = (text: string): string => `${text}${text.endsWith(".") ? "" : "."}${BEHIND}`;

/** The state and actions behind the Lynx Ledger page. */
export function createLedgerController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	/** The defined tags the add and edit forms offer (MR-194): read beside the ledger, and left empty when they can't be read (the forms just have no picker). */
	const pickTags = signal<readonly PickerTag[]>([]);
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
	/** Who the new line is for; "" = nobody picked (the note's #tag, else the person adding). */
	const ownerId = signal("");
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

	// The edit form of one transaction. It shares the Add form's spot: opening one closes the other.
	/** The transaction open for editing (its button has the brand outline); none = none. */
	const editId = signal<string | undefined>(undefined);
	const eAmount = signal("");
	const eNote = signal("");
	const eDay = signal("");
	const eEnvelope = signal("");
	const eStatus = signal<EntryStatus>("charged");
	const ePrivate = signal(false);
	/** Whose the open line is to become; "" = left as it is. */
	const eOwner = signal("");
	const eErrors = signal<FieldErrors>({});
	const eSummary = signal("");
	const eInvalid = signal<{ readonly field: AddField; readonly seq: number } | undefined>(undefined);
	let eInvalidSeq = 0;
	/** Counts up each time a transaction opens, so the form can move focus to its first open field. */
	const eOpenSeq = signal(0);
	const saving = signal(false);
	/** A move is out: nothing else moves, and no form opens, until it has answered. */
	const moving = signal(false);
	/** "Remove this transaction" was pressed: the confirm box is showing. */
	const confirmRemove = signal(false);
	const removing = signal(false);
	/** "Unlock this line" was pressed: the admin's confirm box is showing (MR-140). */
	const confirmUnlock = signal(false);
	/** An unlock or a lock again is out. */
	const locking = signal(false);
	const eNotice = signal<EditNotice | undefined>(undefined);
	const eNoticeSeq = signal(0);
	const eFocus = signal<EditFocus | undefined>(undefined);
	let eFocusSeq = 0;
	const eUndoing = signal<string | undefined>(undefined);
	/** The id of the Save or Remove on screen: a retry of the same press reuses it, so a double tap writes once. */
	let editRequestId = makeRequestId();
	const pendingEditUndos = new Map<string, string>();

	// The type-ahead on "What is it?" (MR-201) and the offer after a rename (MR-202).
	/** The alias names the type-ahead offers: read once the first time a form opens, and again if that read failed. */
	const aliasNames = signal<readonly AliasName[]>([]);
	let namesRead = false;
	let namesReading = false;
	/** The Aliases table, for the admin's rename offer: read when a line the bank made is opened; none = not read (or failed). */
	const aliasTable = signal<AliasesSnapshot | undefined>(undefined);
	/** The offer the box was ticked on (its key); a different offer is never counted as ticked. */
	const renameTick = signal<string | undefined>(undefined);

	const loadNames = async (): Promise<void> => {
		if (namesRead || namesReading) return;
		namesReading = true;
		try {
			const result = await source.aliasNames();
			aliasNames.value = result.names;
			namesRead = true;
		} catch {
			// No suggestions this time; the next form that opens tries again.
		} finally {
			namesReading = false;
		}
	};
	const loadTable = async (): Promise<void> => {
		try {
			aliasTable.value = await source.aliasesSnapshot();
		} catch {
			aliasTable.value = undefined;
		}
	};

	const suggestions = computed(() => aliasSuggestions(aliasNames.value, note.value));
	const eSuggestions = computed(() => aliasSuggestions(aliasNames.value, eNote.value));
	const offerOf = (): RenameOffer => {
		const state = load.value;
		const table = aliasTable.value;
		const from = state.kind === "ready" ? state.edit?.renameFrom : undefined;
		if (table === undefined || from === undefined || editId.value === undefined) return { kind: "none" };
		return aliasRenameOffer(table, { from, to: eNote.value });
	};
	/** "Always put X in Y?" after a line is moved to another envelope: its own controller (one offer, shared with Find and fix). */
	const ruleOffer = createRuleOffer(source, makeRequestId);
	const renameOffer = computed(offerOf);
	const offerKey = (offer: RenameOffer): string | undefined =>
		offer.kind === "add-spelling" || offer.kind === "new-alias"
			? JSON.stringify([offer.kind, offer.label, offer.request])
			: undefined;
	const renameChecked = computed(() => {
		const key = offerKey(renameOffer.value);
		return key !== undefined && renameTick.value === key;
	});

	// Reordering the lines of a day (MR-155): a move shows at once and is saved behind it, one write at a time. A save that
	// fails (or a day that changed meanwhile) puts the screen back to what the server has and says so; the saves queued behind
	// it are dropped. A read that comes back while a save is out must not put the old order back, so it is laid over with the
	// places the saves have reached (the same counters as the dashboard's cards).
	type Place = { readonly entryId: string; readonly sortOrder: number | null };
	/** Reorder mode: every line shows a handle and Move up / Move down. Off until the person turns it on; never saved. */
	const reordering = signal(false);
	/** After a move by button or key: where focus goes back to (a new `seq` each time, so it moves again). */
	const reorderFocus = signal<
		{ readonly entryId: string; readonly target: "up" | "down" | "entry"; readonly seq: number } | undefined
	>(undefined);
	let reorderFocusSeq = 0;
	/** What the server last said (the newest read), the base a failed save is put back to. */
	let base: LedgerSnapshot | undefined;
	/** The places saves have written since that read. */
	const confirmedPlaces = new Map<string, number | null>();
	/** The places of the saves still queued or out, oldest first. */
	let pendingSaves: (readonly Place[])[] = [];
	let orderQueue: Promise<void> = Promise.resolve();
	let epoch = 0;
	let inFlight = 0;
	/** Counts the moves made, so a read can tell whether one happened while it was out. */
	let moves = 0;
	/** Whether the live region holds a failure (Done reordering leaves that one up). */
	let sayIsFailure = false;

	const readyData = (): Extract<LoadState, { kind: "ready" }> | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state : undefined;
	};

	/** Who the add form shows: the one picked, else the one the note's #tag names ("" = the person adding). */
	const shownOwner = computed(() => {
		const data = readyData();
		if (ownerId.value !== "" || data === undefined) return ownerId.value;
		return noteOwner(data.snapshot, note.value) ?? "";
	});

	/** The envelopes money in may pick: the funds (and "No envelope", "" ). */
	const incomeEnvelopeIds = (): readonly string[] =>
		readyData()?.form.incomeEnvelopeOptions.map((o) => o.value) ?? [""];

	const make = (snapshot: LedgerSnapshot, focus: IsoDate | undefined) => {
		const view = ledgerView(snapshot, source.now(), focus, pickTags.value);
		const id = editId.value;
		const edit = id === undefined ? undefined : ledgerEditForm(snapshot, id, source.now());
		return {
			kind: "ready" as const,
			snapshot,
			view,
			form: ledgerAddForm(snapshot, source.now(), view.addDefaultDate),
			...(edit === undefined ? {} : { edit }),
		};
	};

	/**
	 * What a read brings: the server's snapshot, unless a move was made while it was out or a save is still going: then the read
	 * may have been answered before that save landed, so the places the saves have reached are laid over it.
	 */
	const adopt = (snapshot: LedgerSnapshot, movesBefore: number): LedgerSnapshot => {
		base = snapshot;
		if (inFlight === 0 && moves === movesBefore) {
			confirmedPlaces.clear();
			return snapshot;
		}
		const confirmed = [...confirmedPlaces].map(([entryId, sortOrder]) => ({ entryId, sortOrder }));
		return ledgerWithPlaces(ledgerWithPlaces(snapshot, confirmed), pendingSaves.flat());
	};

	/** Reads the tag list for the pickers. A failure is not the page's: the forms stay as they were, with no picker. */
	const readTags = async (): Promise<void> => {
		try {
			pickTags.value = (await source.definedTags()).tags;
			// The tag chips under the lines (MR-275) read the same list: draw the page again if it came after the ledger.
			const now = readyData();
			if (now !== undefined) load.value = make(now.snapshot, focusDate.value);
		} catch {
			/* no picker */
		}
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		void readTags();
		try {
			// A save of a day's order still going lands first, so the read can't bring back the order from before it.
			if (inFlight > 0) await orderQueue;
			const before = moves;
			const snapshot = adopt(await source.ledgerSnapshot(), before);
			load.value = make(snapshot, focusDate.value);
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, UNREADABLE) };
		}
	};

	/**
	 * Reads again without hiding the page (after a write). A failure keeps what is on screen and says so by returning false.
	 * `keepForm`: the caller is about to say what it did and shut the form itself (after a Save or a Remove), so the form
	 * that was open stays on screen until then and a transaction that is gone is not reported as "not there any more".
	 */
	const refresh = async (keepForm = false): Promise<boolean> => {
		try {
			if (inFlight > 0) await orderQueue;
			const movesBefore = moves;
			const before = load.value;
			const next = make(adopt(await source.ledgerSnapshot(), movesBefore), focusDate.value);
			if (keepForm) {
				const form = before.kind === "ready" ? before.edit : undefined;
				load.value = next.edit === undefined && form !== undefined ? { ...next, edit: form } : next;
				return true;
			}
			load.value = next;
			// The transaction being edited went away (someone removed it): close the form and say so.
			if (editId.value !== undefined && next.edit === undefined) {
				batch(() => {
					closeEditState();
					eSay({ kind: "problem", text: NOT_THERE });
				});
			}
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

	/** A Save, a Remove or an Undo of an edit is out: nothing else takes the form's spot until it has answered. */
	const editWriteOut = (): boolean =>
		saving.value || removing.value || locking.value || eUndoing.value !== undefined || moving.value;

	/** Opens the form on `date` (the focus column's day when none): one form, so opening it again just moves it to that day. */
	const openAdd = (date?: IsoDate): void => {
		const current = readyData();
		// A Save, Remove or Undo that is on its way keeps the spot until it has answered.
		if (current === undefined || editWriteOut()) return;
		batch(() => {
			closeEditState();
			eNotice.value = undefined;
			addOpen.value = true;
			openSeq.value += 1;
			day.value = date ?? current.view.addDefaultDate;
			errors.value = {};
			summary.value = "";
			notice.value = undefined;
			requestId = makeRequestId();
		});
		void loadNames();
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
		const request: LedgerAddRequest = {
			direction: direction.value,
			amountText: amount.value,
			note: note.value,
			date: day.value,
			private: isPrivate.value,
			...(envelopeId.value !== "" ? { envelopeId: envelopeId.value } : {}),
			...(ownerId.value !== "" ? { ownerId: ownerId.value } : {}),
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
			owner: ownerId.value,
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
				if (ownerId.value === sent.owner) ownerId.value = "";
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

	// ---------------------------------------------------------------------------------------------------------------
	// Editing one transaction (MR-115 to MR-117): core says what is open and checks every save; the source writes it.

	/** Shuts the edit form and forgets what was typed (not the notice: that belongs to the last change). */
	function closeEditState(): void {
		editId.value = undefined;
		confirmRemove.value = false;
		confirmUnlock.value = false;
		eErrors.value = {};
		eSummary.value = "";
		eInvalid.value = undefined;
		const current = load.value;
		if (current.kind === "ready" && current.edit !== undefined)
			load.value = make(current.snapshot, focusDate.value);
	}

	const focusAfter = (target: EditFocus["target"], entryId: string): void => {
		eFocusSeq += 1;
		eFocus.value = { target, entryId, seq: eFocusSeq };
	};
	const eSay = (next: EditNotice): void => {
		eNotice.value = next;
		eNoticeSeq.value += 1;
	};
	const eEdit = (field: { value: string }, value: string): void => {
		field.value = value;
		editRequestId = makeRequestId();
	};
	const clearEditError = (field: AddField): void => {
		if (eErrors.value[field] !== undefined) {
			eErrors.value = Object.fromEntries(Object.entries(eErrors.value).filter(([key]) => key !== field));
		}
	};

	/** Opens a transaction (an entry button): the Add form shuts, and the fields take the transaction's own values. */
	const openEntry = (entry: LedgerEntryView): void => {
		const current = readyData();
		// An Add that is on its way keeps the spot until it has answered (its Close is blocked the same way).
		if (current === undefined || adding.value || editWriteOut()) return;
		const form = ledgerEditForm(current.snapshot, entry.id, source.now());
		if (form === undefined) return;
		batch(() => {
			addOpen.value = false;
			notice.value = undefined;
			editId.value = entry.id;
			eAmount.value = form.values.amountText;
			eNote.value = form.values.note;
			eDay.value = form.values.date;
			eEnvelope.value = form.values.envelopeId;
			eStatus.value = form.values.status;
			ePrivate.value = form.values.private;
			eOwner.value = "";
			eErrors.value = {};
			eSummary.value = "";
			eInvalid.value = undefined;
			confirmRemove.value = false;
			confirmUnlock.value = false;
			eNotice.value = undefined;
			eFocus.value = undefined;
			eOpenSeq.value += 1;
			editRequestId = makeRequestId();
			renameTick.value = undefined;
			load.value = { ...current, edit: form };
		});
		void loadNames();
		if (form.renameFrom !== undefined) void loadTable();
	};

	/** Close: the form shuts, nothing is saved, and focus goes back to the transaction's button. */
	const closeEdit = (): void => {
		const id = editId.value;
		batch(() => {
			closeEditState();
			eNotice.value = undefined;
			if (id !== undefined) focusAfter("entry", id);
		});
	};

	/** Close on the line that says what was saved, removed or undone: the line goes, and focus goes to the day's heading. */
	const dismissNotice = (): void => {
		batch(() => {
			eNotice.value = undefined;
			moved.value += 1;
		});
	};

	const editRefuse = (result: Extract<LedgerEditResult, { readonly ok: false }>): void => {
		if (result.kind === "fields") {
			eInvalidSeq += 1;
			batch(() => {
				eErrors.value = Object.fromEntries(result.problems.map((p) => [p.field, p.message]));
				eSummary.value = result.summary;
				eInvalid.value = { field: result.firstField, seq: eInvalidSeq };
				eNotice.value = undefined;
			});
			return;
		}
		batch(() => {
			eErrors.value = {};
			eSummary.value = "";
			eSay({ kind: "problem", text: result.message });
		});
	};

	/** What the page says after a write that worked: the form shuts, the page reads again, focus returns to the entry. */
	const saved = async (
		id: string,
		text: string,
		undoId: string,
		undoName: string,
		kind: "saved" | "removed",
	): Promise<void> => {
		const fresh = await refresh(true);
		batch(() => {
			// Close only the form this write came from: if it was closed meanwhile, the line is still said, focus stays put.
			const stillOpen = editId.value === id;
			if (stillOpen) closeEditState();
			editRequestId = makeRequestId();
			eSay({ kind, text: fresh ? text : withBehind(text), undoId, undoName });
			if (stillOpen) focusAfter(kind === "removed" ? "status" : "entry", id);
		});
	};

	/**
	 * The ticked offer, written after the line was saved (one alias, through the same route as the Aliases page): what to say
	 * about it. The line stays saved whatever happens here; a refusal or a lost connection is said in words.
	 *
	 * The Aliases table is read again first and the offer worked out afresh from it: the alias route has no stale guard (it writes
	 * every field it is sent), so saving the offer made when the form opened could write an old copy of the row over a newer one.
	 * Only an offer of the same kind on the same alias is written. A change between that read and the write can't be seen.
	 */
	const writeRenameOffer = async (
		offer: RenameOffer,
		names: { readonly from: string; readonly to: string },
	): Promise<string> => {
		if (offer.kind !== "add-spelling" && offer.kind !== "new-alias") return "";
		let fresh: RenameOffer;
		try {
			const table = await source.aliasesSnapshot();
			aliasTable.value = table;
			fresh = aliasRenameOffer(table, names);
		} catch {
			// Nothing was sent, so nothing was added.
			return "Couldn't reach the server, so the alias was not added. Check the Aliases page.";
		}
		if (fresh.kind === "blocked") return `The alias was not added. ${fresh.message}`;
		if (
			(fresh.kind !== "add-spelling" && fresh.kind !== "new-alias") ||
			fresh.kind !== offer.kind ||
			(fresh.kind === "add-spelling" && offer.kind === "add-spelling" && fresh.aliasId !== offer.aliasId)
		) {
			return "The Aliases changed while this was open, so the alias was not added. Check the Aliases page.";
		}
		try {
			const result = await source.saveAlias({ ...fresh.request, requestId: makeRequestId() });
			if (result.kind === "saved") {
				// The table and the names changed: read them again for the next line.
				void loadTable();
				namesRead = false;
				void loadNames();
				return fresh.kind === "add-spelling"
					? `Added "${fresh.spelling}" as another match for ${fresh.merchant}.`
					: `Made "${fresh.merchant}" an alias.`;
			}
			const first = result.kind === "refused" ? result.errors[result.first] : result.message;
			return `The alias was not added. ${first ?? "Check the Aliases page."}`;
		} catch {
			return "Couldn't reach the server, so the alias may not have been added: check the Aliases page.";
		}
	};

	/**
	 * Save changes (an open transaction) or Save (a locked one: Private, and the note when it needed one). Core checks the
	 * form first, each mistake on its own field; then the source writes it.
	 */
	const saveEdit = async (): Promise<void> => {
		const current = readyData();
		const id = editId.value;
		if (current === undefined || id === undefined || saving.value) return;
		const form = current.edit;
		if (form === undefined) return;
		const locked = form.mode === "locked";
		if (form.mode === "withheld") return;
		const request: LedgerEditRequest = {
			entryId: id,
			amountText: eAmount.value,
			note: eNote.value,
			date: eDay.value,
			status: eStatus.value,
			private: ePrivate.value,
			...(eEnvelope.value !== "" ? { envelopeId: eEnvelope.value } : {}),
			// A line that has closed since the pick was made keeps its owner.
			...(eOwner.value !== "" && readyData()?.edit?.owner?.editable === true
				? { ownerId: eOwner.value }
				: {}),
		};
		const lockedRequest = {
			entryId: id,
			private: ePrivate.value,
			...(form.note.editable ? { note: eNote.value } : {}),
			// "No envelope" is sent too when the line has one (the admin takes an envelope off, MR-141); a line with none and nothing picked sends nothing.
			...(form.envelope.editable && (eEnvelope.value !== "" || form.values.envelopeId !== "")
				? { envelopeId: eEnvelope.value }
				: {}),
		};
		const checked = locked
			? ledgerPrivateCheck(current.snapshot, lockedRequest, source.now())
			: ledgerEditCheck(current.snapshot, request, source.now());
		if (!checked.ok) {
			editRefuse(checked);
			return;
		}
		// The offer as it stands now, if the box is ticked: written after the line, never before it.
		const offer = renameChecked.value ? renameOffer.value : undefined;
		const offerNames = form.renameFrom === undefined ? undefined : { from: form.renameFrom, to: eNote.value };
		// What the rule offer asks about, read now: the form can change (or close) while the save is on its way.
		const viewer = current.snapshot.people.find((p) => p.id === current.snapshot.viewerId);
		const ruleInput: RuleInput = {
			role: viewer?.role === "admin" ? "admin" : "member",
			merchant: eNote.value,
			renamed: aliasNameKey(stripNoteTags(eNote.value)) !== aliasNameKey(stripNoteTags(form.values.note)),
			fromEnvelopeId: form.values.envelopeId,
			toEnvelopeId: eEnvelope.value,
			moneyOut: form.direction === "out",
			private: ePrivate.value || form.values.private,
		};
		saving.value = true;
		batch(() => {
			eErrors.value = {};
			eSummary.value = "";
			eNotice.value = undefined;
		});
		try {
			const result = locked
				? await source.setPrivate({ ...lockedRequest, requestId: editRequestId })
				: await source.editTransaction({ ...request, requestId: editRequestId });
			if (!result.ok) {
				editRefuse(result);
				return;
			}
			const aliasSaid =
				offer === undefined || offerNames === undefined ? "" : await writeRenameOffer(offer, offerNames);
			await saved(
				id,
				aliasSaid === "" ? result.plan.confirmation : `${result.plan.confirmation} ${aliasSaid}`,
				result.undoId,
				result.plan.undoName,
				"saved",
			);
			// A line put in another envelope may teach the aliases (the admin only; core decides, and says nothing when it can't).
			void ruleOffer.propose(ruleInput);
		} catch (error) {
			await sayStale(error, UNSAVABLE, false);
		} finally {
			saving.value = false;
		}
	};

	/** "Remove this transaction": the confirm box opens (nothing is deleted yet) and takes focus. */
	const askRemove = (): void => {
		const current = readyData();
		const id = editId.value;
		if (current === undefined || id === undefined) return;
		const checked = ledgerRemoveCheck(current.snapshot, id);
		if (!checked.ok) {
			eSay({ kind: "problem", text: checked.message });
			return;
		}
		batch(() => {
			eNotice.value = undefined;
			confirmRemove.value = true;
			editRequestId = makeRequestId();
		});
	};
	/** "Keep it": the confirm box goes, nothing was deleted. */
	const keepIt = (): void => {
		batch(() => {
			confirmRemove.value = false;
			// A Remove that was refused or lost may have used the id: whatever is pressed next is a new press.
			editRequestId = makeRequestId();
		});
	};
	/** "Yes, remove it": deleted for good, with Undo right after. */
	const removeIt = async (): Promise<void> => {
		const current = readyData();
		const id = editId.value;
		if (current === undefined || id === undefined || removing.value) return;
		const checked = ledgerRemoveCheck(current.snapshot, id);
		if (!checked.ok) {
			batch(() => {
				confirmRemove.value = false;
				eSay({ kind: "problem", text: checked.message });
			});
			return;
		}
		removing.value = true;
		try {
			const result = await source.removeTransaction({ entryId: id, requestId: editRequestId });
			if (!result.ok) {
				batch(() => {
					confirmRemove.value = false;
					editRequestId = makeRequestId();
					eSay({ kind: "problem", text: result.message });
				});
				return;
			}
			await saved(id, result.plan.confirmation, result.undoId, result.plan.undoName, "removed");
		} catch (error) {
			eSay({ kind: "problem", text: messageOf(error, UNREMOVABLE) });
		} finally {
			removing.value = false;
		}
	};

	// MR-140: the admin unlocks one locked line (after a question) and can lock an unlocked one again. Core says who and what.

	/** "Unlock this line": the confirm box opens (nothing is unlocked yet) and takes focus. */
	const askUnlock = (): void => {
		const current = readyData();
		const id = editId.value;
		if (current === undefined || id === undefined || locking.value) return;
		const checked = ledgerUnlockCheck(current.snapshot, id);
		if (!checked.ok) {
			eSay({ kind: "problem", text: checked.message });
			return;
		}
		batch(() => {
			eNotice.value = undefined;
			confirmUnlock.value = true;
			editRequestId = makeRequestId();
		});
	};
	/** "No, keep it locked": the confirm box goes, nothing changed. */
	const keepLocked = (): void => {
		batch(() => {
			confirmUnlock.value = false;
			editRequestId = makeRequestId();
		});
	};
	/** The form takes the line's own values from the page's data: after a lock change, or when what was typed is out of date. */
	const rereadForm = (id: string): void => {
		const reread = editId.value === id ? readyData()?.edit : undefined;
		if (reread === undefined) return;
		eAmount.value = reread.values.amountText;
		eNote.value = reread.values.note;
		eDay.value = reread.values.date;
		eEnvelope.value = reread.values.envelopeId;
		eStatus.value = reread.values.status;
		ePrivate.value = reread.values.private;
		eOwner.value = "";
		eErrors.value = {};
		eSummary.value = "";
		eInvalid.value = undefined;
	};
	/**
	 * A write that failed. A 409 means the line changed (or the request id was used) since the page read it: the page's data is
	 * read again, so the form shows the line as it is now, and the server's own words say so. `reset` also puts the typed values
	 * back to the line's (a lock change: nothing typed is worth keeping); a Save keeps what was typed. Any other failure keeps
	 * the form and says it in words.
	 */
	const sayStale = async (error: unknown, fallback: string, reset: boolean): Promise<void> => {
		const id = editId.value;
		if (error instanceof DataSourceError && error.status === 409 && id !== undefined) {
			await refresh(true);
			batch(() => {
				confirmUnlock.value = false;
				editRequestId = makeRequestId();
				if (reset) rereadForm(id);
				eSay({ kind: "problem", text: messageOf(error, fallback) });
			});
			return;
		}
		eSay({ kind: "problem", text: messageOf(error, fallback) });
	};
	/** After a lock change: the form takes the line's new look (its fields open or shut) from a fresh read. */
	const showLockChange = async (id: string, text: string): Promise<void> => {
		const fresh = await refresh(true);
		batch(() => {
			confirmUnlock.value = false;
			editRequestId = makeRequestId();
			rereadForm(id);
			eSay({ kind: "lock", text: fresh ? text : withBehind(text) });
		});
	};
	const changeLock = async (kind: "unlock" | "relock"): Promise<void> => {
		const current = readyData();
		const id = editId.value;
		if (current === undefined || id === undefined || locking.value || saving.value || removing.value) return;
		const checked =
			kind === "unlock" ? ledgerUnlockCheck(current.snapshot, id) : ledgerRelockCheck(current.snapshot, id);
		if (!checked.ok) {
			batch(() => {
				confirmUnlock.value = false;
				eSay({ kind: "problem", text: checked.message });
			});
			return;
		}
		locking.value = true;
		try {
			const request = { entryId: id, requestId: editRequestId };
			const result =
				kind === "unlock" ? await source.unlockTransaction(request) : await source.relockTransaction(request);
			if (!result.ok) {
				batch(() => {
					confirmUnlock.value = false;
					editRequestId = makeRequestId();
					eSay({ kind: "problem", text: result.message });
				});
				return;
			}
			await showLockChange(id, result.plan.confirmation);
		} catch (error) {
			await sayStale(error, UNLOCKABLE, true);
		} finally {
			locking.value = false;
		}
	};
	/** "Yes, unlock it": the line opens for editing (an audit line says who), and the form shows its new look. */
	const unlockIt = (): Promise<void> => changeLock("unlock");
	/** "Lock it again": one press (the line is the bank's still), with no Undo. */
	const relockIt = (): Promise<void> => changeLock("relock");

	/** Undo for the change just made: puts the transaction back exactly as it was, in the source's words. */
	const undoEdit = async (undoId: string): Promise<void> => {
		if (readyData() === undefined || eUndoing.value !== undefined) return;
		const press = pendingEditUndos.get(undoId) ?? makeRequestId();
		pendingEditUndos.set(undoId, press);
		eUndoing.value = undoId;
		try {
			const result = await source.undoLedgerChange(undoId, press);
			pendingEditUndos.delete(undoId);
			const fresh = await refresh();
			eSay(
				result.kind === "undone"
					? { kind: "undone", text: fresh ? result.message : withBehind(result.message) }
					: { kind: "undo-refused", text: result.message },
			);
		} catch (error) {
			eSay({ kind: "problem", text: messageOf(error, UNDO_UNWRITABLE) });
		} finally {
			eUndoing.value = undefined;
		}
	};

	// ---------------------------------------------------------------------------------------------------------------
	// Moving a transaction to another day, by drag or by key: an edit that changes only the day (core's `ledgerMoveCheck`),
	// saved through the same `editTransaction` write, with the same Undo and the same line saying what happened.

	/** A refused move: written on the status line and said by the live region, with focus left where it was (on the entry). */
	const refusedMove = (text: string): void => {
		batch(() => {
			eSay({ kind: "problem", text, quiet: true });
			// The same refusal twice in a row is still said (a trailing no-break space changes the text).
			announcement.value = announcement.value === text ? `${text}\u00a0` : text;
		});
	};

	/** What is held and what it is over, for the drag. */
	const drag = createDragState();
	/** The id of a move still waiting for an answer, by entry and day: a retry of the same move writes once. */
	const pendingMoves = new Map<string, string>();

	/**
	 * Moves an entry to the column `toKey` (a drop on it, or a key). Core checks it first and says why not; a day the entry is
	 * already in is left alone. The page reads again, the entry's button takes focus on its new day, and Undo is offered.
	 */
	const moveEntry = async (entryId: string, toKey: IsoDate, position?: number): Promise<boolean> => {
		const current = readyData();
		if (current === undefined || moving.value || adding.value || editWriteOut()) return false;
		const columns = current.view.columns;
		const from = columns.find((c) => c.entries.some((e) => e.id === entryId));
		const to = columns.find((c) => c.key === toKey);
		if (from === undefined || to === undefined || from.key === to.key) return false;
		// An open edit form holds typed values for its own transaction: a move would leave them stale.
		if (editId.value !== undefined) {
			refusedMove(MOVE_FORM_OPEN);
			return false;
		}
		const checked = ledgerMoveCheck(current.snapshot, { entryId, toDate: to.add.defaultDate }, source.now());
		if (!checked.ok) {
			if (checked.kind === "refused") refusedMove(checked.message);
			return false;
		}
		const pendingKey = `${entryId}>${checked.request.date}`;
		const press = pendingMoves.get(pendingKey) ?? makeRequestId();
		pendingMoves.set(pendingKey, press);
		moving.value = true;
		try {
			const result = await source.editTransaction({ ...checked.request, requestId: press });
			pendingMoves.delete(pendingKey);
			if (!result.ok) {
				const words = result.kind === "fields" ? (result.problems.at(0)?.message ?? "") : result.message;
				refusedMove(`${NOT_MOVED} ${words}`);
				return false;
			}
			const fresh = await refresh();
			batch(() => {
				// Dropped at a place (or picked in "Move to a day"): the line has landed at the end of its new day, so take the place.
				const text =
					position === undefined
						? checked.plan.confirmation
						: landAt(entryId, to.key, position, checked.plan.confirmation);
				const said = fresh ? text : withBehind(text);
				eSay({ kind: "saved", text: said, undoId: result.undoId, undoName: checked.plan.undoName });
				// The status box may arrive with these words (a node that arrives with words is not read), so the page's own
				// live region, which is always there, says them too.
				announcement.value = said;
				focusAfter("entry", entryId);
			});
			return true;
		} catch (error) {
			refusedMove(messageOf(error, UNMOVABLE));
			return false;
		} finally {
			moving.value = false;
		}
	};

	// ---------------------------------------------------------------------------------------------------------------
	// Putting a line on a day AND at a place in it (MR-155, MR-121): a drop on a line of another day or on a day, or the
	// "Move to a day" form. Core says what to ask for (`ledgerPlaceCheck`, `ledgerOrderTo`); the two writes are the Ledger's own:
	// the edit that changes the day, then the day's reorder.

	/** The "Move to a day" form: which line it is for and what is picked so far (a day, a place in it). */
	const placing = signal<
		| {
				readonly entryId: string;
				readonly dayKey?: string | undefined;
				readonly position?: number | undefined;
		  }
		| undefined
	>(undefined);
	/** Why the last "Move" was refused, shown in the form itself. */
	const placeError = signal("");
	/** Where focus goes back to: the form's first field when it opens, its button when it closes. */
	const placeFocus = signal<
		{ readonly entryId: string; readonly target: "day" | "open"; readonly seq: number } | undefined
	>(undefined);
	let placeFocusSeq = 0;
	const focusPlace = (entryId: string, target: "day" | "open"): void => {
		placeFocusSeq += 1;
		placeFocus.value = { entryId, target, seq: placeFocusSeq };
	};
	/** The form for the line it is open on (core's days and places), or none. */
	const placeForm = computed((): LedgerPlaceForm | undefined => {
		const open = placing.value;
		const state = readyData();
		if (open === undefined || state === undefined) return undefined;
		return ledgerPlaceForm(state.view.columns, open.entryId, open);
	});

	/** After a line has landed on a day: put it at `position` there, and say the day and the place it really holds. */
	const landAt = (entryId: string, dayKey: IsoDate, position: number, plain: string): string => {
		const current = readyData();
		const day = current?.view.columns.find((c) => c.key === dayKey);
		if (current === undefined || day === undefined) return plain;
		const move = ledgerOrderTo(day, entryId, position);
		if (move.ok) {
			return commitOrder(current, day, move.order, move.words) ? move.words : `${plain} ${PLACE_NOT_TAKEN}`;
		}
		// Already where it was asked to go (the usual order put it there): nothing to save, the place is still said.
		const drawn = ledgerDrawn(day);
		const at = drawn.findIndex((e) => e.id === entryId);
		return at === -1 ? plain : ledgerPlacedWords(nameIn(day, entryId), dayKey, at + 1, drawn.length);
	};
	const nameIn = (day: LedgerDay, entryId: string): string =>
		day.entries.find((e) => e.id === entryId)?.name ?? "That line";

	/**
	 * Puts a line on a day at a place: on its own day that is a reorder, on another day the move and then the place. Says why not
	 * when core refuses, or when the line already is there. True when it was done; false when it was not, so a form can stay open.
	 */
	const placeEntry = async (entryId: string, toKey: string, position: number): Promise<boolean> => {
		const current = readyData();
		if (current === undefined) return false;
		if (moving.value || adding.value || editWriteOut()) {
			refusedMove(PLACE_BUSY);
			return false;
		}
		if (editId.value !== undefined) {
			refusedMove(MOVE_FORM_OPEN);
			return false;
		}
		const checked = ledgerPlaceCheck(current.snapshot, { entryId, toDay: toKey, position }, source.now());
		if (!checked.ok) {
			// Refused, or the line already is where this puts it: either way the words are said, and a form stays open on them.
			refusedMove(checked.kind === "same" ? `${NOT_MOVED} ${LEDGER_PLACE_WORDS.stays}` : checked.message);
			return false;
		}
		if (checked.kind === "order") {
			const day = current.view.columns.find((c) => c.key === checked.day);
			if (day === undefined) return false;
			commitOrder(current, day, checked.order.order, checked.order.words, { entryId, target: "entry" });
			return true;
		}
		return moveEntry(entryId, checked.day, checked.position);
	};

	/** A line dropped on the empty part of a day (reorder mode): the end of that day. */
	const placeOnDay = (entryId: string, dayKey: IsoDate): void => {
		const day = readyData()?.view.columns.find((c) => c.key === dayKey);
		if (day === undefined) return;
		const own = day.entries.some((e) => e.id === entryId);
		void placeEntry(entryId, dayKey, day.entries.length + (own ? 0 : 1));
	};

	const openPlace = (entryId: string): void => {
		const state = readyData();
		if (state === undefined || editId.value !== undefined) {
			if (editId.value !== undefined) refusedMove(MOVE_FORM_OPEN);
			return;
		}
		const entry = state.view.columns.flatMap((c) => c.entries).find((e) => e.id === entryId);
		if (entry === undefined || !ledgerCanPlace(entry)) return;
		batch(() => {
			placeError.value = "";
			placing.value = { entryId };
			focusPlace(entryId, "day");
		});
	};
	const closePlace = (): void => {
		const open = placing.value;
		batch(() => {
			placing.value = undefined;
			placeError.value = "";
			if (open !== undefined) focusPlace(open.entryId, "open");
		});
	};
	/** The day select changed: the place goes back to that day's default. */
	const pickPlaceDay = (value: string): void => {
		const open = placing.value;
		if (open === undefined) return;
		batch(() => {
			placeError.value = "";
			placing.value = { entryId: open.entryId, dayKey: value };
		});
	};
	const pickPlacePosition = (value: string): void => {
		const open = placing.value;
		const form = placeForm.value;
		if (open === undefined || form === undefined) return;
		batch(() => {
			placeError.value = "";
			placing.value = { entryId: open.entryId, dayKey: form.dayKey, position: Number(value) };
		});
	};
	/** Move: does what the form says. The form closes when it was done, and stays (with the reason) when it was refused. */
	const submitPlace = async (): Promise<void> => {
		const form = placeForm.value;
		if (form === undefined || form.unchanged) return;
		const before = eNoticeSeq.value;
		const done = await placeEntry(form.entryId, form.dayKey, form.position);
		if (done) {
			placing.value = undefined;
			placeError.value = "";
		} else {
			// The words of THIS attempt (a notice written since the press, never an older one): every refusal on the way says its reason.
			placeError.value = (eNoticeSeq.value === before ? undefined : eNotice.value?.text) ?? NOT_MOVED;
		}
	};

	/** Shift and an arrow on an entry: one column back or forward among the days on show. */
	const moveStep = (entryId: string, step: -1 | 1): void => {
		const current = readyData();
		if (current === undefined) return;
		const columns = current.view.columns;
		const from = columns.find((c) => c.entries.some((e) => e.id === entryId));
		if (from === undefined) return;
		const to = neighbour(
			columns.map((c) => c.key),
			from.key,
			step,
		);
		if (to === undefined) {
			refusedMove(
				`Not moved. That is the ${step < 0 ? "first" : "last"} day on show. Show more days with the buttons above the days, or change its day in the edit form.`,
			);
			return;
		}
		void moveEntry(entryId, to);
	};

	// ---------------------------------------------------------------------------------------------------------------
	// Reordering the lines inside a day (MR-155): by drag, by Move up and Move down, or by Shift and the up or down arrow.
	// Core says what a move does (`ledgerOrderStep`, `ledgerOrderOnto`) and checks it (`ledgerReorderCheck`); the source saves.

	/** Says something in the live region; the same words twice in a row still announce (a trailing no-break space changes the text). */
	const orderWords = (text: string, failure = false): void => {
		sayIsFailure = failure;
		announcement.value = announcement.value === text ? `${text}\u00a0` : text;
	};

	/** A refused or failed reorder: written on the status line and said by the live region, with focus left where it was. */
	const refusedOrder = (text: string): void => {
		batch(() => {
			eSay({ kind: "problem", text, quiet: true });
			orderWords(text, true);
		});
	};

	/** Shows a snapshot without asking the server (the edit form that is open stays open on it). */
	const show = (snapshot: LedgerSnapshot): void => {
		if (readyData() !== undefined) load.value = make(snapshot, focusDate.value);
	};

	/** After a save that did not go through: the screen goes back to what the server has, the words say why, then it reads again. */
	const recover = async (words: string, reread: boolean): Promise<void> => {
		epoch += 1;
		pendingSaves = [];
		batch(() => {
			if (base !== undefined)
				show(
					ledgerWithPlaces(
						base,
						[...confirmedPlaces].map(([entryId, sortOrder]) => ({ entryId, sortOrder })),
					),
				);
			refusedOrder(words);
		});
		if (!reread) return;
		try {
			const before = moves;
			const fresh = await source.ledgerSnapshot();
			confirmedPlaces.clear();
			show(adopt(fresh, before));
		} catch {
			// Nothing to read: the screen stays on what the server last confirmed.
		}
	};

	/** Queues one save behind the ones before it. */
	const queueSave = (
		dayKey: IsoDate,
		expected: readonly string[],
		order: readonly string[] | undefined,
		places: readonly Place[],
	): void => {
		const mine = epoch;
		const requestId = makeRequestId();
		pendingSaves.push(places);
		moves += 1;
		inFlight += 1;
		orderQueue = orderQueue.then(async () => {
			try {
				if (mine !== epoch) return;
				try {
					const answer = await source.reorderLedgerDay({
						day: dayKey,
						expected,
						requestId,
						...(order === undefined ? {} : { order }),
					});
					if (answer.ok || answer.kind === "same") {
						for (const place of places) confirmedPlaces.set(place.entryId, place.sortOrder);
					} else {
						await recover(answer.message, true);
					}
				} catch (error) {
					await recover(messageOf(error, LEDGER_ORDER_WORDS.saveFailed), true);
				}
			} finally {
				pendingSaves = pendingSaves.filter((saved) => saved !== places);
				inFlight -= 1;
			}
		});
	};

	/** Shows a new order of one day at once and saves it behind; `order` none is the usual order. */
	const commitOrder = (
		current: Extract<LoadState, { kind: "ready" }>,
		day: LedgerDay,
		order: readonly string[] | undefined,
		words: string,
		focus?: { readonly entryId: string; readonly target: "up" | "down" | "entry" },
	): boolean => {
		const expected = day.order.ids;
		const checked = ledgerReorderCheck(
			current.snapshot,
			{ day: day.key, expected, ...(order === undefined ? {} : { order }) },
			source.now(),
		);
		if (!checked.ok) {
			if (checked.kind !== "same") refusedOrder(checked.message);
			return false;
		}
		batch(() => {
			show(ledgerWithPlaces(current.snapshot, checked.plan.places));
			orderWords(words);
			if (focus !== undefined) {
				reorderFocusSeq += 1;
				reorderFocus.value = { ...focus, seq: reorderFocusSeq };
			}
		});
		queueSave(day.key, expected, order, checked.plan.places);
		return true;
	};

	const dayOf = (current: Extract<LoadState, { kind: "ready" }>, entryId: string): LedgerDay | undefined =>
		current.view.columns.find((c) => c.entries.some((e) => e.id === entryId));

	/** Move up (-1) or down (1) one place in the day. `target` is what gets focus afterwards: the button pressed, or the line. */
	const reorderStep = (entryId: string, step: -1 | 1, target: "up" | "down" | "entry"): void => {
		const current = readyData();
		if (current === undefined) return;
		const day = dayOf(current, entryId);
		if (day === undefined) return;
		const move = ledgerOrderStep(day, entryId, step);
		if (!move.ok) {
			if (move.kind === "end") orderWords(move.words);
			return;
		}
		commitOrder(current, day, move.order, move.words, { entryId, target });
	};

	/** A line dropped onto another line's place in the same day. */
	const reorderOnto = (entryId: string, ontoId: string): void => {
		const current = readyData();
		if (current === undefined) return;
		const day = dayOf(current, entryId);
		const onto = dayOf(current, ontoId);
		if (day === undefined || onto === undefined) return;
		if (onto === day) {
			const move = ledgerOrderOnto(day, entryId, ontoId);
			if (move.ok) commitOrder(current, day, move.order, move.words);
			return;
		}
		// A line of another day: land on that day in the place the line held (it takes the place and the rest move down).
		void placeEntry(entryId, onto.key, ledgerDrawn(onto).findIndex((e) => e.id === ontoId) + 1);
	};

	/** "Back to the usual order" for one day (saved as no places). */
	const resetOrder = (dayKey: IsoDate): void => {
		const current = readyData();
		const day = current?.view.columns.find((c) => c.key === dayKey);
		if (current === undefined || day === undefined || !day.order.custom) return;
		commitOrder(current, day, undefined, LEDGER_ORDER_WORDS.resetDone);
	};

	const toggleReordering = (): void => {
		const on = !reordering.value;
		batch(() => {
			reordering.value = on;
			drag.dragging.value = undefined;
			drag.over.value = undefined;
			reorderFocus.value = undefined;
			placing.value = undefined;
			placeError.value = "";
			// Said as the handles appear (the hint is not live); on Done the old line goes, unless it is a failure.
			if (on) orderWords(`Reordering. ${LEDGER_ORDER_WORDS.on}`);
			else if (!sayIsFailure) announcement.value = "";
		});
	};

	return {
		load,
		pickTags,
		start,
		refresh,
		reordering,
		reorderFocus,
		reorderStep,
		reorderOnto,
		placeOnDay,
		placing,
		placeForm,
		placeError,
		placeFocus,
		openPlace,
		closePlace,
		pickPlaceDay,
		pickPlacePosition,
		submitPlace,
		placeEntry,
		resetOrder,
		toggleReordering,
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
		ownerId,
		shownOwner,
		setOwner: (value: string) => {
			clearError("note");
			edit(ownerId, value);
		},
		errors,
		summary,
		invalid,
		adding,
		notice,
		noticeSeq,
		undoing,
		setDirection: (value: LedgerDirection) => {
			direction.value = value;
			// Money in takes only a fund: choosing it clears any other envelope, and its mistake.
			if (value === "in" && !incomeEnvelopeIds().includes(envelopeId.value)) envelopeId.value = "";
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
		// Editing one transaction.
		editId,
		eAmount,
		eNote,
		eDay,
		eEnvelope,
		eOwner,
		eStatus,
		ePrivate,
		eErrors,
		eSummary,
		eInvalid,
		eOpenSeq,
		saving,
		confirmRemove,
		removing,
		confirmUnlock,
		locking,
		eNotice,
		eNoticeSeq,
		eFocus,
		eUndoing,
		openEntry,
		closeEdit,
		dismissNotice,
		aliasNames,
		suggestions,
		eSuggestions,
		renameOffer,
		renameChecked,
		ruleOffer,
		setRename: (on: boolean) => {
			renameTick.value = on ? offerKey(renameOffer.value) : undefined;
		},
		setEditAmount: (value: string) => {
			clearEditError("amount");
			eEdit(eAmount, value);
		},
		setEditNote: (value: string) => {
			clearEditError("note");
			eEdit(eNote, value);
		},
		setEditDay: (value: string) => {
			clearEditError("day");
			eEdit(eDay, value);
		},
		setEditOwner: (value: string) => {
			clearEditError("note");
			eEdit(eOwner, value);
		},
		setEditEnvelope: (value: string) => {
			clearEditError("envelope");
			eEdit(eEnvelope, value);
		},
		setEditStatus: (value: EntryStatus) => {
			eStatus.value = value;
			editRequestId = makeRequestId();
		},
		setEditPrivate: (value: boolean) => {
			ePrivate.value = value;
			editRequestId = makeRequestId();
		},
		saveEdit,
		askRemove,
		keepIt,
		removeIt,
		askUnlock,
		keepLocked,
		unlockIt,
		relockIt,
		undoEdit,
		drag,
		moving,
		moveEntry,
		moveStep,
	};
}

/** What the Ledger page is wired to. */
export type LedgerController = ReturnType<typeof createLedgerController>;
