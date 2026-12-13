/**
 * Everything the Tags page does, as signals: loading the list, the filter, the add / change form, saving, and the two-step Archive and
 * the one-step Restore. It reads and writes only through a {@link DataSource} and hands every rule to `@home-budget/core` (`tagsPage`
 * words the list, `tagFormCheck` checks the form). Nothing here decides whether a word is free. The components only show these
 * signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	TAG_FIELD_ORDER,
	tagBasis,
	tagBlankForm,
	tagFormCheck,
	tagFormFor,
	tagsPage,
	type DefinedTag,
	type TagFormField,
	type TagFormInput,
	type TagRowView,
	type TagsPage,
	type TagsShow,
	type TagsSnapshot,
	type UndoOutcome,
} from "@home-budget/core";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
import type { TagArchiveResult, TagSaveResult } from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { announceChange, outcomeOfResult } from "../../toast/toasts.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { TAGS_WORDS as W } from "./tags-words.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: TagsSnapshot };

/** The form is open for a new tag, or for the row `id` as it was when the form opened (`basis`). */
export type Editing =
	{ readonly kind: "new" } | { readonly kind: "edit"; readonly id: string; readonly basis: string };

/** What is typed in the form. */
export type TagFormValues = Omit<TagFormInput, "id" | "basis">;

export type FormErrors = Readonly<Partial<Record<TagFormField, string>>>;

/** What the last press told the admin, in words (announced as a status). `lines` are extra sentences under the title. */
export interface Notice {
	readonly kind: "working" | "saved" | "archived" | "refused" | "gone" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Which rows the list shows (the "Show" choice): core's own `TagsShow`. */
export type Show = TagsShow;

/**
 * Where focus goes next. `status`, `form` (the open form's heading), `summary` (the error summary), `add`, `find` (the Find field),
 * `show` (the checked "Show" choice), `field:<field>`, `edit:<id>`, `archive:<id>`, `keep:<id>`, `unlisted:<name>`. A row's own target
 * can be gone (Find or Show has hidden the row): the page falls back to `find`, then the list's heading.
 */
export interface FocusTarget {
	readonly id: string;
	/** Counts up each time, so the page moves focus again even to the same place. */
	readonly seq: number;
}

export const BLANK_FORM: TagFormValues = tagBlankForm();

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

export function createTagsController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const filter = signal("");
	const show = signal<Show>("all");
	const editing = signal<Editing | undefined>(undefined);
	const form = signal<TagFormValues>(BLANK_FORM);
	const errors = signal<FormErrors>({});
	const saving = signal(false);
	/** The row asking "Archive?" before it goes through. */
	const confirmingArchive = signal<string | undefined>(undefined);
	/** The row whose archive or restore is on its way. */
	const changing = signal<string | undefined>(undefined);
	const notice = signal<Notice | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	/** After a write whose list couldn't be read again (or a refresh that failed): the rows shown may be out of date. */
	const staleList = signal(false);
	/** The request id of each write that hasn't been answered yet: a retry of the very same press reuses it, so it writes once. */
	const requestIds = new Map<string, string>();

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const snapshotOf = (): TagsSnapshot | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.snapshot : undefined;
	};

	const rowOf = (id: string): DefinedTag | undefined => snapshotOf()?.tags.find((t) => t.id === id);

	/** The list's words, kept for as long as the list and the switches are the same ones. */
	let pageMemo:
		| {
				readonly snapshot: TagsSnapshot;
				readonly filter: string;
				readonly show: Show;
				readonly page: TagsPage;
		  }
		| undefined;
	const page = (): TagsPage | undefined => {
		const snapshot = snapshotOf();
		if (snapshot === undefined) return undefined;
		const text = filter.value;
		const choice = show.value;
		if (pageMemo?.snapshot === snapshot && pageMemo.filter === text && pageMemo.show === choice) {
			return pageMemo.page;
		}
		const built = tagsPage(snapshot, { filter: text, show: choice });
		pageMemo = { snapshot, filter: text, show: choice, page: built };
		return built;
	};

	/**
	 * The tag being changed in core's words, whatever Find or Show is narrowed to (the form's "Saved now" and its Archive need it even
	 * when the list hides the row); kept for the same list and the same tag.
	 */
	let editingRowMemo:
		| { readonly snapshot: TagsSnapshot; readonly id: string; readonly row: TagRowView | undefined }
		| undefined;
	const editingRow = (): TagRowView | undefined => {
		const snapshot = snapshotOf();
		const mode = editing.value;
		if (snapshot === undefined || mode?.kind !== "edit") return undefined;
		if (editingRowMemo?.snapshot === snapshot && editingRowMemo.id === mode.id) return editingRowMemo.row;
		const row = tagsPage(snapshot, { show: "archived" })
			.rows.concat(tagsPage(snapshot).rows)
			.find((r) => r.id === mode.id);
		editingRowMemo = { snapshot, id: mode.id, row };
		return row;
	};

	/** The form as core's input: the row being changed carries its id and what it was when the form opened. */
	const inputOf = (): TagFormInput => {
		const mode = editing.value;
		return { ...(mode?.kind === "edit" ? { id: mode.id, basis: mode.basis } : {}), ...form.value };
	};

	/** A list that was read: shown, and "Show" goes back to "All" when it has nothing left to narrow. */
	const apply = (snapshot: TagsSnapshot): void => {
		batch(() => {
			load.value = { kind: "ready", snapshot };
			staleList.value = false;
			if (snapshot.tags.length === 0) show.value = "all";
		});
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			apply(await source.tagsSnapshot());
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so by returning false. */
	const refresh = async (): Promise<boolean> => {
		try {
			apply(await source.tagsSnapshot());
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

	// The buttons in the list's own states are gone once pressed, so each sends focus to the control that now holds the answer.

	/** "Show the ones that need fixing": narrows the list to them, and focus goes to the Show choice. */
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

	/** "Show all" (nothing needs fixing, or nothing is archived): back to every row (the search stays); focus goes to the Show choice. */
	const showAll = (): void => {
		show.value = "all";
		moveFocus("show");
	};

	/** "Show archived tags" (every tag is archived): focus goes to the Show choice. */
	const showArchived = (): void => {
		show.value = "archived";
		moveFocus("show");
	};

	/** A link in the error summary: focus goes to that field. */
	const goToField = (field: TagFormField): void => {
		moveFocus(`field:${field}`);
	};

	/** Focus after a form was refused: with two or more mistakes the summary at the top of the form, with one the field itself. */
	const focusMistakes = (mistakes: FormErrors, first: TagFormField): void => {
		const count = TAG_FIELD_ORDER.filter((field) => mistakes[field] !== undefined).length;
		moveFocus(count >= ERROR_SUMMARY_FROM ? "summary" : `field:${first}`);
	};

	/** The form closes, and so does an Archive question that was open on the tag it was changing (it lives in the form). */
	const closeForm = (): void => {
		batch(() => {
			const open = editing.value;
			if (open?.kind === "edit" && confirmingArchive.value === open.id) confirmingArchive.value = undefined;
			editing.value = undefined;
			form.value = BLANK_FORM;
			errors.value = {};
		});
	};

	/** While a write is in flight the forms and the rows stay as they are: the answer lands on what was sent. */
	const inFlight = (): boolean => saving.value || changing.value !== undefined;

	const openAdd = (): void => {
		if (snapshotOf() === undefined || inFlight()) return;
		batch(() => {
			editing.value = { kind: "new" };
			form.value = BLANK_FORM;
			errors.value = {};
			notice.value = undefined;
			confirmingArchive.value = undefined;
		});
		moveFocus("form");
	};

	/** "Add to the tag list" on an unknown word: a new tag with its name filled in; focus goes to the label, the next thing to type. */
	const openAddFor = (name: string): void => {
		if (snapshotOf() === undefined || inFlight()) return;
		batch(() => {
			editing.value = { kind: "new" };
			form.value = { ...BLANK_FORM, name };
			errors.value = {};
			notice.value = undefined;
			confirmingArchive.value = undefined;
		});
		moveFocus("field:label");
	};

	const openEdit = (id: string): void => {
		const row = rowOf(id);
		if (row === undefined || inFlight()) return;
		batch(() => {
			editing.value = { kind: "edit", id, basis: tagBasis(row) };
			form.value = tagFormFor(row);
			errors.value = {};
			notice.value = undefined;
			confirmingArchive.value = undefined;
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

	const setField = <K extends keyof TagFormValues>(field: K, value: TagFormValues[K]): void => {
		if (inFlight()) return;
		batch(() => {
			form.value = { ...form.value, [field]: value };
			// A mistake is cleared as soon as the field is touched; the form is checked again at the next save.
			if (errors.value[field] !== undefined) {
				errors.value = Object.fromEntries(Object.entries(errors.value).filter(([name]) => name !== field));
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

	/** Only the press being retried keeps its id: a changed press is a new one, so older ids for other contents go. */
	const forgetOthers = (kind: string, keep: string): void => {
		for (const known of [...requestIds.keys()]) {
			if (known.startsWith(`${kind}|`) && known !== keep) requestIds.delete(known);
		}
	};

	const save = async (): Promise<void> => {
		const snapshot = snapshotOf();
		const mode = editing.value;
		if (snapshot === undefined || mode === undefined || inFlight()) return;
		const check = tagFormCheck(snapshot, inputOf());
		if (!check.ok) {
			batch(() => {
				errors.value = check.errors;
				notice.value = undefined;
			});
			focusMistakes(check.errors, check.first);
			return;
		}
		const before = mode.kind === "edit" ? rowOf(mode.id) : undefined;
		const key = `save|${JSON.stringify(check.request)}`;
		forgetOthers("save", key);
		const requestId = requestIdFor(key);
		batch(() => {
			errors.value = {};
			saving.value = true;
			notice.value = { kind: "working", title: W.workingSave, lines: [] };
		});
		try {
			const result = await source.saveTag({ ...check.request, requestId });
			// The press was answered (saved, refused, stale or gone): the next press is a new one.
			requestIds.delete(key);
			await refresh();
			if (result.kind === "saved") {
				batch(() => {
					closeForm();
					// A new tag has to be seen: under "Needs fixing" or "Archived" it would be saved and out of sight.
					if (mode.kind === "new") show.value = "all";
					notice.value = { kind: "saved", title: W.saved(`#${check.request.name}`), lines: [] };
				});
				moveFocus("status");
				if (result.change === "edited" && before !== undefined) offerUndoSave(result.id, before);
				if (result.change === "created") offerUndoCreate(result.id, `#${check.request.name}`);
			} else if (result.kind === "refused") {
				batch(() => {
					errors.value = result.errors;
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
				});
				moveFocus(`field:${result.first}`);
			} else {
				batch(() => {
					closeForm();
					notice.value = {
						kind: "gone",
						title: result.kind === "stale" ? W.staleNoticeTitle : W.goneTitle,
						lines: [result.message],
					};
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

	// ----- The way back after a write (the change notice's Undo) -----

	/** The reversing write's answer as the notice's outcome; the list is read again either way. */
	const outcomeOf = async (
		run: () => Promise<TagSaveResult | TagArchiveResult>,
		done: string,
	): Promise<UndoOutcome> => {
		const result = await run();
		await refresh();
		return outcomeOfResult(result, done, ["saved", "archived"]);
	};

	/** After a change to a saved tag: Undo saves what it was, against the row as the save left it (a later change by anyone stops it). */
	const offerUndoSave = (id: string, before: DefinedTag): void => {
		const after = rowOf(id);
		if (after === undefined) return;
		const basis = tagBasis(after);
		const name = `#${before.name}`;
		announceChange("saved", name, () =>
			outcomeOf(
				() => source.saveTag({ ...tagFormFor(before), id, basis, requestId: makeRequestId() }),
				W.undoneSave(name),
			),
		);
	};

	/** After a new tag: Undo archives it (a tag is never deleted), against the row as the save left it. */
	const offerUndoCreate = (id: string, name: string): void => {
		const after = rowOf(id);
		if (after === undefined) return;
		const basis = tagBasis(after);
		announceChange("saved", name, () =>
			outcomeOf(
				() => source.archiveTag(id, { requestId: makeRequestId(), basis, archived: true }),
				W.undoneCreate(name),
			),
		);
	};

	/** After an archive or a restore: Undo does the other one, against the row as it was left. */
	const offerUndoArchive = (id: string, name: string, archived: boolean): void => {
		const after = rowOf(id);
		if (after === undefined) return;
		const basis = tagBasis(after);
		announceChange(archived ? "deleted" : "saved", name, () =>
			outcomeOf(
				() => source.archiveTag(id, { requestId: makeRequestId(), basis, archived: !archived }),
				archived ? W.undoneArchive(name) : W.undoneRestore(name),
			),
		);
	};

	// ----- Archive and restore -----

	/** The first press asks; "Yes, archive it" goes through. */
	const askArchive = (id: string): void => {
		if (snapshotOf() === undefined || inFlight()) return;
		confirmingArchive.value = id;
		moveFocus(`keep:${id}`);
	};

	const cancelArchive = (id: string): void => {
		confirmingArchive.value = undefined;
		// The question's buttons are gone: the Archive button that asked is the place to be.
		moveFocus(`archive:${id}`);
	};

	/** Archives (`archived: true`) or restores one row, as it was when the person last read it. */
	const setArchived = async (id: string, archived: boolean): Promise<void> => {
		const row = rowOf(id);
		if (row === undefined || inFlight()) return;
		const basis = tagBasis(row);
		const key = `archive|${id}|${basis}|${String(archived)}`;
		const requestId = requestIdFor(key);
		batch(() => {
			confirmingArchive.value = undefined;
			changing.value = id;
			notice.value = { kind: "working", title: archived ? W.archiving : W.restoring, lines: [] };
		});
		try {
			const result = await source.archiveTag(id, { requestId, basis, archived });
			requestIds.delete(key);
			await refresh();
			const name = `#${row.name}`;
			batch(() => {
				const open = editing.value;
				if (open?.kind === "edit" && open.id === id) closeForm();
				if (result.kind === "archived") {
					notice.value = {
						kind: "archived",
						title: result.archived
							? result.same
								? W.archivedSame(name)
								: W.archived(name)
							: result.same
								? W.restoredSame(name)
								: W.restored(name),
						lines: result.same ? [] : [result.archived ? W.archivedBody : W.restoredBody],
					};
				} else {
					notice.value = {
						kind: "gone",
						title: result.kind === "stale" ? W.staleNoticeTitle : W.goneTitle,
						lines: [result.message],
					};
				}
			});
			moveFocus("status");
			if (result.kind === "archived" && !result.same) offerUndoArchive(id, name, result.archived);
		} catch (error) {
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			batch(() => {
				notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			});
			// Nothing changed and the row is still listed; the question's buttons are gone, so go back to the button that asked.
			moveFocus(archived ? `archive:${id}` : `edit:${id}`);
		} finally {
			changing.value = undefined;
		}
	};

	return {
		load,
		filter,
		show,
		editing,
		form,
		errors,
		saving,
		confirmingArchive,
		changing,
		notice,
		focusTarget,
		staleList,
		page,
		editingRow,
		start,
		refresh,
		setFilter,
		setShow,
		showProblems,
		clearSearch,
		showAll,
		showArchived,
		goToField,
		openAdd,
		openAddFor,
		openEdit,
		cancel,
		setField,
		save,
		askArchive,
		cancelArchive,
		archive: (id: string): Promise<void> => setArchived(id, true),
		restore: (id: string): Promise<void> => setArchived(id, false),
	};
}

export type TagsController = ReturnType<typeof createTagsController>;
