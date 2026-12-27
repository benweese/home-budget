/**
 * The Sale events section of the Envelopes page (MR-440 to MR-443), as signals: the load, which form is open, what is typed, what is
 * on its way and what to say. It reads and writes only through a {@link DataSource} and hands every rule to `@home-budget/core`
 * (`saleEventsView` is built by the server, `saleEventFormCheck` checks the form). Nothing here decides what a budget is, who may
 * change one or what is left.
 */

import { batch, signal } from "@preact/signals";
import {
	saleEventFormCheck,
	type SaleEvent,
	type SaleEventField,
	type SaleEventFormInput,
	type SaleEventRow,
} from "@home-budget/core";
import type { SaleEventsPage } from "@home-budget/core/wire";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
import { DataSourceError, type DataSource, type Role } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { SALE_EVENTS_WORDS as W } from "./sale-events-words.ts";

/** The message under each field of the sale event form that has a mistake. */
export type SaleEventErrors = Readonly<Partial<Record<SaleEventField, string>>>;

/** Where reading the sale events stands. */
export type SaleEventsLoad =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly page: SaleEventsPage };

/** What the last press told the person (announced as a status). */
export interface SaleEventsNotice {
	readonly kind: "working" | "saved" | "refused" | "gone" | "problem";
	readonly title: string;
	readonly lines: readonly string[];
}

/** Where focus goes next: `status`, `heading`, `summary`, `field:<field>`, `edit:<id>`, `add`. */
export interface SaleEventsFocus {
	readonly id: string;
	/** Counts up each time, so the page moves focus again even to the same place. */
	readonly seq: number;
}

/** Which sale event form is open. */
export type SaleEventsEditing = { readonly kind: "new" } | { readonly kind: "edit"; readonly id: string };

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** The form for adding a sale event. */
export const blankSaleEventForm = (): SaleEventFormInput => ({
	name: "",
	tag: "",
	start: "",
	end: "",
	budget: "",
});

/** A saved event's fields as the form shows them (the budget as dollars and cents, written by whole numbers only). */
export function formOf(row: SaleEventRow): SaleEventFormInput {
	const cents = row.fields.budgetCents;
	return {
		name: row.fields.name,
		tag: row.fields.tag,
		start: row.fields.start,
		end: row.fields.end,
		budget: `${String(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`,
	};
}

/** The state and actions behind the Sale events section. */
export function createSaleEventsController(
	source: DataSource,
	role: Role,
	makeRequestId: () => string = newRequestId,
) {
	const load = signal<SaleEventsLoad>({ kind: "loading" });
	const editing = signal<SaleEventsEditing | undefined>(undefined);
	const form = signal<SaleEventFormInput>(blankSaleEventForm());
	const errors = signal<SaleEventErrors>({});
	const saving = signal(false);
	const notice = signal<SaleEventsNotice | undefined>(undefined);
	const focus = signal<SaleEventsFocus>({ id: "status", seq: 0 });
	/** The request id of the write that hasn't been answered yet: a retry of the very same press reuses it, so it writes once. */
	const requestIds = new Map<string, string>();

	const moveFocus = (id: string): void => {
		focus.value = { id, seq: focus.value.seq + 1 };
	};

	const page = (): SaleEventsPage | undefined => (load.value.kind === "ready" ? load.value.page : undefined);

	/** The row the open form is changing, as the list has it now. */
	const editedRow = (): SaleEventRow | undefined => {
		const open = editing.value;
		return open?.kind === "edit" ? page()?.view.rows.find((r) => r.id === open.id) : undefined;
	};

	const editedEvent = (): SaleEvent | undefined => {
		const open = editing.value;
		return open?.kind === "edit" ? page()?.form?.events.find((e) => e.id === open.id) : undefined;
	};

	const read = async (): Promise<boolean> => {
		try {
			load.value = { kind: "ready", page: await source.saleEvents() };
			return true;
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreachable) };
			return false;
		}
	};

	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		await read();
	};

	const openAdd = (): void => {
		if (role !== "admin" || saving.value) return;
		batch(() => {
			editing.value = { kind: "new" };
			form.value = blankSaleEventForm();
			errors.value = {};
			notice.value = undefined;
		});
		moveFocus("heading");
	};

	const openEdit = (id: string): void => {
		const row = page()?.view.rows.find((r) => r.id === id);
		if (role !== "admin" || row === undefined || saving.value) return;
		batch(() => {
			editing.value = { kind: "edit", id };
			form.value = formOf(row);
			errors.value = {};
			notice.value = undefined;
		});
		moveFocus("heading");
	};

	const cancel = (): void => {
		const open = editing.value;
		if (open === undefined || saving.value) return;
		batch(() => {
			editing.value = undefined;
			errors.value = {};
		});
		// The form is gone: the button that opened it is the place to be.
		moveFocus(open.kind === "edit" ? `edit:${open.id}` : "add");
	};

	const setField = <K extends keyof SaleEventFormInput>(field: K, value: SaleEventFormInput[K]): void => {
		if (editing.value === undefined || saving.value) return;
		batch(() => {
			form.value = { ...form.value, [field]: value };
			// A mistake is cleared as soon as its field is touched; the form is checked again at the next save. The word's
			// "already used on those days" also depends on the days, so changing a day clears it too.
			const cleared: readonly SaleEventField[] =
				field === "start" || field === "end" ? ["start", "end", "tag"] : [field];
			if (cleared.some((name) => errors.value[name] !== undefined)) {
				errors.value = Object.fromEntries(
					Object.entries(errors.value).filter(([name]) => !cleared.some((c) => c === name)),
				);
			}
		});
	};

	const focusMistakes = (found: SaleEventErrors, first: SaleEventField): void => {
		moveFocus(Object.keys(found).length >= ERROR_SUMMARY_FROM ? "summary" : `field:${first}`);
	};

	const goToField = (field: SaleEventField): void => {
		moveFocus(`field:${field}`);
	};

	const save = async (): Promise<void> => {
		const open = editing.value;
		const context = page()?.form;
		if (role !== "admin" || open === undefined || context === undefined || saving.value) return;
		const event = editedEvent();
		const row = editedRow();
		if (open.kind === "edit" && (event === undefined || row === undefined)) return;
		const checked = saleEventFormCheck(context, form.value, event);
		if (!checked.ok) {
			batch(() => {
				errors.value = checked.errors;
				notice.value = undefined;
			});
			focusMistakes(checked.errors, checked.first);
			return;
		}
		const { fields } = checked;
		const sent = {
			...(row === undefined ? {} : { id: row.id, basis: row.basis }),
			name: fields.name,
			tag: fields.tag,
			start: fields.start,
			end: fields.end,
			budgetCents: fields.budgetCents,
		};
		const key = `sale|${JSON.stringify(sent)}`;
		// Only the press being retried keeps its id: a changed form is a new press.
		for (const known of [...requestIds.keys()]) if (known !== key) requestIds.delete(known);
		const requestId = requestIds.get(key) ?? makeRequestId();
		requestIds.set(key, requestId);
		batch(() => {
			errors.value = {};
			saving.value = true;
			notice.value = { kind: "working", title: W.working, lines: [] };
		});
		try {
			const result = await source.saveSaleEvent({ ...sent, requestId });
			// The press was answered (saved, refused, gone or stale): the next press is a new one.
			requestIds.delete(key);
			if (result.kind === "refused") {
				batch(() => {
					errors.value = result.errors;
					notice.value = { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] };
				});
				moveFocus(`field:${result.first}`);
				return;
			}
			const fresh = await read();
			if (result.kind === "saved") {
				batch(() => {
					editing.value = undefined;
					notice.value = {
						kind: "saved",
						title:
							result.change === "created"
								? W.created(fields.name)
								: result.change === "edited"
									? W.edited(fields.name)
									: W.same,
						lines: [],
					};
				});
			} else {
				batch(() => {
					editing.value = undefined;
					notice.value = {
						kind: "gone",
						title: result.kind === "gone" ? W.goneTitle : W.staleTitle,
						lines: [result.message],
					};
				});
			}
			if (fresh) moveFocus("status");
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
		load,
		editing,
		form,
		errors,
		saving,
		notice,
		focus,
		editedRow,
		start,
		openAdd,
		openEdit,
		cancel,
		setField,
		goToField,
		save,
	};
}

/** What the Sale events section is wired to. */
export type SaleEventsController = ReturnType<typeof createSaleEventsController>;
