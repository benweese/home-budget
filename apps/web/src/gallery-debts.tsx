/**
 * The Debts page's states for `/gallery`: each is the pure `DebtsView` on the made-up Addams debts (read through core's own view
 * models, so the words are the real ones), with the form and the notices set by hand. Kept out of `Gallery.tsx` so that file stays a
 * list. Nothing here is real data.
 */

import {
	debtsPage,
	parseIsoDate,
	type Debt,
	type DebtBankWatches,
	type DebtPlan,
	type DebtsPage,
	type IsoDate,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { DebtForm, PlanForm } from "./pages/debts/debts-controller.ts";
import { blankDebtForm, debtFormOf, type DebtFormInput } from "./pages/debts/debts-form.ts";
import { DebtsView, type DebtsUi } from "./pages/debts/DebtsPage.tsx";
import { DEBTS_WORDS as W } from "./pages/debts/debts-words.ts";
import { ADD_PULL } from "./pages/debts/plan-form.ts";

const d = parseIsoDate;
const demoToday: IsoDate = d("2026-12-03");
const addDays = (n: number): IsoDate => {
	const base = new Date(Date.UTC(2026, 11, 3 + n));
	return d(base.toISOString().slice(0, 10));
};

type DebtsScenario =
	| "list"
	| "empty"
	| "promo"
	| "never"
	| "kinds"
	| "plan"
	| "planNoBill"
	| "planNever"
	| "planEmpty"
	| "planPaid"
	| "planBank"
	| "tagged";

const PLAN: DebtPlan = {
	id: "plan1",
	name: "Example Credit Counseling",
	status: "active",
	billLinked: true,
	pulls: [
		{ cents: 20_000, when: "On the 5th of every month" },
		{ cents: 16_500, when: "On the 20th of every month", from: d("2026-12-20") },
	],
};

const enrolled = (
	id: string,
	name: string,
	kind: "revolving" | "installment",
	balanceCents: number,
	aprBp: number,
	minimumCents: number,
	tag?: string,
): Debt => ({
	id,
	name,
	kind,
	balanceCents,
	balanceAsOf: d("2026-12-01"),
	aprBp,
	minimumCents,
	...(kind === "installment" ? { endDate: d("2028-05-01") } : {}),
	deferredInterestCents: 0,
	status: "active",
	planId: "plan1",
	...(tag === undefined ? {} : { tag }),
});

const planDebts = (): readonly Debt[] => [
	{
		...enrolled("p1", "Sample Store Card", "revolving", 320_000, 899, 12_000, "storecard"),
		agencyDay: 12,
		agencyPayoffDate: d("2029-03-12"),
	},
	enrolled("p2", "Sample Medical Card", "revolving", 150_000, 0, 6_500, "medicalcard"),
	enrolled("p3", "Sample Personal Loan", "installment", 540_000, 799, 18_000, "personalloan"),
];

/** The plan's debts with the pay day and estimate the agency gave, for the bank-line states (MR-620 to MR-623). */
const bankDebts = (): readonly Debt[] =>
	planDebts().map((x) => ({
		...x,
		agencyDay: x.id === "p2" ? 20 : 1,
		agencyPayoffDate: d(x.id === "p2" ? "2027-01-01" : "2029-05-01"),
	}));

/** Made-up bank lines: one card paid with interest and a purchase it should not have, one whose payment is missing. */
const planBank = (): DebtBankWatches => {
	const watch = (...lines: [string, number, string][]) => ({
		since: d("2026-11-01"),
		through: demoToday,
		lines: lines.map(([day, amountCents, description], i) => ({
			id: `line-${String(i)}`,
			day: d(day),
			amountCents,
			description,
		})),
	});
	return {
		p1: watch(
			["2026-11-27", -2_397, "INTEREST CHARGE"],
			["2026-11-30", -1_299, "DEMO STREAMING CLUB"],
			["2026-12-01", 12_000, "PAYMENT RECEIVED"],
		),
		p2: watch(["2026-11-02", -3_500, "LATE FEE"]),
	};
};

const base = (): readonly Debt[] => [
	{
		id: "d1",
		name: "Example Card",
		kind: "revolving",
		balanceCents: 245_000,
		balanceAsOf: d("2026-12-01"),
		aprBp: 2399,
		minimumCents: 7_500,
		deferredInterestCents: 0,
		status: "active",
	},
	{
		id: "d2",
		name: "Sample Auto Loan",
		kind: "installment",
		balanceCents: 1_460_000,
		balanceAsOf: d("2026-11-20"),
		aprBp: 649,
		minimumCents: 41_500,
		endDate: d("2029-08-15"),
		deferredInterestCents: 0,
		status: "active",
	},
	{
		id: "d3",
		name: "Sample Furniture Deal",
		kind: "promo_purchase",
		balanceCents: 96_000,
		balanceAsOf: d("2026-12-03"),
		aprBp: 2999,
		minimumCents: 8_000,
		promoDeadline: d("2027-01-31"),
		deferredInterestCents: 12_400,
		status: "active",
	},
	{
		id: "d4",
		name: "Sample Roof Plan",
		kind: "managed_plan",
		balanceCents: 310_000,
		balanceAsOf: d("2026-10-28"),
		aprBp: 0,
		minimumCents: 25_000,
		endDate: d("2027-12-01"),
		deferredInterestCents: 0,
		status: "active",
	},
	{
		id: "d5",
		name: "Uncle Fester",
		kind: "informal",
		balanceCents: 50_000,
		balanceAsOf: d("2026-11-09"),
		aprBp: 0,
		minimumCents: 0,
		deferredInterestCents: 0,
		status: "active",
	},
	{
		id: "d6",
		name: "Sample Appliance Plan",
		kind: "fixed_term",
		balanceCents: 0,
		balanceAsOf: d("2026-10-15"),
		aprBp: 0,
		minimumCents: 9_000,
		endDate: d("2026-10-15"),
		deferredInterestCents: 0,
		status: "paid_off",
		endedAt: d("2026-10-15"),
	},
];

/** Made-up debts for the gallery, like the demo's households (the gallery keeps the mock data out of the real build). */
function debtsScenario(scenario: DebtsScenario): {
	debts: readonly Debt[];
	paychecksLeft: Record<string, number>;
	plan?: DebtPlan;
	bank?: DebtBankWatches;
} {
	const all = base();
	const outside = all.filter((x) => x.id === "d1" || x.id === "d2" || x.id === "d5" || x.id === "d6");
	switch (scenario) {
		case "plan":
			return { debts: [...outside, ...planDebts()], paychecksLeft: {}, plan: PLAN };
		case "planBank":
			return {
				debts: [...outside, ...bankDebts()],
				paychecksLeft: {},
				plan: PLAN,
				bank: planBank(),
			};
		case "planNoBill":
			return {
				debts: [...outside, ...planDebts()],
				paychecksLeft: {},
				plan: { ...PLAN, billLinked: false, pulls: [] },
			};
		case "planNever":
			return {
				debts: [
					...outside,
					enrolled("p1", "Sample Store Card", "revolving", 5_000_000, 2999, 15_000),
					enrolled("p2", "Sample Medical Card", "revolving", 150_000, 0, 6_500),
				],
				paychecksLeft: {},
				plan: PLAN,
			};
		case "planEmpty":
			return { debts: outside, paychecksLeft: {}, plan: PLAN };
		case "planPaid":
			return {
				debts: [
					...outside,
					...planDebts().map((x) => ({
						...x,
						balanceCents: 0,
						status: "paid_off" as const,
						endedAt: d("2026-11-30"),
					})),
				],
				paychecksLeft: {},
				plan: PLAN,
			};
		case "tagged":
			// The card was typed at $2,450.00 on Dec 1; tagged payments since lowered it to the live balance shown.
			return {
				debts: all.map((x) => (x.id === "d1" ? { ...x, balanceCents: 211_000, tag: "examplecard" } : x)),
				paychecksLeft: { d3: 6 },
			};
		case "empty":
			return { debts: [], paychecksLeft: {} };
		case "promo":
			return {
				debts: [
					...all.map((x) => (x.id === "d3" ? { ...x, promoDeadline: addDays(21) } : x)),
					{
						id: "d7",
						name: "Sample Garden Deal",
						kind: "promo_purchase",
						balanceCents: 30_000,
						balanceAsOf: addDays(-20),
						aprBp: 2799,
						minimumCents: 5_000,
						promoDeadline: addDays(-13),
						deferredInterestCents: 6_200,
						status: "active",
					},
				],
				paychecksLeft: { d3: 3 },
			};
		case "never":
			return {
				debts: all
					.filter((x) => x.id === "d1" || x.id === "d5" || x.id === "d6")
					.map((x) =>
						x.id === "d1" ? { ...x, balanceCents: 900_000, aprBp: 2999, minimumCents: 15_000 } : x,
					),
				paychecksLeft: {},
			};
		case "kinds":
			return {
				debts: all.map((x) =>
					x.id === "d6"
						? {
								id: x.id,
								name: x.name,
								kind: x.kind,
								balanceCents: 54_000,
								balanceAsOf: d("2026-11-25"),
								aprBp: 0,
								minimumCents: x.minimumCents,
								endDate: d("2027-06-15"),
								deferredInterestCents: 0,
								status: "active" as const,
							}
						: x,
				),
				paychecksLeft: { d3: 6 },
			};
		case "list":
			return { debts: all, paychecksLeft: { d3: 6 } };
	}
}

const none = (): void => undefined;

const ui = (over: Partial<DebtsUi> = {}): DebtsUi => ({
	form: undefined,
	links: undefined,
	saving: false,
	notice: undefined,
	confirmingPaidOff: undefined,
	changing: undefined,
	stale: false,
	extraText: "0.00",
	extraProblem: undefined,
	announced: "",
	onExtraDone: none,
	onExtra: none,
	onAdd: none,
	onEdit: none,
	onField: none,
	onSave: none,
	onCancel: none,
	onGoToField: none,
	onAskPaidOff: none,
	onCancelPaidOff: none,
	onPaidOff: none,
	onRefresh: none,
	planForm: undefined,
	planSaving: false,
	planChanging: false,
	confirmingEndPlan: false,
	onPlanSetUp: none,
	onPlanChange: none,
	onPlanField: none,
	onPlanSave: none,
	onPlanCancel: none,
	onAskEndPlan: none,
	onCancelEndPlan: none,
	onEndPlan: none,
	...over,
});

const FOCUS = { id: "status", seq: 0 } as const;

interface Read {
	readonly view: DebtsPage;
	readonly debts: readonly Debt[];
}

function read(scenario: DebtsScenario, role: "admin" | "member", extraCents = 0): Read {
	const { debts, paychecksLeft, plan, bank } = debtsScenario(scenario);
	return {
		view: debtsPage(
			{
				today: demoToday,
				debts,
				extraCents,
				paychecksLeft,
				...(plan === undefined ? {} : { plan }),
				...(bank === undefined ? {} : { bank }),
			},
			role,
		),
		debts,
	};
}

function page({ view, debts }: Read, over: Partial<DebtsUi> = {}): ComponentChildren {
	return (
		<div class="debts">
			<h2>{W.title}</h2>
			<DebtsView
				state="ready"
				message=""
				view={view}
				debts={debts}
				today={demoToday}
				ui={ui(over)}
				focus={FOCUS}
				onRetry={none}
			/>
		</div>
	);
}

const typed = (over: Partial<DebtFormInput>): DebtFormInput => ({ ...blankDebtForm(), ...over });

const newForm = (input: DebtFormInput, errors: DebtForm["errors"] = {}): DebtForm => ({
	mode: { kind: "new" },
	input,
	errors,
});

const LINKS = [
	{
		id: "recurring-card",
		name: "Example Card payment",
		amountCents: -7_500,
		when: "On the 5th of every month",
	},
	{
		id: "recurring-loan",
		name: "Sample Auto Loan payment",
		amountCents: -41_500,
		when: "On the 20th of every month",
	},
] as const;

const NO_PULL = { choice: "", amountText: "", dayText: "" } as const;
const addPull = (amountText: string, dayText: string) => ({ choice: ADD_PULL, amountText, dayText });

const planFormOf = (over: Partial<PlanForm> = {}): PlanForm => ({
	mode: "new",
	name: "",
	pulls: [NO_PULL, NO_PULL],
	rolloverOrder: "smallest_balance",
	errors: {},
	...over,
});

/** Every `/gallery` state of the Debts page: both people's lists, writes and refusals, the forms and the debt management plan. */
export function debtsStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const admin = read("list", "admin");
	const member = read("list", "member");
	const first = admin.debts.find((d) => d.id === "d3");
	const editing: DebtForm | undefined =
		first === undefined
			? undefined
			: { mode: { kind: "edit", id: first.id }, input: debtFormOf(first, null), errors: {} };
	return [
		{
			title: "Debts: loading",
			node: (
				<div class="debts">
					<h2>{W.title}</h2>
					<DebtsView
						state="loading"
						message=""
						view={undefined}
						debts={[]}
						today={undefined}
						ui={ui()}
						focus={FOCUS}
						onRetry={none}
					/>
				</div>
			),
		},
		{
			title: "Debts: error with Try again",
			node: (
				<div class="debts">
					<h2>{W.title}</h2>
					<DebtsView
						state="error"
						message="Check the connection and try again."
						view={undefined}
						debts={[]}
						today={undefined}
						ui={ui()}
						focus={FOCUS}
						onRetry={none}
					/>
				</div>
			),
		},
		{ title: "Debts: none yet, the admin", node: page(read("empty", "admin")) },
		{ title: "Debts: none yet, a Member", node: page(read("empty", "member")) },
		{
			title: "Debts: the admin's list (a store deal 60 days out, every kind but one, one paid off)",
			node: page(admin),
		},
		{ title: "Debts: a Member's list (read only)", node: page(member) },
		{
			title: "Debts: a tagged card, its balance live (the admin)",
			node: page(read("tagged", "admin")),
		},
		{ title: "Debts: a tagged card, its balance live (a Member)", node: page(read("tagged", "member")) },
		{ title: "Debts: one of every kind, all active", node: page(read("kinds", "admin")) },
		{
			title: "Debts: store deal reminders at 30 days and past the deadline",
			node: page(read("promo", "admin")),
		},
		{ title: "Debts: a debt that never pays off", node: page(read("never", "member")) },
		{
			title: "Debts: with extra money a month typed",
			node: page(read("list", "member", 25_000), { extraText: "250.00" }),
		},
		{
			title: "Debts: extra money that isn't an amount",
			node: page(member, {
				extraText: "lots",
				extraProblem: "Enter an amount in dollars and cents, like 12.50.",
			}),
		},
		{
			title: "Debts: a write on its way",
			node: page(admin, { changing: "d5", notice: { kind: "working", title: W.working, lines: [] } }),
		},
		{ title: "Debts: Mark paid off asking first", node: page(admin, { confirmingPaidOff: "d5" }) },
		{
			title: "Debts: saved",
			node: page(admin, {
				notice: { kind: "saved", title: "Marked paid off. Its payment ended today.", lines: [] },
			}),
		},
		{
			title: "Debts: refused",
			node: page(admin, {
				notice: {
					kind: "refused",
					title: "This debt is already marked paid off, so it can no longer be changed.",
					lines: [],
				},
			}),
		},
		{
			title: "Debts: stale",
			node: page(admin, {
				notice: {
					kind: "stale",
					title: "This debt was changed since you opened it. Reload the page and try again.",
					lines: [],
				},
			}),
		},
		{
			title: "Debts: gone",
			node: page(admin, {
				notice: { kind: "gone", title: "That debt is not on the list any more.", lines: [] },
			}),
		},
		{
			title: "Debts: a failed call",
			node: page(admin, {
				notice: {
					kind: "problem",
					title: "Couldn't reach the server.",
					lines: ["Press Save again to retry."],
				},
			}),
		},
		{ title: "Debts: a list that may be out of date", node: page(admin, { stale: true }) },
		{
			title: "Form: Add a debt, a credit card, nothing typed",
			node: page(admin, { form: newForm(blankDebtForm()), links: LINKS }),
		},
		{
			title: "Form: every field wrong",
			node: page(admin, {
				form: newForm(typed({ name: "", balanceText: "lots", aprText: "x", minimumText: "" }), {
					name: "Type a name for this debt.",
					balance: "Enter an amount in dollars and cents, like 12.50.",
					apr: "Enter a yearly rate like 24.99 (0 if there is none).",
					minimum: "Enter the monthly payment (more than $0.00).",
				}),
				links: LINKS,
			}),
		},
		{
			title: "Form: a store deal (deadline and interest held back)",
			node: page(admin, {
				form: newForm(
					typed({ name: "Sample Sofa Deal", kind: "promo_purchase", balanceText: "900", aprText: "29.99" }),
				),
				links: LINKS,
			}),
		},
		{
			title: "Form: a loan with an end day",
			node: page(admin, { form: newForm(typed({ name: "Sample Loan", kind: "installment" })), links: LINKS }),
		},
		{
			title: "Form: money owed to a person (no rate)",
			node: page(admin, { form: newForm(typed({ name: "Uncle", kind: "informal" })), links: LINKS }),
		},
		{
			title: "Form: a payment plan (rate and end day optional)",
			node: page(admin, {
				form: newForm(typed({ name: "Sample Plan", kind: "managed_plan" })),
				links: LINKS,
			}),
		},
		{
			title: "Form: the payment link was refused by the server",
			node: page(admin, {
				form: newForm(
					typed({
						name: "Test Card",
						balanceText: "10",
						aprText: "10",
						minimumText: "5",
						recurringId: "recurring-card",
					}),
					{
						recurring: "Another debt already uses that payment.",
					},
				),
				links: LINKS,
			}),
		},
		{
			title: "Form: the Recurring items list couldn't be read",
			node: page(admin, { form: newForm(blankDebtForm()), links: "unread" }),
		},
		{
			title: "Form: a tag typed on a credit card",
			node: page(admin, {
				form: newForm(
					typed({
						name: "Example Card",
						balanceText: "2450",
						aprText: "23.99",
						minimumText: "75",
						tag: "examplecard",
					}),
				),
				links: LINKS,
			}),
		},
		{
			title: "Form: the tag is a word that means something else",
			node: page(admin, {
				form: newForm(
					typed({
						name: "Example Card",
						balanceText: "2450",
						aprText: "23.99",
						minimumText: "75",
						tag: "groceries",
					}),
					{ tag: "#groceries is already an envelope's tag, and that meaning stays. Pick another word." },
				),
				links: LINKS,
			}),
		},
		{
			title: "Form: the family loan with a tag",
			node: page(admin, {
				form: newForm(
					typed({
						name: "Uncle Fester",
						kind: "informal",
						balanceText: "500",
						tracksFamilyLoan: true,
						tag: "fester-loan",
					}),
				),
				links: LINKS,
			}),
		},
		{
			title: "Form: changing a tagged card (its balance counts the tagged lines)",
			node: (() => {
				const tagged = read("tagged", "admin").debts.find((x) => x.id === "d1");
				return tagged === undefined
					? null
					: page(read("tagged", "admin"), {
							form: { mode: { kind: "edit", id: tagged.id }, input: debtFormOf(tagged, null), errors: {} },
							links: LINKS,
						});
			})(),
		},
		{
			title: "Form: changing a debt",
			node: editing === undefined ? null : page(admin, { form: editing, links: LINKS }),
		},
		{
			title: "Debt management plan: the admin sees the plan, its debts and the debts outside it",
			node: page(read("plan", "admin"), { links: LINKS }),
		},
		{
			title: "Debt management plan: a Member reads the same, with no buttons",
			node: page(read("plan", "member")),
		},
		{ title: "Debt management plan: what the bank shows", node: page(read("planBank", "member")) },
		{ title: "Debt management plan: no bill linked yet", node: page(read("planNoBill", "admin")) },
		{
			title: "Debt management plan: one debt never pays off, so the plan never does",
			node: page(read("planNever", "member")),
		},
		{ title: "Debt management plan: no debt in it yet, the admin", node: page(read("planEmpty", "admin")) },
		{ title: "Debt management plan: no debt in it yet, a Member", node: page(read("planEmpty", "member")) },
		{
			title: "Debt management plan: every debt paid off, so it can be ended",
			node: page(read("planPaid", "admin")),
		},
		{
			title: "Debt management plan: End plan asking first",
			node: page(read("planPaid", "admin"), { confirmingEndPlan: true }),
		},
		{
			title: "Debt management plan: ending on its way",
			node: page(read("planPaid", "admin"), {
				confirmingEndPlan: true,
				planChanging: true,
				notice: { kind: "working", title: W.working, lines: [] },
			}),
		},
		{
			title: "Debt management plan: ended",
			node: page(read("list", "admin"), {
				notice: { kind: "saved", title: "The plan has ended. Its bill ended today.", lines: [] },
			}),
		},
		{
			title: "Debt management plan: end refused while a debt is still open",
			node: page(read("plan", "admin"), {
				notice: {
					kind: "refused",
					title: "To end the plan, mark every debt in it paid off first.",
					lines: [],
				},
			}),
		},
		{
			title: "Debt management plan: set up, nothing typed",
			node: page(read("list", "admin"), { planForm: planFormOf(), links: LINKS }),
		},
		{
			title: "Debt management plan: set up, the name is missing",
			node: page(read("list", "admin"), {
				planForm: planFormOf({ errors: { name: "Type a name for this plan." } }),
				links: LINKS,
			}),
		},
		{
			title: "Debt management plan: set up, the bill was refused",
			node: page(read("list", "admin"), {
				planForm: planFormOf({
					name: "Example Credit Counseling",
					pulls: [{ ...NO_PULL, choice: "recurring-card" }, NO_PULL],
					errors: { recurring: "A debt already uses that payment." },
				}),
				links: LINKS,
			}),
		},
		{
			title: "Debt management plan: changing it",
			node: page(read("plan", "admin"), {
				planForm: planFormOf({
					mode: "edit",
					name: "Example Credit Counseling",
					pulls: [
						{ ...NO_PULL, choice: "recurring-card" },
						{ ...NO_PULL, choice: "recurring-loan" },
					],
				}),
				links: LINKS,
			}),
		},
		{
			title: "Debt management plan: two new pulls typed",
			node: page(read("list", "admin"), {
				planForm: planFormOf({
					name: "Example Credit Counseling",
					pulls: [addPull("200", "5"), addPull("165", "20")],
				}),
				links: LINKS,
			}),
		},
		{
			title: "Debt management plan: the new pulls are wrong",
			node: page(read("list", "admin"), {
				planForm: planFormOf({
					name: "Example Credit Counseling",
					pulls: [addPull("lots", "40"), addPull("", "")],
					errors: {
						pullAmount1: "Enter an amount in dollars and cents, like 12.50.",
						pullDay1: "Enter a day from 1 to 31.",
						pullAmount2: "Enter an amount in dollars and cents, like 12.50.",
						pullDay2: "Enter a day from 1 to 31.",
					},
				}),
				links: LINKS,
			}),
		},
		{
			title: "Debt management plan: a linked bill that was removed",
			node: page(read("plan", "admin"), {
				planForm: planFormOf({
					mode: "edit",
					name: "Example Credit Counseling",
					pulls: [{ ...NO_PULL, choice: "recurring-old" }, NO_PULL],
				}),
				links: LINKS,
			}),
		},
		{
			title: "Form: the managed box ticked with no plan yet, so the plan is named here",
			node: page(admin, {
				form: {
					...newForm(typed({ name: "Sample Store Card", inPlan: true }), {
						planName: "Type a name for this plan.",
					}),
					namingPlan: true,
				},
				links: LINKS,
			}),
		},
		{
			title: "Form: a card with its last 4 at the bank",
			node: page(admin, {
				form: newForm(typed({ name: "Example Card", balanceText: "2450", last4: "0000" })),
				links: LINKS,
			}),
		},
		{
			title: "Form: the agency's day and date are wrong",
			node: page(read("plan", "admin"), {
				form: newForm(typed({ name: "Sample Store Card", inPlan: true, agencyDayText: "40" }), {
					agencyDay: "Enter a day from 1 to 31, or leave this blank.",
					agencyPayoffDate: "Pick a real day before 2101.",
				}),
				links: LINKS,
			}),
		},
		{
			title: "Debt management plan: the Recurring items list couldn't be read",
			node: page(read("list", "admin"), { planForm: planFormOf(), links: "unread" }),
		},
		{
			title: "Debt management plan: a save on its way",
			node: page(read("list", "admin"), {
				planForm: planFormOf({ name: "Example Credit Counseling" }),
				links: LINKS,
				planSaving: true,
				notice: { kind: "working", title: W.saving, lines: [] },
			}),
		},
		{
			title: "Form: a credit card put in the plan (the plan's rate and amount, no bill of its own)",
			node: page(read("plan", "admin"), {
				form: newForm(
					typed({
						name: "Sample Store Card",
						inPlan: true,
						balanceText: "3200",
						aprText: "8.99",
						minimumText: "120",
					}),
				),
				links: LINKS,
			}),
		},
		{
			title: "Form: a store deal can't go in the plan",
			node: page(read("plan", "admin"), {
				form: newForm(
					typed({
						name: "Sample Sofa Deal",
						kind: "promo_purchase",
						inPlan: true,
						balanceText: "900",
						aprText: "0",
					}),
					{ plan: "Only a credit card or a loan with an end day can be in a debt management plan." },
				),
				links: LINKS,
			}),
		},
		{
			title: "Form: changing a debt that is in the plan",
			node: (() => {
				const inPlan = planDebts().at(0);
				return inPlan === undefined
					? null
					: page(read("plan", "admin"), {
							form: { mode: { kind: "edit", id: inPlan.id }, input: debtFormOf(inPlan, null), errors: {} },
							links: LINKS,
						});
			})(),
		},
		{
			title: "Form: a save on its way",
			node: page(admin, {
				form: newForm(typed({ name: "Test Card", balanceText: "10", aprText: "10", minimumText: "5" })),
				links: LINKS,
				saving: true,
				notice: { kind: "working", title: W.saving, lines: [] },
			}),
		},
	];
}
