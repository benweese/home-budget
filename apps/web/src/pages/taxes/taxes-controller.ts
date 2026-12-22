/**
 * Everything the Taxes page does, as signals: loading a tax year, the screens a press opens (the numbers off one form, a form's
 * details, starting a year, the appointment), saving, moving a form one step, removing a form after a confirm step, setting a year aside,
 * bringing it back, deleting it after a confirm step and copying a
 * worksheet line. It reads and writes only through a {@link DataSource} (`taxes`, `startTaxYear`, `editTaxYear`, `saveTaxYearResult`, `addTaxItem`,
 * `editTaxItem`, `moveTaxItem`, `saveTaxValues`, `removeTaxItem`, `setTaxYearAside`, `bringTaxYearBack`, `deleteTaxYear`) and hands every rule to `@home-budget/core`: the page, its reminders
 * and its worksheet arrive already worded in the response, and `taxValuesCheck` / `taxItemCheck` read the forms. Nothing here works
 * out a tax or adds up a number. The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	centsInputText,
	type TaxesPage,
	type TaxFormKind,
	type TaxItem,
	type PrefillProposal,
	type TaxItemStatus,
	taxLabelKey,
} from "@home-budget/core";
import type { TaxesResponse, TaxPrefillResult, TaxWriteField, TaxWriteResult } from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import {
	blankTaxItemForm,
	taxDraftOf,
	taxItemFormOf,
	taxItemRead,
	taxResultRead,
	taxValuesRead,
	TAX_FORM_FIELDS,
	type Box12Line,
	type TaxDraft,
	type TaxItemFormInput,
} from "./taxes-form.ts";
import { TAXES_WORDS as W } from "./taxes-words.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly response: TaxesResponse };

export type WriteErrors = Readonly<Partial<Record<TaxWriteField, string>>>;

/** What the page is showing: the list, or the one form a press opened (a form covers the list; Cancel goes back). */
export type Screen =
	| { readonly kind: "list" }
	| {
			readonly kind: "values";
			readonly id: string;
			readonly formKind: TaxFormKind;
			readonly label: string;
			readonly draft: TaxDraft;
			/** The boxes were filled in from one of Bob's suggestions: the form says so until it is saved or left. */
			readonly suggested?: true;
			readonly errors: WriteErrors;
	  }
	| {
			readonly kind: "item";
			readonly mode: { readonly kind: "new" } | { readonly kind: "edit"; readonly id: string };
			readonly input: TaxItemFormInput;
			readonly errors: WriteErrors;
	  }
	| {
			readonly kind: "year";
			readonly taxYear: number;
			readonly appointment: string;
			readonly errors: WriteErrors;
	  }
	| {
			readonly kind: "appointment";
			readonly taxYear: number;
			readonly appointment: string;
			readonly errors: WriteErrors;
	  }
	| {
			readonly kind: "result";
			readonly taxYear: number;
			/** "refund", "owed" or "" while nothing is chosen. */
			readonly resultKind: string;
			/** The amount as typed, in dollars. */
			readonly amountText: string;
			/** The year already has a result, so the form can clear it. */
			readonly hasResult: boolean;
			readonly errors: WriteErrors;
	  };

/** Bob's suggestions for the worksheet: not asked, being asked, answered (or could not be). Memory only. */
export type Suggest =
	| { readonly kind: "idle" }
	| { readonly kind: "asking" }
	| { readonly kind: "failed"; readonly message: string }
	| { readonly kind: "done"; readonly result: TaxPrefillResult };

/** What the last press told the person, in words (announced as a status). */
export interface Notice {
	readonly kind: "working" | "saved" | "refused" | "gone" | "stale" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Where focus goes next; `seq` counts up so the page moves focus again to the same place. */
export interface FocusTarget {
	readonly id: string;
	readonly seq: number;
}

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** The fields each screen draws, so a refusal naming one that isn't there goes to the summary instead of a missing box. */
function fieldsShown(screen: Screen): ReadonlySet<TaxWriteField> {
	switch (screen.kind) {
		case "values": {
			const names: TaxWriteField[] = TAX_FORM_FIELDS[screen.formKind].map((field) => field.error);
			if (screen.formKind === "w2") names.push("box12");
			return new Set<TaxWriteField>(names);
		}
		case "item":
			return new Set<TaxWriteField>(
				screen.mode.kind === "new"
					? ["formKind", "label", "holder", "whereItLives"]
					: ["label", "holder", "whereItLives"],
			);
		case "year":
		case "appointment":
			return new Set<TaxWriteField>(["appointmentDate"]);
		case "result":
			return new Set<TaxWriteField>(["resultKind", "resultAmount"]);
		case "list":
			return new Set<TaxWriteField>();
	}
}

const textKey = (screen: Screen): string => {
	switch (screen.kind) {
		case "values":
			return `values:${screen.id}`;
		case "item":
			return screen.mode.kind === "new" ? "item:new" : `item:${screen.mode.id}`;
		case "year":
			return "year";
		case "appointment":
			return "appointment";
		case "result":
			return "result";
		case "list":
			return "";
	}
};

const openerOf = (screen: Screen): string => {
	switch (screen.kind) {
		case "values":
			return `numbers:${screen.id}`;
		case "item":
			return screen.mode.kind === "new" ? "add" : `edit:${screen.mode.id}`;
		case "year":
			return "year-start";
		case "appointment":
			return "appointment-edit";
		case "result":
			return "result-edit";
		case "list":
			return "list-heading";
	}
};

export function createTaxesController(
	source: DataSource,
	makeRequestId: () => string = newRequestId,
	copyToClipboard: (text: string) => Promise<void> = (text) => navigator.clipboard.writeText(text),
) {
	const load = signal<LoadState>({ kind: "loading" });
	const screen = signal<Screen>({ kind: "list" });
	const working = signal<string | undefined>(undefined);
	const notice = signal<Notice | undefined>(undefined);
	const confirmingRemove = signal<string | undefined>(undefined);
	/** The delete-this-year question is open (the confirm step). */
	const confirmingDelete = signal(false);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	const staleList = signal(false);
	/** Bob's suggestions for the year on screen (memory only: nothing about them is stored). */
	const suggest = signal<Suggest>({ kind: "idle" });
	/** The boxes of a suggestion waiting for its new form's details to be saved; the numbers screen opens with them. */
	let pendingTexts: Readonly<Record<string, string>> | undefined;
	/** The year on screen: undefined until the person picks one (the page then shows the newest). */
	let shownYear: number | undefined;
	/** One request id per press, kept until the server answers so a retry writes once; an edit makes the next press a new one. */
	const requests = new Map<string, string>();

	const responseOf = (): TaxesResponse | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.response : undefined;
	};
	/** Core's page for the viewer, as the server built it. */
	const page = (): TaxesPage | undefined => responseOf()?.page;
	/** Only the admin changes anything: a member (or an unread page) can't open, save or confirm, whatever calls these. */
	const mayEdit = (): boolean => page()?.canEdit === true;
	/** The admin's year buttons (set aside, bring back, delete) work on a year that is set aside too, where nothing else is editable. */
	const mayManageYear = (): boolean => page()?.yearActions !== undefined;
	const itemOf = (id: string): TaxItem | undefined =>
		responseOf()?.snapshot.year?.items.find((item) => item.id === id);

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const start = async (year?: number): Promise<void> => {
		shownYear = year;
		suggest.value = { kind: "idle" };
		pendingTexts = undefined;
		load.value = { kind: "loading" };
		try {
			const response = await source.taxes(year);
			batch(() => {
				load.value = { kind: "ready", response };
				screen.value = { kind: "list" };
				staleList.value = false;
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so. */
	const refresh = async (): Promise<boolean> => {
		try {
			const response = await source.taxes(shownYear);
			batch(() => {
				load.value = { kind: "ready", response };
				staleList.value = false;
			});
			return true;
		} catch {
			staleList.value = true;
			return false;
		}
	};

	const requestFor = (key: string): string => {
		const known = requests.get(key);
		if (known !== undefined) return known;
		const made = makeRequestId();
		requests.set(key, made);
		return made;
	};

	/** Sends one write: one at a time, one request id per press. A thrown error is said in words and the press can be retried. */
	const perform = async (
		key: string,
		send: (requestId: string) => Promise<TaxWriteResult>,
		yearWrite = false,
	): Promise<TaxWriteResult | undefined> => {
		if (working.value !== undefined || !(yearWrite ? mayManageYear() : mayEdit())) return undefined;
		working.value = key;
		notice.value = { kind: "working", title: W.working, lines: [] };
		try {
			const result = await send(requestFor(key));
			requests.delete(key);
			return result;
		} catch (error) {
			notice.value = {
				kind: "problem",
				title: messageOf(error, W.saveProblem),
				lines: [W.retry],
			};
			moveFocus("status");
			return undefined;
		} finally {
			working.value = undefined;
		}
	};

	const saved = async (result: TaxWriteResult, focus: string): Promise<void> => {
		batch(() => {
			screen.value = { kind: "list" };
			confirmingRemove.value = undefined;
			confirmingDelete.value = false;
			notice.value = { kind: "saved", title: result.message, lines: [] };
		});
		await refresh();
		moveFocus(focus);
	};

	/** A stale or gone answer: the screen closes, the words are said, and the list is read again. */
	const outOfDate = async (result: Extract<TaxWriteResult, { result: "stale" | "gone" }>): Promise<void> => {
		batch(() => {
			screen.value = { kind: "list" };
			confirmingRemove.value = undefined;
			confirmingDelete.value = false;
			notice.value = { kind: result.result, title: result.message, lines: [] };
		});
		await refresh();
		moveFocus("status");
	};

	/** A refusal on the open screen: each mistake on its own box, focus on the first; one that has no box is said in the notice. */
	const refusedOn = (result: Extract<TaxWriteResult, { result: "refused" }>): void => {
		const current = screen.value;
		const first = result.first;
		const shown = fieldsShown(current);
		const named = first !== null && shown.has(first);
		batch(() => {
			if (current.kind !== "list") screen.value = { ...current, errors: result.errors };
			notice.value = named
				? undefined
				: { kind: "refused", title: result.message, lines: Object.values(result.errors) };
		});
		moveFocus(named ? `field:${first}` : "status");
	};

	/** The basis a write must send back, or the words for a page that can't say what the write is based on. */
	const basisProblem = async (): Promise<void> => {
		batch(() => {
			screen.value = { kind: "list" };
			confirmingRemove.value = undefined;
			confirmingDelete.value = false;
			notice.value = { kind: "stale", title: W.basisMissing, lines: [] };
		});
		await refresh();
		moveFocus("status");
	};

	const openValues = (id: string, suggested?: Readonly<Record<string, string>>): void => {
		if (!mayEdit()) return;
		const item = itemOf(id);
		if (item === undefined) return;
		batch(() => {
			notice.value = undefined;
			confirmingRemove.value = undefined;
			screen.value = {
				kind: "values",
				id,
				formKind: item.formKind,
				label: item.label,
				// A suggestion's boxes go into a form with no saved numbers only: what a person saved is never replaced.
				draft:
					suggested === undefined || item.values !== undefined
						? taxDraftOf(item.formKind, item.values)
						: { texts: { ...suggested }, box12: [] },
				...(suggested === undefined || item.values !== undefined ? {} : { suggested: true as const }),
				errors: {},
			};
		});
		moveFocus("form-heading");
	};

	const openItem = (id?: string): void => {
		if (!mayEdit()) return;
		pendingTexts = undefined;
		const item = id === undefined ? undefined : itemOf(id);
		if (id !== undefined && item === undefined) return;
		batch(() => {
			notice.value = undefined;
			confirmingRemove.value = undefined;
			screen.value =
				id === undefined || item === undefined
					? { kind: "item", mode: { kind: "new" }, input: blankTaxItemForm(), errors: {} }
					: { kind: "item", mode: { kind: "edit", id }, input: taxItemFormOf(item), errors: {} };
		});
		moveFocus("form-heading");
	};

	const openYear = (): void => {
		const next = page()?.startYear;
		if (!mayEdit() || next === undefined) return;
		batch(() => {
			notice.value = undefined;
			screen.value = { kind: "year", taxYear: next.taxYear, appointment: "", errors: {} };
		});
		moveFocus("form-heading");
	};

	const openAppointment = (): void => {
		const year = responseOf()?.snapshot.year;
		if (!mayEdit() || year === undefined) return;
		batch(() => {
			notice.value = undefined;
			screen.value = {
				kind: "appointment",
				taxYear: year.taxYear,
				appointment: year.appointmentDate ?? "",
				errors: {},
			};
		});
		moveFocus("form-heading");
	};

	const openResult = (): void => {
		const year = responseOf()?.snapshot.year;
		if (!mayEdit() || year === undefined) return;
		const result = year.result;
		batch(() => {
			notice.value = undefined;
			screen.value = {
				kind: "result",
				taxYear: year.taxYear,
				resultKind: result?.kind ?? "",
				amountText: result === undefined ? "" : centsInputText(result.cents),
				hasResult: result !== undefined,
				errors: {},
			};
		});
		moveFocus("form-heading");
	};

	/** Drops the open screen's own request id and mistake: an edit is a new write, and a fixed box loses its message. */
	const edited = (next: Screen, field: string | undefined): void => {
		const before = screen.value;
		requests.delete(textKey(before));
		const errors = Object.fromEntries(
			Object.entries("errors" in next ? next.errors : {}).filter(([name]) => name !== field),
		);
		screen.value = "errors" in next ? { ...next, errors } : next;
	};

	/** One box of a form changed (`key` is the saved value's name, `error` the name a mistake in it carries). */
	const setValue = (key: string, error: TaxWriteField, text: string): void => {
		const current = screen.value;
		if (current.kind !== "values") return;
		edited(
			{ ...current, draft: { ...current.draft, texts: { ...current.draft.texts, [key]: text } } },
			error,
		);
	};

	const setBox12 = (lines: readonly Box12Line[]): void => {
		const current = screen.value;
		if (current.kind !== "values") return;
		edited({ ...current, draft: { ...current.draft, box12: lines } }, "box12");
	};

	const setCode = (index: number, part: keyof Box12Line, text: string): void => {
		const current = screen.value;
		if (current.kind !== "values") return;
		setBox12(current.draft.box12.map((line, n) => (n === index ? { ...line, [part]: text } : line)));
	};

	const addCode = (): void => {
		const current = screen.value;
		if (current.kind !== "values") return;
		setBox12([...current.draft.box12, { code: "", amountText: "" }]);
		moveFocus(`box12-code:${String(current.draft.box12.length)}`);
	};

	const removeCode = (index: number): void => {
		const current = screen.value;
		if (current.kind !== "values") return;
		setBox12(current.draft.box12.filter((_, n) => n !== index));
		moveFocus("box12-add");
	};

	const setItemField = <K extends keyof TaxItemFormInput>(field: K, value: TaxItemFormInput[K]): void => {
		const current = screen.value;
		if (current.kind !== "item") return;
		edited({ ...current, input: { ...current.input, [field]: value } }, field);
	};

	const setAppointment = (text: string): void => {
		const current = screen.value;
		if (current.kind !== "year" && current.kind !== "appointment") return;
		edited({ ...current, appointment: text }, "appointmentDate");
	};

	const setResultKind = (kind: string): void => {
		const current = screen.value;
		if (current.kind !== "result") return;
		edited({ ...current, resultKind: kind }, "resultKind");
	};

	const setResultAmount = (text: string): void => {
		const current = screen.value;
		if (current.kind !== "result") return;
		edited({ ...current, amountText: text }, "resultAmount");
	};

	const cancel = (): void => {
		const was = screen.value;
		pendingTexts = undefined;
		requests.delete(textKey(was));
		screen.value = { kind: "list" };
		moveFocus(openerOf(was));
	};

	const saveValues = async (): Promise<void> => {
		const current = screen.value;
		if (current.kind !== "values" || working.value !== undefined || !mayEdit()) return;
		const read = taxValuesRead(current.formKind, current.draft);
		if (!read.ok) {
			screen.value = { ...current, errors: read.errors };
			moveFocus(`field:${read.first}`);
			return;
		}
		const basis = responseOf()?.items[current.id]?.basis;
		if (basis === undefined) return basisProblem();
		const result = await perform(textKey(current), (requestId) =>
			source.saveTaxValues(current.id, { requestId, basis, values: read.values }),
		);
		if (result === undefined) return;
		if (result.result === "saved") await saved(result, `numbers:${current.id}`);
		else if (result.result === "refused") refusedOn(result);
		else await outOfDate(result);
	};

	const saveItem = async (): Promise<void> => {
		const current = screen.value;
		const year = responseOf()?.snapshot.year;
		if (current.kind !== "item" || working.value !== undefined || !mayEdit() || year === undefined) return;
		const exceptId = current.mode.kind === "edit" ? current.mode.id : undefined;
		const read = taxItemRead(
			current.input,
			(responseOf()?.snapshot.people ?? []).map((person) => person.id),
			year.items,
			exceptId,
		);
		if (!read.ok) {
			screen.value = { ...current, errors: read.errors };
			moveFocus(`field:${read.first}`);
			return;
		}
		const mode = current.mode;
		const basis = mode.kind === "edit" ? responseOf()?.items[mode.id]?.basis : "";
		if (basis === undefined) return basisProblem();
		const result = await perform(textKey(current), (requestId) =>
			mode.kind === "edit"
				? source.editTaxItem(mode.id, { requestId, basis, item: read.input })
				: source.addTaxItem({ requestId, taxYear: year.taxYear, item: read.input }),
		);
		if (result === undefined) return;
		if (result.result === "saved") {
			const waiting = mode.kind === "new" ? pendingTexts : undefined;
			pendingTexts = undefined;
			await saved(result, mode.kind === "edit" ? `edit:${mode.id}` : "add");
			// A form made for one of Bob's suggestions goes straight on to its numbers, filled in, for the admin to check and save.
			if (waiting !== undefined && result.itemId !== undefined) openValues(result.itemId, waiting);
		} else if (result.result === "refused") refusedOn(result);
		else await outOfDate(result);
	};

	const saveYear = async (): Promise<void> => {
		const current = screen.value;
		if (current.kind !== "year" || working.value !== undefined || !mayEdit()) return;
		const result = await perform("year", (requestId) =>
			source.startTaxYear({
				requestId,
				taxYear: current.taxYear,
				...(current.appointment === "" ? {} : { appointmentDate: current.appointment }),
			}),
		);
		if (result === undefined) return;
		if (result.result === "saved") {
			shownYear = result.taxYear ?? current.taxYear;
			await saved(result, "list-heading");
		} else if (result.result === "refused") refusedOn(result);
		else await outOfDate(result);
	};

	const saveAppointment = async (): Promise<void> => {
		const current = screen.value;
		if (current.kind !== "appointment" || working.value !== undefined || !mayEdit()) return;
		const basis = responseOf()?.yearMeta?.basis;
		if (basis === undefined) return basisProblem();
		const result = await perform("appointment", (requestId) =>
			source.editTaxYear({
				requestId,
				taxYear: current.taxYear,
				basis,
				appointmentDate: current.appointment,
			}),
		);
		if (result === undefined) return;
		if (result.result === "saved") await saved(result, "appointment-edit");
		else if (result.result === "refused") refusedOn(result);
		else await outOfDate(result);
	};

	/** Types the year's result, or (`clear`) clears it. A mistake sits on its own box. */
	const saveResult = async (clear = false): Promise<void> => {
		const current = screen.value;
		if (current.kind !== "result" || working.value !== undefined || !mayEdit()) return;
		const read = clear ? undefined : taxResultRead(current.resultKind, current.amountText);
		if (read !== undefined && !read.ok) {
			screen.value = { ...current, errors: read.errors };
			moveFocus(`field:${read.first}`);
			return;
		}
		const basis = responseOf()?.yearMeta?.basis;
		if (basis === undefined) return basisProblem();
		const result = await perform(clear ? "result-clear" : "result", (requestId) =>
			source.saveTaxYearResult({
				requestId,
				taxYear: current.taxYear,
				basis,
				result: read?.ok === true ? read.result : null,
			}),
		);
		if (result === undefined) return;
		if (result.result === "saved") await saved(result, "result-edit");
		else if (result.result === "refused") refusedOn(result);
		else await outOfDate(result);
	};

	/** Moves a form one step. A move the server refuses (entering without numbers) is said in its words. */
	const move = async (id: string, to: TaxItemStatus): Promise<void> => {
		const basis = responseOf()?.items[id]?.basis;
		if (!mayEdit()) return;
		if (basis === undefined) return basisProblem();
		const result = await perform(`move:${id}:${to}`, (requestId) =>
			source.moveTaxItem(id, { requestId, basis, to }),
		);
		if (result === undefined) return;
		if (result.result === "saved") await saved(result, `item:${id}`);
		else if (result.result === "refused") {
			notice.value = { kind: "refused", title: result.message, lines: Object.values(result.errors) };
			moveFocus("status");
		} else await outOfDate(result);
	};

	const remove = async (id: string): Promise<void> => {
		const basis = responseOf()?.items[id]?.basis;
		if (!mayEdit()) return;
		if (basis === undefined) return basisProblem();
		const result = await perform(`remove:${id}`, (requestId) =>
			source.removeTaxItem(id, { requestId, basis }),
		);
		if (result === undefined) return;
		if (result.result === "saved") await saved(result, "list-heading");
		else if (result.result === "refused") {
			notice.value = { kind: "refused", title: result.message, lines: Object.values(result.errors) };
			moveFocus("status");
		} else await outOfDate(result);
	};

	/** The three year buttons share one shape: a write, then the page is read again and the words are said. */
	const yearWrite = async (
		key: string,
		send: (requestId: string, taxYear: number, basis: string) => Promise<TaxWriteResult>,
		afterSaved: () => void,
	): Promise<void> => {
		const year = responseOf()?.snapshot.year;
		if (!mayManageYear() || year === undefined) return;
		const basis = responseOf()?.yearMeta?.basis;
		if (basis === undefined) return basisProblem();
		const result = await perform(key, (requestId) => send(requestId, year.taxYear, basis), true);
		if (result === undefined) return;
		if (result.result === "saved") {
			afterSaved();
			await saved(result, "glance-heading");
		} else if (result.result === "refused") {
			batch(() => {
				confirmingDelete.value = false;
				notice.value = { kind: "refused", title: result.message, lines: Object.values(result.errors) };
			});
			moveFocus("status");
		} else await outOfDate(result);
	};

	const setAside = (): Promise<void> =>
		yearWrite(
			"year-set-aside",
			(requestId, taxYear, basis) => source.setTaxYearAside({ requestId, taxYear, basis }),
			() => undefined,
		);

	const bringBack = (): Promise<void> =>
		yearWrite(
			"year-bring-back",
			(requestId, taxYear, basis) => source.bringTaxYearBack({ requestId, taxYear, basis }),
			() => undefined,
		);

	const askDelete = (): void => {
		if (!mayManageYear()) return;
		batch(() => {
			confirmingDelete.value = true;
			notice.value = undefined;
		});
		moveFocus("keep-year");
	};

	const cancelDelete = (): void => {
		confirmingDelete.value = false;
		moveFocus("year-delete");
	};

	/** Deletes the year on screen once the confirm step was answered yes; the page then shows the newest year left. */
	const deleteYear = (): Promise<void> =>
		yearWrite(
			"year-delete",
			(requestId, taxYear, basis) => source.deleteTaxYear({ requestId, taxYear, basis }),
			() => {
				shownYear = undefined;
			},
		);

	const copy = async (text: string, label: string): Promise<void> => {
		try {
			await copyToClipboard(text);
			notice.value = { kind: "saved", title: W.copied(label), lines: [] };
		} catch {
			notice.value = { kind: "problem", title: W.copyFailed, lines: [] };
		}
	};

	/** Asks Bob for suggestions for the year on screen. Admin only; a model that can't help comes back as words, not an error. */
	const askSuggestions = async (): Promise<void> => {
		const year = responseOf()?.snapshot.year;
		if (!mayEdit() || year === undefined || suggest.value.kind === "asking") return;
		suggest.value = { kind: "asking" };
		try {
			suggest.value = { kind: "done", result: await source.proposeTaxPrefill({ taxYear: year.taxYear }) };
		} catch (error) {
			suggest.value = { kind: "failed", message: messageOf(error, W.suggestProblem) };
		}
		moveFocus("suggest-status");
	};

	/**
	 * Opens the form a suggestion fills in: the numbers of a form already on the list that has none yet (a childcare form by its name),
	 * else a new form's details, then its numbers. Nothing is saved here: the admin checks the boxes and presses Save.
	 */
	const useSuggestion = (id: string): void => {
		const shown = suggest.value;
		if (shown.kind !== "done" || shown.result.kind !== "proposal" || !mayEdit()) return;
		const proposal: PrefillProposal | undefined = shown.result.proposals.find((p) => p.id === id);
		const year = responseOf()?.snapshot.year;
		if (proposal === undefined || year === undefined) return;
		const open = year.items.filter((item) => item.formKind === proposal.kind && item.status !== "entered");
		const match =
			proposal.kind === "childcare"
				? open.find((item) => taxLabelKey(item.label) === taxLabelKey(proposal.label))
				: open.at(0);
		if (match !== undefined) {
			openValues(match.id, proposal.texts);
			return;
		}
		batch(() => {
			notice.value = undefined;
			confirmingRemove.value = undefined;
			pendingTexts = proposal.texts;
			screen.value = {
				kind: "item",
				mode: { kind: "new" },
				input: { ...blankTaxItemForm(), formKind: proposal.kind, label: proposal.label },
				errors: {},
			};
		});
		moveFocus("form-heading");
	};

	return {
		load,
		suggest,
		askSuggestions,
		useSuggestion,
		screen,
		working,
		notice,
		confirmingRemove,
		confirmingDelete,
		focusTarget,
		staleList,
		page,
		itemOf,
		start,
		refresh,
		openValues,
		openItem,
		openYear,
		openAppointment,
		openResult,
		setResultKind,
		setResultAmount,
		saveResult,
		setValue,
		setCode,
		addCode,
		removeCode,
		setItemField,
		setAppointment,
		cancel,
		saveValues,
		saveItem,
		saveYear,
		saveAppointment,
		move,
		remove,
		setAside,
		bringBack,
		askDelete,
		cancelDelete,
		deleteYear,
		copy,
		goToField: (field: string): void => {
			moveFocus(`field:${field}`);
		},
		askRemove: (id: string): void => {
			if (!mayEdit()) return;
			batch(() => {
				confirmingRemove.value = id;
				notice.value = undefined;
			});
			moveFocus(`keep:${id}`);
		},
		cancelRemove: (id: string): void => {
			confirmingRemove.value = undefined;
			moveFocus(`remove:${id}`);
		},
	};
}

export type TaxesController = ReturnType<typeof createTaxesController>;
