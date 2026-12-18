/**
 * The Debts page's states for `/gallery`: each is the pure `DebtsView` on the made-up Addams debts (read through core's own view
 * models, so the words are the real ones), with the form and the notices set by hand. Kept out of `Gallery.tsx` so that file stays a
 * list. Nothing here is real data.
 */

import { debtsPage, parseIsoDate, type Debt, type DebtsPage, type IsoDate } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { DebtForm } from "./pages/debts/debts-controller.ts";
import { blankDebtForm, debtFormOf, type DebtFormInput } from "./pages/debts/debts-form.ts";
import { DebtsView, type DebtsUi } from "./pages/debts/DebtsPage.tsx";
import { DEBTS_WORDS as W } from "./pages/debts/debts-words.ts";

const d = parseIsoDate;
const demoToday: IsoDate = d("2026-12-03");
const addDays = (n: number): IsoDate => {
	const base = new Date(Date.UTC(2026, 11, 3 + n));
	return d(base.toISOString().slice(0, 10));
};

type DebtsScenario = "list" | "empty" | "promo" | "never" | "kinds";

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
} {
	const all = base();
	switch (scenario) {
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
	...over,
});

const FOCUS = { id: "status", seq: 0 } as const;

interface Read {
	readonly view: DebtsPage;
	readonly debts: readonly Debt[];
}

function read(scenario: DebtsScenario, role: "admin" | "member", extraCents = 0): Read {
	const { debts, paychecksLeft } = debtsScenario(scenario);
	return { view: debtsPage({ today: demoToday, debts, extraCents, paychecksLeft }, role), debts };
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
	{ id: "recurring-card", name: "Example Card payment" },
	{ id: "recurring-loan", name: "Sample Auto Loan payment" },
] as const;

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
			title: "Form: changing a debt",
			node: editing === undefined ? null : page(admin, { form: editing, links: LINKS }),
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
