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
	debtPlanCheck,
	debtsPage,
	isPlanKind,
	parseAmountText,
	PLAN_ROLLOVER_ORDERS,
	scheduleWords,
	type Debt,
	type DebtsPage,
	type NewPlanPull,
	type PlanRolloverOrder,
	type RecurringRecord,
} from "@home-budget/core";
import {
	DEBTS_EXTRA_MAX_CENTS,
	type DebtPlanWriteField,
	type DebtPlanWriteResult,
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
	type DebtFormField,
	type DebtFormInput,
} from "./debts-form.ts";
import { DEBTS_WORDS as W } from "./debts-words.ts";
import { planPullsRead, pullOf, type PullForm, type PullSent } from "./plan-form.ts";

/** Where reading the debts stands. */
export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly response: DebtsResponse };

/** The message under each field of the debt form that has a mistake. */
export type FormErrors = Readonly<Partial<Record<DebtWriteField | DebtFormField, string>>>;

/** The form open for a new debt, or for the debt `id`, with what was typed. */
export interface DebtForm {
	readonly mode: { readonly kind: "new" } | { readonly kind: "edit"; readonly id: string };
	readonly input: DebtFormInput;
	readonly errors: FormErrors;
	/** The managed box was ticked with no plan yet: the form asks for the plan's name and Save sets it up first. */
	readonly namingPlan?: boolean;
}

/** The form open to set up the debt management plan, or to change it, with what was typed. */
export interface PlanForm {
	readonly mode: "new" | "edit";
	readonly name: string;
	/** The two pulls from checking (MR-508): none, an existing bill, or one to add. */
	readonly pulls: readonly [PullForm, PullForm];
	/** Who gets the money a debt in the plan frees (MR-488). */
	readonly rolloverOrder: PlanRolloverOrder;
	readonly errors: Readonly<Partial<Record<DebtPlanWriteField, string>>>;
}

/** A payment the form's select offers. */
export interface LinkOption {
	readonly id: string;
	readonly name: string;
	/** What it takes and when (the plan form shows them beside a linked bill). */
	readonly amountCents: number;
	readonly when: string;
}

/** The plan form's boxes. */
export type PlanFieldName =
	"name" | "rolloverOrder" | "pull1" | "amount1" | "day1" | "pull2" | "amount2" | "day2";

const PLAN_ERROR_OF = {
	name: "name",
	rolloverOrder: "recurring",
	pull1: "recurring",
	amount1: "pullAmount1",
	day1: "pullDay1",
	pull2: "recurring2",
	amount2: "pullAmount2",
	day2: "pullDay2",
} as const satisfies Record<PlanFieldName, DebtPlanWriteField>;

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
	"tag",
	"familyLoan",
	"plan",
	"last4",
	"agencyDay",
	"agencyPayoffDate",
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
	inPlan: "plan",
	tag: "tag",
	last4: "last4",
	planName: "planName",
	agencyDayText: "agencyDay",
	agencyPayoffDate: "agencyPayoffDate",
} as const satisfies Record<keyof DebtFormInput, DebtWriteField | DebtFormField>;

/** Whether the form has a control for `field` with this kind (and this list of payments), so focus can land on it. */
function isShown(
	field: DebtWriteField,
	input: DebtFormInput,
	links: readonly LinkOption[] | "unread" | undefined,
	hasPlan: boolean,
): boolean {
	const shows = DEBT_FORM_FIELDS[input.kind];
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
		case "plan":
			return hasPlan || input.inPlan || isPlanKind(input.kind);
		case "last4":
			return shows.bank;
		case "agencyDay":
		case "agencyPayoffDate":
			return input.inPlan;
		case "recurring":
			return Array.isArray(links) && !input.inPlan;
		default:
			return true;
	}
}

/** The state and actions behind the Debts page. */
export function createDebtsController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const form = signal<DebtForm | undefined>(undefined);
	const saving = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	const confirmingPaidOff = signal<string | undefined>(undefined);
	const changing = signal<string | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	const staleList = signal(false);
	/** The debt management plan's form (set up or change), the end-the-plan question, and the press in flight (MR-483). */
	const planForm = signal<PlanForm | undefined>(undefined);
	const confirmingEndPlan = signal(false);
	const planChanging = signal(false);
	const planSaving = signal(false);
	/** The extra money as typed, the cents the plan last ran on, and why the typed text isn't one. */
	const extraText = signal("");
	const extraCents = signal(0);
	const extraProblem = signal<string | undefined>(undefined);
	/** The payments the form may link: undefined until asked, `"unread"` when the Recurring items list couldn't be read. */
	const linkOptions = signal<readonly LinkOption[] | "unread" | undefined>(undefined);
	/** What the screen reader was last told about the plan (said when the extra money is left, not at every key). */
	const announced = signal("");
	let formRequest: string | undefined;
	/** The request id of the plan a debt form sets up with its debt, kept so a retry makes one plan. */
	let newPlanRequest: string | undefined;
	let planRequest: string | undefined;
	let endPlanRequest: string | undefined;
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

	/** The active plan's id (the page's view of it), or undefined when there is none. */
	const activePlanId = (): string | undefined => responseOf()?.snapshot.plan?.id;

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
			const taken = new Set([
				...Object.entries(response?.meta ?? {})
					.filter(([id, meta]) => id !== exceptDebtId && meta.recurringId !== null)
					.map(([, meta]) => meta.recurringId),
				// The plan's bills are the plan's (a debt can't hold one too).
				response?.planMeta?.recurringId ?? null,
				response?.planMeta?.secondRecurringId ?? null,
			]);
			linkOptions.value = billOptions(recurring.items, taken);
		} catch {
			linkOptions.value = "unread";
		}
	};

	/** The select's choices: bills (not paychecks) nobody else holds. */
	const billOptions = (items: readonly RecurringRecord[], taken: ReadonlySet<string | null>): LinkOption[] =>
		items
			.filter((item) => item.kind !== "income" && item.paycheck === undefined && !taken.has(item.id))
			.map((item) => ({
				id: item.id,
				name: item.name,
				amountCents: item.amountCents,
				when: scheduleWords(item.schedule),
			}));

	/** The bills the plan may use: bills (not paychecks) no debt holds and no other plan holds; the plan's own stays on the list. */
	const readPlanLinks = async (): Promise<void> => {
		const response = responseOf();
		try {
			const recurring = await source.recurringSnapshot();
			const taken = new Set(
				Object.values(response?.meta ?? {})
					.map((meta) => meta.recurringId)
					.filter((id) => id !== null),
			);
			linkOptions.value = billOptions(recurring.items, taken);
		} catch {
			linkOptions.value = "unread";
		}
	};

	const closeForm = (): void => {
		newPlanRequest = undefined;
		formRequest = undefined;
		form.value = undefined;
	};

	const openAdd = (): void => {
		if (!mayEdit()) return;
		batch(() => {
			notice.value = undefined;
			confirmingPaidOff.value = undefined;
			confirmingEndPlan.value = false;
			planForm.value = undefined;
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
			confirmingEndPlan.value = false;
			planForm.value = undefined;
			linkOptions.value = undefined;
			form.value = {
				mode: { kind: "edit", id },
				input: debtFormOf(debt, meta?.recurringId ?? null, meta?.last4 ?? ""),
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
		if (field === "inPlan" && input.inPlan) {
			// In the plan: only a card or a loan, and the plan's bill pays it, so it has no payment link of its own.
			input = { ...input, kind: isPlanKind(input.kind) ? input.kind : "revolving", recurringId: "" };
		}
		if (input.kind !== current.input.kind) {
			const shows = DEBT_FORM_FIELDS[input.kind];
			input = {
				...input,
				aprText: shows.apr === "none" ? "" : input.aprText,
				endDate: shows.endDate === "none" ? "" : input.endDate,
				promoDeadline: shows.promoDeadline ? input.promoDeadline : "",
				deferredText: shows.deferred ? input.deferredText : "",
				tracksFamilyLoan: shows.familyLoan && input.tracksFamilyLoan,
				last4: shows.bank ? input.last4 : "",
			};
		}
		const namingPlan = field === "inPlan" ? input.inPlan && activePlanId() === undefined : current.namingPlan;
		if (field === "planName") newPlanRequest = undefined;
		const key = KEY_OF[field];
		const errors = Object.fromEntries(
			Object.entries(current.errors).filter(
				([name]) =>
					name !== key &&
					!(field === "kind" && name !== "name") &&
					!(field === "inPlan" && name === "recurring"),
			),
		);
		form.value = { ...current, input, errors, ...(namingPlan === undefined ? {} : { namingPlan }) };
	};

	const noticeFrom = (result: Exclude<DebtWriteResult, { readonly result: "saved" }>): Notice => ({
		kind: result.result,
		title: result.message,
		lines: [],
	});

	const save = async (): Promise<void> => {
		const current = form.value;
		if (current === undefined || saving.value || !mayEdit()) return;
		const namingPlan = current.namingPlan === true && activePlanId() === undefined;
		const read = debtFormRead(current.input, namingPlan);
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
		if (read.inPlan && activePlanId() === undefined && !namingPlan) {
			// The box was ticked, but no plan is active now (it ended, or the list was read again without it). Saving would put the debt outside the plan
			// without a word: refuse, say so and read the list again.
			formRequest = undefined;
			batch(() => {
				closeForm();
				notice.value = { kind: "stale", title: W.planGone, lines: [] };
			});
			await refresh();
			moveFocus("status");
			return;
		}
		const links = linkOptions.value;
		// A debt in the plan has no bill of its own: enrolling it unlinks any it had, whether or not the list of bills could be read.
		const recurringId = read.inPlan || current.input.recurringId === "" ? null : current.input.recurringId;
		saving.value = true;
		notice.value = { kind: "working", title: W.saving, lines: [] };
		try {
			let planId = read.inPlan ? (activePlanId() ?? null) : null;
			if (read.inPlan && namingPlan) {
				newPlanRequest ??= makeRequestId();
				const made = await source.addDebtPlan({ requestId: newPlanRequest, name: current.input.planName });
				if (made.result !== "saved") {
					newPlanRequest = undefined;
					const name = made.result === "refused" ? made.errors.name : undefined;
					batch(() => {
						form.value = { ...current, errors: name === undefined ? {} : { planName: name } };
						notice.value = name === undefined ? planNoticeFrom(made) : undefined;
					});
					// Someone else may have set one up meanwhile: read it, so the box names it.
					if (name === undefined) await refresh();
					moveFocus(name === undefined ? "status" : "field:planName");
					return;
				}
				planId = made.planId;
			}
			formRequest ??= makeRequestId();
			const result =
				current.mode.kind === "edit"
					? await source.editDebt(current.mode.id, {
							requestId: formRequest,
							basis,
							debt: read.input,
							// A list of payments that couldn't be read can't show the link, so it is left as it is.
							...((links === undefined || links === "unread") && !read.inPlan ? {} : { recurringId }),
							planId,
						})
					: await source.addDebt({ requestId: formRequest, debt: read.input, recurringId, planId });
			if (result.result !== "saved" && namingPlan) {
				// The plan is set up even though the debt wasn't saved: read it, so the form shows it.
				await refresh();
			}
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
				const shown =
					named !== undefined &&
					isShown(named, current.input, linkOptions.value, activePlanId() !== undefined);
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

	// ---- The debt management plan (MR-480 to MR-483) ----

	const PLAN_FIELDS: ReadonlySet<DebtPlanWriteField> = new Set(Object.values(PLAN_ERROR_OF));

	/** The two slots as the request says them. A new set-up leaves out an empty slot; a change says it, so the bill is unlinked. */
	const pullBody = (
		[one, two]: readonly [PullSent, PullSent],
		mode: "new" | "edit",
	): {
		recurringId?: string | null;
		secondRecurringId?: string | null;
		newPull1?: NewPlanPull;
		newPull2?: NewPlanPull;
	} => ({
		...("add" in one ? { newPull1: one.add } : { recurringId: one.recurringId }),
		...("add" in two
			? { newPull2: two.add }
			: mode === "new" && two.recurringId === null
				? {}
				: { secondRecurringId: two.recurringId }),
	});

	const closePlanForm = (): void => {
		planRequest = undefined;
		planForm.value = undefined;
	};

	const openPlanSetUp = (): void => {
		if (!mayEdit() || activePlanId() !== undefined) return;
		batch(() => {
			notice.value = undefined;
			confirmingPaidOff.value = undefined;
			confirmingEndPlan.value = false;
			form.value = undefined;
			linkOptions.value = undefined;
			planForm.value = {
				mode: "new",
				name: "",
				pulls: [pullOf(null), pullOf(null)],
				rolloverOrder: "smallest_balance",
				errors: {},
			};
		});
		planRequest = undefined;
		moveFocus("plan-form-heading");
		void readPlanLinks();
	};

	const openPlanEdit = (): void => {
		const response = responseOf();
		const plan = response?.snapshot.plan;
		if (!mayEdit() || plan === undefined) return;
		batch(() => {
			notice.value = undefined;
			confirmingPaidOff.value = undefined;
			confirmingEndPlan.value = false;
			form.value = undefined;
			linkOptions.value = undefined;
			planForm.value = {
				mode: "edit",
				name: plan.name,
				pulls: [
					pullOf(response?.planMeta?.recurringId ?? null),
					pullOf(response?.planMeta?.secondRecurringId ?? null),
				],
				rolloverOrder: plan.rolloverOrder ?? "smallest_balance",
				errors: {},
			};
		});
		planRequest = undefined;
		moveFocus("plan-form-heading");
		void readPlanLinks();
	};

	const cancelPlanForm = (): void => {
		const was = planForm.value?.mode;
		closePlanForm();
		moveFocus(was === "edit" ? "plan-change" : "plan-set-up");
	};

	/** One of the plan form's fields changed: its own mistake goes, and the next Save is a new write. */
	const setPlanField = (field: PlanFieldName, value: string): void => {
		const current = planForm.value;
		if (current === undefined) return;
		planRequest = undefined;
		const key = PLAN_ERROR_OF[field];
		const errors = Object.fromEntries(Object.entries(current.errors).filter(([name]) => name !== key));
		const [one, two] = current.pulls;
		if (field === "name") planForm.value = { ...current, name: value, errors };
		else if (field === "rolloverOrder") {
			// The order is picked from a list of two: anything else is ignored rather than saved.
			const order = PLAN_ROLLOVER_ORDERS.find((o) => o === value);
			if (order !== undefined) planForm.value = { ...current, rolloverOrder: order, errors };
		} else {
			const part =
				field === "pull1" || field === "pull2"
					? { choice: value }
					: field === "amount1" || field === "amount2"
						? { amountText: value }
						: { dayText: value };
			const first = field === "pull1" || field === "amount1" || field === "day1";
			planForm.value = {
				...current,
				pulls: first ? [{ ...one, ...part }, two] : [one, { ...two, ...part }],
				errors,
			};
		}
	};

	const planNoticeFrom = (result: Exclude<DebtPlanWriteResult, { readonly result: "saved" }>): Notice => ({
		kind: result.result,
		title: result.message,
		lines: [],
	});

	const savePlan = async (): Promise<void> => {
		const current = planForm.value;
		if (current === undefined || planSaving.value || !mayEdit()) return;
		const checked = debtPlanCheck({ name: current.name });
		const pulls = planPullsRead(current.pulls);
		if (!checked.ok || !pulls.ok) {
			planForm.value = {
				...current,
				errors: { ...(checked.ok ? {} : { name: checked.error }), ...(pulls.ok ? {} : pulls.errors) },
			};
			moveFocus(!checked.ok ? "field:plan-name" : `field:plan-${pulls.ok ? "name" : pulls.first}`);
			return;
		}
		const response = responseOf();
		const plan = response?.snapshot.plan;
		const basis = current.mode === "edit" ? response?.planMeta?.basis : "";
		if (basis === undefined || (current.mode === "edit" && plan === undefined)) {
			planRequest = undefined;
			batch(() => {
				closePlanForm();
				notice.value = { kind: "stale", title: W.planBasisMissing, lines: [] };
			});
			await refresh();
			moveFocus("status");
			return;
		}
		const links = linkOptions.value;
		// A list of bills that couldn't be read can't show the links, so they are left as they are.
		const sent = links === undefined || links === "unread" ? {} : pullBody(pulls.pulls, current.mode);
		planRequest ??= makeRequestId();
		planSaving.value = true;
		notice.value = { kind: "working", title: W.saving, lines: [] };
		try {
			const result =
				current.mode === "edit" && plan !== undefined
					? await source.editDebtPlan(plan.id, {
							requestId: planRequest,
							basis,
							name: current.name,
							rolloverOrder: current.rolloverOrder,
							...sent,
						})
					: await source.addDebtPlan({
							requestId: planRequest,
							name: current.name,
							rolloverOrder: current.rolloverOrder,
							...sent,
						});
			if (result.result === "saved") {
				planRequest = undefined;
				batch(() => {
					closePlanForm();
					notice.value = { kind: "saved", title: result.message, lines: [] };
				});
				await refresh();
				moveFocus("status");
			} else if (result.result === "refused") {
				planRequest = undefined;
				const first = result.first;
				const named = first !== null && PLAN_FIELDS.has(first) ? first : undefined;
				batch(() => {
					planForm.value = { ...current, errors: result.errors };
					notice.value = named === undefined ? planNoticeFrom(result) : undefined;
				});
				moveFocus(
					named === undefined
						? "status"
						: Object.keys(result.errors).length > 0
							? `field:plan-${named}`
							: "plan-form-heading",
				);
			} else {
				planRequest = undefined;
				batch(() => {
					closePlanForm();
					notice.value = planNoticeFrom(result);
				});
				await refresh();
				moveFocus("status");
			}
		} catch (error) {
			notice.value = {
				kind: "problem",
				title: messageOf(error, "Couldn't save the plan."),
				lines: ["Press Save again to retry."],
			};
			moveFocus("status");
		} finally {
			planSaving.value = false;
		}
	};

	const askEndPlan = (): void => {
		if (!mayEdit() || activePlanId() === undefined) return;
		batch(() => {
			confirmingEndPlan.value = true;
			confirmingPaidOff.value = undefined;
			notice.value = undefined;
		});
		moveFocus("plan-end-keep");
	};

	const cancelEndPlan = (): void => {
		confirmingEndPlan.value = false;
		moveFocus("plan-end");
	};

	const endPlan = async (): Promise<void> => {
		if (planChanging.value || !mayEdit()) return;
		const response = responseOf();
		const plan = response?.snapshot.plan;
		const basis = response?.planMeta?.basis;
		if (plan === undefined || basis === undefined) {
			batch(() => {
				confirmingEndPlan.value = false;
				notice.value = { kind: "stale", title: W.planBasisMissing, lines: [] };
			});
			await refresh();
			moveFocus("status");
			return;
		}
		planChanging.value = true;
		notice.value = { kind: "working", title: W.working, lines: [] };
		endPlanRequest ??= makeRequestId();
		const two = response?.planMeta?.recurringId != null && response.planMeta.secondRecurringId !== null;
		try {
			const result = await source.endDebtPlan(plan.id, { requestId: endPlanRequest, basis });
			endPlanRequest = undefined;
			batch(() => {
				confirmingEndPlan.value = false;
				notice.value =
					result.result === "saved"
						? {
								kind: "saved",
								title:
									result.billEnded === true
										? `The plan has ended. ${two ? "Its bills" : "Its bill"} ended today.`
										: "The plan has ended.",
								lines: [],
							}
						: planNoticeFrom(result);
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
			planChanging.value = false;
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
		planForm,
		planSaving,
		planChanging,
		confirmingEndPlan,
		openPlanSetUp,
		openPlanEdit,
		cancelPlanForm,
		setPlanField,
		savePlan,
		askEndPlan,
		cancelEndPlan,
		endPlan,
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

/** What the Debts page is wired to. */
export type DebtsController = ReturnType<typeof createDebtsController>;
