/**
 * The one way a plan is written (MR-225): a typed {@link PlanProposal} (what the form, Bob and the Discord buttons all build),
 * {@link describeProposal} (the exact words of what would be saved, shown before anyone confirms) and
 * {@link planProposalCheck} (the checks, run on the rows the server holds, that turn a proposal into row writes or a refusal in
 * plain words). The Worker's `applyPlanProposal` persists exactly the writes this returns and the demo's mock applies the same ones,
 * so a plan can only be made, changed or closed in ways this file allows.
 *
 * Who may do what: the person who made a plan owns it. A SHARED plan is the household's: either person may change it, close or
 * reopen it and record money set aside; only the owner changes whether it is private. A PRIVATE plan is the owner's alone: to anyone
 * else it does not exist (`gone`), however they ask. A plan kept in savings can never be private (funds cannot be, MR-132).
 */

import { compareDates, addDays, isIsoDate, type IsoDate } from "../dates.ts";
import { formatMoney, parseAmountText } from "../format.ts";
import { longDay } from "./plan.ts";
import {
	PLAN_MAX_CENTS,
	PLAN_MAX_DAYS,
	PLAN_MAX_NAME,
	PLAN_MAX_NOTE,
	savedOf,
	type Plan,
	type PlanDeposit,
	type PlanHolder,
	type PlanPeriod,
} from "./types.ts";

/** A field of a plan that can be refused. */
export type PlanField =
	"name" | "cost" | "saved" | "date" | "amount" | "period" | "holder" | "private" | "note" | "day";

/** Everything a plan is made of that a person decides. */
export interface PlanFields {
	readonly name: string;
	readonly costCents: number;
	/** What is already saved: the opening amount. */
	readonly savedCents: number;
	readonly targetDate: IsoDate | null;
	readonly planCents: number;
	readonly period: PlanPeriod;
	readonly holder: PlanHolder;
	readonly private: boolean;
	readonly note: string;
}

/** What can change on a plan that exists: everything except where the money is kept. */
export type PlanChanges = Partial<Omit<PlanFields, "holder">>;

/** A change to a plan that someone is asked to confirm (MR-225). */
export type PlanProposal =
	| { readonly kind: "create"; readonly plan: PlanFields }
	| { readonly kind: "edit"; readonly planId: string; readonly changes: PlanChanges }
	| { readonly kind: "close"; readonly planId: string }
	| { readonly kind: "reopen"; readonly planId: string }
	| {
			readonly kind: "deposit";
			readonly planId: string;
			readonly cents: number;
			readonly day: IsoDate;
			readonly note: string;
	  }
	| { readonly kind: "undeposit"; readonly planId: string; readonly depositId: string };

/** A change to the stored rows, in the order to make it. */
export type PlanWrite =
	| { readonly op: "insert"; readonly plan: Plan }
	| { readonly op: "update"; readonly plan: Plan }
	| { readonly op: "deposit"; readonly planId: string; readonly deposit: PlanDeposit }
	| { readonly op: "undeposit"; readonly planId: string; readonly depositId: string };

/** The row writes for a proposal, or why it is refused. */
export type PlanCheck =
	| {
			readonly ok: true;
			readonly planId: string;
			/** What the person is told once it is saved. */
			readonly message: string;
			readonly writes: readonly PlanWrite[];
			/** Every plan after the writes, for a source that keeps them in memory. */
			readonly next: readonly Plan[];
	  }
	| {
			readonly ok: false;
			readonly result: "refused" | "gone";
			readonly message: string;
			readonly errors?: Readonly<Partial<Record<PlanField, string>>>;
			readonly first?: PlanField;
	  };

/** Said for a plan that doesn't exist, or that this person may not see. */
export const PLAN_GONE_WORDS = "That plan isn't there any more.";
/** Refuses a private plan kept in savings. */
export const PRIVATE_SAVINGS_WORDS =
	"A plan kept in savings can't be private: only a plan kept in checking can.";

const holderWords = (holder: PlanHolder): string =>
	holder === "savings"
		? "The money is kept in savings, as a fund."
		: "The money stays in checking, held back from spending.";
const unitOf = (period: PlanPeriod): string => (period === "week" ? "week" : "paycheck");

/** What would be saved, in plain English, before anyone confirms it. `current` is the plan being changed, when the caller may name it. */
export function describeProposal(proposal: PlanProposal, current?: Plan): string {
	const named = current === undefined ? "the plan" : `the plan "${current.name}"`;
	switch (proposal.kind) {
		case "create": {
			const p = proposal.plan;
			const parts = [
				`Start a plan for "${p.name}". It costs ${formatMoney(p.costCents)} and ${formatMoney(p.savedCents)} is already saved.`,
				`Set aside ${formatMoney(p.planCents)} each ${unitOf(p.period)}.`,
				p.targetDate === null ? "No date is set." : `You want it by ${longDay(p.targetDate)}.`,
				holderWords(p.holder),
				p.private
					? "Private: only you see it. The other person sees only the amount set aside, with no name."
					: "Shared: the other person sees it too.",
			];
			if (p.note !== "") parts.push(`Note: ${p.note}`);
			return parts.join(" ");
		}
		case "edit": {
			const c = proposal.changes;
			const list: string[] = [];
			if (c.name !== undefined) list.push(`rename it to "${c.name}"`);
			if (c.costCents !== undefined) list.push(`change what it costs to ${formatMoney(c.costCents)}`);
			if (c.savedCents !== undefined)
				list.push(`change what was already saved to ${formatMoney(c.savedCents)}`);
			if (c.targetDate !== undefined) {
				list.push(c.targetDate === null ? "take off the date" : `want it by ${longDay(c.targetDate)}`);
			}
			if (c.planCents !== undefined) {
				list.push(
					`set aside ${formatMoney(c.planCents)} each ${unitOf(c.period ?? current?.period ?? "paycheck")}`,
				);
			} else if (c.period !== undefined) list.push(`set money aside each ${unitOf(c.period)}`);
			if (c.private !== undefined) {
				list.push(
					c.private
						? "make it private (the other person sees only the amount set aside)"
						: "share it with the other person",
				);
			}
			if (c.note !== undefined)
				list.push(c.note === "" ? "clear the note" : `change the note to "${c.note}"`);
			return list.length === 0 ? `Change ${named}: nothing changes.` : `Change ${named}: ${list.join("; ")}.`;
		}
		case "close":
			return current?.holder === "savings"
				? `Close ${named}. The money stays in savings. The plan stays in its history.`
				: `Close ${named}. What is set aside goes back to spending money. The plan stays in its history.`;
		case "reopen":
			return `Reopen ${named}, so money can be set aside for it again.`;
		case "deposit":
			return `Record ${formatMoney(proposal.cents)} set aside for ${named} on ${longDay(proposal.day)}.${proposal.note === "" ? "" : ` Note: ${proposal.note}`}`;
		case "undeposit": {
			const deposit = current?.deposits.find((d) => d.id === proposal.depositId);
			return deposit === undefined
				? `Take back one amount set aside for ${named}.`
				: `Take back the ${formatMoney(deposit.cents)} set aside for ${named} on ${longDay(deposit.day)}.`;
		}
	}
}

// ---------------------------------------------------------------------------------------------------------------
// Checking fields

type Errors = Partial<Record<PlanField, string>>;
const FIELD_ORDER = [
	"name",
	"cost",
	"saved",
	"date",
	"amount",
	"period",
	"holder",
	"private",
	"note",
	"day",
] as const satisfies readonly PlanField[];

function firstOf(errors: Errors): PlanField | undefined {
	return FIELD_ORDER.find((f) => Object.hasOwn(errors, f));
}

/** The problem with a plan's fields, field by field, on the day `today` (undefined entries are fine). */
export function planFieldProblems(fields: PlanFields, today: IsoDate, savedNow?: number): Errors {
	const errors: Errors = {};
	const name = fields.name.trim();
	if (name === "") errors.name = "Say what you want to buy.";
	else if (name.length > PLAN_MAX_NAME)
		errors.name = `Keep the name to ${String(PLAN_MAX_NAME)} characters or fewer.`;
	if (!Number.isSafeInteger(fields.costCents) || fields.costCents <= 0)
		errors.cost = "Enter what it costs: more than $0.";
	else if (fields.costCents > PLAN_MAX_CENTS)
		errors.cost = `Keep the cost to ${formatMoney(PLAN_MAX_CENTS)} or less.`;
	const saved =
		Number.isSafeInteger(fields.savedCents) && fields.savedCents >= 0 ? fields.savedCents : undefined;
	if (saved === undefined) errors.saved = "Enter what is already saved, or $0.";
	else if (errors.cost === undefined && savedNow === undefined && saved >= fields.costCents) {
		errors.saved = "That is already the whole cost, so there is nothing to plan.";
	}
	if (fields.targetDate !== null) {
		if (compareDates(fields.targetDate, today) <= 0) errors.date = "Pick a day after today.";
		else if (compareDates(fields.targetDate, addDays(today, PLAN_MAX_DAYS)) > 0) {
			errors.date = "Pick a day within the next two years.";
		}
	}
	const left = errors.cost === undefined ? fields.costCents - (savedNow ?? saved ?? 0) : 0;
	if (!Number.isSafeInteger(fields.planCents) || fields.planCents <= 0)
		errors.amount = "Enter how much to set aside each time: more than $0.";
	else if (left > 0 && fields.planCents > left) {
		errors.amount = `That is more than what is left to save, ${formatMoney(left)}.`;
	}
	if (fields.private && fields.holder === "savings") errors.private = PRIVATE_SAVINGS_WORDS;
	if (fields.note.length > PLAN_MAX_NOTE)
		errors.note = `Keep the note to ${String(PLAN_MAX_NOTE)} characters or fewer.`;
	return errors;
}

const invalid = (errors: Errors): PlanCheck => {
	const first = firstOf(errors);
	return {
		ok: false,
		result: "refused",
		message: Object.entries(errors).find(([field]) => field === first)?.[1] ?? "Check the plan.",
		errors,
		...(first === undefined ? {} : { first }),
	};
};

const gone: PlanCheck = { ok: false, result: "gone", message: PLAN_GONE_WORDS };

/** What a proposal check needs besides the proposal. */
export interface PlanCheckContext {
	readonly today: IsoDate;
	readonly viewerId: string;
	/** The id a plan made by this proposal gets. */
	readonly newId: string;
	/** The id a deposit made by this proposal gets. */
	readonly newDepositId: string;
	/** Bound to the viewer: a person who is not the maker of a private plan can't see it. */
}

/** The plan as the viewer may reach it: gone when it is another person's private plan. */
export function planFor(plans: readonly Plan[], viewerId: string, planId: string): Plan | undefined {
	const plan = plans.find((p) => p.id === planId);
	return plan === undefined || (plan.private && plan.ownerId !== viewerId) ? undefined : plan;
}

function planFromFields(id: string, fields: PlanFields, ctx: PlanCheckContext): Plan {
	return {
		id,
		name: fields.name.trim(),
		costCents: fields.costCents,
		targetDate: fields.targetDate,
		openingCents: fields.savedCents,
		planCents: fields.planCents,
		period: fields.period,
		note: fields.note.trim(),
		private: fields.private,
		holder: fields.holder,
		ownerId: ctx.viewerId,
		startedOn: ctx.today,
		closedOn: null,
		deposits: [],
	};
}

const done = (planId: string, message: string, writes: PlanWrite[], plans: readonly Plan[]): PlanCheck => ({
	ok: true,
	planId,
	message,
	writes,
	next: applyPlanWrites(plans, writes),
});

/** The plans after a list of writes (a pure copy; the stored rows are the Worker's). */
export function applyPlanWrites(plans: readonly Plan[], writes: readonly PlanWrite[]): readonly Plan[] {
	let next = plans;
	for (const write of writes) {
		if (write.op === "insert") next = [...next, write.plan];
		else if (write.op === "update") next = next.map((p) => (p.id === write.plan.id ? write.plan : p));
		else if (write.op === "deposit") {
			next = next.map((p) =>
				p.id === write.planId ? { ...p, deposits: [...p.deposits, write.deposit] } : p,
			);
		} else {
			next = next.map((p) =>
				p.id === write.planId ? { ...p, deposits: p.deposits.filter((d) => d.id !== write.depositId) } : p,
			);
		}
	}
	return next;
}

/**
 * Checks a proposal against the plans the server holds (ALL of them: privacy is decided here, by who is asking) and returns the
 * writes, or why not. Nothing is written here.
 */
export function planProposalCheck(
	plans: readonly Plan[],
	proposal: PlanProposal,
	ctx: PlanCheckContext,
): PlanCheck {
	const { today, viewerId } = ctx;
	if (proposal.kind === "create") {
		const errors = planFieldProblems(proposal.plan, today);
		if (firstOf(errors) !== undefined) return invalid(errors);
		const plan = planFromFields(ctx.newId, proposal.plan, ctx);
		return done(plan.id, `Started the plan "${plan.name}".`, [{ op: "insert", plan }], plans);
	}
	const plan = planFor(plans, viewerId, proposal.planId);
	if (plan === undefined) return gone;
	switch (proposal.kind) {
		case "edit": {
			const c = proposal.changes;
			if (c.private !== undefined && c.private !== plan.private && plan.ownerId !== viewerId) {
				return invalid({ private: "Only the person who made a plan changes whether it is private." });
			}
			if (plan.closedOn !== null)
				return invalid({ name: "A closed plan can't be changed. Reopen it first." });
			const merged: PlanFields = {
				name: c.name ?? plan.name,
				costCents: c.costCents ?? plan.costCents,
				savedCents: c.savedCents ?? plan.openingCents,
				targetDate: c.targetDate === undefined ? plan.targetDate : c.targetDate,
				planCents: c.planCents ?? plan.planCents,
				period: c.period ?? plan.period,
				holder: plan.holder,
				private: c.private ?? plan.private,
				note: c.note ?? plan.note,
			};
			const errors = planFieldProblems(merged, today, savedOf(plan));
			// A date that was fine when it was set may be today or past now: only a date being changed is checked.
			if (c.targetDate === undefined) delete errors.date;
			const saved = merged.savedCents + plan.deposits.reduce((s, d) => s + d.cents, 0);
			if (saved > merged.costCents) {
				errors.cost = `${formatMoney(saved)} is already set aside, which is more than ${formatMoney(merged.costCents)}.`;
			}
			if (firstOf(errors) !== undefined) return invalid(errors);
			const next: Plan = {
				...plan,
				name: merged.name.trim(),
				costCents: merged.costCents,
				openingCents: merged.savedCents,
				targetDate: merged.targetDate,
				planCents: merged.planCents,
				period: merged.period,
				note: merged.note.trim(),
				private: merged.private,
			};
			return done(plan.id, `Saved the plan "${next.name}".`, [{ op: "update", plan: next }], plans);
		}
		case "close":
			if (plan.closedOn !== null) return invalid({ name: "That plan is already closed." });
			return done(
				plan.id,
				`Closed the plan "${plan.name}".`,
				[{ op: "update", plan: { ...plan, closedOn: today } }],
				plans,
			);
		case "reopen":
			if (plan.closedOn === null) return invalid({ name: "That plan is already open." });
			return done(
				plan.id,
				`Reopened the plan "${plan.name}".`,
				[{ op: "update", plan: { ...plan, closedOn: null } }],
				plans,
			);
		case "deposit": {
			const errors: Errors = {};
			if (plan.closedOn !== null) errors.amount = "A closed plan can't take more. Reopen it first.";
			else if (!Number.isSafeInteger(proposal.cents) || proposal.cents <= 0)
				errors.amount = "Enter an amount more than $0.";
			else if (proposal.cents > PLAN_MAX_CENTS)
				errors.amount = `Keep it to ${formatMoney(PLAN_MAX_CENTS)} or less.`;
			if (!isIsoDate(proposal.day)) errors.day = "Pick a real day.";
			else if (compareDates(proposal.day, today) > 0)
				errors.day = "Pick today or an earlier day: money can't be set aside in the future.";
			else if (compareDates(proposal.day, plan.startedOn) < 0)
				errors.day = `Pick ${longDay(plan.startedOn)} or later: that is the plan's first day.`;
			if (proposal.note.length > PLAN_MAX_NOTE)
				errors.note = `Keep the note to ${String(PLAN_MAX_NOTE)} characters or fewer.`;
			if (firstOf(errors) !== undefined) return invalid(errors);
			const deposit: PlanDeposit = {
				id: ctx.newDepositId,
				day: proposal.day,
				cents: proposal.cents,
				note: proposal.note.trim(),
				by: viewerId,
			};
			return done(
				plan.id,
				`Set aside ${formatMoney(proposal.cents)} for "${plan.name}".`,
				[{ op: "deposit", planId: plan.id, deposit }],
				plans,
			);
		}
		case "undeposit":
			if (!plan.deposits.some((d) => d.id === proposal.depositId)) return gone;
			return done(
				plan.id,
				`Took back that amount for "${plan.name}".`,
				[{ op: "undeposit", planId: plan.id, depositId: proposal.depositId }],
				plans,
			);
	}
}

// ---------------------------------------------------------------------------------------------------------------
// The form

/** What is typed into the form. Amounts and the day are text ("" = none). */
export interface PlanFormInput {
	readonly name: string;
	readonly costText: string;
	readonly savedText: string;
	readonly date: string;
	readonly amountText: string;
	readonly period: PlanPeriod;
	readonly holder: PlanHolder;
	readonly private: boolean;
	readonly note: string;
}

/** The empty form for a new plan. */
export const blankPlanForm = (): PlanFormInput => ({
	name: "",
	costText: "",
	savedText: "",
	date: "",
	amountText: "",
	period: "paycheck",
	holder: "checking",
	private: false,
	note: "",
});

/** The plan's fields read from the form, or what to fix. */
export type PlanFormCheck =
	| { readonly ok: true; readonly fields: PlanFields }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<PlanField, string>>>;
			readonly first: PlanField;
	  };

/**
 * Reads what was typed into the fields (the amount each time is optional here: a Check with no amount asks for the options). A day
 * that isn't a real `YYYY-MM-DD` is a mistake on its own field.
 */
export function planFormCheck(input: PlanFormInput, today: IsoDate, needAmount = true): PlanFormCheck {
	const errors: Errors = {};
	const money = (text: string, field: PlanField, optional: boolean): number => {
		if (optional && text.trim() === "") return 0;
		const parsed = parseAmountText(text);
		if ("problem" in parsed) {
			Object.assign(errors, { [field]: parsed.problem });
			return 0;
		}
		return parsed.cents;
	};
	const costCents = money(input.costText, "cost", false);
	const savedCents = money(input.savedText, "saved", true);
	const planCents = money(input.amountText, "amount", !needAmount);
	let targetDate: IsoDate | null = null;
	if (input.date.trim() !== "") {
		const day = input.date.trim();
		if (isIsoDate(day)) targetDate = day;
		else errors.date = "Pick a real day.";
	}
	const fields: PlanFields = {
		name: input.name,
		costCents,
		savedCents,
		targetDate,
		planCents,
		period: input.period,
		holder: input.holder,
		private: input.private,
		note: input.note,
	};
	const rest = planFieldProblems(fields, today);
	if (!needAmount && input.amountText.trim() === "") delete rest.amount;
	for (const [field, text] of Object.entries(rest)) {
		const key = FIELD_ORDER.find((f) => f === field);
		if (key !== undefined && !Object.hasOwn(errors, key)) Object.assign(errors, { [key]: text });
	}
	const first = firstOf(errors);
	return first === undefined ? { ok: true, fields } : { ok: false, errors, first };
}

/** A plan's own cents as the form types them: "300.00". */
const centsText = (cents: number): string => {
	const whole = Math.floor(cents / 100);
	const rest = cents % 100;
	return `${String(whole)}.${String(rest).padStart(2, "0")}`;
};

/** The form filled in from a plan, for editing it (the amount each time is left for the options to fill). */
export function planFormOf(plan: Plan): PlanFormInput {
	return {
		name: plan.name,
		costText: centsText(plan.costCents),
		savedText: plan.openingCents === 0 ? "" : centsText(plan.openingCents),
		date: plan.targetDate ?? "",
		amountText: "",
		period: plan.period,
		holder: plan.holder,
		private: plan.private,
		note: plan.note,
	};
}

/** What differs between a plan and the fields now asked for: only those go in an `edit` proposal. */
export function planChangesOf(plan: Plan, fields: PlanFields): PlanChanges {
	const changes: {
		-readonly [K in keyof PlanChanges]: PlanChanges[K];
	} = {};
	if (fields.name !== plan.name) changes.name = fields.name;
	if (fields.costCents !== plan.costCents) changes.costCents = fields.costCents;
	if (fields.savedCents !== plan.openingCents) changes.savedCents = fields.savedCents;
	if (fields.targetDate !== plan.targetDate) changes.targetDate = fields.targetDate;
	if (fields.planCents !== plan.planCents) changes.planCents = fields.planCents;
	if (fields.period !== plan.period) changes.period = fields.period;
	if (fields.private !== plan.private) changes.private = fields.private;
	if (fields.note !== plan.note) changes.note = fields.note;
	return changes;
}
