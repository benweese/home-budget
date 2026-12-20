/**
 * Everything the Debts page does, as signals: loading the debts, the extra money a month the plan runs on, the add and change form,
 * saving, and marking a debt paid off after a confirm step. It reads and writes only through a {@link DataSource} (`debts`,
 * `addDebt`, `editDebt`, `markDebtPaidOff`, and `recurringSnapshot` for the payments a debt may link) and hands every rule to
 * `@home-budget/core`: `debtsPage` words the page (and runs again on the snapshot when the extra money changes, so the plan moves
 * as it is typed), `debtCheck` reads the form. Nothing here adds up money. The components only show these signals, so this is also
 * what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	centsInputText,
	debtsPage,
	parseAmountText,
	type Debt,
	type DebtKind,
	type DebtsPage,
} from "@home-budget/core";
import {
	DEBTS_EXTRA_MAX_CENTS,
	type DebtsResponse,
	type DebtWriteField,
	type DebtWriteResult,
} from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import {
	blankDebtForm,
	debtFormOf,
	debtFormRead,
	DEBT_FORM_FIELDS,
	type DebtFormInput,
} from "./debts-form.ts";
import { DEBTS_WORDS as W } from "./debts-words.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly response: DebtsResponse };

export type FormErrors = Readonly<Partial<Record<DebtWriteField, string>>>;

/** The form open for a new debt, or for the debt `id`, with what was typed. */
export interface DebtForm {
	readonly mode: { readonly kind: "new" } | { readonly kind: "edit"; readonly id: string };
	readonly input: DebtFormInput;
	readonly errors: FormErrors;
}

/** A payment the form's select offers. */
export interface LinkOption {
	readonly id: string;
	readonly name: string;
}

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

const FORM_FIELDS: ReadonlySet<DebtWriteField> = new Set([
	"name",
	"kind",
	"balance",
	"apr",
	"minimum",
	"endDate",
	"promoDeadline",
	"deferredInterest",
	"familyLoan",
	"recurring",
]);

const KEY_OF = {
	name: "name",
	kind: "kind",
	balanceText: "balance",
	aprText: "apr",
	minimumText: "minimum",
	endDate: "endDate",
	promoDeadline: "promoDeadline",
	deferredText: "deferredInterest",
	recurringId: "recurring",
	tracksFamilyLoan: "familyLoan",
} as const satisfies Record<keyof DebtFormInput, DebtWriteField>;

/** Whether the form has a control for `field` with this kind (and this list of payments), so focus can land on it. */
function isShown(
	field: DebtWriteField,
	kind: DebtKind,
	links: readonly LinkOption[] | "unread" | undefined,
): boolean {
	const shows = DEBT_FORM_FIELDS[kind];
	switch (field) {
		case "apr":
			return shows.apr !== "none";
		case "endDate":
			return shows.endDate !== "none";
		case "promoDeadline":
			return shows.promoDeadline;
		case "deferredInterest":
			return shows.deferred;
		case "familyLoan":
			return shows.familyLoan;
		case "recurring":
			return Array.isArray(links);
		default:
			return true;
	}
}

export function createDebtsController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const form = signal<DebtForm | undefined>(undefined);
	const saving = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	const confirmingPaidOff = signal<string | undefined>(undefined);
	const changing = signal<string | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	const staleList = signal(false);
	/** The extra money as typed, the cents the plan last ran on, and why the typed text isn't one. */
	const extraText = signal("");
	const extraCents = signal(0);
	const extraProblem = signal<string | undefined>(undefined);
	/** The payments the form may link: undefined until asked, `"unread"` when the Recurring items list couldn't be read. */
	const linkOptions = signal<readonly LinkOption[] | "unread" | undefined>(undefined);
	/** What the screen reader was last told about the plan (said when the extra money is left, not at every key). */
	const announced = signal("");
	let formRequest: string | undefined;
	/** Only the admin changes anything: a member (or an unread page) can't open, save or confirm, whatever calls these. */
	const mayEdit = (): boolean => page()?.canEdit === true;

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const responseOf = (): DebtsResponse | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.response : undefined;
	};

	let pageMemo:
		{ readonly response: DebtsResponse; readonly extra: number; readonly page: DebtsPage } | undefined;
	/** Core's page for the snapshot read, with the extra money as typed (the plan moves without asking the server again). */
	const page = (): DebtsPage | undefined => {
		const response = responseOf();
		if (response === undefined) return undefined;
		const extra = extraCents.value;
		if (pageMemo?.response === response && pageMemo.extra === extra) return pageMemo.page;
		const built = debtsPage(
			{ ...response.snapshot, extraCents: extra },
			response.page.canEdit ? "admin" : "member",
		);
		pageMemo = { response, extra, page: built };
		return built;
	};

	const debtOf = (id: string): Debt | undefined => responseOf()?.snapshot.debts.find((d) => d.id === id);

	const read = (): Promise<DebtsResponse> => source.debts(extraCents.value);

	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const response = await read();
			batch(() => {
				load.value = { kind: "ready", response };
				extraText.value = centsInputText(response.snapshot.extraCents);
				extraCents.value = response.snapshot.extraCents;
				extraProblem.value = undefined;
				staleList.value = false;
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so. */
	const refresh = async (): Promise<boolean> => {
		try {
			const response = await read();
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

	/** The extra money as typed: a good amount moves the plan at once, a bad one is said and the plan keeps the last good amount. */
	const setExtra = (text: string): void => {
		const parsed = text.trim() === "" ? { cents: 0 } : parseAmountText(text);
		batch(() => {
			extraText.value = text;
			if ("problem" in parsed) extraProblem.value = parsed.problem;
			else if (parsed.cents > DEBTS_EXTRA_MAX_CENTS) extraProblem.value = "That amount is too big.";
			else {
				extraProblem.value = undefined;
				extraCents.value = parsed.cents;
			}
		});
	};

	/** The payments a debt may link: bills (not paychecks), and not the ones another debt already uses. Admin only. */
	const readLinks = async (exceptDebtId: string | undefined): Promise<void> => {
		const response = responseOf();
		try {
			const recurring = await source.recurringSnapshot();
			const taken = new Set(
				Object.entries(response?.meta ?? {})
					.filter(([id, meta]) => id !== exceptDebtId && meta.recurringId !== null)
					.map(([, meta]) => meta.recurringId),
			);
			linkOptions.value = recurring.items
				.filter((item) => item.kind !== "income" && item.paycheck === undefined && !taken.has(item.id))
				.map((item) => ({ id: item.id, name: item.name }));
		} catch {
			linkOptions.value = "unread";
		}
	};

	const closeForm = (): void => {
		formRequest = undefined;
		form.value = undefined;
	};

	const openAdd = (): void => {
		if (!mayEdit()) return;
		batch(() => {
			notice.value = undefined;
			confirmingPaidOff.value = undefined;
			linkOptions.value = undefined;
			form.value = { mode: { kind: "new" }, input: blankDebtForm(), errors: {} };
		});
		formRequest = undefined;
		moveFocus("form-heading");
		void readLinks(undefined);
	};

	const openEdit = (id: string): void => {
		if (!mayEdit()) return;
		const debt = debtOf(id);
		if (debt === undefined || debt.status === "paid_off") return;
		const meta = responseOf()?.meta[id];
		batch(() => {
			notice.value = undefined;
			confirmingPaidOff.value = undefined;
			linkOptions.value = undefined;
			form.value = {
				mode: { kind: "edit", id },
				input: debtFormOf(debt, meta?.recurringId ?? null),
				errors: {},
			};
		});
		formRequest = undefined;
		moveFocus("form-heading");
		void readLinks(id);
	};

	const cancel = (): void => {
		const was = form.value?.mode;
		closeForm();
		moveFocus(was?.kind === "edit" ? `edit:${was.id}` : "add");
	};

	/** One field changed: its own mistake goes. A new kind clears the fields it doesn't show. */
	const setField = <K extends keyof DebtFormInput>(field: K, value: DebtFormInput[K]): void => {
		const current = form.value;
		if (current === undefined) return;
		// Any edit is a new write: the next Save is not a retry of an earlier one.
		formRequest = undefined;
		let input: DebtFormInput = { ...current.input, [field]: value };
		if (field === "kind") {
			const shows = DEBT_FORM_FIELDS[input.kind];
			input = {
				...input,
				aprText: shows.apr === "none" ? "" : input.aprText,
				endDate: shows.endDate === "none" ? "" : input.endDate,
				promoDeadline: shows.promoDeadline ? input.promoDeadline : "",
				deferredText: shows.deferred ? input.deferredText : "",
				tracksFamilyLoan: shows.familyLoan && input.tracksFamilyLoan,
			};
		}
		const key = KEY_OF[field];
		const errors = Object.fromEntries(
			Object.entries(current.errors).filter(
				([name]) => name !== key && !(field === "kind" && name !== "name"),
			),
		);
		form.value = { ...current, input, errors };
	};

	const noticeFrom = (result: Exclude<DebtWriteResult, { readonly result: "saved" }>): Notice => ({
		kind: result.result,
		title: result.message,
		lines: [],
	});

	const save = async (): Promise<void> => {
		const current = form.value;
		if (current === undefined || saving.value || !mayEdit()) return;
		const read = debtFormRead(current.input);
		if (!read.ok) {
			form.value = { ...current, errors: read.errors };
			moveFocus(`field:${read.first}`);
			return;
		}
		const basis = current.mode.kind === "edit" ? responseOf()?.meta[current.mode.id]?.basis : "";
		if (basis === undefined) {
			// Nothing to say the edit is based on: never post an empty basis, read the list again instead.
			formRequest = undefined;
			batch(() => {
				closeForm();
				notice.value = { kind: "stale", title: W.basisMissing, lines: [] };
			});
			await refresh();
			moveFocus("status");
			return;
		}
		const links = linkOptions.value;
		const recurringId = current.input.recurringId === "" ? null : current.input.recurringId;
		formRequest ??= makeRequestId();
		saving.value = true;
		notice.value = { kind: "working", title: W.saving, lines: [] };
		try {
			const result =
				current.mode.kind === "edit"
					? await source.editDebt(current.mode.id, {
							requestId: formRequest,
							basis,
							debt: read.input,
							// A list of payments that couldn't be read can't show the link, so it is left as it is.
							...(links === undefined || links === "unread" ? {} : { recurringId }),
						})
					: await source.addDebt({ requestId: formRequest, debt: read.input, recurringId });
			if (result.result === "saved") {
				formRequest = undefined;
				batch(() => {
					closeForm();
					notice.value = { kind: "saved", title: result.message, lines: [] };
				});
				await refresh();
				moveFocus("status");
			} else if (result.result === "refused") {
				formRequest = undefined;
				const first = result.first;
				const named = first !== null && FORM_FIELDS.has(first) ? first : undefined;
				const shown = named !== undefined && isShown(named, current.input.kind, linkOptions.value);
				batch(() => {
					form.value = { ...current, errors: result.errors };
					notice.value = named === undefined ? noticeFrom(result) : undefined;
				});
				// A field the kind doesn't show has no place to land: the error summary (or the form's heading) takes focus.
				moveFocus(
					named === undefined
						? "status"
						: shown
							? `field:${named}`
							: Object.keys(result.errors).length > 0
								? "summary"
								: "form-heading",
				);
			} else {
				formRequest = undefined;
				batch(() => {
					closeForm();
					notice.value = noticeFrom(result);
				});
				await refresh();
				moveFocus("status");
			}
		} catch (error) {
			notice.value = {
				kind: "problem",
				title: messageOf(error, "Couldn't save the debt."),
				lines: ["Press Save again to retry."],
			};
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	/** A request id per debt press, kept until the server answers so a retry writes once. */
	const paidOffRequests = new Map<string, string>();

	const markPaidOff = async (id: string): Promise<void> => {
		if (changing.value !== undefined) return;
		if (!mayEdit()) return;
		const basis = responseOf()?.meta[id]?.basis;
		if (basis === undefined) {
			batch(() => {
				confirmingPaidOff.value = undefined;
				notice.value = { kind: "stale", title: W.basisMissing, lines: [] };
			});
			await refresh();
			moveFocus("status");
			return;
		}
		changing.value = id;
		notice.value = { kind: "working", title: W.working, lines: [] };
		const requestId = paidOffRequests.get(id) ?? makeRequestId();
		paidOffRequests.set(id, requestId);
		try {
			const result = await source.markDebtPaidOff(id, { requestId, basis });
			paidOffRequests.delete(id);
			batch(() => {
				confirmingPaidOff.value = undefined;
				notice.value =
					result.result === "saved"
						? {
								kind: "saved",
								title:
									result.recurringEnded === true
										? "Marked paid off. Its payment ended today."
										: "Marked paid off.",
								lines: [],
							}
						: noticeFrom(result);
			});
			await refresh();
			moveFocus("status");
		} catch (error) {
			notice.value = {
				kind: "problem",
				title: messageOf(error, "Couldn't save that."),
				lines: ["Press it again to retry."],
			};
			moveFocus("status");
		} finally {
			changing.value = undefined;
		}
	};

	return {
		load,
		form,
		saving,
		notice,
		confirmingPaidOff,
		changing,
		focusTarget,
		staleList,
		extraText,
		extraProblem,
		linkOptions,
		page,
		debtOf,
		start,
		refresh,
		setExtra,
		openAdd,
		openEdit,
		cancel,
		setField,
		save,
		markPaidOff,
		goToField: (field: string): void => {
			moveFocus(`field:${field}`);
		},
		/** Says the plan's headline to a screen reader (called when the extra money is left, not on each key). */
		announce: (): void => {
			announced.value = page()?.payoff?.headline ?? "";
		},
		announced,
		askPaidOff: (id: string): void => {
			if (!mayEdit()) return;
			batch(() => {
				confirmingPaidOff.value = id;
				notice.value = undefined;
			});
			moveFocus(`keep:${id}`);
		},
		cancelPaidOff: (id: string): void => {
			confirmingPaidOff.value = undefined;
			moveFocus(`paid:${id}`);
		},
	};
}

export type DebtsController = ReturnType<typeof createDebtsController>;
