/**
 * Everything the Reminders page does, as signals: loading the list, the add and change form, saving, ticking off, and the two-step remove.
 * It reads and writes only through a {@link DataSource} (`reminders`, `saveReminder`, `setReminderDone`, `removeReminder`) and hands every
 * rule to `@home-budget/core`: `remindersPage` words and orders the list, `reminderFormCheck` reads the form. Nothing here decides what
 * is due; the server checks again. Every list it reads or changes goes to `onData` (by default `reportDueReminders`, the sidebar's count).
 * The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	reminderBlankForm,
	reminderFormCheck,
	remindersPage,
	type ReminderField,
	type ReminderFormInput,
	type ReminderRowView,
	type RemindersData,
	type RemindersPage,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { remindersGeneration, reportDueReminders } from "./reminders-count.ts";
import { REMINDERS_WORDS as W } from "./reminders-words.ts";

/** Where reading the reminders stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly data: RemindersData };

/** The message under each field of the reminder form that has a mistake. */
export type ReminderFormErrors = Readonly<Partial<Record<ReminderField, string>>>;

/** The form open for a new reminder, or for the one named in `input.id`, with what was typed and each field's mistake. */
export interface ReminderForm {
	readonly input: ReminderFormInput;
	readonly errors: ReminderFormErrors;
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
const ERROR_KEY: Readonly<Record<keyof ReminderFormInput, ReminderField | undefined>> = {
	id: undefined,
	basis: undefined,
	text: "text",
	date: "date",
};

/** The state and actions behind the Reminders page. */
export function createRemindersController(
	source: DataSource,
	makeRequestId: () => string = newRequestId,
	onData: (data: RemindersData, since: number) => void = reportDueReminders,
) {
	const load = signal<LoadState>({ kind: "loading" });
	const form = signal<ReminderForm | undefined>(undefined);
	const saving = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	/** The reminder asking "Remove?" before it goes through. */
	const confirmingRemove = signal<string | undefined>(undefined);
	/** The reminder whose remove or tick is on its way. */
	const busyId = signal<string | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	/** After a write whose list couldn't be read again: what shows may be out of date. */
	const staleList = signal(false);
	/** The request id of the form's press until it is answered: a retry of the very same press reuses it, so it writes once. */
	let formRequest: string | undefined;
	/** The same for a tick or a remove, by what was asked. */
	let rowRequest: { readonly key: string; readonly requestId: string } | undefined;

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const dataOf = (): RemindersData | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.data : undefined;
	};

	let pageMemo: { readonly data: RemindersData; readonly page: RemindersPage } | undefined;
	const page = (): RemindersPage | undefined => {
		const data = dataOf();
		if (data === undefined) return undefined;
		if (pageMemo?.data === data) return pageMemo.page;
		const built = remindersPage(data.reminders, data.today);
		pageMemo = { data, page: built };
		return built;
	};

	const rowOf = (id: string): ReminderRowView | undefined => {
		const view = page();
		return view === undefined ? undefined : [...view.open, ...view.done].find((r) => r.id === id);
	};

	const apply = (data: RemindersData, since: number): void => {
		batch(() => {
			load.value = { kind: "ready", data };
			staleList.value = false;
		});
		onData(data, since);
	};

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		const since = remindersGeneration();
		try {
			apply(await source.reminders(), since);
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so. */
	const refresh = async (): Promise<boolean> => {
		const since = remindersGeneration();
		try {
			apply(await source.reminders(), since);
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
			form.value = { input: reminderBlankForm(), errors: {} };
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
	const setField = <K extends keyof ReminderFormInput>(field: K, value: ReminderFormInput[K]): void => {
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
		const read = reminderFormCheck(
			current.input,
			data.today,
			data.reminders.find((r) => r.id === current.input.id),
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
			const result = await source.saveReminder({ ...read.request, requestId: formRequest });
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

	/** The request id of a tick or remove: the same press again (after a failure) reuses it, a different one gets a new one. */
	const requestFor = (key: string): string => {
		const requestId = rowRequest?.key === key ? rowRequest.requestId : makeRequestId();
		rowRequest = { key, requestId };
		return requestId;
	};

	/** Ticks a reminder off (`done` true) or puts it back. */
	const setDone = async (id: string, done: boolean): Promise<void> => {
		if (rowOf(id) === undefined || busyId.value !== undefined) return;
		const requestId = requestFor(`done:${id}:${String(done)}`);
		busyId.value = id;
		notice.value = { kind: "working", title: W.updating };
		try {
			const result = await source.setReminderDone(id, { requestId, done });
			rowRequest = undefined;
			notice.value =
				result.kind === "done"
					? {
							kind: "saved",
							title: result.changed
								? done
									? W.markedDone
									: W.markedOpen
								: done
									? W.alreadyDone
									: W.alreadyOpen,
						}
					: { kind: "refused", title: result.message };
			await refresh();
			moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemDone) };
			moveFocus("status");
		} finally {
			busyId.value = undefined;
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
		if (rowOf(id) === undefined || busyId.value !== undefined) return;
		const requestId = requestFor(`remove:${id}`);
		busyId.value = id;
		notice.value = { kind: "working", title: W.removing };
		try {
			const result = await source.removeReminder(id, { requestId });
			rowRequest = undefined;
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
			busyId.value = undefined;
		}
	};

	return {
		load,
		form,
		saving,
		notice,
		confirmingRemove,
		busyId,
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
		setDone,
		askRemove,
		cancelRemove,
		remove,
	};
}

/** What the Reminders page is wired to. */
export type RemindersController = ReturnType<typeof createRemindersController>;
