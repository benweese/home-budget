/**
 * Everything the Settings editor does, as signals: loading the rows, opening a change for one key, typing, the question before going
 * live, saving and what a press says. It reads and writes only through a {@link DataSource} and hands every rule to
 * `@home-budget/core` (`settingsPage` words the list, `settingFormCheck` checks the form). Nothing here parses an amount or an
 * hour. The components only show these signals, so this is also what the tests drive. The admin's phone number is only ever in
 * the form while it is typed: the page is never sent it, and nothing here keeps it after a save.
 */

import { batch, signal } from "@preact/signals";
import {
	settingEditCheck,
	settingEditStart,
	settingFormCheck,
	settingFormStart,
	settingOffCheck,
	settingRemoveCheck,
	settingsPage,
	type SettingConfirm,
	type SettingEditCheck,
	type SettingFormField,
	type SettingsPageView,
	type SettingsSnapshot,
} from "@home-budget/core";
import type { SettingEditResult } from "@home-budget/core/wire";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { VALUES_WORDS as W } from "./values-words.ts";

/** Where reading the settings stands. */
export type ValuesLoad =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: SettingsSnapshot };

/** What an open form does: a new change, turning an optional key off, or editing a change that waits for a later day. */
export type ValuesMode = "change" | "off" | "edit";

/** A form is open for one key; `expected` is the stamp of its rows the page showed when it opened. */
export interface ValuesEditing {
	readonly key: string;
	readonly expected: string;
	readonly mode: ValuesMode;
	/** The day of the row being edited (an edit never moves it); none for the other modes. */
	readonly day: string | undefined;
}

/** A waiting change the admin is being asked to remove: the question in core's words, and the stamp the page showed. */
export interface ValuesRemoving {
	readonly key: string;
	readonly day: string;
	readonly expected: string;
	readonly label: string;
	readonly question: string;
}

/** What is typed: the value and the day it starts. */
export interface ValuesForm {
	readonly value: string;
	readonly effectiveFrom: string;
}

/** The message under each field of a setting's form that has a mistake. */
export type ValuesErrors = Readonly<Partial<Record<SettingFormField, string>>>;

/** What the last press told the admin (announced as a status). */
export interface ValuesNotice {
	readonly kind: "working" | "saved" | "refused" | "stale" | "unknown" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/**
 * Where focus goes next: `status`, `find`, `change:<key>`, `off:<key>`, `edit:<key>@<day>`, `remove:<key>@<day>`, `field:value`,
 * `field:effectiveFrom`, `summary` (the error summary), `keep`.
 */
export interface ValuesFocus {
	readonly id: string;
	/** Counts up each time, so the page moves focus again even to the same place. */
	readonly seq: number;
}

const BLANK: ValuesForm = { value: "", effectiveFrom: "" };

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** The state and actions behind the settings editor. */
export function createValuesController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<ValuesLoad>({ kind: "loading" });
	const editing = signal<ValuesEditing | undefined>(undefined);
	const form = signal<ValuesForm>(BLANK);
	const errors = signal<ValuesErrors>({});
	const saving = signal(false);
	/** The question before going live, while it is showing. */
	const confirming = signal<SettingConfirm | undefined>(undefined);
	/** The question before removing a waiting change, while it is showing. */
	const removing = signal<ValuesRemoving | undefined>(undefined);
	const notice = signal<ValuesNotice | undefined>(undefined);
	const focusTarget = signal<ValuesFocus>({ id: "status", seq: 0 });
	/** After a write whose rows couldn't be read again: what shows may be out of date. */
	const stale = signal(false);
	/** What "Find a setting" holds. It only narrows what is drawn: the checks, the banner for a missing value and the counts never change. */
	const find = signal("");
	/** The request id of each press that hasn't been answered: a retry of the very same press reuses it, so it writes once. */
	const requestIds = new Map<string, string>();

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const snapshotOf = (): SettingsSnapshot | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.snapshot : undefined;
	};

	let pageMemo: { readonly snapshot: SettingsSnapshot; readonly page: SettingsPageView } | undefined;
	const page = (): SettingsPageView | undefined => {
		const snapshot = snapshotOf();
		if (snapshot === undefined) return undefined;
		if (pageMemo?.snapshot === snapshot) return pageMemo.page;
		const built = settingsPage(snapshot);
		pageMemo = { snapshot, page: built };
		return built;
	};

	/** What the open form would do, checked by core for its mode. An edit keeps its row's own day. */
	const checkOf = (snapshot: SettingsSnapshot): SettingEditCheck | undefined => {
		const open = editing.value;
		if (open === undefined) return undefined;
		const { value, effectiveFrom } = form.value;
		if (open.mode === "off") {
			return settingOffCheck(snapshot, { key: open.key, effectiveFrom, expected: open.expected });
		}
		if (open.mode === "edit") {
			return settingEditCheck(snapshot, {
				key: open.key,
				value,
				effectiveFrom: open.day ?? "",
				expected: open.expected,
			});
		}
		return settingFormCheck(snapshot, { key: open.key, value, effectiveFrom, expected: open.expected });
	};

	/** What saving would do, read again on every keystroke (pure and cheap); none until the form is good. */
	const preview = (): Extract<SettingEditCheck, { ok: true }> | undefined => {
		const snapshot = snapshotOf();
		if (snapshot === undefined) return undefined;
		const check = checkOf(snapshot);
		return check?.ok === true ? check : undefined;
	};

	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const snapshot = await source.settingsSnapshot();
			batch(() => {
				load.value = { kind: "ready", snapshot };
				stale.value = false;
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so by returning false. */
	const refresh = async (): Promise<boolean> => {
		try {
			const snapshot = await source.settingsSnapshot();
			batch(() => {
				load.value = { kind: "ready", snapshot };
				stale.value = false;
			});
			return true;
		} catch {
			stale.value = true;
			return false;
		}
	};

	const closeForm = (): void => {
		batch(() => {
			editing.value = undefined;
			form.value = BLANK;
			errors.value = {};
			confirming.value = undefined;
			removing.value = undefined;
		});
	};

	/** While a save is in flight the form stays as it is: the answer lands on what was sent. */
	const inFlight = (): boolean => saving.value;

	const openChange = (key: string): void => {
		const snapshot = snapshotOf();
		if (snapshot === undefined || inFlight()) return;
		const begun = settingFormStart(snapshot, key);
		if (begun === undefined) return;
		batch(() => {
			editing.value = { key, expected: begun.expected, mode: "change", day: undefined };
			form.value = { value: begun.value, effectiveFrom: begun.effectiveFrom };
			errors.value = {};
			confirming.value = undefined;
			removing.value = undefined;
			notice.value = undefined;
		});
		moveFocus("field:value");
	};

	/** Turn an optional key off: a form with only the day it stops. A required key has no such button, and nothing opens for it. */
	const openOff = (key: string): void => {
		const snapshot = snapshotOf();
		if (snapshot === undefined || inFlight()) return;
		const view = page();
		const row = [...(view?.featured ?? []), ...(view?.groups.flatMap((g) => g.rows) ?? [])].find(
			(r) => r.key === key,
		);
		const begun = settingFormStart(snapshot, key);
		if (row?.canTurnOff !== true || begun === undefined) return;
		batch(() => {
			editing.value = { key, expected: begun.expected, mode: "off", day: undefined };
			form.value = { value: "", effectiveFrom: begun.effectiveFrom };
			errors.value = {};
			confirming.value = undefined;
			removing.value = undefined;
			notice.value = undefined;
		});
		moveFocus("field:effectiveFrom");
	};

	/** Edit a change that waits for a later day: its value, with its day fixed. A row that isn't waiting opens nothing, and says so. */
	const openEdit = (key: string, day: string): void => {
		const snapshot = snapshotOf();
		if (snapshot === undefined || inFlight()) return;
		const begun = settingEditStart(snapshot, key, day);
		if (begun === undefined) {
			void closeWith("gone", W.goneTitle, W.goneBody);
			return;
		}
		batch(() => {
			editing.value = { key, expected: begun.expected, mode: "edit", day };
			form.value = { value: begun.value, effectiveFrom: day };
			errors.value = {};
			confirming.value = undefined;
			removing.value = undefined;
			notice.value = undefined;
		});
		moveFocus("field:value");
	};

	/** Remove a change that waits for a later day: ask first, in core's words. */
	const openRemove = (key: string, day: string): void => {
		const snapshot = snapshotOf();
		if (snapshot === undefined || inFlight()) return;
		const expected = snapshot.settings.find((r) => r.key === key)?.version ?? "";
		const check = settingRemoveCheck(snapshot, { key, effectiveFrom: day, expected });
		if (!check.ok) {
			void closeWith(check.kind, titleFor(check.kind), check.message);
			return;
		}
		batch(() => {
			editing.value = undefined;
			form.value = BLANK;
			errors.value = {};
			confirming.value = undefined;
			notice.value = undefined;
			removing.value = { key, day, expected, label: check.label, question: check.summary };
		});
		moveFocus("keep");
	};

	/** Cancel: the form closes and focus goes back to the button that opened it. */
	const cancel = (): void => {
		const open = editing.value;
		if (open === undefined || inFlight()) return;
		closeForm();
		moveFocus(
			open.mode === "off"
				? `off:${open.key}`
				: open.mode === "edit"
					? `edit:${open.key}@${open.day ?? ""}`
					: `change:${open.key}`,
		);
	};

	/** "No, keep it": the question goes and focus is back on the Remove button. */
	const removeNo = (): void => {
		const ask = removing.value;
		if (ask === undefined || inFlight()) return;
		removing.value = undefined;
		moveFocus(`remove:${ask.key}@${ask.day}`);
	};

	/** Focus after a refused form: with two or more mistakes the summary at the top of the form, with one the field itself. */
	const focusMistakes = (mistakes: ValuesErrors, first: SettingFormField): void => {
		moveFocus(Object.keys(mistakes).length >= ERROR_SUMMARY_FROM ? "summary" : `field:${first}`);
	};

	/** A link in the error summary: focus goes to that field. */
	const goToField = (field: SettingFormField): void => {
		moveFocus(`field:${field}`);
	};

	const setField = (field: SettingFormField, value: string): void => {
		if (inFlight()) return;
		batch(() => {
			form.value = { ...form.value, [field]: value };
			// A changed form is a new question: a mistake on the field goes, and a yes to the old question doesn't carry over.
			if (errors.value[field] !== undefined) {
				errors.value = Object.fromEntries(Object.entries(errors.value).filter(([name]) => name !== field));
			}
			confirming.value = undefined;
		});
	};

	/** The request id for this exact press: the same press sent again reuses it; any change to what is sent makes a new one. */
	const requestIdFor = (key: string): string => {
		const known = requestIds.get(key);
		if (known !== undefined) return known;
		const made = makeRequestId();
		requestIds.set(key, made);
		return made;
	};

	/** Reads the rows again and closes the form, with words about why (a stale save, a key that isn't offered). */
	const closeWith = async (
		kind: "stale" | "unknown" | "gone",
		title: string,
		line: string,
	): Promise<void> => {
		await refresh();
		batch(() => {
			closeForm();
			// A change that is gone is shown like a stale one: the page was out of date, and it has been read again.
			notice.value = { kind: kind === "gone" ? "stale" : kind, title, lines: [line] };
		});
		moveFocus("status");
	};

	const titleFor = (kind: "stale" | "unknown" | "gone"): string =>
		kind === "stale" ? W.staleNoticeTitle : kind === "gone" ? W.goneTitle : W.unknownTitle;

	/** Sends what the open form says, by its mode. */
	const send = (
		open: ValuesEditing,
		request: {
			readonly key: string;
			readonly value: string;
			readonly effectiveFrom: string;
			readonly expected: string;
		},
		requestId: string,
		confirmed: boolean,
	): Promise<SettingEditResult> => {
		if (open.mode === "off") {
			return source.turnOffSetting(request.key, {
				requestId,
				effectiveFrom: request.effectiveFrom,
				expected: request.expected,
			});
		}
		const confirmedPart = confirmed ? { confirmed: true } : {};
		if (open.mode === "edit") {
			return source.editSetting(request.key, request.effectiveFrom, {
				requestId,
				value: request.value,
				expected: request.expected,
				...confirmedPart,
			});
		}
		return source.saveSetting(request.key, {
			requestId,
			value: request.value,
			effectiveFrom: request.effectiveFrom,
			expected: request.expected,
			...confirmedPart,
		});
	};

	const savedTitleFor = (mode: ValuesMode, label: string): string =>
		mode === "off" ? W.turnedOffTitle(label) : mode === "edit" ? W.editedTitle(label) : W.savedTitle(label);

	const save = async (confirmed = false): Promise<void> => {
		const snapshot = snapshotOf();
		const open = editing.value;
		if (snapshot === undefined || open === undefined || saving.value) return;
		const check = checkOf(snapshot);
		if (check === undefined) return;
		if (!check.ok) {
			if (check.kind === "refused") {
				batch(() => {
					errors.value = check.errors;
					confirming.value = undefined;
					notice.value = undefined;
				});
				focusMistakes(check.errors, check.first);
			} else {
				await closeWith(check.kind, titleFor(check.kind), check.message);
			}
			return;
		}
		// Going live is asked first: nothing is sent until the answer is yes.
		if (check.confirm !== undefined && !confirmed) {
			batch(() => {
				errors.value = {};
				confirming.value = check.confirm;
			});
			moveFocus("keep");
			return;
		}
		const key = `${open.mode}|${JSON.stringify(check.request)}`;
		// Only the press being retried keeps its id: a changed form is a new press, so older ids for other contents go.
		for (const known of [...requestIds.keys()]) {
			if (!known.startsWith("remove|") && known !== key) requestIds.delete(known);
		}
		const requestId = requestIdFor(key);
		batch(() => {
			errors.value = {};
			confirming.value = undefined;
			saving.value = true;
			notice.value = { kind: "working", title: W.workingSave, lines: [] };
		});
		try {
			const result = await send(open, check.request, requestId, check.confirm !== undefined);
			// The press was answered (saved, refused, stale ...): the next press is a new one.
			requestIds.delete(key);
			if (result.kind === "saved") {
				await refresh();
				batch(() => {
					closeForm();
					notice.value = {
						kind: "saved",
						title: savedTitleFor(open.mode, check.label),
						lines: [check.summary, ...check.warnings],
					};
				});
				moveFocus("status");
			} else if (result.kind === "refused") {
				batch(() => {
					errors.value = result.errors;
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
				});
				focusMistakes(result.errors, result.first);
			} else if (result.kind === "confirm") {
				// The server wants the yes first (the page didn't think so): ask, and send nothing more.
				batch(() => {
					confirming.value = result.confirm;
					notice.value = undefined;
				});
				moveFocus("keep");
			} else {
				await closeWith(result.kind, titleFor(result.kind), result.message);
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

	/** "Yes, remove it": sends the removal the question showed. */
	const removeYes = async (): Promise<void> => {
		const ask = removing.value;
		if (ask === undefined || saving.value) return;
		const key = `remove|${ask.key}|${ask.day}|${ask.expected}`;
		const requestId = requestIdFor(key);
		batch(() => {
			saving.value = true;
			notice.value = { kind: "working", title: W.workingRemove, lines: [] };
		});
		try {
			const result = await source.removeSetting(ask.key, ask.day, { requestId, expected: ask.expected });
			requestIds.delete(key);
			if (result.kind === "removed") {
				await refresh();
				batch(() => {
					closeForm();
					notice.value = { kind: "saved", title: W.removedTitle(ask.label), lines: [W.removedLine] };
				});
				moveFocus("status");
			} else {
				await closeWith(result.kind, titleFor(result.kind), result.message);
			}
		} catch (error) {
			if (error instanceof DataSourceError && error.status !== undefined) requestIds.delete(key);
			notice.value = { kind: "problem", title: W.problemTitle, lines: [messageOf(error, W.unreachable)] };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	/** "Yes, turn on live". */
	const confirmYes = (): Promise<void> => save(true);

	/** "No, go back": the question goes, the form stays, and focus is back on the field. */
	const confirmNo = (): void => {
		confirming.value = undefined;
		moveFocus("field:value");
	};

	const setFind = (value: string): void => {
		find.value = value;
	};

	/** "Clear the search": every setting again, and focus on the Find field (the button that was pressed is gone). */
	const clearFind = (): void => {
		find.value = "";
		moveFocus("find");
	};

	return {
		load,
		find,
		setFind,
		clearFind,
		editing,
		form,
		errors,
		saving,
		confirming,
		removing,
		notice,
		focusTarget,
		stale,
		page,
		preview,
		start,
		refresh,
		openChange,
		openOff,
		openEdit,
		openRemove,
		removeYes,
		removeNo,
		cancel,
		setField,
		goToField,
		save,
		confirmYes,
		confirmNo,
	};
}

/** What the settings editor is wired to. */
export type ValuesController = ReturnType<typeof createValuesController>;
