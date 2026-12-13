/**
 * Everything the Savings plans page does, as signals: loading the plans, the "Start a plan" and "Change this plan" form, the Check
 * that shows the options, saving, closing and reopening, and recording money set aside. It reads and writes only through a
 * {@link DataSource} (`plansSnapshot`, `writePlan`) and hands every rule to `@home-budget/core`: `plansPage` words the list,
 * `planFormCheck` reads the form, `planSavings` works out the options, `planChangesOf` says what an edit changes and core's
 * `PlanProposal` is the one thing sent. Nothing here adds up money or decides who may see what. The components only show these
 * signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import {
	blankPlanForm,
	planChangesOf,
	planFormCheck,
	planFormOf,
	planSavings,
	plansPage,
	type Plan,
	type PlanChanges,
	type PlanChoices,
	type PlanField,
	type PlanFormInput,
	type PlanOption,
	type PlanOptionKey,
	type PlanProposal,
	type PlanRowView,
	type PlansPage,
	type PlansSnapshot,
	type UndoOutcome,
} from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { TOAST_WORDS } from "../../toast/toast-words.ts";
import { announceChange } from "../../toast/toasts.ts";
import { newRequestId } from "../spend/spend-controller.ts";
import { PLANS_WORDS as W } from "./plans-words.ts";

export type LoadState =
	| { readonly kind: "loading" }
	| { readonly kind: "error"; readonly message: string }
	| { readonly kind: "ready"; readonly snapshot: PlansSnapshot };

export type PlanErrors = Readonly<Partial<Record<PlanField, string>>>;

/** The form open for a new plan, or for the plan `id`, with what was typed, the options a Check found and the one picked. */
export interface PlanForm {
	readonly mode: { readonly kind: "new" } | { readonly kind: "edit"; readonly id: string };
	readonly input: PlanFormInput;
	readonly errors: PlanErrors;
	/** The options for what was last checked; cleared when a field they depend on changes. */
	readonly choices: PlanChoices | undefined;
	readonly chosen: PlanOptionKey | undefined;
}

/** What the last press told the person, in words (announced as a status). */
export interface Notice {
	readonly kind: "working" | "saved" | "refused" | "gone" | "problem";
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

/** The fields whose change makes the options out of date. */
const MONEY_FIELDS = new Set<keyof PlanFormInput>(["costText", "savedText", "date", "period", "holder"]);

/** The form's fields a refusal can be written beside; any other (the amount each time, a day) has no box on the form, so its words go in the notice. */
const FORM_FIELDS: ReadonlySet<PlanField> = new Set([
	"name",
	"cost",
	"saved",
	"date",
	"period",
	"holder",
	"private",
	"note",
]);

/** The option picked on first showing the choices: Steady when there is one, else the first. */
const recommended = (choices: PlanChoices): PlanOptionKey | undefined =>
	(choices.options.find((o) => o.key === "steady") ?? choices.options.at(0))?.key;

export function createPlansController(source: DataSource, makeRequestId: () => string = newRequestId) {
	const load = signal<LoadState>({ kind: "loading" });
	const form = signal<PlanForm | undefined>(undefined);
	const saving = signal(false);
	const notice = signal<Notice | undefined>(undefined);
	/** The plan asking "Close?" before it goes through. */
	const confirmingClose = signal<string | undefined>(undefined);
	/** The plan whose write is on its way. */
	const changing = signal<string | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "status", seq: 0 });
	/** After a write whose list couldn't be read again: what shows may be out of date. */
	const staleList = signal(false);
	/** The request id of the form's press until it is answered: a retry of the very same press reuses it, so it writes once. */
	let formRequest: string | undefined;

	const moveFocus = (id: string): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	const snapshotOf = (): PlansSnapshot | undefined => {
		const state = load.value;
		return state.kind === "ready" ? state.snapshot : undefined;
	};

	let pageMemo: { readonly snapshot: PlansSnapshot; readonly page: PlansPage } | undefined;
	const page = (): PlansPage | undefined => {
		const snapshot = snapshotOf();
		if (snapshot === undefined) return undefined;
		if (pageMemo?.snapshot === snapshot) return pageMemo.page;
		const built = plansPage(snapshot);
		pageMemo = { snapshot, page: built };
		return built;
	};

	const planOf = (id: string): Plan | undefined => snapshotOf()?.plans.find((p) => p.id === id);
	const rowOf = (id: string): PlanRowView | undefined => {
		const words = page();
		return words === undefined ? undefined : [...words.open, ...words.closed].find((r) => r.id === id);
	};

	const read = async (): Promise<PlansSnapshot> => source.plansSnapshot();

	/** Reads the page's data. On a first load or a retry the page shows "Loading…" until it arrives. */
	const start = async (): Promise<void> => {
		load.value = { kind: "loading" };
		try {
			const snapshot = await read();
			batch(() => {
				load.value = { kind: "ready", snapshot };
				staleList.value = false;
			});
		} catch (error) {
			load.value = { kind: "error", message: messageOf(error, W.unreadable) };
		}
	};

	/** Reads again without hiding the page. A failure keeps what is on screen and says so. */
	const refresh = async (): Promise<boolean> => {
		try {
			const snapshot = await read();
			batch(() => {
				load.value = { kind: "ready", snapshot };
				staleList.value = false;
			});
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
			confirmingClose.value = undefined;
			form.value = {
				mode: { kind: "new" },
				input: blankPlanForm(),
				errors: {},
				choices: undefined,
				chosen: undefined,
			};
		});
		formRequest = undefined;
		moveFocus("form-heading");
	};

	const openEdit = (id: string): void => {
		const plan = planOf(id);
		if (plan === undefined) return;
		batch(() => {
			notice.value = undefined;
			confirmingClose.value = undefined;
			form.value = {
				mode: { kind: "edit", id },
				input: planFormOf(plan),
				errors: {},
				choices: undefined,
				chosen: undefined,
			};
		});
		formRequest = undefined;
		moveFocus("form-heading");
	};

	const cancel = (): void => {
		const was = form.value?.mode;
		closeForm();
		moveFocus(was?.kind === "edit" ? `edit:${was.id}` : "add");
	};

	/** One field changed: its own mistake goes, and the options go when they no longer match what was typed. */
	const setField = <K extends keyof PlanFormInput>(field: K, value: PlanFormInput[K]): void => {
		const current = form.value;
		if (current === undefined) return;
		const next: PlanFormInput = { ...current.input, [field]: value };
		// A plan kept in savings is shared: the box can't be ticked there, so the tick goes when the place changes.
		const input = field === "holder" && value === "savings" ? { ...next, private: false } : next;
		const key = (
			{
				name: "name",
				costText: "cost",
				savedText: "saved",
				date: "date",
				amountText: "amount",
				period: "period",
				holder: "holder",
				private: "private",
				note: "note",
			} as const
		)[field];
		const errors = Object.fromEntries(Object.entries(current.errors).filter(([name]) => name !== key));
		const stale = MONEY_FIELDS.has(field);
		form.value = {
			...current,
			input,
			errors,
			choices: stale ? undefined : current.choices,
			chosen: stale ? undefined : current.chosen,
		};
	};

	/** Looks at the form and, when it is good, works out the options. A mistake stays on its field. */
	const check = (): void => {
		const snapshot = snapshotOf();
		const current = form.value;
		if (snapshot === undefined || current === undefined) return;
		const read = planFormCheck(current.input, snapshot.today, false);
		if (!read.ok) {
			form.value = { ...current, errors: read.errors, choices: undefined, chosen: undefined };
			moveFocus(`field:${read.first}`);
			return;
		}
		const fields = read.fields;
		const exceptPlanId = current.mode.kind === "edit" ? current.mode.id : undefined;
		const choices = planSavings({
			today: snapshot.today,
			costCents: fields.costCents,
			savedCents: fields.savedCents + (exceptPlanId === undefined ? 0 : depositsOf(exceptPlanId)),
			targetDate: fields.targetDate,
			period: fields.period,
			planning: snapshot.planning,
			plans: snapshot.plans,
			exceptPlanId,
		});
		form.value = { ...current, errors: {}, choices, chosen: recommended(choices) };
		moveFocus("options");
	};

	/** What a plan already holds from deposits (the form's "already saved" is only what it began with). */
	const depositsOf = (id: string): number => planOf(id)?.deposits.reduce((s, d) => s + d.cents, 0) ?? 0;

	const choose = (key: PlanOptionKey): void => {
		const current = form.value;
		if (current !== undefined) form.value = { ...current, chosen: key };
	};

	/** The option picked, as the options hold it. */
	const pickedOption = (): PlanOption | undefined => {
		const current = form.value;
		return current?.choices?.options.find((o) => o.key === current.chosen);
	};

	/** A change to the money fields of a plan being edited needs a Check; a change to its words only doesn't. */
	const moneyChanged = (): boolean => {
		const current = form.value;
		if (current === undefined || current.mode.kind !== "edit") return true;
		const plan = planOf(current.mode.id);
		if (plan === undefined) return true;
		const was = planFormOf(plan);
		return (
			was.costText !== current.input.costText ||
			was.savedText !== current.input.savedText ||
			was.date !== current.input.date ||
			was.period !== current.input.period
		);
	};

	/** Why Save can't be pressed yet; none when it can. */
	const saveReason = (): string | undefined => {
		const current = form.value;
		if (current === undefined) return undefined;
		if (current.choices !== undefined) {
			if (current.choices.state === "done") return W.pickReason;
			return pickedOption() === undefined ? W.pickReason : undefined;
		}
		return moneyChanged() ? W.saveReason : undefined;
	};

	const noticeFrom = (result: { readonly result: "refused" | "gone"; readonly message: string }): Notice => ({
		kind: result.result,
		title: result.message,
		lines: [],
	});

	// -----------------------------------------------------------------------------------------------------------------
	// The way back after a write (the change notice's Undo)

	const PLAN_CHANGE_KEYS: readonly (keyof PlanChanges)[] = [
		"name",
		"costCents",
		"savedCents",
		"targetDate",
		"planCents",
		"period",
		"private",
		"note",
	];

	/** What a plan reads for each field a change touches, to put back and to compare with. */
	const valuesOf = (plan: Plan, keys: readonly (keyof PlanChanges)[]): PlanChanges => {
		const all: Required<PlanChanges> = {
			name: plan.name,
			costCents: plan.costCents,
			savedCents: plan.openingCents,
			targetDate: plan.targetDate,
			planCents: plan.planCents,
			period: plan.period,
			private: plan.private,
			note: plan.note,
		};
		return Object.fromEntries(keys.map((key) => [key, all[key]]));
	};

	/** The reversing write's answer as the notice's outcome; the list is read again either way. */
	const writeBack = async (proposal: PlanProposal, done: string): Promise<UndoOutcome> => {
		const result = await source.writePlan(makeRequestId(), proposal);
		await refresh();
		if (result.result === "saved") return { kind: "undone", message: done };
		return { kind: "refused", message: result.result === "gone" ? TOAST_WORDS.gone : result.message };
	};

	/** After a change to a plan: Undo puts back what it was, but only while those fields still read as the save left them. */
	const offerUndoEdit = (before: Plan, changes: PlanChanges): void => {
		const keys = PLAN_CHANGE_KEYS.filter((key) => changes[key] !== undefined);
		const left = JSON.stringify(valuesOf({ ...before, ...afterOf(before, changes) }, keys));
		announceChange("saved", before.name, async () => {
			const now = (await source.plansSnapshot()).plans.find((p) => p.id === before.id);
			if (now === undefined) return { kind: "refused", message: TOAST_WORDS.gone };
			if (JSON.stringify(valuesOf(now, keys)) !== left)
				return { kind: "refused", message: TOAST_WORDS.changedSince };
			return writeBack(
				{ kind: "edit", planId: before.id, changes: valuesOf(before, keys) },
				W.undoneEdit(before.name),
			);
		});
	};

	/** A plan with a change applied, as the fields read (`savedCents` is the plan's `openingCents`). */
	const afterOf = (plan: Plan, changes: PlanChanges): Partial<Plan> => ({
		...plan,
		...(changes.name === undefined ? {} : { name: changes.name }),
		...(changes.costCents === undefined ? {} : { costCents: changes.costCents }),
		...(changes.savedCents === undefined ? {} : { openingCents: changes.savedCents }),
		...(changes.targetDate === undefined ? {} : { targetDate: changes.targetDate }),
		...(changes.planCents === undefined ? {} : { planCents: changes.planCents }),
		...(changes.period === undefined ? {} : { period: changes.period }),
		...(changes.private === undefined ? {} : { private: changes.private }),
		...(changes.note === undefined ? {} : { note: changes.note }),
	});

	const send = async (id: string, proposal: PlanProposal) => {
		return source.writePlan(id, proposal);
	};

	const save = async (): Promise<void> => {
		const snapshot = snapshotOf();
		const current = form.value;
		if (snapshot === undefined || current === undefined || saving.value || saveReason() !== undefined) return;
		const read = planFormCheck(current.input, snapshot.today, false);
		if (!read.ok) {
			form.value = { ...current, errors: read.errors };
			moveFocus(`field:${read.first}`);
			return;
		}
		const picked = pickedOption();
		const existing = current.mode.kind === "edit" ? planOf(current.mode.id) : undefined;
		const fields = {
			...read.fields,
			planCents: picked?.amountCents ?? existing?.planCents ?? 0,
			period: picked?.period ?? existing?.period ?? read.fields.period,
			holder: existing?.holder ?? read.fields.holder,
		};
		let proposal: PlanProposal;
		if (current.mode.kind === "edit") {
			if (existing === undefined) {
				notice.value = { kind: "gone", title: W.gone, lines: [] };
				closeForm();
				moveFocus("status");
				return;
			}
			const changes = planChangesOf(existing, fields);
			if (Object.keys(changes).length === 0) {
				closeForm();
				notice.value = { kind: "saved", title: "Nothing changed.", lines: [] };
				moveFocus("status");
				return;
			}
			proposal = { kind: "edit", planId: existing.id, changes };
		} else {
			proposal = { kind: "create", plan: fields };
		}
		formRequest ??= makeRequestId();
		saving.value = true;
		notice.value = { kind: "working", title: W.saving, lines: [] };
		try {
			const result = await send(formRequest, proposal);
			if (result.result === "saved") {
				formRequest = undefined;
				batch(() => {
					closeForm();
					notice.value = { kind: "saved", title: result.message, lines: [] };
				});
				await refresh();
				moveFocus("status");
				if (proposal.kind === "edit" && existing !== undefined) offerUndoEdit(existing, proposal.changes);
				else if (proposal.kind === "create") announceChange("saved", fields.name, { cant: W.cantUndoCreate });
			} else if (result.result === "refused") {
				formRequest = undefined;
				// A refusal on a field the form has is written on it; one on a field it doesn't (the amount each time, set from the
				// option picked, when the plan changed since the Check) is said in the notice, so it is never silent.
				const onField = result.first !== null && FORM_FIELDS.has(result.first) ? result.first : undefined;
				batch(() => {
					form.value = { ...current, errors: result.errors, choices: undefined, chosen: undefined };
					notice.value = onField === undefined ? noticeFrom(result) : undefined;
				});
				moveFocus(onField === undefined ? "status" : `field:${onField}`);
			} else {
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
				title: messageOf(error, "Couldn't save the plan."),
				lines: ["Press Save again to retry."],
			};
			moveFocus("status");
		} finally {
			saving.value = false;
		}
	};

	/** One write on a plan from the list (close, reopen, set money aside, undo it, change the amount). */
	const act = async (id: string, proposal: PlanProposal, focusAfter: string): Promise<void> => {
		if (changing.value !== undefined) return;
		const before = planOf(id);
		changing.value = id;
		notice.value = { kind: "working", title: W.working, lines: [] };
		try {
			const result = await send(makeRequestId(), proposal);
			batch(() => {
				confirmingClose.value = undefined;
				notice.value =
					result.result === "saved"
						? { kind: "saved", title: result.message, lines: [] }
						: noticeFrom(result);
			});
			await refresh();
			moveFocus(result.result === "saved" ? focusAfter : "status");
			if (result.result === "saved" && before !== undefined) {
				// A close, a reopen and a new amount have a way back; setting money aside has its own Undo on the plan.
				if (proposal.kind === "close")
					announceChange("saved", before.name, () =>
						writeBack({ kind: "reopen", planId: id }, W.undoneClose(before.name)),
					);
				else if (proposal.kind === "reopen")
					announceChange("saved", before.name, () =>
						writeBack({ kind: "close", planId: id }, W.undoneReopen(before.name)),
					);
				else if (proposal.kind === "edit") offerUndoEdit(before, proposal.changes);
			}
		} catch (error) {
			notice.value = { kind: "problem", title: messageOf(error, "Couldn't save that."), lines: [] };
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
		confirmingClose,
		changing,
		focusTarget,
		staleList,
		page,
		rowOf,
		planOf,
		start,
		refresh,
		openAdd,
		openEdit,
		cancel,
		setField,
		check,
		choose,
		save,
		saveReason,
		moneyChanged,
		goToField: (field: string): void => {
			moveFocus(`field:${field}`);
		},
		askClose: (id: string): void => {
			batch(() => {
				confirmingClose.value = id;
				notice.value = undefined;
			});
			moveFocus(`keep:${id}`);
		},
		cancelClose: (id: string): void => {
			confirmingClose.value = undefined;
			moveFocus(`close:${id}`);
		},
		close: (id: string) => act(id, { kind: "close", planId: id }, "status"),
		reopen: (id: string) => act(id, { kind: "reopen", planId: id }, `edit:${id}`),
		/** "I set this aside": records the next amount as put aside today. */
		setAsideNow: (id: string, cents: number) => {
			const snapshot = snapshotOf();
			if (snapshot === undefined) return Promise.resolve();
			return act(id, { kind: "deposit", planId: id, cents, day: snapshot.today, note: "" }, `deposit:${id}`);
		},
		undoDeposit: (id: string, depositId: string) =>
			act(id, { kind: "undeposit", planId: id, depositId }, `edit:${id}`),
		/** The review's "set aside this much from now": the plan's planned amount changes. */
		applyAmount: (id: string, planCents: number) =>
			act(id, { kind: "edit", planId: id, changes: { planCents } }, `edit:${id}`),
	};
}

export type PlansController = ReturnType<typeof createPlansController>;
