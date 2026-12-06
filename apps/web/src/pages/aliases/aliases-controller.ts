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
	type AliasSaveRequest,
	type AliasesPage,
	type AliasesSnapshot,
	type CatchReport,
	type TryLineResult,
} from "@home-budget/core";
import type { AliasApplied, AliasApplyPreview } from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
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
		});
	};

	/** While a save or a removal is in flight the form and the rows stay as they are: the answer lands on what was sent. */
	const inFlight = (): boolean =>
		saving.value || applying.value || ask.value !== undefined || removing.value !== undefined;

	const openAdd = (): void => {
		if (snapshotOf() === undefined || inFlight()) return;
		batch(() => {
			editing.value = { kind: "new" };
			form.value = BLANK_FORM;
			errors.value = {};
			notice.value = undefined;
			restOffer.value = undefined;
		});
		moveFocus("form");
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
		const asked = ask.value;
		if (asked === undefined || asked.rest || applying.value) return;
		await commit(asked.request, asked.warnings, undefined, W.savedAlone, false);
	};

	/** Back from the question: to the form, or (for "Apply the rest") to the button that asked. */
	const cancelAsk = (): void => {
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
		page,
		list,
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
	};
}

export type AliasesController = ReturnType<typeof createAliasesController>;
