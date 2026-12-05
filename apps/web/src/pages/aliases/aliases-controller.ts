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
	aliasesPage,
	tryLine,
	type AliasFormField,
	type AliasFormInput,
	type AliasesPage,
	type AliasesSnapshot,
	type CatchReport,
	type TryLineResult,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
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
	readonly kind: "working" | "saved" | "removed" | "refused" | "gone" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Where focus goes next. `status`, `add`, `field:<field>`, `edit:<id>`, `remove:<id>`, `keep:<id>`. */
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

export const BLANK_FORM: AliasFormValues = {
	match: "",
	merchant: "",
	envelopeId: "",
	owner: "",
	cardPayment: false,
	notes: "",
};

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

export function createAliasesController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const filter = signal("");
	const editing = signal<Editing | undefined>(undefined);
	const form = signal<AliasFormValues>(BLANK_FORM);
	const errors = signal<FormErrors>({});
	const saving = signal(false);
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

	const closeForm = (): void => {
		batch(() => {
			editing.value = undefined;
			form.value = BLANK_FORM;
			errors.value = {};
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
		});
		moveFocus("field:match");
	};

	const openEdit = (id: string): void => {
		const row = snapshotOf()?.aliases.find((a) => a.id === id);
		if (row === undefined || inFlight()) return;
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
			confirmingRemove.value = undefined;
		});
		moveFocus("field:match");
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

	const save = async (): Promise<void> => {
		const snapshot = snapshotOf();
		const mode = editing.value;
		if (snapshot === undefined || mode === undefined || saving.value) return;
		const check = aliasFormCheck(snapshot, inputOf());
		if (!check.ok) {
			batch(() => {
				errors.value = check.errors;
				notice.value = undefined;
			});
			moveFocus(`field:${check.first}`);
			return;
		}
		const key = `save|${JSON.stringify(check.request)}`;
		// Only the press being retried keeps its id: a changed form is a new press, so older ids for other contents go.
		for (const known of [...requestIds.keys()])
			if (known.startsWith("save|") && known !== key) requestIds.delete(known);
		const requestId = requestIdFor(key);
		batch(() => {
			errors.value = {};
			saving.value = true;
			notice.value = { kind: "working", title: W.workingSave, lines: [] };
		});
		try {
			const result = await source.saveAlias({ ...check.request, requestId });
			// The press was answered (saved, refused or gone): the next press is a new one.
			requestIds.delete(key);
			await refresh();
			if (result.kind === "saved") {
				batch(() => {
					closeForm();
					notice.value = { kind: "saved", title: W.saved(check.request.merchant), lines: check.warnings };
				});
				moveFocus("status");
			} else if (result.kind === "refused") {
				batch(() => {
					errors.value = result.errors;
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
				});
				moveFocus(`field:${result.first}`);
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
		if (snapshot === undefined || removing.value !== undefined) return;
		const match = snapshot.aliases.find((a) => a.id === id)?.match ?? "";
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

	return {
		load,
		filter,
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
		catches,
		warnings,
		tryResult,
		start,
		refresh,
		setFilter,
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

export type AliasesController = ReturnType<typeof createAliasesController>;
