/**
 * Everything the Money movements page does, as signals: loading the table, the filter, the add / edit form, saving, the two-step
 * Remove, and the "Try a bank line" card. It reads and writes only through a {@link DataSource} and hands every rule to
 * `@home-budget/core` (`movementsPage` words the list, `movementFormCheck` checks the form, `movementCatches` says what a Match
 * would catch, `movementTryLine` reads a pasted line). Nothing here matches a word or adds up money. The components only show
 * these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	ALLOWANCE,
	movementCatches,
	movementFormCheck,
	movementTryLine,
	movementsPage,
	type MovementCatchReport,
	type MovementFormField,
	type MovementFormInput,
	type MovementRowView,
	type MovementTryResult,
	type MovementsPage,
	type MovementRecord,
	type MovementSaveRequest,
	type MovementsSnapshot,
	type UndoOutcome,
} from "@home-budget/core";
import type { MovementRemoveResult, MovementSaveResult } from "@home-budget/core/wire";
import { TOAST_WORDS } from "../../toast/toast-words.ts";
import { announceChange, outcomeOfResult } from "../../toast/toasts.ts";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { movementsList, type MovementsList } from "./money-movements-list.ts";
import { MOVEMENTS_WORDS as W } from "./money-movements-words.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: MovementsSnapshot };

/** The form is open for a new row, or for the row `id`. */
export type Editing = { readonly kind: "new" } | { readonly kind: "edit"; readonly id: string };

/** What is typed and picked in the form. "" in a dropdown is "none" / "not set" (core's convention). */
export interface MovementFormValues {
	readonly match: string;
	readonly moneyIn: string;
	readonly moneyOut: string;
	readonly personId: string;
}

export type FormErrors = Readonly<Partial<Record<MovementFormField, string>>>;

/** What the last press told the admin, in words (announced as a status). `lines` are extra sentences under the title. */
export interface Notice {
	readonly kind: "working" | "saved" | "removed" | "refused" | "gone" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Which rows the list shows: all, or only the ones that need fixing (the "Show" choice). */
export type Show = "all" | "fixing";

/**
 * Where focus goes next. `status`, `form` (a form just opened: the first field in the page, the panel's heading beside the list),
 * `summary` (the error summary), `add`, `find` (the Find field), `show` (the checked "Show" choice), `field:<field>`, `edit:<id>`,
 * `remove:<id>`, `keep:<id>`. A row's own target (`edit:<id>`) can be gone (Find or Show has hidden the row): the page then
 * falls back to `find`, then to the list's heading.
 */
export interface FocusTarget {
	readonly id: string;
	/** Counts up each time, so the page moves focus again even to the same place. */
	readonly seq: number;
}

/** The line the person asked about: what they typed, and which way the money went. */
export interface Tried {
	readonly text: string;
	readonly moneyIn: boolean;
}

export const BLANK_FORM: MovementFormValues = { match: "", moneyIn: "", moneyOut: "", personId: "" };

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** The form's field a value belongs to (the person's field is called `person` in core's errors). */
const errorKeyOf = (field: keyof MovementFormValues): MovementFormField =>
	field === "personId" ? "person" : field;

/** What a row says, whole: two rows that read the same have the same key (a row that someone changed since reads differently). */
const movementKey = (row: MovementRecord): string =>
	JSON.stringify([row.match, row.moneyIn ?? null, row.moneyOut ?? null, row.personId ?? null]);

/** A saved row as the write that puts it there (nothing for "none"); no id, so a write of it makes a new row. */
const requestOf = (row: MovementRecord): MovementSaveRequest => ({
	match: row.match,
	...(row.moneyIn === undefined ? {} : { moneyIn: row.moneyIn }),
	...(row.moneyOut === undefined ? {} : { moneyOut: row.moneyOut }),
	...(row.personId === undefined ? {} : { personId: row.personId }),
});

export function createMovementsController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const filter = signal("");
	const show = signal<Show>("all");
	const editing = signal<Editing | undefined>(undefined);
	const form = signal<MovementFormValues>(BLANK_FORM);
	const errors = signal<FormErrors>({});
	const saving = signal(false);
	/** The row asking "Remove?" before it goes through (in the form that row's Edit opened). */
	const confirmingRemove = signal<string | undefined>(undefined);
	/** The row whose removal is on its way. */
	const removing = signal<string | undefined>(undefined);
	const notice = signal<Notice | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	/** After a write whose list couldn't be read again (or a refresh that failed): the rows shown may be out of date. */
	const staleList = signal(false);
	const tryText = signal("");
	const tryMoneyIn = signal(false);
	/** What was asked at the last press of "Try it"; the answer is read from the table as it is now. */
	const tried = signal<Tried | undefined>(undefined);
	/** The request id of each write that hasn't been answered yet: a retry of the very same press reuses it, so it writes once. */
	const requestIds = new Map<string, string>();

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const snapshotOf = (): MovementsSnapshot | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.snapshot : undefined;
	};

	/** The list's words, kept for as long as the table and the filter are the same ones. */
	let pageMemo:
		| { readonly snapshot: MovementsSnapshot; readonly filter: string; readonly page: MovementsPage }
		| undefined;
	const page = (): MovementsPage | undefined => {
		const snapshot = snapshotOf();
		if (snapshot === undefined) return undefined;
		const text = filter.value;
		if (pageMemo?.snapshot === snapshot && pageMemo.filter === text) return pageMemo.page;
		const built = movementsPage(snapshot, text);
		pageMemo = { snapshot, filter: text, page: built };
		return built;
	};

	/**
	 * The money movement being changed in core's words, whatever Find or Show is narrowed to (the form's "Saved now" and its Remove
	 * need it even when the list hides the row); kept for the same table and the same row.
	 */
	let editingRowMemo:
		| { readonly snapshot: MovementsSnapshot; readonly id: string; readonly row: MovementRowView | undefined }
		| undefined;
	const editingRow = (): MovementRowView | undefined => {
		const snapshot = snapshotOf();
		const mode = editing.value;
		if (snapshot === undefined || mode?.kind !== "edit") return undefined;
		if (editingRowMemo?.snapshot === snapshot && editingRowMemo.id === mode.id) return editingRowMemo.row;
		const row = movementsPage(snapshot).rows.find((r) => r.id === mode.id);
		editingRowMemo = { snapshot, id: mode.id, row };
		return row;
	};

	/** The rows the list shows: core's page narrowed by the "Show" choice. */
	const list = (): MovementsList | undefined => {
		const built = page();
		const snapshot = snapshotOf();
		return built === undefined || snapshot === undefined
			? undefined
			: movementsList(built, show.value, snapshot.movements.length);
	};

	/** The form as core's input: the row being edited carries its id. */
	const inputOf = (): MovementFormInput => {
		const mode = editing.value;
		return { ...(mode?.kind === "edit" ? { id: mode.id } : {}), ...form.value };
	};

	/** What the typed words would catch, read again on every keystroke (pure and cheap). */
	let catchMemo:
		| {
				readonly snapshot: MovementsSnapshot;
				readonly mode: Editing;
				readonly values: MovementFormValues;
				readonly report: MovementCatchReport;
		  }
		| undefined;
	const catches = (): MovementCatchReport | undefined => {
		const snapshot = snapshotOf();
		const mode = editing.value;
		if (snapshot === undefined || mode === undefined) return undefined;
		const values = form.value;
		if (catchMemo?.snapshot === snapshot && catchMemo.mode === mode && catchMemo.values === values) {
			return catchMemo.report;
		}
		const report = movementCatches(snapshot, inputOf());
		catchMemo = { snapshot, mode, values, report };
		return report;
	};

	/** The warnings a good form carries (an alias uses the same words, lines an alias names today); a form with mistakes has none to show yet. */
	const warnings = (): readonly string[] => {
		const snapshot = snapshotOf();
		if (snapshot === undefined || editing.value === undefined) return [];
		const check = movementFormCheck(snapshot, inputOf());
		return check.ok ? check.warnings : [];
	};

	const tryResult = (): MovementTryResult | undefined => {
		const snapshot = snapshotOf();
		const asked = tried.value;
		return snapshot === undefined || asked === undefined ? undefined : movementTryLine(snapshot, asked);
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const snapshot = await source.movementsSnapshot();
			batch(() => {
				load.value = { kind: "ready", snapshot };
				staleList.value = false;
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so by returning false. */
	const refresh = async (): Promise<boolean> => {
		try {
			const snapshot = await source.movementsSnapshot();
			batch(() => {
				load.value = { kind: "ready", snapshot };
				staleList.value = false;
			});
			return true;
		} catch {
			staleList.value = true;
			return false;
		}
	};

	const setFilter = (value: string): void => {
		filter.value = value;
	};

	const setShow = (value: Show): void => {
		show.value = value;
	};

	// The three buttons below sit in the list's own states and are gone once they are pressed (the rows come back, or the
	// problem line has done its job), so each sends focus to the control that now holds the answer.

	/** "Show the ones that need fixing": narrow to them, and focus the Show choice (now "Needs fixing"). */
	const showProblems = (): void => {
		show.value = "fixing";
		moveFocus("show");
	};

	/** "Clear the search" (nothing matched): empty the search and show every row again; focus goes to the Find field. */
	const clearSearch = (): void => {
		batch(() => {
			filter.value = "";
			show.value = "all";
		});
		moveFocus("find");
	};

	/** "Show all" (nothing needs fixing): back to every row (the search, if any, stays); focus goes to the Show choice. */
	const showAll = (): void => {
		show.value = "all";
		moveFocus("show");
	};

	/**
	 * Focus after a form was refused: with two or more mistakes the summary at the top of the form, with one the field itself.
	 * `first` is core's first field with a mistake.
	 */
	const focusMistakes = (mistakes: FormErrors, first: MovementFormField): void => {
		moveFocus(Object.keys(mistakes).length >= ERROR_SUMMARY_FROM ? "summary" : `field:${first}`);
	};

	/** A link in the error summary: focus goes to that field. */
	const goToField = (field: MovementFormField): void => {
		moveFocus(`field:${field}`);
	};

	const closeForm = (): void => {
		batch(() => {
			editing.value = undefined;
			form.value = BLANK_FORM;
			errors.value = {};
			// Remove's question is part of the row's form: it goes when the form does.
			confirmingRemove.value = undefined;
		});
	};

	/** While a save or a removal is in flight the form and the rows stay as they are: the answer lands on what was sent. */
	const inFlight = (): boolean => saving.value || removing.value !== undefined;

	const openAdd = (): void => {
		if (snapshotOf() === undefined || inFlight()) return;
		batch(() => {
			editing.value = { kind: "new" };
			form.value = BLANK_FORM;
			errors.value = {};
			notice.value = undefined;
			confirmingRemove.value = undefined;
		});
		moveFocus("form");
	};

	const openEdit = (id: string): void => {
		const row = snapshotOf()?.movements.find((m) => m.id === id);
		if (row === undefined || inFlight()) return;
		batch(() => {
			editing.value = { kind: "edit", id };
			form.value = {
				match: row.match,
				moneyIn: row.moneyIn ?? "",
				moneyOut: row.moneyOut ?? "",
				personId: row.personId ?? "",
			};
			errors.value = {};
			notice.value = undefined;
			confirmingRemove.value = undefined;
		});
		moveFocus("form");
	};

	/** Cancel: the form closes and focus goes back to the button that opened it. */
	const cancel = (): void => {
		const mode = editing.value;
		if (mode === undefined || inFlight()) return;
		closeForm();
		moveFocus(mode.kind === "new" ? "add" : `edit:${mode.id}`);
	};

	const setField = <K extends keyof MovementFormValues>(field: K, value: MovementFormValues[K]): void => {
		if (inFlight()) return;
		batch(() => {
			// A person belongs to an allowance only: when money out stops being one, the person goes with it.
			const leavesAllowance = field === "moneyOut" && value !== ALLOWANCE && form.value.personId !== "";
			form.value = { ...form.value, [field]: value, ...(leavesAllowance ? { personId: "" } : {}) };
			// A mistake is cleared as soon as its field is touched; the form is checked again at the next save.
			const cleared = [errorKeyOf(field), ...(leavesAllowance ? (["person"] as const) : [])];
			if (cleared.some((key) => errors.value[key] !== undefined)) {
				errors.value = Object.fromEntries(
					Object.entries(errors.value).filter(([name]) => !cleared.some((key) => key === name)),
				);
			}
		});
	};

	/** The request id for this exact write: the same press sent again reuses it; any change to what is sent makes a new one. */
	const requestIdFor = (key: string): string => {
		const known = requestIds.get(key);
		if (known !== undefined) return known;
		const made = makeRequestId();
		requestIds.set(key, made);
		return made;
	};

	// ----- The way back after a write (the change notice's Undo) -----

	/** The reversing write's answer as the notice's outcome; the list is read again either way. */
	const outcomeOf = async (
		run: () => Promise<MovementSaveResult | MovementRemoveResult>,
		done: string,
	): Promise<UndoOutcome> => {
		const result = await run();
		await refresh();
		return outcomeOfResult(result, done, ["saved", "removed"]);
	};

	/** Reads the row as it is on the server now, so an Undo never writes over a change made since (the table has no version). */
	const currentRow = async (id: string): Promise<MovementRecord | undefined> =>
		(await source.movementsSnapshot()).movements.find((m) => m.id === id);

	/** After a change to a saved row: Undo saves what it was, while the row still reads as the save left it. */
	const offerUndoSave = (id: string, before: MovementRecord): void => {
		const after = snapshotOf()?.movements.find((m) => m.id === id);
		// A save that changed nothing has nothing to undo.
		if (after === undefined || movementKey(after) === movementKey(before)) return;
		const left = movementKey(after);
		announceChange("saved", before.match, async () => {
			const now = await currentRow(id);
			if (now === undefined) return { kind: "refused", message: TOAST_WORDS.gone };
			if (movementKey(now) !== left) return { kind: "refused", message: TOAST_WORDS.changedSince };
			return outcomeOf(
				() => source.saveMovement({ ...requestOf(before), id, requestId: makeRequestId() }),
				W.undoneSave(before.match),
			);
		});
	};

	/** After a new row: Undo removes it (archives it), while it still reads as the save left it. */
	const offerUndoCreate = (id: string): void => {
		const after = snapshotOf()?.movements.find((m) => m.id === id);
		if (after === undefined) return;
		const left = movementKey(after);
		announceChange("saved", after.match, async () => {
			const now = await currentRow(id);
			if (now === undefined) return { kind: "refused", message: TOAST_WORDS.gone };
			if (movementKey(now) !== left) return { kind: "refused", message: TOAST_WORDS.changedSince };
			return outcomeOf(() => source.removeMovement(id, makeRequestId()), W.undoneCreate(after.match));
		});
	};

	/** After a Remove (the row is archived): Undo adds the same details again as a new row; the archived one stays archived. */
	const offerUndoRemove = (before: MovementRecord): void => {
		announceChange("deleted", before.match, () =>
			outcomeOf(
				() => source.saveMovement({ ...requestOf(before), requestId: makeRequestId() }),
				W.undoneRemove(before.match),
			),
		);
	};

	const save = async (): Promise<void> => {
		const snapshot = snapshotOf();
		const mode = editing.value;
		if (snapshot === undefined || mode === undefined || saving.value) return;
		const check = movementFormCheck(snapshot, inputOf());
		if (!check.ok) {
			batch(() => {
				errors.value = check.errors;
				notice.value = undefined;
			});
			focusMistakes(check.errors, check.first);
			return;
		}
		const key = `save|${JSON.stringify(check.request)}`;
		// Only the press being retried keeps its id: a changed form is a new press, so older ids for other contents go.
		for (const known of [...requestIds.keys()])
			if (known.startsWith("save|") && known !== key) requestIds.delete(known);
		const requestId = requestIdFor(key);
		const before = mode.kind === "edit" ? snapshot.movements.find((m) => m.id === mode.id) : undefined;
		batch(() => {
			errors.value = {};
			saving.value = true;
			notice.value = { kind: "working", title: W.workingSave, lines: [] };
		});
		try {
			const result = await source.saveMovement({ ...check.request, requestId });
			// The press was answered (saved, refused or gone): the next press is a new one.
			requestIds.delete(key);
			await refresh();
			if (result.kind === "saved") {
				batch(() => {
					closeForm();
					notice.value = { kind: "saved", title: W.saved(check.request.match), lines: check.warnings };
				});
				moveFocus("status");
				if (mode.kind === "new") offerUndoCreate(result.id);
				else if (before !== undefined) offerUndoSave(result.id, before);
			} else if (result.kind === "refused") {
				batch(() => {
					errors.value = result.errors;
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
				});
				focusMistakes(result.errors, result.first);
			} else {
				batch(() => {
					closeForm();
					notice.value = { kind: "gone", title: W.goneTitle, lines: [result.message] };
				});
				moveFocus("status");
			}
		} catch (error) {
			// The form stays as it was, with what was typed. A lost connection keeps the request id, so a retry of the same press
			// writes once; an answer from the server (an error status) ends the press, so the next one is new.
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	/** The first press asks; "Yes, remove it" goes through. */
	const askRemove = (id: string): void => {
		if (snapshotOf() === undefined || inFlight()) return;
		confirmingRemove.value = id;
		moveFocus(`keep:${id}`);
	};

	const cancelRemove = (id: string): void => {
		confirmingRemove.value = undefined;
		// The question's buttons are gone: the Remove button that asked is the place to be.
		moveFocus(`remove:${id}`);
	};

	const remove = async (id: string): Promise<void> => {
		const snapshot = snapshotOf();
		if (snapshot === undefined || inFlight()) return;
		const removedRow = snapshot.movements.find((m) => m.id === id);
		const match = removedRow?.match ?? "";
		const key = `remove|${id}`;
		const requestId = requestIdFor(key);
		batch(() => {
			confirmingRemove.value = undefined;
			removing.value = id;
			notice.value = { kind: "working", title: W.removing, lines: [] };
		});
		try {
			const result = await source.removeMovement(id, requestId);
			requestIds.delete(key);
			await refresh();
			batch(() => {
				const open = editing.value;
				if (open?.kind === "edit" && open.id === id) closeForm();
				notice.value =
					result.kind === "removed"
						? { kind: "removed", title: W.removed(match), lines: [W.removedBody] }
						: { kind: "gone", title: W.goneTitle, lines: [result.message] };
			});
			moveFocus("status");
			if (result.kind === "removed" && removedRow !== undefined) offerUndoRemove(removedRow);
		} catch (error) {
			// A lost connection keeps the request id (a retry writes once); an answer from the server ends the press, so the next one is new.
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			batch(() => {
				notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			});
			// Nothing changed and the row is still listed; the question's buttons are gone, so go back to Remove.
			moveFocus(`remove:${id}`);
		} finally {
			removing.value = undefined;
		}
	};

	const setTryText = (value: string): void => {
		tryText.value = value;
	};

	const setTryMoneyIn = (value: boolean): void => {
		tryMoneyIn.value = value;
	};

	/** "Try it": reads the line as typed. The answer is worked out from the table as it is, so a save after it keeps it true. */
	const tryIt = (): void => {
		if (snapshotOf() === undefined) return;
		tried.value = { text: tryText.value, moneyIn: tryMoneyIn.value };
	};

	return {
		load,
		filter,
		show,
		editing,
		form,
		errors,
		saving,
		confirmingRemove,
		removing,
		notice,
		focusTarget,
		staleList,
		tryText,
		tryMoneyIn,
		tried,
		page,
		list,
		editingRow,
		catches,
		warnings,
		tryResult,
		start,
		refresh,
		setFilter,
		setShow,
		showProblems,
		clearSearch,
		showAll,
		goToField,
		openAdd,
		openEdit,
		cancel,
		setField,
		save,
		askRemove,
		cancelRemove,
		remove,
		setTryText,
		setTryMoneyIn,
		tryIt,
	};
}

export type MovementsController = ReturnType<typeof createMovementsController>;
