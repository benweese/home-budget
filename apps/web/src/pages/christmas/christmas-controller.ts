/**
 * Everything the Christmas page does, as signals: which section is shown, loading a season, the add and change form, saving, the bought,
 * wrapped and sent ticks, adding a person, the two-step remove, setting a budget and the admin's two-step close. It reads and writes only through a {@link DataSource} (`christmas`,
 * `saveChristmasGift`, `removeChristmasGift`, `setChristmasBudget`, `closeChristmasYear`) and hands every rule to `@home-budget/core`:
 * `christmasPage` words and adds up the page, `christmasFormCheck` reads the form, `christmasBudgetText` reads a budget and
 * `christmasTickRequest` builds a tick's write. Nothing here adds up money or decides who may change what; the server checks
 * again. The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	christmasBlankForm,
	christmasBudgetText,
	christmasEntryBlank,
	christmasEntryFormCheck,
	christmasEntryFormFor,
	christmasFormCheck,
	christmasPage,
	christmasTickRequest,
	type ChristmasBuyer,
	type ChristmasData,
	type ChristmasEntry,
	type ChristmasEntryErrors,
	type ChristmasEntryForm,
	type ChristmasField,
	type ChristmasFormInput,
	type ChristmasList,
	type ChristmasPageView,
	type ChristmasTick,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import type { EntryFormState } from "./christmas-ui.ts";
import { CHRISTMAS_WORDS as W } from "./christmas-words.ts";

/** Where reading a season stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly data: ChristmasData };

/** The message under each field of a Christmas form that has a mistake. */
export type ChristmasFormErrors = Readonly<Partial<Record<ChristmasField, string>>>;

/** The form open for a new gift, or for the one named in `input.id`, with what was typed and each field's mistake. */
export interface ChristmasForm {
	readonly input: ChristmasFormInput;
	readonly errors: ChristmasFormErrors;
}

/** The page's sections, in the order of their buttons. */
export const CHRISTMAS_TABS = ["dashboard", "wishlist", "shop", "cards", "plans", "buyers"] as const;
/** One section of the Christmas page. */
export type ChristmasTab = (typeof CHRISTMAS_TABS)[number];

/** The add-a-person form: what was typed and its mistake. */
export interface PersonForm {
	readonly name: string;
	readonly error?: string;
}

/** The open form of a buyer. `id` and `basis` are set when it changes one. */
export interface BuyerForm {
	readonly id?: string;
	readonly basis?: string;
	readonly name: string;
	readonly tag: string;
	readonly errors: Readonly<Partial<Record<"name" | "tag", string>>>;
}

/** The budget form: which buyer, what was typed, and its mistake. */
export interface BudgetForm {
	readonly buyer: ChristmasBuyer;
	readonly amountText: string;
	readonly buyerError?: string;
	readonly amountError?: string;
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
const ERROR_KEY: Readonly<Record<keyof ChristmasFormInput, ChristmasField | undefined>> = {
	id: undefined,
	basis: undefined,
	recipient: "recipient",
	item: "item",
	linksText: "links",
	store: "store",
	wrapped: "wrapped",
	sent: "sent",
	plannedText: "planned",
	buyer: "buyer",
	fundId: "fund",
	purchased: "purchased",
	date: "date",
	actualText: "actual",
	note: "note",
};

/** The errors left once `before` became `after`: a changed field's own mistake goes. */
function errorsLeft(
	errors: ChristmasEntryErrors,
	before: ChristmasEntryForm,
	after: ChristmasEntryForm,
): ChristmasEntryErrors {
	const old = new Map(Object.entries(before));
	const changed = new Set(
		Object.entries(after)
			.filter(([name, value]) => old.get(name) !== value)
			.map(([name]) => (name === "fromBuyer" ? "from" : name)),
	);
	return Object.fromEntries(Object.entries(errors).filter(([name]) => !changed.has(name)));
}

const blankBudget = (): BudgetForm => ({ buyer: "", amountText: "" });

/** The state and actions behind the Christmas page. */
export function createChristmasController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	/** The year on screen: none = the next Christmas, which the first read names. */
	const year = signal<number | undefined>(undefined);
	const form = signal<ChristmasForm | undefined>(undefined);
	const tab = signal<ChristmasTab>("dashboard");
	/** The person the wishlist shows: "" for everyone. */
	const person = signal("");
	const personForm = signal<PersonForm>({ name: "" });
	/** The open form of a card or a plan. */
	const entryForm = signal<EntryFormState | undefined>(undefined);
	const budgetForm = signal<BudgetForm>(blankBudget());
	const saving = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	const confirmingRemove = signal<string | undefined>(undefined);
	const removing = signal<string | undefined>(undefined);
	/** The gift whose tick is on its way. */
	const toggling = signal<string | undefined>(undefined);
	const confirmingClose = signal(false);
	const closing = signal(false);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	const staleList = signal(false);
	let formRequest: string | undefined;
	let budgetRequest: string | undefined;
	let removeRequest: { readonly id: string; readonly requestId: string } | undefined;
	let closeRequest: string | undefined;
	let personRequest: string | undefined;
	let entryRequest: string | undefined;
	const buyerForm = signal<BuyerForm | undefined>(undefined);
	let buyerRequest: string | undefined;
	let buyerArchiveRequest: { readonly key: string; readonly requestId: string } | undefined;

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const dataOf = (): ChristmasData | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.data : undefined;
	};

	let pageMemo: { readonly data: ChristmasData; readonly page: ChristmasPageView } | undefined;
	const page = (): ChristmasPageView | undefined => {
		const data = dataOf();
		if (data === undefined) return undefined;
		if (pageMemo?.data === data) return pageMemo.page;
		const built = christmasPage(data);
		pageMemo = { data, page: built };
		return built;
	};

	const giftOf = (id: string) => dataOf()?.gifts.find((g) => g.id === id);

	const read = async (): Promise<ChristmasData> => source.christmas(year.value);

	/** Reads the season. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const data = await read();
			batch(() => {
				year.value = data.year;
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
			const data = await read();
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

	/** Shows another year: its own gifts, budgets and state. */
	const pickYear = async (next: number): Promise<void> => {
		batch(() => {
			year.value = next;
			form.value = undefined;
			entryForm.value = undefined;
			buyerForm.value = undefined;
			budgetForm.value = blankBudget();
			confirmingRemove.value = undefined;
			confirmingClose.value = false;
			notice.value = undefined;
			person.value = "";
			personForm.value = { name: "" };
		});
		personRequest = undefined;
		formRequest = undefined;
		closeRequest = undefined;
		await start();
		moveFocus("year");
	};

	const closeForm = (): void => {
		formRequest = undefined;
		form.value = undefined;
	};

	const openAdd = (): void => {
		batch(() => {
			notice.value = undefined;
			confirmingRemove.value = undefined;
			form.value = { input: { ...christmasBlankForm(), recipient: person.value }, errors: {} };
		});
		formRequest = undefined;
		moveFocus("form-heading");
	};

	const openEdit = (id: string): void => {
		const row = page()
			?.groups.flatMap((g) => g.gifts)
			.find((g) => g.id === id);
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
	const setField = <K extends keyof ChristmasFormInput>(field: K, value: ChristmasFormInput[K]): void => {
		const current = form.value;
		if (current === undefined) return;
		const key = ERROR_KEY[field];
		formRequest = undefined;
		// A buyer that isn't Fund takes no fund.
		const next: ChristmasFormInput = { ...current.input, [field]: value };
		const input = field === "buyer" && next.buyer !== "fund" ? { ...next, fundId: "" } : next;
		form.value = {
			input,
			errors: Object.fromEntries(Object.entries(current.errors).filter(([name]) => name !== key)),
		};
	};

	const goToField = (field: string): void => {
		moveFocus(`field:${field}`);
	};

	/** Tells the person what a save came to, and reads the season again. */
	const settle = async (
		result: Awaited<ReturnType<DataSource["saveChristmasGift"]>>,
		saved: string,
	): Promise<void> => {
		batch(() => {
			closeForm();
			notice.value =
				result.kind === "saved"
					? { kind: "saved", title: result.change === "same" ? W.savedSame : saved }
					: result.kind === "refused"
						? { kind: "refused", title: W.problemSave }
						: { kind: "refused", title: result.message };
		});
		await refresh();
		moveFocus("status");
	};

	const save = async (): Promise<void> => {
		const data = dataOf();
		const current = form.value;
		if (data === undefined || current === undefined || saving.value) return;
		const read = christmasFormCheck(current.input, data.year, data.today);
		if (!read.ok) {
			form.value = { ...current, errors: read.errors };
			moveFocus(`field:${read.first}`);
			return;
		}
		formRequest ??= makeRequestId();
		saving.value = true;
		notice.value = { kind: "working", title: W.saving };
		try {
			const result = await source.saveChristmasGift({ ...read.request, requestId: formRequest });
			formRequest = undefined;
			if (result.kind === "refused") {
				batch(() => {
					form.value = { ...current, errors: result.errors };
					notice.value = undefined;
				});
				moveFocus(`field:${result.first}`);
			} else if (result.kind === "full") {
				// What was typed stays: a gift removed elsewhere makes room, and the same press can be tried again.
				notice.value = { kind: "refused", title: result.message };
				moveFocus("status");
			} else {
				await settle(result, W.saved);
			}
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemSave) };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	const pickTab = (next: ChristmasTab): void => {
		batch(() => {
			tab.value = next;
			notice.value = undefined;
			confirmingRemove.value = undefined;
			confirmingClose.value = false;
		});
	};

	const pickPerson = (name: string): void => {
		person.value = name;
	};

	/** Ticks or unticks bought, wrapped or sent on a gift, without opening the form. Focus stays where it was. */
	const tick = async (id: string, box: ChristmasTick, on: boolean): Promise<void> => {
		const data = dataOf();
		const gift = giftOf(id);
		if (data === undefined || gift === undefined || toggling.value !== undefined) return;
		toggling.value = id;
		notice.value = { kind: "working", title: W.saving };
		try {
			const result = await source.saveChristmasGift({
				...christmasTickRequest(gift, box, on, data.today),
				requestId: makeRequestId(),
			});
			batch(() => {
				notice.value =
					result.kind === "saved"
						? { kind: "saved", title: on ? W.tickDone[box] : W.tickUndone[box] }
						: { kind: "refused", title: result.kind === "refused" ? W.problemSave : result.message };
			});
			await refresh();
			if (result.kind !== "saved") moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemSave) };
			moveFocus("status");
		} finally {
			toggling.value = undefined;
		}
	};

	const setPersonName = (name: string): void => {
		personRequest = undefined;
		personForm.value = { name };
	};

	const addPerson = async (): Promise<void> => {
		const data = dataOf();
		const current = personForm.value;
		if (data === undefined || saving.value) return;
		personRequest ??= makeRequestId();
		saving.value = true;
		notice.value = { kind: "working", title: W.saving };
		try {
			const result = await source.saveChristmasEntry({
				requestId: personRequest,
				year: data.year,
				entry: { list: "person", name: current.name },
			});
			personRequest = undefined;
			if (result.kind === "refused") {
				batch(() => {
					personForm.value = { name: current.name, error: result.errors.name ?? W.problemSave };
					notice.value = undefined;
				});
				moveFocus("field:person");
				return;
			}
			batch(() => {
				if (result.kind === "saved") {
					personForm.value = { name: "" };
					// Show everyone, or a filtered list would hide the new person.
					person.value = "";
				}
				notice.value =
					result.kind === "saved"
						? { kind: "saved", title: W.personAdded }
						: { kind: "refused", title: result.message };
			});
			await refresh();
			moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemSave) };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	/** A listed entry as the page read it: what to change or remove, and the basis that says so. */
	const entryRow = (
		list: ChristmasList,
		id: string,
	): { readonly entry: ChristmasEntry | undefined; readonly basis: string } | undefined => {
		const view = page();
		if (view === undefined) return undefined;
		switch (list) {
			case "person": {
				const basis = view.groups.find((g) => g.person?.id === id)?.person?.basis;
				return basis === undefined ? undefined : { entry: undefined, basis };
			}
			case "card":
				return view.cards.rows.find((row) => row.id === id);
			case "plan":
				return view.plans.days.flatMap((day) => day.items).find((row) => row.id === id);
		}
	};

	const closeEntryForm = (): void => {
		entryRequest = undefined;
		entryForm.value = undefined;
	};

	const openEntryForm = (next: EntryFormState): void => {
		batch(() => {
			notice.value = undefined;
			confirmingRemove.value = undefined;
			entryForm.value = next;
		});
		entryRequest = undefined;
		moveFocus("form-heading");
	};

	const openAddEntry = (list: ChristmasList): void => {
		openEntryForm({ input: christmasEntryBlank(list), errors: {} });
	};

	const openEditEntry = (list: ChristmasList, id: string): void => {
		const row = entryRow(list, id);
		if (row?.entry === undefined) return;
		openEntryForm({ id, basis: row.basis, input: christmasEntryFormFor(row.entry), errors: {} });
	};

	const cancelEntry = (): void => {
		const id = entryForm.value?.id;
		closeEntryForm();
		moveFocus(id === undefined ? "add" : `edit:${id}`);
	};

	const setEntryInput = (input: ChristmasEntryForm): void => {
		const current = entryForm.value;
		if (current === undefined) return;
		entryRequest = undefined;
		entryForm.value = { ...current, input, errors: errorsLeft(current.errors, current.input, input) };
	};

	const saveEntry = async (): Promise<void> => {
		const data = dataOf();
		const current = entryForm.value;
		if (data === undefined || current === undefined || saving.value) return;
		const checked = christmasEntryFormCheck(current.input);
		if (!checked.ok) {
			entryForm.value = { ...current, errors: checked.errors };
			moveFocus(`field:${checked.first}`);
			return;
		}
		entryRequest ??= makeRequestId();
		saving.value = true;
		notice.value = { kind: "working", title: W.saving };
		try {
			const result = await source.saveChristmasEntry({
				requestId: entryRequest,
				year: data.year,
				entry: checked.entry,
				...(current.id === undefined || current.basis === undefined
					? {}
					: { id: current.id, basis: current.basis }),
			});
			entryRequest = undefined;
			if (result.kind === "refused") {
				batch(() => {
					entryForm.value = { ...current, errors: result.errors };
					notice.value = undefined;
				});
				moveFocus(`field:${result.first}`);
				return;
			}
			if (result.kind === "full") {
				// What was typed stays, to try again once there is room.
				notice.value = { kind: "refused", title: result.message };
				moveFocus("status");
				return;
			}
			batch(() => {
				closeEntryForm();
				notice.value =
					result.kind === "saved"
						? { kind: "saved", title: result.change === "same" ? W.savedSame : W.saved }
						: { kind: "refused", title: result.message };
			});
			await refresh();
			moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemSaveEntry) };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	/** Ticks a card sent or a plan done, without opening the form. */
	const tickEntry = async (list: "card" | "plan", id: string, on: boolean): Promise<void> => {
		const data = dataOf();
		const row = entryRow(list, id);
		if (data === undefined || row?.entry === undefined || toggling.value !== undefined) return;
		const { entry } = row;
		if (entry.list !== "card" && entry.list !== "plan") return;
		toggling.value = id;
		notice.value = { kind: "working", title: W.saving };
		try {
			const result = await source.saveChristmasEntry({
				requestId: makeRequestId(),
				year: data.year,
				id,
				basis: row.basis,
				entry: entry.list === "card" ? { ...entry, sent: on } : { ...entry, done: on },
			});
			notice.value =
				result.kind === "saved"
					? { kind: "saved", title: (on ? W.entryTickDone : W.entryTickUndone)[list] }
					: { kind: "refused", title: result.kind === "refused" ? W.problemSaveEntry : result.message };
			await refresh();
			if (result.kind !== "saved") moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemSaveEntry) };
			moveFocus("status");
		} finally {
			toggling.value = undefined;
		}
	};

	/** Removes a person with no gifts, a card or a plan (after the in-page "are you sure"). */
	const removeEntry = async (list: ChristmasList, id: string): Promise<void> => {
		const data = dataOf();
		const basis = entryRow(list, id)?.basis;
		if (data === undefined || basis === undefined || removing.value !== undefined) return;
		const requestId = removeRequest?.id === id ? removeRequest.requestId : makeRequestId();
		removeRequest = { id, requestId };
		removing.value = id;
		notice.value = { kind: "working", title: W.removing };
		try {
			const result = await source.removeChristmasEntry(id, { requestId, list, year: data.year, basis });
			removeRequest = undefined;
			batch(() => {
				confirmingRemove.value = undefined;
				if (result.kind === "removed" && list === "person") person.value = "";
				notice.value =
					result.kind === "removed"
						? { kind: "saved", title: W.removed }
						: { kind: "refused", title: result.message };
			});
			await refresh();
			moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemRemoveEntry) };
			moveFocus("status");
		} finally {
			removing.value = undefined;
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
		const data = dataOf();
		const gift = giftOf(id);
		const row = page()
			?.groups.flatMap((g) => g.gifts)
			.find((g) => g.id === id);
		const basis = row?.form.basis;
		if (data === undefined || gift === undefined || basis === undefined || removing.value !== undefined)
			return;
		const requestId = removeRequest?.id === id ? removeRequest.requestId : makeRequestId();
		removeRequest = { id, requestId };
		removing.value = id;
		notice.value = { kind: "working", title: W.removing };
		try {
			const result = await source.removeChristmasGift(id, { requestId, year: data.year, basis });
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

	const setBudgetBuyer = (value: string): void => {
		budgetRequest = undefined;
		budgetForm.value = { buyer: value, amountText: budgetForm.value.amountText };
	};

	const setBudgetAmount = (value: string): void => {
		budgetRequest = undefined;
		budgetForm.value = { buyer: budgetForm.value.buyer, amountText: value };
	};

	const saveBudget = async (): Promise<void> => {
		const data = dataOf();
		const current = budgetForm.value;
		if (data === undefined || saving.value) return;
		const amount = christmasBudgetText(current.amountText);
		const buyerError = current.buyer === "" ? W.budgetBuyerPick : undefined;
		const amountError = "problem" in amount ? amount.problem : undefined;
		if (
			buyerError !== undefined ||
			amountError !== undefined ||
			current.buyer === "" ||
			"problem" in amount
		) {
			budgetForm.value = {
				buyer: current.buyer,
				amountText: current.amountText,
				...(buyerError === undefined ? {} : { buyerError }),
				...(amountError === undefined ? {} : { amountError }),
			};
			moveFocus(buyerError === undefined ? "field:budget-amount" : "field:budget-buyer");
			return;
		}
		budgetRequest ??= makeRequestId();
		saving.value = true;
		notice.value = { kind: "working", title: W.saving };
		try {
			const result = await source.setChristmasBudget({
				requestId: budgetRequest,
				year: data.year,
				buyer: current.buyer,
				cents: amount.cents,
			});
			budgetRequest = undefined;
			batch(() => {
				if (result.kind === "saved") budgetForm.value = blankBudget();
				notice.value =
					result.kind === "saved"
						? { kind: "saved", title: result.same ? W.budgetSame : W.budgetSaved }
						: { kind: "refused", title: result.message };
			});
			await refresh();
			moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemBudget) };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	const openBuyerForm = (next: BuyerForm): void => {
		batch(() => {
			notice.value = undefined;
			confirmingRemove.value = undefined;
			buyerForm.value = next;
		});
		buyerRequest = undefined;
		moveFocus("form-heading");
	};

	const openAddBuyer = (): void => {
		openBuyerForm({ name: "", tag: "", errors: {} });
	};

	const openEditBuyer = (id: string): void => {
		const row = page()?.buyers.find((b) => b.id === id);
		if (row === undefined) return;
		openBuyerForm({ id, basis: row.basis, name: row.name, tag: row.tag ?? "", errors: {} });
	};

	const cancelBuyer = (): void => {
		const id = buyerForm.value?.id;
		buyerForm.value = undefined;
		moveFocus(id === undefined ? "add" : `edit:${id}`);
	};

	/** One field changed: its own mistake goes, and the next press is a new request. */
	const setBuyerInput = (field: "name" | "tag", value: string): void => {
		const current = buyerForm.value;
		if (current === undefined) return;
		buyerRequest = undefined;
		buyerForm.value = {
			...current,
			[field]: value,
			errors: Object.fromEntries(Object.entries(current.errors).filter(([name]) => name !== field)),
		};
	};

	const saveBuyer = async (): Promise<void> => {
		const current = buyerForm.value;
		if (dataOf() === undefined || current === undefined || saving.value) return;
		buyerRequest ??= makeRequestId();
		saving.value = true;
		notice.value = { kind: "working", title: W.saving };
		try {
			const result = await source.saveChristmasBuyer({
				requestId: buyerRequest,
				name: current.name,
				tag: current.tag.trim() === "" ? null : current.tag,
				...(current.id === undefined || current.basis === undefined
					? {}
					: { id: current.id, basis: current.basis }),
			});
			buyerRequest = undefined;
			if (result.kind === "refused") {
				batch(() => {
					buyerForm.value = { ...current, errors: result.errors };
					notice.value = undefined;
				});
				moveFocus(`field:${result.first}`);
				return;
			}
			if (result.kind === "full") {
				notice.value = { kind: "refused", title: result.message };
				moveFocus("status");
				return;
			}
			batch(() => {
				buyerForm.value = undefined;
				if (result.kind !== "saved") {
					notice.value = { kind: "refused", title: result.message };
					return;
				}
				const done =
					result.change === "same" ? W.savedSame : result.change === "created" ? W.buyerAdded : W.buyerSaved;
				notice.value = { kind: "saved", title: [done, ...result.warnings].join(" ") };
			});
			await refresh();
			moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemSaveBuyer) };
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	/** Removes a buyer (after the in-page "are you sure") or restores one. */
	const setBuyerRemoved = async (id: string, archived: boolean): Promise<void> => {
		const basis = page()?.buyers.find((b) => b.id === id)?.basis;
		if (basis === undefined || removing.value !== undefined) return;
		const key = `${id}:${String(archived)}`;
		const requestId = buyerArchiveRequest?.key === key ? buyerArchiveRequest.requestId : makeRequestId();
		buyerArchiveRequest = { key, requestId };
		removing.value = id;
		notice.value = { kind: "working", title: W.saving };
		try {
			const result = await source.setChristmasBuyerRemoved(id, { requestId, basis, archived });
			buyerArchiveRequest = undefined;
			batch(() => {
				confirmingRemove.value = undefined;
				budgetForm.value = blankBudget();
				notice.value =
					result.kind === "saved"
						? { kind: "saved", title: archived ? W.buyerRemoved : W.buyerRestored }
						: { kind: "refused", title: result.message };
			});
			await refresh();
			moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemSaveBuyer) };
			moveFocus("status");
		} finally {
			removing.value = undefined;
		}
	};

	const askClose = (): void => {
		batch(() => {
			confirmingClose.value = true;
			notice.value = undefined;
		});
		moveFocus("close-keep");
	};

	const cancelClose = (): void => {
		confirmingClose.value = false;
		moveFocus("close");
	};

	const close = async (): Promise<void> => {
		const data = dataOf();
		if (data === undefined || closing.value) return;
		closeRequest ??= makeRequestId();
		closing.value = true;
		notice.value = { kind: "working", title: W.closing };
		try {
			const result = await source.closeChristmasYear({ requestId: closeRequest, year: data.year });
			closeRequest = undefined;
			batch(() => {
				confirmingClose.value = false;
				notice.value =
					result.kind === "closed"
						? { kind: "saved", title: result.words }
						: { kind: "refused", title: result.message };
			});
			await refresh();
			moveFocus("status");
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemClose) };
			moveFocus("status");
		} finally {
			closing.value = false;
		}
	};

	return {
		load,
		year,
		form,
		budgetForm,
		saving,
		notice,
		confirmingRemove,
		removing,
		toggling,
		confirmingClose,
		closing,
		focusTarget,
		staleList,
		page,
		start,
		refresh,
		pickYear,
		openAdd,
		openEdit,
		cancel,
		tab,
		person,
		personForm,
		pickTab,
		pickPerson,
		setPersonName,
		addPerson,
		removeEntry,
		entryForm,
		openAddEntry,
		openEditEntry,
		setEntryInput,
		saveEntry,
		cancelEntry,
		buyerForm,
		openAddBuyer,
		openEditBuyer,
		setBuyerInput,
		saveBuyer,
		cancelBuyer,
		setBuyerRemoved,
		tickEntry,
		setField,
		goToField,
		save,
		tick,
		askRemove,
		cancelRemove,
		remove,
		setBudgetBuyer,
		setBudgetAmount,
		saveBudget,
		askClose,
		cancelClose,
		close,
	};
}

/** What the Christmas page is wired to. */
export type ChristmasController = ReturnType<typeof createChristmasController>;
