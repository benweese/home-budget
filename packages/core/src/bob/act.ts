/**
 * Turning a typed request to write into proposals (ADR 0030). {@link bobAct} reads the question with {@link parseBobAct} (no
 * model), finds the plan or envelope it names among the ones THIS person may see, runs core's own checks on it as a dry run
 * (`dashboardAddCharge`, `planProposalCheck`, `planSavings`) and hands back drafts: the words to show and the payload to write.
 * It writes nothing. Money in a draft is a figure the question wrote or one core worked out (`planSavings`), never a model's.
 *
 * Discord is a shared surface: a private plan is not visible to this function there at all (it can't be named, made or changed),
 * and a request that says "private" is turned away with the reason.
 */

import type { IsoDate } from "../dates.ts";
import type { DashboardSnapshot } from "../dashboard.ts";
import { dashboardAddCharge } from "../dashboard.ts";
import { formatMoney } from "../format.ts";
import { partnerHome } from "../partner.ts";
import {
	describeProposal,
	planFieldProblems,
	planProposalCheck,
	type PlanProposal,
} from "../plans/proposal.ts";
import { availableFor, committedBy, fitOf, fitWords, planSavings } from "../plans/plan.ts";
import type { Plan, PlansSnapshot } from "../plans/types.ts";
import { BOB_ACT_PLAN_WORDS, BOB_ACT_STORE_WORDS, parseBobAct, type BobAct } from "./act-parse.ts";
import {
	BOB_DISCORD_PRIVATE_WORDS,
	type BobActOutcome,
	type BobChargeRequest,
	type BobDraft,
} from "./act-types.ts";
import { bobName } from "./facts.ts";
import type { BobChannel } from "./types.ts";

/** What {@link bobAct} needs to turn a question into proposals; the snapshots load only if the request reads them. */
export interface BobActInput {
	readonly question: string;
	readonly now: Date;
	readonly today: IsoDate;
	/** The person the proposals are for (the one who will confirm). */
	readonly viewerId: string;
	readonly channel: BobChannel;
	/** This person's own plans snapshot (read only when a plan request needs it). */
	readonly plans: () => Promise<PlansSnapshot | undefined>;
	/** This person's own dashboard snapshot (read only when a charge needs it). */
	readonly charge: () => Promise<DashboardSnapshot | undefined>;
}

const say = (text: string, tone: "answer" | "refused" = "refused"): BobActOutcome => ({
	kind: "say",
	tone,
	text,
});
const NONE: BobActOutcome = { kind: "none" };
const UNAVAILABLE = say("I can't read your plans or envelopes right now. Try again in a little while.");

/** Words for comparing a name: lower case, letters and digits only, one space. */
const key = (text: string): string =>
	text
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.replace(/^(?:the|my|our|a|an)\s+/, "")
		.replace(/ plan$/, "")
		.trim();

type Found<T> =
	| { readonly kind: "one"; readonly item: T }
	| { readonly kind: "many"; readonly items: readonly T[] }
	| { readonly kind: "none" };

/** A name typed against a list of names: the exact one, else the one name that holds the typed words as whole words. */
function findByName<T>(typed: string, items: readonly T[], nameOf: (item: T) => string): Found<T> {
	const wanted = key(typed);
	if (wanted === "") return { kind: "none" };
	const exact = items.filter((i) => key(nameOf(i)) === wanted);
	if (exact.length === 1 && exact[0] !== undefined) return { kind: "one", item: exact[0] };
	if (exact.length > 1) return { kind: "many", items: exact };
	const within = items.filter((i) => ` ${key(nameOf(i))} `.includes(` ${wanted} `));
	if (within.length === 1 && within[0] !== undefined) return { kind: "one", item: within[0] };
	return within.length > 1 ? { kind: "many", items: within } : { kind: "none" };
}

const namesOf = (names: readonly string[]): string => names.map((n) => bobName(n)).join(", ");

// ---------------------------------------------------------------------------------------------------------------
// A charge

async function charge(act: Extract<BobAct, { kind: "charge" }>, input: BobActInput): Promise<BobActOutcome> {
	if (act.store === undefined) return say(BOB_ACT_STORE_WORDS);
	const snapshot = await input.charge();
	if (snapshot === undefined) return UNAVAILABLE;
	let envelopeId: string | undefined;
	if (act.envelope !== undefined) {
		const options = partnerHome(snapshot, input.now).envelopeOptions.filter((o) => o.value !== "");
		const found = findByName(act.envelope, options, (o) => o.label);
		if (found.kind === "none") {
			return say(
				`I don't have an envelope called "${bobName(act.envelope)}". Yours are: ${namesOf(options.map((o) => o.label))}.`,
			);
		}
		if (found.kind === "many") {
			return say(`Which envelope? ${namesOf(found.items.map((o) => o.label))}. Say its full name.`);
		}
		envelopeId = found.item.value;
	}
	const request: BobChargeRequest = {
		amountCents: act.amountCents,
		note: act.store,
		date: act.day ?? input.today,
		...(envelopeId === undefined ? {} : { envelopeId }),
	};
	const result = dashboardAddCharge(snapshot, request, input.now);
	if (result.kind !== "write") return say(result.problems.join(" "));
	const draft: BobDraft = {
		payload: { kind: "charge", request },
		label: "Add the charge",
		text: result.plan.summary,
	};
	return {
		kind: "propose",
		intro: "Here is the charge I would add. Nothing is saved until you confirm.",
		drafts: [draft],
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Plans

const checkOf = (plans: readonly Plan[], proposal: PlanProposal, input: BobActInput) =>
	planProposalCheck(plans, proposal, {
		today: input.today,
		viewerId: input.viewerId,
		newId: "preview",
		newDepositId: "preview-deposit",
	});

/** The plans this person may name here: open ones, and in Discord never a private one. */
const nameable = (snapshot: PlansSnapshot, channel: BobChannel): readonly Plan[] =>
	snapshot.plans.filter((p) => !(channel === "discord" && p.private));

function whichPlan(plans: readonly Plan[]): string {
	return `Which plan? Yours are: ${namesOf(plans.map((p) => p.name))}. Say it again with the name.`;
}

async function options(
	act: Extract<BobAct, { kind: "plan-options" }>,
	input: BobActInput,
): Promise<BobActOutcome> {
	if (act.private && input.channel === "discord") return say(BOB_DISCORD_PRIVATE_WORDS);
	const snapshot = await input.plans();
	if (snapshot === undefined) return UNAVAILABLE;
	const priv = act.private;
	const fields = {
		name: act.item,
		costCents: act.costCents,
		savedCents: 0,
		targetDate: act.day ?? null,
		planCents: 1,
		period: act.period,
		holder: "checking" as const,
		private: priv,
		note: "",
	};
	const problems = planFieldProblems(fields, input.today);
	delete problems.amount;
	const first = [problems.name, problems.cost, problems.date, problems.private].find((m) => m !== undefined);
	if (first !== undefined) return say(first);
	const choices = planSavings({
		today: input.today,
		costCents: act.costCents,
		savedCents: 0,
		targetDate: act.day ?? null,
		period: act.period,
		planning: snapshot.planning,
		plans: snapshot.plans,
	});
	if (choices.state === "done" || choices.state === "no-slots" || choices.options.length === 0) {
		return say(choices.words, "answer");
	}
	const drafts: BobDraft[] = choices.options.map((option) => {
		const proposal: PlanProposal = {
			kind: "create",
			plan: { ...fields, planCents: option.amountCents, period: option.period },
		};
		return {
			payload: { kind: "plan", proposal },
			label: option.key === "date" ? "Start the plan by your date" : `Start the ${option.label} plan`,
			text: describeProposal(proposal),
		};
	});
	const lines = choices.options.map((o) => `${o.label}: ${o.words} ${o.fitWords}`);
	const intro = [
		choices.words,
		...(choices.dateWords === undefined ? [] : [choices.dateWords]),
		...lines,
		"Pick one to start it. Nothing is saved until you confirm.",
	].join("\n");
	return { kind: "propose", intro, drafts };
}

async function planRequest(
	act: Extract<BobAct, { kind: "plan-set" | "plan-close" | "plan-deposit" }>,
	input: BobActInput,
): Promise<BobActOutcome> {
	const snapshot = await input.plans();
	if (snapshot === undefined) return UNAVAILABLE;
	const visible = nameable(snapshot, input.channel);
	const open = visible.filter((p) => p.closedOn === null);
	let plan: Plan | undefined;
	if (act.kind === "plan-set" && act.plan === undefined) {
		if (open.length === 0)
			return say("You don't have an open plan yet. Tell me what you want to save for.", "answer");
		if (open.length > 1) return say(whichPlan(open));
		plan = open[0];
	} else {
		const typed = act.plan ?? "";
		const found = findByName(typed, open, (p) => p.name);
		if (found.kind === "many") return say(whichPlan(found.items));
		if (found.kind === "none") {
			// "stop the car" names no plan: it is some other question. "close the car plan" is a plan that isn't there.
			if (!act.planWord) return NONE;
			const closed = findByName(typed, visible, (p) => p.name);
			if (closed.kind === "one") return say("That plan is closed. Reopen it in Savings plans to change it.");
			return say(
				open.length === 0
					? `I couldn't find a plan called "${bobName(typed)}". You have no open plans.`
					: `I couldn't find a plan called "${bobName(typed)}". Your open plans are: ${namesOf(open.map((p) => p.name))}.`,
			);
		}
		plan = found.item;
	}
	if (plan === undefined) return say(BOB_ACT_PLAN_WORDS);
	let proposal: PlanProposal;
	let extra = "";
	if (act.kind === "plan-close") proposal = { kind: "close", planId: plan.id };
	else if (act.kind === "plan-deposit") {
		proposal = { kind: "deposit", planId: plan.id, cents: act.cents, day: act.day ?? input.today, note: "" };
	} else if (act.set.field === "cost") {
		proposal = { kind: "edit", planId: plan.id, changes: { costCents: act.set.cents } };
	} else if (act.set.field === "date") {
		proposal = { kind: "edit", planId: plan.id, changes: { targetDate: act.set.day } };
	} else {
		const period = act.set.period ?? plan.period;
		proposal = {
			kind: "edit",
			planId: plan.id,
			changes: {
				planCents: act.set.cents,
				...(act.set.period === undefined ? {} : { period: act.set.period }),
			},
		};
		const available = availableFor(
			snapshot.planning,
			committedBy(snapshot.plans, snapshot.planning, plan.id),
			period,
		);
		extra = ` ${fitWords(fitOf(act.set.cents, available), act.set.cents, available, period)}`;
	}
	const checked = checkOf(snapshot.plans, proposal, input);
	if (!checked.ok) return say(checked.message);
	const verb = act.kind === "plan-close" ? "close" : act.kind === "plan-deposit" ? "record" : "change";
	return {
		kind: "propose",
		intro: `Here is what I would ${verb}.${extra} Nothing is saved until you confirm.`,
		drafts: [
			{ payload: { kind: "plan", proposal }, label: "Confirm", text: describeProposal(proposal, plan) },
		],
	};
}

// ---------------------------------------------------------------------------------------------------------------

/** Turns a typed question into proposals, or says what is missing, or lets it go (`none`). Never throws on what a person typed. */
export async function bobAct(input: BobActInput): Promise<BobActOutcome> {
	const parsed = parseBobAct(input.question, input.today);
	if (parsed === undefined) return NONE;
	if (!parsed.ok) return say(parsed.words);
	return bobActFor(parsed.act, input);
}

/** The same, for a request already read (the model path hands one here after its checks). */
export async function bobActFor(act: BobAct, input: BobActInput): Promise<BobActOutcome> {
	try {
		if (act.kind === "charge") return await charge(act, input);
		if (act.kind === "plan-options") return await options(act, input);
		return await planRequest(act, input);
	} catch (error) {
		// A figure too big to add exactly (core throws a RangeError) is a word, never an error.
		if (error instanceof RangeError)
			return say(`That amount is too large to work with: keep it under ${formatMoney(100_000_000)}.`);
		throw error;
	}
}
