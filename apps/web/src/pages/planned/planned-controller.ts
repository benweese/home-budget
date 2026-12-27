/**
 * Everything the Planned costs page does, as signals: loading the list, the add and change form, saving, and the two-step remove.
 * It reads and writes only through a {@link DataSource} (`plannedCosts`, `savePlannedCost`, `removePlannedCost`) and hands every rule to
 * `@home-budget/core`: `plannedCostsPage` words the list and answers each want, `plannedFormCheck` reads the form. Nothing here adds
 * up money or decides who may change what; the server checks again. The components only show these signals, so this is also what the
 * tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	dateInZone,
	plannedBlankForm,
	plannedCostsPage,
	plannedFormCheck,
	type PlannedCostsData,
	type PlannedCostsPage,
	type PlannedField,
	type PlannedFormInput,
	type PlannedRowView,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { PLANNED_WORDS as W } from "./planned-words.ts";

/** Where reading the planned costs stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly data: PlannedCostsData };

/** The message under each field of the planned cost form that has a mistake. */
export type PlannedFormErrors = Readonly<Partial<Record<PlannedField, string>>>;

/** The form open for a new cost, or for the one named in `input.id`, with what was typed and each field's mistake. */
export interface PlannedForm {
	readonly input: PlannedFormInput;
	readonly errors: PlannedFormErrors;
}

/** What the last press told the person, in words (announced as a status). */
export interface Notice {
	readonly kind: "working" | "saved" | "refused" | "problem";
	readonly title: string;
}

/** Where focus goes next; `seq` counts up so the page moves focus again to the same place. */
export interface FocusTarget {
	readonly id: string;
	readonly seq: number;
}

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** The form field each input belongs to (the id and basis are not fields). */
const ERROR_KEY: Readonly<Record<keyof PlannedFormInput, PlannedField | undefined>> = {
	id: undefined,
	basis: undefined,
	name: "name",
	amountText: "amount",
	kind: "kind",
	date: "date",
	event: "event",
};

/** The state and actions behind the Planned costs page. */
export function createPlannedController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const form = signal<PlannedForm | undefined>(undefined);
	const saving = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	/** The cost asking "Remove?" before it goes through. */
	const confirmingRemove = signal<string | undefined>(undefined);
	/** The cost whose remove is on its way. */
	const removing = signal<string | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	/** After a write whose list couldn't be read again: what shows may be out of date. */
	const staleList = signal(false);
	/** The request id of the form's press until it is answered: a retry of the very same press reuses it, so it writes once. */
	let formRequest: string | undefined;
	let removeRequest: { readonly id: string; readonly requestId: string } | undefined;

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const dataOf = (): PlannedCostsData | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.data : undefined;
	};

	let pageMemo: { readonly data: PlannedCostsData; readonly page: PlannedCostsPage } | undefined;
	const page = (): PlannedCostsPage | undefined => {
		const data = dataOf();
		if (data === undefined) return undefined;
		if (pageMemo?.data === data) return pageMemo.page;
		const built = plannedCostsPage(data, source.now());
		pageMemo = { data, page: built };
		return built;
	};

	const rowOf = (id: string): PlannedRowView | undefined => {
		const view = page();
		return view === undefined ? undefined : [...view.needs, ...view.wants].find((r) => r.id === id);
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const data = await source.plannedCosts();
			batch(() => {
				load.value = { kind: "ready", data };
				staleList.value = false;
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so. */
	const refresh = async (): Promise<boolean> => {
		try {
			const data = await source.plannedCosts();
			batch(() => {
				load.value = { kind: "ready", data };
				staleList.value = false;
			});
			return true;
		} catch {
			staleList.value = true;
			return false;
		}
	};

	const closeForm = (): void => {
		formRequest = undefined;
		form.value = undefined;
	};

	const openAdd = (): void => {
		batch(() => {
			notice.value = undefined;
			confirmingRemove.value = undefined;
			form.value = { input: plannedBlankForm(), errors: {} };
		});
		formRequest = undefined;
		moveFocus("form-heading");
	};

	const openEdit = (id: string): void => {
		const row = rowOf(id);
		if (row === undefined) return;
		batch(() => {
			notice.value = undefined;
			confirmingRemove.value = undefined;
			form.value = { input: row.form, errors: {} };
		});
		formRequest = undefined;
		moveFocus("form-heading");
	};

	const cancel = (): void => {
		const id = form.value?.input.id;
		closeForm();
		moveFocus(id === undefined ? "add" : `edit:${id}`);
	};

	/** One field changed: its own mistake goes. A different press is a different request. */
	const setField = <K extends keyof PlannedFormInput>(field: K, value: PlannedFormInput[K]): void => {
		const current = form.value;
		if (current === undefined) return;
		const key = ERROR_KEY[field];
		formRequest = undefined;
		form.value = {
			input: { ...current.input, [field]: value },
			errors: Object.fromEntries(Object.entries(current.errors).filter(([name]) => name !== key)),
		};
	};

	const goToField = (field: string): void => {
		moveFocus(`field:${field}`);
	};

	const save = async (): Promise<void> => {
		const data = dataOf();
		const current = form.value;
		if (data === undefined || current === undefined || saving.value) return;
		const read = plannedFormCheck(
			current.input,
			dateInZone(source.now(), data.snapshot.timeZone),
			data.costs.find((c) => c.id === current.input.id),
		);
		if (!read.ok) {
			form.value = { ...current, errors: read.errors };
			moveFocus(`field:${read.first}`);
			return;
		}
		formRequest ??= makeRequestId();
		saving.value = true;
		notice.value = { kind: "working", title: W.saving };
		try {
			const result = await source.savePlannedCost({ ...read.request, requestId: formRequest });
			formRequest = undefined;
			if (result.kind === "refused") {
				batch(() => {
					form.value = { ...current, errors: result.errors };
					notice.value = undefined;
				});
				moveFocus(`field:${result.first}`);
			} else if (result.kind === "full") {
				// What was typed stays: a row removed elsewhere makes room, and the same press can be tried again.
				notice.value = { kind: "refused", title: result.message };
				moveFocus("status");
			} else {
				batch(() => {
					closeForm();
					notice.value =
						result.kind === "saved"
							? { kind: "saved", title: result.change === "same" ? W.savedSame : W.saved }
							: { kind: "refused", title: result.message };
				});
				await refresh();
				moveFocus("status");
			}
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemSave) };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	const askRemove = (id: string): void => {
		batch(() => {
			confirmingRemove.value = id;
			notice.value = undefined;
		});
		moveFocus(`keep:${id}`);
	};

	const cancelRemove = (id: string): void => {
		confirmingRemove.value = undefined;
		moveFocus(`remove:${id}`);
	};

	const remove = async (id: string): Promise<void> => {
		const row = rowOf(id);
		if (row === undefined || removing.value !== undefined) return;
		const basis = row.form.basis;
		if (basis === undefined) return;
		const requestId = removeRequest?.id === id ? removeRequest.requestId : makeRequestId();
		removeRequest = { id, requestId };
		removing.value = id;
		notice.value = { kind: "working", title: W.removing };
		try {
			const result = await source.removePlannedCost(id, { requestId, basis });
			removeRequest = undefined;
			batch(() => {
				confirmingRemove.value = undefined;
				notice.value =
					result.kind === "removed"
						? { kind: "saved", title: W.removed }
						: { kind: "refused", title: result.message };
			});
			await refresh();
			moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemRemove) };
			moveFocus("status");
		} finally {
			removing.value = undefined;
		}
	};

	return {
		load,
		form,
		saving,
		notice,
		confirmingRemove,
		removing,
		focusTarget,
		staleList,
		page,
		rowOf,
		start,
		refresh,
		openAdd,
		openEdit,
		cancel,
		setField,
		goToField,
		save,
		askRemove,
		cancelRemove,
		remove,
	};
}

/** What the Planned costs page is wired to. */
export type PlannedController = ReturnType<typeof createPlannedController>;
