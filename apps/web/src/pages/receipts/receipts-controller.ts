/**
 * Everything the Receipts page does, as signals: loading the list, adding a photo or PDF, having it read, the check form, saving, and the
 * two-step remove. It reads and writes only through a {@link DataSource} and hands every rule to `@home-budget/core` (MR-502 to MR-506):
 * `receiptsPage` words and orders the list, `receiptFormCheck` reads the form. What the model reads is only a draft until a person saves it.
 * The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
import {
	RECEIPT_MAX_LINES,
	RECEIPT_WORDS,
	receiptFormCheck,
	receiptFormFor,
	receiptsPage,
	type ReceiptErrors,
	type ReceiptFileType,
	type ReceiptFormInput,
	type ReceiptRowView,
	type ReceiptsPage,
	type ReceiptStatus,
} from "@home-budget/core";
import type { ReceiptsData } from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { prepareReceiptFile, type Prepared } from "./prepare-file.ts";
import { createReceiptGiftsController, type GiftsNotice } from "./receipt-gifts-controller.ts";
import { RECEIPTS_WORDS as W } from "./receipts-words.ts";

/** Where reading the receipts stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly data: ReceiptsData };

/** The kept photo or PDF of the receipt in the form. */
export type Picture =
	| { readonly kind: "none" }
	| { readonly kind: "loading" }
	| { readonly kind: "failed" }
	| { readonly kind: "ready"; readonly type: ReceiptFileType; readonly url: string };

/** The form open for a receipt (`input.id`), or for one typed in by hand. */
export interface ReceiptForm {
	readonly input: ReceiptFormInput;
	readonly errors: ReceiptErrors;
	/** Undefined for one typed in by hand. */
	readonly status: ReceiptStatus | undefined;
	readonly picture: Picture;
}

/** What the last press told the person, in words (announced as a status). */
export type Notice = GiftsNotice;

/** Where focus goes next; `seq` counts up so the page moves focus again to the same place. */
export interface FocusTarget {
	readonly id: string;
	readonly seq: number;
}

/** Which box of a receipt item line is meant. */
export type LinePart = "description" | "amount";

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

const BLANK_LINE = { description: "", amount: "" } as const;

/** The mistakes left after `keys` (and every line's, when `lines` is true) are cleared by new typing. */
function without(errors: ReceiptErrors, keys: readonly string[], lines = false): ReceiptErrors {
	return Object.fromEntries(
		Object.entries(errors).filter(([name]) => !keys.includes(name) && !(lines && name.startsWith("line-"))),
	);
}

/** The mistakes a changed field takes with it (a changed number also takes "it doesn't add up"). */
const CLEARS: Readonly<Partial<Record<keyof ReceiptFormInput, readonly string[]>>> = {
	store: ["store"],
	number: ["number"],
	date: ["date"],
	total: ["total", "gap"],
	tax: ["tax", "gap"],
	entryId: ["entry"],
	acceptGap: ["gap"],
};

/** The state and actions behind the Receipts page. */
export function createReceiptsController(
	source: DataSource,
	makeRequestId: () => string = newRequestId,
	prepare: (file: File) => Promise<Prepared> = prepareReceiptFile,
) {
	const load = signal<LoadState>({ kind: "loading" });
	const form = signal<ReceiptForm | undefined>(undefined);
	/** A file is being added or read; nothing else starts meanwhile. */
	const adding = signal(false);
	const saving = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	const confirmingRemove = signal<string | undefined>(undefined);
	const busyId = signal<string | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	/** After a write whose list couldn't be read again: what shows may be out of date. */
	const staleList = signal(false);
	/** The request id of a press until it is answered: a retry of the very same press reuses it, so it writes once. */
	let formRequest: string | undefined;
	/** The same for an add, a read or a remove, each by what was asked. */
	const unanswered = new Map<string, string>();

	const requestFor = (key: string): string => {
		const requestId = unanswered.get(key) ?? makeRequestId();
		unanswered.set(key, requestId);
		return requestId;
	};

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const dataOf = (): ReceiptsData | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.data : undefined;
	};

	let pageMemo: { readonly data: ReceiptsData; readonly page: ReceiptsPage } | undefined;
	const page = (): ReceiptsPage | undefined => {
		const data = dataOf();
		if (data === undefined) return undefined;
		if (pageMemo?.data === data) return pageMemo.page;
		const built = receiptsPage(data.receipts, data.charges);
		pageMemo = { data, page: built };
		return built;
	};

	const rowOf = (id: string): ReceiptRowView | undefined => {
		const view = page();
		return view === undefined ? undefined : [...view.toCheck, ...view.saved].find((r) => r.id === id);
	};

	const apply = (data: ReceiptsData): void => {
		batch(() => {
			load.value = { kind: "ready", data };
			staleList.value = false;
		});
	};

	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			apply(await source.receipts());
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so. */
	const refresh = async (): Promise<void> => {
		try {
			apply(await source.receipts());
		} catch {
			staleList.value = true;
		}
	};

	/** Fetches the kept file for the open form; a form that has since changed or closed is left alone. */
	const showPicture = async (id: string): Promise<void> => {
		let picture: Picture;
		try {
			const file = await source.receiptFile(id);
			picture = { kind: "ready", type: file.type, url: `data:${file.type};base64,${file.data}` };
		} catch {
			picture = { kind: "failed" };
		}
		const current = form.value;
		if (current?.input.id === id) form.value = { ...current, picture };
	};

	const open = (next: ReceiptForm): void => {
		formRequest = undefined;
		batch(() => {
			confirmingRemove.value = undefined;
			form.value = next;
		});
		moveFocus("form-heading");
	};

	const gifts = createReceiptGiftsController({
		source,
		requestFor,
		answered: (key) => {
			unanswered.delete(key);
		},
		say: (next) => {
			notice.value = next;
		},
		moveFocus,
		refresh: () => refresh(),
	});

	/** Gifts from a saved receipt: not while a form is open or a file is on its way. */
	const openGifts = async (id: string): Promise<void> => {
		if (rowOf(id) === undefined || adding.value || form.value !== undefined) return;
		confirmingRemove.value = undefined;
		await gifts.open(id);
	};

	const openCheck = (id: string): void => {
		const row = rowOf(id);
		if (row === undefined || adding.value) return;
		notice.value = undefined;
		openRow(row);
	};

	const openRow = (row: ReceiptRowView): void => {
		const input = receiptFormFor(row.receipt);
		open({
			input:
				input.lines.length === 0 && row.receipt.status === "review"
					? { ...input, lines: [BLANK_LINE] }
					: input,
			errors: {},
			status: row.receipt.status,
			picture: row.file === null ? { kind: "none" } : { kind: "loading" },
		});
		if (row.file !== null) void showPicture(row.id);
	};

	const openTyped = (): void => {
		if (dataOf() === undefined || adding.value) return;
		notice.value = undefined;
		open({
			input: { ...receiptFormFor(undefined), lines: [BLANK_LINE] },
			errors: {},
			status: undefined,
			picture: { kind: "none" },
		});
	};

	/** Not while a save is on its way: its answer belongs to this form. */
	const cancel = (): void => {
		if (saving.value) return;
		const id = form.value?.input.id;
		formRequest = undefined;
		form.value = undefined;
		moveFocus(id === undefined ? "type" : `check:${id}`);
	};

	/** Has the model draft receipt `id`, reads the list again, then opens it to be checked. The caller holds `adding`. */
	const readAndOpen = async (id: string): Promise<void> => {
		notice.value = { kind: "working", title: W.reading };
		let told: Notice;
		try {
			const result = await source.readReceipt(id, { requestId: requestFor(`read:${id}`) });
			unanswered.delete(`read:${id}`);
			told =
				result.kind === "read"
					? { kind: "saved", title: W.read }
					: { kind: "refused", title: result.message };
		} catch (error) {
			told = { kind: "problem", title: messageOf(error, W.readFailed) };
		}
		await refresh();
		notice.value = told;
		const row = rowOf(id);
		if (row === undefined) moveFocus("status");
		else openRow(row);
	};

	/** A picked file: made ready, sent, read, and opened to be checked. */
	const addFile = async (file: File): Promise<void> => {
		if (dataOf() === undefined || adding.value || form.value !== undefined) return;
		adding.value = true;
		confirmingRemove.value = undefined;
		notice.value = { kind: "working", title: W.preparing };
		try {
			const prepared = await prepare(file);
			if (!prepared.ok) {
				notice.value = { kind: "refused", title: prepared.message };
				moveFocus("status");
				return;
			}
			notice.value = { kind: "working", title: W.adding };
			const { type, data } = prepared;
			const key = `add:${type}:${data}`;
			const result = await source.uploadReceipt({
				requestId: requestFor(key),
				type,
				data,
			});
			unanswered.delete(key);
			if (result.kind === "refused") {
				notice.value = { kind: "refused", title: result.message };
				moveFocus("status");
				return;
			}
			await readAndOpen(result.id);
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, W.problemAdd) };
			moveFocus("status");
		} finally {
			adding.value = false;
		}
	};

	/** For one still waiting that nobody has read (the model was resting, or couldn't be reached). */
	const readAgain = async (id: string): Promise<void> => {
		if (rowOf(id) === undefined || adding.value) return;
		adding.value = true;
		confirmingRemove.value = undefined;
		try {
			await readAndOpen(id);
		} finally {
			adding.value = false;
		}
	};

	const edit = (input: ReceiptFormInput, errors: ReceiptErrors): void => {
		const current = form.value;
		if (current === undefined) return;
		formRequest = undefined;
		form.value = { ...current, input, errors };
	};

	const setField = <K extends keyof ReceiptFormInput>(field: K, value: ReceiptFormInput[K]): void => {
		const current = form.value;
		if (current === undefined) return;
		const amounts = field === "total" || field === "tax";
		edit(
			{ ...current.input, [field]: value, ...(amounts ? { acceptGap: false } : {}) },
			without(current.errors, CLEARS[field] ?? []),
		);
	};

	const setLine = (index: number, part: LinePart, value: string): void => {
		const current = form.value;
		if (current === undefined) return;
		const lines = current.input.lines.map((line, i) => (i === index ? { ...line, [part]: value } : line));
		// A changed price is a new total to agree to.
		const acceptGap = part === "amount" ? false : current.input.acceptGap;
		edit(
			{ ...current.input, lines, acceptGap },
			without(current.errors, [`line-${String(index)}-${part}`, "gap"]),
		);
	};

	const addLine = (): void => {
		const current = form.value;
		if (current === undefined) return;
		const at = current.input.lines.length;
		if (at >= RECEIPT_MAX_LINES) {
			form.value = { ...current, errors: { ...current.errors, lines: RECEIPT_WORDS.lines } };
			return;
		}
		edit({ ...current.input, lines: [...current.input.lines, BLANK_LINE] }, current.errors);
		moveFocus(`field:line-${String(at)}-description`);
	};

	/** The lines after it move up, so every line's mistake is dropped rather than shown against the wrong one. */
	const removeLine = (index: number): void => {
		const current = form.value;
		if (current === undefined) return;
		const lines = current.input.lines.filter((_, i) => i !== index);
		edit({ ...current.input, lines, acceptGap: false }, without(current.errors, ["lines", "gap"], true));
		moveFocus("add-line");
	};

	const goToField = (field: string): void => {
		moveFocus(`field:${field}`);
	};

	/** Focus goes to the summary when there are two mistakes or more, and to the field when there is one. */
	const focusMistake = (errors: ReceiptErrors, first: string): void => {
		moveFocus(Object.keys(errors).length >= ERROR_SUMMARY_FROM ? "summary" : `field:${first}`);
	};

	const save = async (): Promise<void> => {
		const current = form.value;
		if (current === undefined || saving.value) return;
		const read = receiptFormCheck(current.input);
		if (!read.ok) {
			form.value = { ...current, errors: read.errors };
			focusMistake(read.errors, read.first);
			return;
		}
		formRequest ??= makeRequestId();
		saving.value = true;
		notice.value = { kind: "working", title: W.saving };
		try {
			const result = await source.saveReceipt({
				...read.request,
				lines: [...read.request.lines],
				requestId: formRequest,
			});
			formRequest = undefined;
			if (result.kind === "refused") {
				batch(() => {
					form.value = { ...current, errors: result.errors };
					notice.value = undefined;
				});
				// A charge that went away is gone from the choices too.
				if (result.first === "entry") await refresh();
				focusMistake(result.errors, result.first);
			} else {
				batch(() => {
					form.value = undefined;
					notice.value =
						result.kind === "saved"
							? { kind: "saved", title: W.savedNotice }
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
		if (rowOf(id) === undefined || busyId.value !== undefined) return;
		busyId.value = id;
		notice.value = { kind: "working", title: W.removing };
		try {
			const result = await source.removeReceipt(id, { requestId: requestFor(`remove:${id}`) });
			unanswered.delete(`remove:${id}`);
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
		gifts,
		openGifts,
		load,
		form,
		adding,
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
		openCheck,
		openTyped,
		cancel,
		addFile,
		readAgain,
		setField,
		setLine,
		addLine,
		removeLine,
		goToField,
		save,
		askRemove,
		cancelRemove,
		remove,
	};
}

/** What the Receipts page is wired to. */
export type ReceiptsController = ReturnType<typeof createReceiptsController>;
