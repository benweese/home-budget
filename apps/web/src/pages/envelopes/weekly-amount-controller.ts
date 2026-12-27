/**
 * Changing a weekly envelope's amount on the Envelopes page (MR-183), as signals: which envelope's form is open, what is typed,
 * what is on its way and what to say. It reads and writes only through a {@link DataSource} and hands every rule to
 * `@home-budget/core` (`canChangeWeeklyAmount` says who may, `weeklyAmountCheck` checks the form). Nothing here decides who may
 * change what or what an amount may be. It sits beside the page's own controller, which it only asks for the list as it stands
 * and to read it again after a write, so the editor of custom and fund envelopes stays as it is.
 */

import { batch, signal } from "@preact/signals";
import {
	blankWeeklyAmountForm,
	canChangeWeeklyAmount,
	weeklyAmountCheck,
	weeklyAmountSavedWords,
	weeklyStartChoices,
	type EnvelopeRecord,
	type EnvelopesSnapshot,
	type WeeklyAmountField,
	type WeeklyAmountInput,
} from "@home-budget/core";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
import { DataSourceError, type DataSource, type Role } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { WEEKLY_AMOUNT_WORDS as W } from "./weekly-amount-words.ts";

/** The message under each field of the Change amount form that has a mistake. */
export type WeeklyErrors = Readonly<Partial<Record<WeeklyAmountField, string>>>;

/** What the last press told the person, in words (announced as a status). */
export interface WeeklyNotice {
	readonly kind: "working" | "saved" | "refused" | "gone" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Where focus goes next: `status`, `form` (the form's heading), `summary`, `field:<field>`, `change:<id>` (a row's button). */
export interface WeeklyFocus {
	readonly id: string;
	/** Counts up each time, so the page moves focus again even to the same place. */
	readonly seq: number;
}

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** What the Change amount form needs from the Envelopes page around it. */
export interface WeeklyPage {
	/** The Envelopes page's list as it stands (none while it loads). */
	readonly snapshot: () => EnvelopesSnapshot | undefined;
	/** Reads the list again after a write (false when that read failed: the page itself then says the list may be out of date). */
	readonly refresh: () => Promise<boolean>;
}

/** The state and actions behind changing a weekly envelope's amount. */
export function createWeeklyAmountController(
	source: DataSource,
	role: Role,
	page: WeeklyPage,
	makeRequestId: () => string = newRequestId,
) {
	/** The weekly envelope whose form is open. */
	const open = signal<string | undefined>(undefined);
	const form = signal<WeeklyAmountInput>({ amountText: "", start: "this-week" });
	const errors = signal<WeeklyErrors>({});
	const saving = signal(false);
	const notice = signal<WeeklyNotice | undefined>(undefined);
	const focus = signal<WeeklyFocus>({ id: "status", seq: 0 });
	/** The request id of the write that hasn't been answered yet: a retry of the very same press reuses it, so it writes once. */
	const requestIds = new Map<string, string>();

	const moveFocus = (id: string): void => {
		focus.value = { id, seq: focus.value.seq + 1 };
	};

	const recordOf = (id: string): EnvelopeRecord | undefined =>
		page.snapshot()?.envelopes.find((e) => e.id === id);

	/** The envelope the open form is on, as the list has it now. */
	const current = (): EnvelopeRecord | undefined => {
		const id = open.value;
		return id === undefined ? undefined : recordOf(id);
	};

	/** Whether the Change amount button is drawn for this envelope. */
	const canChange = (id: string): boolean => {
		const record = recordOf(id);
		return record !== undefined && canChangeWeeklyAmount(record, role);
	};

	const check = (): ReturnType<typeof weeklyAmountCheck> | undefined => {
		const snapshot = page.snapshot();
		const record = current();
		return snapshot === undefined || record === undefined
			? undefined
			: weeklyAmountCheck({ today: snapshot.today, current: record }, form.value);
	};

	/** The heads-up words of the form as typed (this week's change under what is spent), shown while it is open. */
	const warnings = (): readonly string[] => {
		const checked = open.value === undefined ? undefined : check();
		return checked?.ok === true ? checked.warnings : [];
	};

	/** The two weeks a change may start in, with the day each starts on in words. */
	const choices = (): readonly { readonly value: string; readonly label: string }[] => {
		const snapshot = page.snapshot();
		return snapshot === undefined ? [] : weeklyStartChoices(snapshot.today);
	};

	const openFor = (id: string): void => {
		const record = recordOf(id);
		if (record === undefined || !canChangeWeeklyAmount(record, role) || saving.value) return;
		batch(() => {
			open.value = id;
			form.value = blankWeeklyAmountForm(record);
			errors.value = {};
			notice.value = undefined;
		});
		moveFocus("form");
	};

	const cancel = (): void => {
		const id = open.value;
		if (id === undefined || saving.value) return;
		batch(() => {
			open.value = undefined;
			errors.value = {};
		});
		// The form is gone: the row's button that opened it is the place to be.
		moveFocus(`change:${id}`);
	};

	const setField = <K extends keyof WeeklyAmountInput>(field: K, value: WeeklyAmountInput[K]): void => {
		if (open.value === undefined || saving.value) return;
		batch(() => {
			form.value = { ...form.value, [field]: value };
			// A mistake is cleared as soon as its field is touched; the form is checked again at the next save. The amount's
			// "already this week's amount" also depends on the week picked, so changing the week clears it too.
			const cleared: readonly WeeklyAmountField[] = field === "amountText" ? ["amount"] : ["start", "amount"];
			if (cleared.some((name) => errors.value[name] !== undefined)) {
				errors.value = Object.fromEntries(
					Object.entries(errors.value).filter(([name]) => !cleared.some((c) => c === name)),
				);
			}
		});
	};

	/** Two mistakes at once put focus on the error summary, one on its field. */
	const focusMistakes = (found: WeeklyErrors, first: WeeklyAmountField): void => {
		moveFocus(Object.keys(found).length >= ERROR_SUMMARY_FROM ? "summary" : `field:${first}`);
	};

	const goToField = (field: WeeklyAmountField): void => {
		moveFocus(`field:${field}`);
	};

	const save = async (): Promise<void> => {
		const id = open.value;
		const record = current();
		const snapshot = page.snapshot();
		const checked = check();
		if (
			role !== "admin" ||
			id === undefined ||
			record === undefined ||
			snapshot === undefined ||
			checked === undefined ||
			saving.value
		)
			return;
		if (!checked.ok) {
			batch(() => {
				errors.value = checked.errors;
				notice.value = undefined;
			});
			focusMistakes(checked.errors, checked.first);
			return;
		}
		const { request } = checked;
		const sent = { cents: request.cents, start: request.start, version: record.version };
		const key = `weekly|${id}|${JSON.stringify(sent)}`;
		// Only the press being retried keeps its id: a changed form is a new press.
		for (const known of [...requestIds.keys()]) if (known !== key) requestIds.delete(known);
		const known = requestIds.get(key);
		const requestId = known ?? makeRequestId();
		requestIds.set(key, requestId);
		batch(() => {
			errors.value = {};
			saving.value = true;
			notice.value = { kind: "working", title: W.working, lines: [] };
		});
		try {
			const result = await source.saveWeeklyAmount(id, { ...sent, requestId });
			// The press was answered (saved, refused, gone, stale or blocked): the next press is a new one.
			requestIds.delete(key);
			await page.refresh();
			if (result.kind === "saved") {
				batch(() => {
					open.value = undefined;
					notice.value = {
						kind: "saved",
						title: weeklyAmountSavedWords(record.name ?? "", request.cents, result.from, snapshot.today),
						lines: [...checked.warnings, W.pastWeeks],
					};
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
					open.value = undefined;
					notice.value = {
						kind: "gone",
						title:
							result.kind === "gone" ? W.goneTitle : result.kind === "stale" ? W.staleTitle : W.blockedTitle,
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

	return {
		open,
		form,
		errors,
		saving,
		notice,
		focus,
		canChange,
		current,
		warnings,
		choices,
		openFor,
		cancel,
		setField,
		goToField,
		save,
	};
}

/** What the Change amount form is wired to. */
export type WeeklyAmountController = ReturnType<typeof createWeeklyAmountController>;
