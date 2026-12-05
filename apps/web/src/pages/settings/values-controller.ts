/**
 * Everything the Settings editor does, as signals: loading the rows, opening a change for one key, typing, the question before going
 * live, saving and what a press says. It reads and writes only through a {@link DataSource} and hands every rule to
 * `@home-budget/core` (`settingsPage` words the list, `settingFormCheck` checks the form). Nothing here parses an amount or an
 * hour. The components only show these signals, so this is also what the tests drive. The admin's phone number is only ever in
 * the form while it is typed: the page is never sent it, and nothing here keeps it after a save.
 */

import { batch, signal } from "@preact/signals";
import {
	settingFormCheck,
	settingFormStart,
	settingsPage,
	type SettingConfirm,
	type SettingFormCheck,
	type SettingFormField,
	type SettingsPageView,
	type SettingsSnapshot,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { VALUES_WORDS as W } from "./values-words.ts";

export type ValuesLoad =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: SettingsSnapshot };

/** A change is open for one key; `expected` is the stamp of its rows the page showed when it opened. */
export interface ValuesEditing {
	readonly key: string;
	readonly expected: string;
}

/** What is typed: the value and the day it starts. */
export interface ValuesForm {
	readonly value: string;
	readonly effectiveFrom: string;
}

export type ValuesErrors = Readonly<Partial<Record<SettingFormField, string>>>;

/** What the last press told the admin (announced as a status). */
export interface ValuesNotice {
	readonly kind: "working" | "saved" | "refused" | "stale" | "unknown" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Where focus goes next: `status`, `change:<key>`, `field:value`, `field:effectiveFrom`, `keep`. */
export interface ValuesFocus {
	readonly id: string;
	/** Counts up each time, so the page moves focus again even to the same place. */
	readonly seq: number;
}

const BLANK: ValuesForm = { value: "", effectiveFrom: "" };

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

export function createValuesController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<ValuesLoad>({ kind: "loading" });
	const editing = signal<ValuesEditing | undefined>(undefined);
	const form = signal<ValuesForm>(BLANK);
	const errors = signal<ValuesErrors>({});
	const saving = signal(false);
	/** The question before going live, while it is showing. */
	const confirming = signal<SettingConfirm | undefined>(undefined);
	const notice = signal<ValuesNotice | undefined>(undefined);
	const focusTarget = signal<ValuesFocus>({ id: "status", seq: 0 });
	/** After a write whose rows couldn't be read again: what shows may be out of date. */
	const stale = signal(false);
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

	const inputOf = () => {
		const open = editing.value;
		return open === undefined
			? undefined
			: {
					key: open.key,
					value: form.value.value,
					effectiveFrom: form.value.effectiveFrom,
					expected: open.expected,
				};
	};

	/** What saving would do, read again on every keystroke (pure and cheap); none until the form is good. */
	const preview = (): Extract<SettingFormCheck, { ok: true }> | undefined => {
		const snapshot = snapshotOf();
		const input = inputOf();
		if (snapshot === undefined || input === undefined) return undefined;
		const check = settingFormCheck(snapshot, input);
		return check.ok ? check : undefined;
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
			editing.value = { key, expected: begun.expected };
			form.value = { value: begun.value, effectiveFrom: begun.effectiveFrom };
			errors.value = {};
			confirming.value = undefined;
			notice.value = undefined;
		});
		moveFocus("field:value");
	};

	/** Cancel: the form closes and focus goes back to the button that opened it. */
	const cancel = (): void => {
		const open = editing.value;
		if (open === undefined || inFlight()) return;
		closeForm();
		moveFocus(`change:${open.key}`);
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
	const closeWith = async (kind: "stale" | "unknown", title: string, line: string): Promise<void> => {
		await refresh();
		batch(() => {
			closeForm();
			notice.value = { kind, title, lines: [line] };
		});
		moveFocus("status");
	};

	const save = async (confirmed = false): Promise<void> => {
		const snapshot = snapshotOf();
		const input = inputOf();
		if (snapshot === undefined || input === undefined || saving.value) return;
		const check = settingFormCheck(snapshot, input);
		if (!check.ok) {
			if (check.kind === "refused") {
				batch(() => {
					errors.value = check.errors;
					confirming.value = undefined;
					notice.value = undefined;
				});
				moveFocus(`field:${check.first}`);
			} else {
				await closeWith(
					check.kind,
					check.kind === "stale" ? W.staleNoticeTitle : W.unknownTitle,
					check.message,
				);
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
		const key = `save|${JSON.stringify(check.request)}`;
		// Only the press being retried keeps its id: a changed form is a new press, so older ids for other contents go.
		for (const known of [...requestIds.keys()])
			if (known.startsWith("save|") && known !== key) requestIds.delete(known);
		const requestId = requestIdFor(key);
		batch(() => {
			errors.value = {};
			confirming.value = undefined;
			saving.value = true;
			notice.value = { kind: "working", title: W.workingSave, lines: [] };
		});
		try {
			const result = await source.saveSetting(check.request.key, {
				requestId,
				value: check.request.value,
				effectiveFrom: check.request.effectiveFrom,
				expected: check.request.expected,
				...(check.confirm === undefined ? {} : { confirmed: true }),
			});
			// The press was answered (saved, refused, stale ...): the next press is a new one.
			requestIds.delete(key);
			if (result.kind === "saved") {
				await refresh();
				batch(() => {
					closeForm();
					notice.value = {
						kind: "saved",
						title: W.savedTitle(check.label),
						lines: [check.summary, ...check.warnings],
					};
				});
				moveFocus("status");
			} else if (result.kind === "refused") {
				batch(() => {
					errors.value = result.errors;
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
				});
				moveFocus(`field:${result.first}`);
			} else if (result.kind === "confirm") {
				// The server wants the yes first (the page didn't think so): ask, and send nothing more.
				batch(() => {
					confirming.value = result.confirm;
					notice.value = undefined;
				});
				moveFocus("keep");
			} else {
				await closeWith(
					result.kind,
					result.kind === "stale" ? W.staleNoticeTitle : W.unknownTitle,
					result.message,
				);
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

	/** "Yes, turn on live". */
	const confirmYes = (): Promise<void> => save(true);

	/** "No, go back": the question goes, the form stays, and focus is back on the field. */
	const confirmNo = (): void => {
		confirming.value = undefined;
		moveFocus("field:value");
	};

	return {
		load,
		editing,
		form,
		errors,
		saving,
		confirming,
		notice,
		focusTarget,
		stale,
		page,
		preview,
		start,
		refresh,
		openChange,
		cancel,
		setField,
		save,
		confirmYes,
		confirmNo,
	};
}

export type ValuesController = ReturnType<typeof createValuesController>;
