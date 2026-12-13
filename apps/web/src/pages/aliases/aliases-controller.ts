/**
 * Everything the Aliases page does, as signals: loading the table, the filter, the add / edit form, saving, the two-step Remove,
 * and the "Try a bank line" card. It reads and writes only through a {@link DataSource} and hands every rule to
 * `@home-budget/core` (`aliasesPage` words the list, `aliasFormCheck` checks the form, `aliasCatches` says what a Match would catch,
 * `tryLine` reads a pasted line). Nothing here matches a word or adds up money. The components only show these signals, so this is
 * also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	aliasCatches,
	aliasFormCheck,
	aliasMergeCheck,
	aliasMergeDefaults,
	aliasesPage,
	tryLine,
	type AliasFormField,
	type AliasFormInput,
	type AliasMergeCheck,
	type AliasMergeField,
	type AliasMergeRequest,
	type AliasRowView,
	type AliasSaveRequest,
	type AliasesPage,
	type AliasesSnapshot,
	type AliasRecord,
	type CatchReport,
	type TryLineResult,
	type UndoOutcome,
} from "@home-budget/core";
import type {
	AliasApplied,
	AliasApplyPreview,
	AliasRemoveResult,
	AliasSaveResult,
} from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
import { announceChange, outcomeOfResult } from "../../toast/toasts.ts";
import { TOAST_WORDS } from "../../toast/toast-words.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { aliasesList, type AliasesList } from "./aliases-list.ts";
import { ALIASES_WORDS as W } from "./aliases-words.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: AliasesSnapshot };

/** The form is open for a new alias, or for the row `id`. */
export type Editing = { readonly kind: "new" } | { readonly kind: "edit"; readonly id: string };

/** What is typed and picked in the form. "" in the two dropdowns is "none" / "not set" (core's convention). */
export interface AliasFormValues {
	readonly match: string;
	readonly merchant: string;
	readonly envelopeId: string;
	readonly owner: string;
	readonly cardPayment: boolean;
	readonly notes: string;
}

export type FormErrors = Readonly<Partial<Record<AliasFormField, string>>>;

/** What the last press told the admin, in words (announced as a status). `lines` are extra sentences under the title. */
export interface Notice {
	readonly kind: "working" | "saved" | "partial" | "removed" | "refused" | "gone" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/**
 * "Also apply to N earlier entries?": the alias the admin is about to save (or has saved, for "Apply the rest") and what the server
 * said saving it would change. The answer is Yes (save and apply), No (save only the alias) or Back (to the form).
 */
export interface Ask {
	readonly request: AliasSaveRequest;
	/** Words from the form that don't block saving (a money movement uses the same words), kept for the status after. */
	readonly warnings: readonly string[];
	readonly preview: AliasApplyPreview;
	/** True for "Apply the rest": the alias is already saved, so there is no "No, save only the alias". */
	readonly rest: boolean;
}

/** After a save that left entries waiting (the cap): the saved alias, so "Apply the rest" can ask again. */
export interface RestOffer {
	readonly request: AliasSaveRequest;
	readonly count: number;
}

/** Which rows the list shows: all, or only the ones that need fixing (the "Show" choice). */
export type Show = "all" | "fixing";

/**
 * Where focus goes next. `status`, `ask`, `form` (a form just opened: the first field in the page, the panel's heading beside
 * the list), `summary` (the error summary), `save`, `add`, `find` (the Find field), `show` (the checked "Show" choice), `field:<field>`,
 * `edit:<id>`, `remove:<id>`, `keep:<id>`. A row's own target (`edit:<id>`) can be gone (Find or Show has hidden the row): the page
 * then falls back to `find`, then to the list's heading.
 */
export interface FocusTarget {
	readonly id: string;
	/** Counts up each time, so the page moves focus again even to the same place. */
	readonly seq: number;
}

/** What the merge panel holds (MR-175): which picked row keeps its words, the one name, envelope and owner, and whether to remove the covered rows. */
export interface MergeFormValues {
	readonly keepId: string;
	readonly merchant: string;
	/** "" is "no envelope" / "not set", as in the alias form. */
	readonly envelopeId: string;
	readonly owner: string;
	readonly removeCovered: boolean;
}

export type MergeErrors = Readonly<Partial<Record<AliasMergeField, string>>>;

/** "Also apply to N earlier entries?" for a merge, while it waits for an answer: the merge as asked and what the server said. */
export interface MergeAsk {
	readonly request: AliasMergeRequest;
	readonly preview: AliasApplyPreview;
}

/** The line the person asked about: what they typed, and which way the money went. */
export interface Tried {
	readonly text: string;
	readonly moneyIn: boolean;
}

export const BLANK_FORM: AliasFormValues = {
	match: "",
	merchant: "",
	envelopeId: "",
	owner: "",
	cardPayment: false,
	notes: "",
};

/** What a row says, whole: two rows that read the same have the same key (a row that someone changed since reads differently). */
const aliasKey = (row: AliasRecord): string =>
	JSON.stringify([
		row.match,
		row.merchant,
		row.envelopeId ?? null,
		row.owner ?? null,
		row.cardPayment === true,
		row.notes,
	]);

/** A saved row as the write that puts it there (nothing for "none" / "not set"); no id, so a write of it makes a new row. */
const requestOf = (row: AliasRecord): AliasSaveRequest => ({
	match: row.match,
	merchant: row.merchant,
	...(row.envelopeId === undefined ? {} : { envelopeId: row.envelopeId }),
	...(row.owner === undefined ? {} : { owner: row.owner }),
	cardPayment: row.cardPayment === true,
	notes: row.notes,
});

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

export function createAliasesController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const filter = signal("");
	const show = signal<Show>("all");
	const editing = signal<Editing | undefined>(undefined);
	const form = signal<AliasFormValues>(BLANK_FORM);
	const errors = signal<FormErrors>({});
	const saving = signal(false);
	/** The question "Also apply to N earlier entries?", while it waits for an answer. */
	const ask = signal<Ask | undefined>(undefined);
	/** Yes or No was pressed and the save (with or without the apply) is on its way. */
	const applying = signal(false);
	/** After a save that left entries waiting: "Apply the rest". */
	const restOffer = signal<RestOffer | undefined>(undefined);
	/** The row asking "Remove?" before it goes through. */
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
	/** Merge mode (MR-175): rows show a box to pick them, and the merge bar is drawn. */
	const picking = signal(false);
	/** The ids of the picked rows. A new set each time, so a signal sees the change. */
	const picked = signal<ReadonlySet<string>>(new Set());
	/** The merge panel is open with these values, or none. */
	const merging = signal<MergeFormValues | undefined>(undefined);
	const mergeErrors = signal<MergeErrors>({});
	/** The question "Also apply to N earlier entries?" for a merge, while it waits for an answer. */
	const mergeAsk = signal<MergeAsk | undefined>(undefined);
	/** The request id of each write that hasn't been answered yet: a retry of the very same press reuses it, so it writes once. */
	const requestIds = new Map<string, string>();

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const snapshotOf = (): AliasesSnapshot | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.snapshot : undefined;
	};

	/** The list's words, kept for as long as the table and the filter are the same ones. */
	let pageMemo:
		{ readonly snapshot: AliasesSnapshot; readonly filter: string; readonly page: AliasesPage } | undefined;
	const page = (): AliasesPage | undefined => {
		const snapshot = snapshotOf();
		if (snapshot === undefined) return undefined;
		const text = filter.value;
		if (pageMemo?.snapshot === snapshot && pageMemo.filter === text) return pageMemo.page;
		const built = aliasesPage(snapshot, text);
		pageMemo = { snapshot, filter: text, page: built };
		return built;
	};

	/** The whole table's words (no search), kept for as long as the table is the same one. */
	let allMemo: { readonly snapshot: AliasesSnapshot; readonly page: AliasesPage } | undefined;
	/**
	 * The row whose form is open, as the whole table words it (so a search that hides the row from the list doesn't take its "Saved now"
	 * fold and its Remove button out of the open form). None for a new alias, or when the row is gone.
	 */
	const editingRow = (): AliasRowView | undefined => {
		const mode = editing.value;
		const snapshot = snapshotOf();
		if (mode?.kind !== "edit" || snapshot === undefined) return undefined;
		if (allMemo?.snapshot !== snapshot) allMemo = { snapshot, page: aliasesPage(snapshot, "") };
		return allMemo.page.rows.find((row) => row.id === mode.id);
	};

	/** The rows the list shows: core's page narrowed by the "Show" choice. */
	const list = (): AliasesList | undefined => {
		const built = page();
		const snapshot = snapshotOf();
		return built === undefined || snapshot === undefined
			? undefined
			: aliasesList(built, show.value, snapshot.aliases.length);
	};

	/** The form as core's input: the row being edited carries its id. */
	const inputOf = (): AliasFormInput => {
		const mode = editing.value;
		return { ...(mode?.kind === "edit" ? { id: mode.id } : {}), ...form.value };
	};

	/** What the typed words would catch, read again on every keystroke (pure and cheap). */
	let catchMemo:
		| {
				readonly snapshot: AliasesSnapshot;
				readonly mode: Editing;
				readonly values: AliasFormValues;
				readonly report: CatchReport;
		  }
		| undefined;
	const catches = (): CatchReport | undefined => {
		const snapshot = snapshotOf();
		const mode = editing.value;
		if (snapshot === undefined || mode === undefined) return undefined;
		const values = form.value;
		if (catchMemo?.snapshot === snapshot && catchMemo.mode === mode && catchMemo.values === values) {
			return catchMemo.report;
		}
		const report = aliasCatches(snapshot, inputOf());
		catchMemo = { snapshot, mode, values, report };
		return report;
	};

	/** The warnings a good form carries (a money movement uses the same words); a form with mistakes has none to show yet. */
	const warnings = (): readonly string[] => {
		const snapshot = snapshotOf();
		if (snapshot === undefined || editing.value === undefined) return [];
		const check = aliasFormCheck(snapshot, inputOf());
		return check.ok ? check.warnings : [];
	};

	const tryResult = (): TryLineResult | undefined => {
		const snapshot = snapshotOf();
		const asked = tried.value;
		return snapshot === undefined || asked === undefined ? undefined : tryLine(snapshot, asked);
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const snapshot = await source.aliasesSnapshot();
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
			const snapshot = await source.aliasesSnapshot();
			batch(() => {
				load.value = { kind: "ready", snapshot };
				staleList.value = false;
				// A picked row that is gone (removed meanwhile) is not picked any more, so the count and the Merge button stay true.
				const left = new Set(snapshot.aliases.filter((a) => picked.value.has(a.id)).map((a) => a.id));
				if (left.size !== picked.value.size) {
					picked.value = left;
					const open = merging.value;
					if (open !== undefined) {
						merging.value =
							left.size < 2
								? undefined
								: left.has(open.keepId)
									? open
									: { ...open, keepId: aliasMergeDefaults(snapshot, [...left]).keepId };
					}
				}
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
	const focusMistakes = (mistakes: FormErrors, first: AliasFormField): void => {
		moveFocus(Object.keys(mistakes).length >= ERROR_SUMMARY_FROM ? "summary" : `field:${first}`);
	};

	/** A link in the error summary: focus goes to that field. */
	const goToField = (field: AliasFormField): void => {
		moveFocus(`field:${field}`);
	};

	const closeForm = (): void => {
		batch(() => {
			editing.value = undefined;
			form.value = BLANK_FORM;
			errors.value = {};
			// Remove's question lives in the form of the row it is about: it goes with the form.
			confirmingRemove.value = undefined;
		});
	};

	/** While a save or a removal is in flight the form and the rows stay as they are: the answer lands on what was sent. */
	const inFlight = (): boolean =>
		saving.value ||
		applying.value ||
		ask.value !== undefined ||
		mergeAsk.value !== undefined ||
		removing.value !== undefined;

	/** Leaves merge mode: no boxes, nothing picked, no panel. Nothing is sent. */
	const leavePicking = (): void => {
		batch(() => {
			picking.value = false;
			picked.value = new Set();
			merging.value = undefined;
			mergeErrors.value = {};
		});
	};

	const openAdd = (): void => {
		if (snapshotOf() === undefined || inFlight()) return;
		leavePicking();
		batch(() => {
			editing.value = { kind: "new" };
			form.value = BLANK_FORM;
			errors.value = {};
			notice.value = undefined;
			restOffer.value = undefined;
			confirmingRemove.value = undefined;
		});
		moveFocus("form");
	};

	const openEdit = (id: string): void => {
		const row = snapshotOf()?.aliases.find((a) => a.id === id);
		if (row === undefined || inFlight()) return;
		leavePicking();
		batch(() => {
			editing.value = { kind: "edit", id };
			form.value = {
				match: row.match,
				merchant: row.merchant,
				envelopeId: row.envelopeId ?? "",
				owner: row.owner ?? "",
				cardPayment: row.cardPayment === true,
				notes: row.notes,
			};
			errors.value = {};
			notice.value = undefined;
			restOffer.value = undefined;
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

	const setField = <K extends keyof AliasFormValues>(field: K, value: AliasFormValues[K]): void => {
		if (inFlight()) return;
		batch(() => {
			form.value = { ...form.value, [field]: value };
			// A mistake is cleared as soon as the field is touched; the form is checked again at the next save.
			const key: AliasFormField | undefined =
				field === "envelopeId" ? "envelope" : field === "cardPayment" ? undefined : field;
			if (key !== undefined && errors.value[key] !== undefined) {
				errors.value = Object.fromEntries(Object.entries(errors.value).filter(([name]) => name !== key));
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
		run: () => Promise<AliasSaveResult | AliasRemoveResult>,
		done: string,
	): Promise<UndoOutcome> => {
		const result = await run();
		await refresh();
		return outcomeOfResult(result, done, ["saved", "removed"]);
	};

	/** Reads the row as it is on the server now, so an Undo never writes over a change made since. */
	const currentRow = async (id: string): Promise<AliasRecord | undefined> =>
		(await source.aliasesSnapshot()).aliases.find((a) => a.id === id);

	/**
	 * After a change to a saved alias: Undo saves what it was, but only while the row still reads as the save left it (the
	 * table has no version to compare, so this reads it first). A save that also changed earlier entries has no way back.
	 */
	const offerUndoSave = (id: string, before: AliasRecord, applied: AliasApplied | undefined): void => {
		const after = snapshotOf()?.aliases.find((a) => a.id === id);
		// A save that changed nothing has nothing to undo.
		if (after === undefined || aliasKey(after) === aliasKey(before)) return;
		if ((applied?.applied ?? 0) > 0) {
			announceChange("saved", before.merchant, { cant: W.cantUndoApplied });
			return;
		}
		const left = aliasKey(after);
		announceChange("saved", before.merchant, async () => {
			const now = await currentRow(id);
			if (now === undefined) return { kind: "refused", message: TOAST_WORDS.gone };
			if (aliasKey(now) !== left) return { kind: "refused", message: TOAST_WORDS.changedSince };
			return outcomeOf(
				() => source.saveAlias({ ...requestOf(before), id, requestId: makeRequestId() }),
				W.undoneSave(before.merchant),
			);
		});
	};

	/** After a new alias: Undo removes it (archives it), while the row still reads as the save left it. */
	const offerUndoCreate = (id: string, merchant: string, applied: AliasApplied | undefined): void => {
		const after = snapshotOf()?.aliases.find((a) => a.id === id);
		if (after === undefined) return;
		if ((applied?.applied ?? 0) > 0) {
			announceChange("saved", merchant, { cant: W.cantUndoApplied });
			return;
		}
		const left = aliasKey(after);
		announceChange("saved", merchant, async () => {
			const now = await currentRow(id);
			if (now === undefined) return { kind: "refused", message: TOAST_WORDS.gone };
			if (aliasKey(now) !== left) return { kind: "refused", message: TOAST_WORDS.changedSince };
			return outcomeOf(() => source.removeAlias(id, makeRequestId()), W.undoneCreate(merchant));
		});
	};

	/** After a Remove (the row is archived): Undo adds the same details again as a new row; the archived one stays archived. */
	const offerUndoRemove = (before: AliasRecord): void => {
		announceChange("deleted", before.match, () =>
			outcomeOf(
				() => source.saveAlias({ ...requestOf(before), requestId: makeRequestId() }),
				W.undoneRemove(before.match),
			),
		);
	};

	/** What the status box says once an alias is saved, with or without an apply. */
	const savedNotice = (
		merchant: string,
		warnings: readonly string[],
		applied: AliasApplied | undefined,
		extra: string,
	): Notice => ({
		kind: applied !== undefined && applied.skipped > 0 ? "partial" : "saved",
		title: W.saved(merchant),
		lines: [...warnings, ...(applied === undefined ? [] : [applied.words]), ...(extra === "" ? [] : [extra])],
	});

	/**
	 * The save itself, with "Yes" (`apply` is what the question said) or without it ("No", or nothing to ask). One request id per
	 * exact press, so a retry after a lost answer writes once. The answer closes the form and the question.
	 */
	const commit = async (
		request: AliasSaveRequest,
		warnings: readonly string[],
		apply: { readonly asOf: string; readonly count: number } | undefined,
		extra: string,
		rest: boolean,
	): Promise<void> => {
		const key = `save|${JSON.stringify(request)}|${apply === undefined ? "alone" : `${apply.asOf}|${String(apply.count)}`}`;
		// Only the press being retried keeps its id: a changed form is a new press, so older ids for other contents go.
		for (const known of [...requestIds.keys()])
			if (known.startsWith("save|") && known !== key) requestIds.delete(known);
		const requestId = requestIdFor(key);
		const before =
			request.id === undefined ? undefined : snapshotOf()?.aliases.find((a) => a.id === request.id);
		batch(() => {
			errors.value = {};
			applying.value = true;
			notice.value = {
				kind: "working",
				title: apply === undefined ? W.workingSave : W.workingApply,
				lines: [],
			};
		});
		try {
			const result = await source.saveAlias({
				...request,
				requestId,
				...(apply === undefined ? {} : { apply }),
			});
			// The press was answered (saved, refused or gone): the next press is a new one.
			requestIds.delete(key);
			await refresh();
			if (result.kind === "saved") {
				const left = result.applied?.rest ?? 0;
				batch(() => {
					ask.value = undefined;
					closeForm();
					notice.value = savedNotice(request.merchant, warnings, result.applied, extra);
					restOffer.value = left > 0 ? { request: { ...request, id: result.id }, count: left } : undefined;
				});
				moveFocus("status");
				if (request.id === undefined) offerUndoCreate(result.id, request.merchant, result.applied);
				else if (before !== undefined) offerUndoSave(result.id, before, result.applied);
			} else if (result.kind === "refused") {
				batch(() => {
					ask.value = undefined;
					// The form is open for a save, so the words go on its fields; "Apply the rest" has no form.
					errors.value = rest ? {} : result.errors;
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
				});
				if (rest) moveFocus("status");
				else focusMistakes(result.errors, result.first);
			} else {
				batch(() => {
					ask.value = undefined;
					restOffer.value = undefined;
					closeForm();
					notice.value = { kind: "gone", title: W.goneTitle, lines: [result.message] };
				});
				moveFocus("status");
			}
		} catch (error) {
			// The form and the question stay as they were. A lost connection keeps the request id, so a retry of the same press
			// writes once; an answer from the server (an error status) ends the press, so the next one is new.
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			moveFocus("status");
		} finally {
			applying.value = false;
		}
	};

	/**
	 * Save: the form is checked, then the server is asked what the alias would change on the earlier entries. Something to change
	 * puts the question "Also apply to N earlier entries?" up and waits for the answer; nothing to change saves at once.
	 */
	const save = async (): Promise<void> => {
		const snapshot = snapshotOf();
		const mode = editing.value;
		if (snapshot === undefined || mode === undefined || saving.value || applying.value) return;
		if (ask.value !== undefined) return;
		const check = aliasFormCheck(snapshot, inputOf());
		if (!check.ok) {
			batch(() => {
				errors.value = check.errors;
				notice.value = undefined;
			});
			focusMistakes(check.errors, check.first);
			return;
		}
		batch(() => {
			errors.value = {};
			saving.value = true;
			restOffer.value = undefined;
			notice.value = { kind: "working", title: W.workingCheck, lines: [] };
		});
		let next: (() => Promise<void>) | undefined;
		try {
			const preview = await source.previewAliasApply({ ...check.request });
			if (preview.kind === "refused") {
				batch(() => {
					errors.value = preview.errors;
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
				});
				focusMistakes(preview.errors, preview.first);
			} else if (preview.kind === "gone") {
				await refresh();
				batch(() => {
					closeForm();
					notice.value = { kind: "gone", title: W.goneTitle, lines: [preview.message] };
				});
				moveFocus("status");
			} else if (preview.count === 0) {
				next = () => commit(check.request, check.warnings, undefined, W.nothingEarlier, false);
			} else {
				batch(() => {
					ask.value = { request: check.request, warnings: check.warnings, preview, rest: false };
					notice.value = undefined;
				});
				moveFocus("ask");
			}
		} catch (error) {
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
		if (next !== undefined) await next();
	};

	/** "Yes": save the alias and apply it to the entries the question named. */
	const answerYes = async (): Promise<void> => {
		const merge = mergeAsk.value;
		if (merge !== undefined) {
			if (applying.value) return;
			await commitMerge(
				merge.request,
				{ asOf: merge.preview.asOf, count: merge.preview.count },
				merge.preview.capWords,
			);
			return;
		}
		const asked = ask.value;
		if (asked === undefined || applying.value) return;
		await commit(
			asked.request,
			asked.warnings,
			{ asOf: asked.preview.asOf, count: asked.preview.count },
			asked.preview.capWords,
			asked.rest,
		);
	};

	/** "No, save only the alias": the entries stay as they are. */
	const answerNo = async (): Promise<void> => {
		const merge = mergeAsk.value;
		if (merge !== undefined) {
			if (applying.value) return;
			await commitMerge(merge.request, undefined, W.mergedAlone);
			return;
		}
		const asked = ask.value;
		if (asked === undefined || asked.rest || applying.value) return;
		await commit(asked.request, asked.warnings, undefined, W.savedAlone, false);
	};

	/** Back from the question: to the form, or (for "Apply the rest") to the button that asked. */
	const cancelAsk = (): void => {
		if (mergeAsk.value !== undefined) {
			if (applying.value) return;
			mergeAsk.value = undefined;
			moveFocus("merge-save");
			return;
		}
		const asked = ask.value;
		if (asked === undefined || applying.value) return;
		ask.value = undefined;
		moveFocus(asked.rest ? "rest" : "save");
	};

	/** "Apply the rest": the saved alias is asked about again, for the entries the cap held back. */
	const askRest = async (): Promise<void> => {
		const offer = restOffer.value;
		if (offer === undefined || saving.value || applying.value || ask.value !== undefined) return;
		batch(() => {
			saving.value = true;
			notice.value = { kind: "working", title: W.workingCheck, lines: [] };
		});
		try {
			const preview = await source.previewAliasApply({ ...offer.request, again: true });
			if (preview.kind === "preview" && preview.count > 0) {
				batch(() => {
					ask.value = { request: offer.request, warnings: [], preview, rest: true };
					notice.value = undefined;
				});
				moveFocus("ask");
			} else {
				batch(() => {
					restOffer.value = undefined;
					notice.value =
						preview.kind === "preview"
							? { kind: "saved", title: W.nothingMoreTitle, lines: [] }
							: preview.kind === "gone"
								? { kind: "gone", title: W.goneTitle, lines: [preview.message] }
								: { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
				});
				moveFocus("status");
			}
		} catch (error) {
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			moveFocus("rest");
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
		if (snapshot === undefined || removing.value !== undefined) return;
		const removedRow = snapshot.aliases.find((a) => a.id === id);
		const match = removedRow?.match ?? "";
		const key = `remove|${id}`;
		const requestId = requestIdFor(key);
		batch(() => {
			confirmingRemove.value = undefined;
			removing.value = id;
			notice.value = { kind: "working", title: W.removing, lines: [] };
		});
		try {
			const result = await source.removeAlias(id, requestId);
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

	// -------------------------------------------------------------------------------------------------------------
	// Merge aliases (MR-175)
	// -------------------------------------------------------------------------------------------------------------

	const pickedIds = (): readonly string[] => {
		const all = snapshotOf()?.aliases ?? [];
		// In the table's order, so the request and the words read the same on every press.
		return all.filter((a) => picked.value.has(a.id)).map((a) => a.id);
	};

	/** The picked rows' words, in the table's order: the merge panel's "keep these words" choices. */
	const pickedRows = (): readonly { readonly id: string; readonly match: string }[] =>
		(snapshotOf()?.aliases ?? [])
			.filter((a) => picked.value.has(a.id))
			.map((a) => ({ id: a.id, match: a.match }));

	/** "Merge aliases": the rows get boxes to pick them. Not while a form or a question is open. */
	const startPicking = (): void => {
		if (snapshotOf() === undefined || inFlight() || editing.value !== undefined) return;
		batch(() => {
			picking.value = true;
			picked.value = new Set();
			merging.value = undefined;
			mergeErrors.value = {};
			notice.value = undefined;
			restOffer.value = undefined;
			confirmingRemove.value = undefined;
		});
		moveFocus("pick-bar");
	};

	/** "Cancel" on the merge bar: back to the plain list, and focus to the button that started it. */
	const stopPicking = (): void => {
		if (inFlight()) return;
		leavePicking();
		moveFocus("merge-start");
	};

	const togglePick = (id: string, on: boolean): void => {
		const snapshot = snapshotOf();
		if (snapshot === undefined || !picking.value || inFlight()) return;
		const next = new Set(picked.value);
		if (on) next.add(id);
		else next.delete(id);
		batch(() => {
			picked.value = next;
			const open = merging.value;
			// The row that keeps its words was unpicked: the shortest Match of those left takes over.
			if (open !== undefined && !next.has(open.keepId)) {
				merging.value = { ...open, keepId: aliasMergeDefaults(snapshot, [...next]).keepId };
			}
		});
	};

	/** "Pick the ones shown": every row the search and Show leave on the screen. */
	const pickShown = (): void => {
		if (!picking.value || inFlight()) return;
		const rows = list()?.rows ?? [];
		picked.value = new Set([...picked.value, ...rows.map((row) => row.id)]);
	};

	const clearPicks = (): void => {
		if (!picking.value || inFlight()) return;
		batch(() => {
			picked.value = new Set();
			merging.value = undefined;
			mergeErrors.value = {};
		});
		moveFocus("pick-bar");
	};

	/** "Merge N aliases": opens the panel with what most of the picked rows already say. */
	const openMerge = (): void => {
		const snapshot = snapshotOf();
		const ids = pickedIds();
		if (snapshot === undefined || !picking.value || inFlight() || ids.length < 2) return;
		// Already open: the press only takes you back to it, so what was typed stays.
		if (merging.value !== undefined) {
			moveFocus("merge-form");
			return;
		}
		const start = aliasMergeDefaults(snapshot, ids);
		batch(() => {
			merging.value = { ...start, removeCovered: true };
			mergeErrors.value = {};
			notice.value = undefined;
		});
		moveFocus("merge-form");
	};

	/**
	 * "Merge them" on a row that shares its name with others (MR-200): merge mode opens with those rows picked and the
	 * merge panel open on them, so the way to one alias per place is one press and a look at the plan.
	 */
	const mergeSameName = (ids: readonly string[]): void => {
		const snapshot = snapshotOf();
		if (snapshot === undefined || inFlight() || editing.value !== undefined) return;
		const live = snapshot.aliases.filter((a) => ids.includes(a.id)).map((a) => a.id);
		if (live.length < 2) return;
		const start = aliasMergeDefaults(snapshot, live);
		batch(() => {
			picking.value = true;
			picked.value = new Set(live);
			merging.value = { ...start, removeCovered: true };
			mergeErrors.value = {};
			notice.value = undefined;
			restOffer.value = undefined;
			confirmingRemove.value = undefined;
		});
		moveFocus("merge-form");
	};

	const cancelMerge = (): void => {
		if (merging.value === undefined || inFlight()) return;
		batch(() => {
			merging.value = undefined;
			mergeErrors.value = {};
		});
		moveFocus("merge-open");
	};

	const setMergeField = <K extends keyof MergeFormValues>(field: K, value: MergeFormValues[K]): void => {
		const open = merging.value;
		if (open === undefined || inFlight()) return;
		batch(() => {
			merging.value = { ...open, [field]: value };
			const key: AliasMergeField | undefined =
				field === "keepId"
					? "keep"
					: field === "envelopeId"
						? "envelope"
						: field === "removeCovered"
							? undefined
							: field;
			if (key !== undefined && mergeErrors.value[key] !== undefined) {
				mergeErrors.value = Object.fromEntries(
					Object.entries(mergeErrors.value).filter(([name]) => name !== key),
				);
			}
		});
	};

	/** The merge as core checks it, for the panel's live words (the same call the save makes). */
	let mergeMemo:
		| {
				readonly snapshot: AliasesSnapshot;
				readonly picked: ReadonlySet<string>;
				readonly values: MergeFormValues;
				readonly check: AliasMergeCheck;
		  }
		| undefined;
	const mergeCheck = (): AliasMergeCheck | undefined => {
		const snapshot = snapshotOf();
		const values = merging.value;
		if (snapshot === undefined || values === undefined) return undefined;
		const ids = picked.value;
		if (mergeMemo?.snapshot === snapshot && mergeMemo.picked === ids && mergeMemo.values === values) {
			return mergeMemo.check;
		}
		const check = aliasMergeCheck(snapshot, { ids: pickedIds(), ...values });
		mergeMemo = { snapshot, picked: ids, values, check };
		return check;
	};

	/** Focus after a merge was refused: with two or more mistakes the summary, with one the field itself. */
	const focusMergeMistakes = (mistakes: MergeErrors, first: AliasMergeField): void => {
		moveFocus(Object.keys(mistakes).length >= ERROR_SUMMARY_FROM ? "summary" : `merge-field:${first}`);
	};

	const goToMergeField = (field: AliasMergeField): void => {
		moveFocus(`merge-field:${field}`);
	};

	/** What the status box says once a merge is done. */
	const mergedNotice = (
		merchant: string,
		count: number,
		removed: number,
		applied: AliasApplied | undefined,
		extra: string,
	): Notice => ({
		kind: applied !== undefined && applied.skipped > 0 ? "partial" : "saved",
		title: W.merged(count, merchant),
		lines: [
			...(removed === 0 ? [] : [W.mergedRemoved(removed)]),
			...(applied === undefined ? [] : [applied.words]),
			...(extra === "" ? [] : [extra]),
		],
	});

	/** The merge itself, with "Yes" (`apply`) or without it. One request id per exact press, so a retry writes once. */
	const commitMerge = async (
		request: AliasMergeRequest,
		apply: { readonly asOf: string; readonly count: number } | undefined,
		extra: string,
	): Promise<void> => {
		const key = `merge|${JSON.stringify(request)}|${apply === undefined ? "alone" : `${apply.asOf}|${String(apply.count)}`}`;
		for (const known of [...requestIds.keys()])
			if (known.startsWith("merge|") && known !== key) requestIds.delete(known);
		const requestId = requestIdFor(key);
		// What the kept row is now, so "Apply the rest" can ask about it afterwards.
		const kept = snapshotOf()?.aliases.find((a) => a.id === request.keepId);
		batch(() => {
			mergeErrors.value = {};
			applying.value = true;
			notice.value = {
				kind: "working",
				title: apply === undefined ? W.workingMerge : W.workingApply,
				lines: [],
			};
		});
		const done = (): void => {
			batch(() => {
				mergeAsk.value = undefined;
				merging.value = undefined;
				picking.value = false;
				picked.value = new Set();
			});
		};
		try {
			const result = await source.mergeAliases({
				...request,
				requestId,
				...(apply === undefined ? {} : { apply }),
			});
			requestIds.delete(key);
			await refresh();
			if (result.kind === "merged") {
				const left = result.applied?.rest ?? 0;
				done();
				batch(() => {
					notice.value = mergedNotice(
						request.merchant,
						request.ids.length,
						result.removed,
						result.applied,
						extra,
					);
					announceChange("saved", request.merchant, { cant: W.cantUndoMerge });
					restOffer.value =
						left > 0 && kept !== undefined
							? {
									request: {
										id: result.id,
										match: kept.match,
										merchant: request.merchant,
										...(request.envelopeId === undefined ? {} : { envelopeId: request.envelopeId }),
										...(request.owner === undefined ? {} : { owner: request.owner }),
										cardPayment: kept.cardPayment === true,
										notes: kept.notes,
									},
									count: left,
								}
							: undefined;
				});
				moveFocus("status");
			} else if (result.kind === "refused") {
				batch(() => {
					mergeAsk.value = undefined;
					mergeErrors.value = result.errors;
					notice.value = { kind: "refused", title: W.mergeRefusedTitle, lines: [W.refusedBody] };
				});
				focusMergeMistakes(result.errors, result.first);
			} else {
				done();
				batch(() => {
					restOffer.value = undefined;
					notice.value = { kind: "gone", title: W.goneTitle, lines: [result.message] };
				});
				moveFocus("status");
			}
		} catch (error) {
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			moveFocus("status");
		} finally {
			applying.value = false;
		}
	};

	/**
	 * "Merge": the merge is checked, then the server is asked what it would change on the earlier entries. Something to change puts
	 * the question up and waits for the answer; nothing to change merges at once.
	 */
	const saveMerge = async (): Promise<void> => {
		if (merging.value === undefined || saving.value || applying.value || mergeAsk.value !== undefined) return;
		const check = mergeCheck();
		if (check === undefined) return;
		if (!check.ok) {
			batch(() => {
				mergeErrors.value = check.errors;
				notice.value = undefined;
			});
			focusMergeMistakes(check.errors, check.first);
			return;
		}
		const { request } = check.plan;
		batch(() => {
			mergeErrors.value = {};
			saving.value = true;
			restOffer.value = undefined;
			notice.value = { kind: "working", title: W.workingCheck, lines: [] };
		});
		let next: (() => Promise<void>) | undefined;
		try {
			const preview = await source.previewAliasMerge({ ...request });
			if (preview.kind === "refused") {
				batch(() => {
					mergeErrors.value = preview.errors;
					notice.value = { kind: "refused", title: W.mergeRefusedTitle, lines: [W.refusedBody] };
				});
				focusMergeMistakes(preview.errors, preview.first);
			} else if (preview.kind === "gone") {
				await refresh();
				batch(() => {
					leavePicking();
					notice.value = { kind: "gone", title: W.goneTitle, lines: [preview.message] };
				});
				moveFocus("status");
			} else if (preview.count === 0) {
				next = () => commitMerge(request, undefined, W.nothingEarlier);
			} else {
				batch(() => {
					mergeAsk.value = { request, preview };
					notice.value = undefined;
				});
				moveFocus("ask");
			}
		} catch (error) {
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
		if (next !== undefined) await next();
	};

	return {
		load,
		filter,
		show,
		editing,
		form,
		errors,
		saving,
		ask,
		applying,
		restOffer,
		confirmingRemove,
		removing,
		notice,
		focusTarget,
		staleList,
		tryText,
		tryMoneyIn,
		tried,
		picking,
		picked,
		merging,
		mergeErrors,
		mergeAsk,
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
		answerYes,
		answerNo,
		cancelAsk,
		askRest,
		askRemove,
		cancelRemove,
		remove,
		setTryText,
		setTryMoneyIn,
		tryIt,
		pickedIds,
		pickedRows,
		startPicking,
		stopPicking,
		togglePick,
		pickShown,
		clearPicks,
		openMerge,
		mergeSameName,
		cancelMerge,
		setMergeField,
		mergeCheck,
		goToMergeField,
		saveMerge,
	};
}

export type AliasesController = ReturnType<typeof createAliasesController>;
