/**
 * The Retirement page's states for `/gallery`: each is the pure `RetirementView` on a made-up Addams household (read through core's own
 * `retirementPage`, so the figures and words are the real ones), with the form and the notices set by hand. Kept out of `Gallery.tsx`
 * so that file stays a list. Nothing here is real data.
 */

import {
	parseIsoDate,
	retirementPage,
	RETIREMENT_DEFAULT_ASSUMPTIONS,
	withPayContributions,
	type RetirementSnapshot,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { OpenForm } from "./pages/retirement/retirement-controller.ts";
import {
	RetirementView,
	type RetirementUi,
	type RetirementViewProps,
} from "./pages/retirement/RetirementPage.tsx";
import { RETIREMENT_WORDS as W } from "./pages/retirement/retirement-words.ts";

const d = parseIsoDate;

const household = (): RetirementSnapshot => ({
	today: d("2026-12-03"),
	people: [
		{ id: "gomez", name: "Gomez", birthMonth: "1978-04", targetAge: 65 },
		{ id: "morticia", name: "Morticia", birthMonth: "1981-10", targetAge: 65 },
	],
	accounts: [
		{
			id: "a1",
			personId: "gomez",
			name: "Sample 401(k)",
			kind: "workplace",
			ownMonthlyCents: 90_000,
			employerMonthlyCents: 30_000,
			last4: "0042",
			linked: true,
			balance: { asOf: d("2026-12-02"), cents: 12_800_000, source: "bank" },
			pay: { ownPercentBp: 600, employerPercentBp: 200, salaryCents: 18_000_000 },
		},
		{
			id: "a2",
			personId: "gomez",
			name: "Example IRA",
			kind: "ira",
			ownMonthlyCents: 50_000,
			employerMonthlyCents: 0,
			linked: false,
			balance: { asOf: d("2026-11-28"), cents: 4_200_000, source: "manual" },
		},
		{
			id: "a3",
			personId: "morticia",
			name: "Sample 403(b)",
			kind: "workplace",
			ownMonthlyCents: 60_000,
			employerMonthlyCents: 20_000,
			linked: false,
			balance: { asOf: d("2026-11-30"), cents: 9_600_000, source: "manual" },
			pay: { ownPercentBp: 600, employerPercentBp: 200, salaryCents: 12_000_000 },
		},
	],
	estimates: [
		{ personId: "gomez", enteredYear: 2026, at62Cents: 190_000, at67Cents: 270_000, at70Cents: 335_000 },
		{ personId: "morticia", enteredYear: 2026, at62Cents: 150_000, at67Cents: 210_000, at70Cents: 260_000 },
	],
	assumptions: RETIREMENT_DEFAULT_ASSUMPTIONS,
});

/** A member is never sent the last four, the percents and salary or the bank lines (the server leaves them out). */
const withoutLastFour = (s: RetirementSnapshot): RetirementSnapshot => ({
	...s,
	accounts: s.accounts.map((a) => {
		const account = { ...a };
		delete account.last4;
		delete account.pay;
		delete account.bankLines;
		return account;
	}),
});

const nothing = (s: RetirementSnapshot): RetirementSnapshot => ({
	...s,
	people: s.people.map(({ id, name }) => ({ id, name, targetAge: 65 })),
	accounts: [],
	estimates: [],
});

const none = (): void => undefined;

const ui = (over: Partial<RetirementUi> = {}): RetirementUi => ({
	form: undefined,
	saving: false,
	notice: undefined,
	confirmingRemove: undefined,
	removing: undefined,
	stale: false,
	onAge: none,
	onSaveTarget: none,
	onProfile: none,
	onAddAccount: none,
	onEditAccount: none,
	onBalance: none,
	onEstimate: none,
	onAssumptions: none,
	onField: none,
	onKind: none,
	onSave: none,
	onCancel: none,
	onGoToField: none,
	onAskRemove: none,
	onCancelRemove: none,
	onRemove: none,
	onRefresh: none,
	...over,
});

const FOCUS = { id: "status", seq: 0 } as const;

function frame(props: Partial<RetirementViewProps>): ComponentChildren {
	return (
		<div class="retirement">
			<h2>{W.title}</h2>
			<RetirementView
				state="ready"
				message=""
				view={undefined}
				thisYear={2026}
				ui={ui()}
				focus={FOCUS}
				onRetry={none}
				{...props}
			/>
		</div>
	);
}

interface Shown {
	readonly snapshot?: RetirementSnapshot;
	readonly role?: "admin" | "member";
	readonly ages?: Readonly<Record<string, number>>;
	readonly ui?: Partial<RetirementUi>;
}

function page({
	snapshot = household(),
	role = "admin",
	ages = {},
	ui: over,
}: Shown = {}): ComponentChildren {
	const seen = role === "admin" ? snapshot : withoutLastFour(snapshot);
	return frame({ view: retirementPage(seen, role, ages), ui: ui(over) });
}

const form = (open: OpenForm, over: Partial<RetirementUi> = {}): ComponentChildren =>
	page({ ui: { form: open, ...over } });

const noErrors = { errors: {}, opener: "status" } as const;

const newAccount: Extract<OpenForm, { kind: "account" }> = {
	...noErrors,
	kind: "account",
	personId: "gomez",
	input: {
		name: "",
		kind: "workplace",
		own: "",
		last4: "",
		ownPercent: "",
		employerPercent: "",
		salary: "",
		balance: "",
		asOf: "2026-12-03",
	},
};

/** Every `/gallery` state of the Retirement page: both people's views, warnings, what follows a write and the forms. */
export function retirementStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const base = household();
	return [
		{ title: "Retirement: loading", node: frame({ state: "loading" }) },
		{
			title: "Retirement: error with Try again",
			node: frame({ state: "error", message: "Check the connection and try again." }),
		},
		{ title: "Retirement: nothing entered yet, the admin", node: page({ snapshot: nothing(base) }) },
		{
			title: "Retirement: nothing entered yet, a Member",
			node: page({ snapshot: nothing(base), role: "member" }),
		},
		{ title: "Retirement: both people filled in (the admin)", node: page() },
		{ title: "Retirement: a Member's view (read only)", node: page({ role: "member" }) },
		{ title: "Retirement: a slider moved, not saved", node: page({ ages: { gomez: 58 } }) },
		{
			title: "Retirement: last year's estimates, so the January reminder shows",
			node: page({
				snapshot: {
					...base,
					today: d("2027-01-04"),
				},
			}),
		},
		{
			title: "Retirement: over a contribution limit, and balances gone stale",
			node: page({
				snapshot: {
					...base,
					accounts: base.accounts.map((a) => ({
						...a,
						...(a.id === "a1"
							? {
									ownMonthlyCents: 250_000,
									pay: { ownPercentBp: 1_500, employerPercentBp: 180, salaryCents: 20_000_000 },
								}
							: {}),
						...(a.balance === undefined ? {} : { balance: { ...a.balance, asOf: d("2026-10-01") } }),
					})),
				},
			}),
		},
		{
			title: "Retirement: percents of pay entered, no salary yet",
			node: page({
				snapshot: {
					...base,
					accounts: base.accounts.map((a) =>
						a.id === "a1"
							? withPayContributions({ ...a, pay: { ownPercentBp: 600, employerPercentBp: 200 } })
							: a,
					),
				},
			}),
		},
		{
			title: "Retirement: a birth month, a balance and an estimate missing",
			node: page({
				snapshot: {
					...base,
					people: base.people.map((p) =>
						p.id === "morticia" ? { id: p.id, name: p.name, targetAge: p.targetAge } : p,
					),
					accounts: base.accounts.map((a) => {
						if (a.id !== "a2") return a;
						const rest = { ...a };
						delete rest.balance;
						return rest;
					}),
					estimates: base.estimates.filter((e) => e.personId !== "gomez"),
				},
			}),
		},
		{
			title: "Retirement: a 401(k) read from the bank, with its lines, percents and salary",
			node: page({
				snapshot: {
					...base,
					accounts: base.accounts.map((a) =>
						a.id === "a1"
							? {
									...a,
									deposits: {
										since: d("2026-09-01"),
										soFarCents: 360_000,
										monthly: { cents: 120_000, ownCents: 90_000, fromMonth: "2026-09", toMonth: "2026-11" },
									},
									pay: { ownPercentBp: 600, employerPercentBp: 200, salaryCents: 18_000_000 },
									bankLines: [
										{ day: d("2026-11-30"), cents: 45_000, text: "Employee contribution", counted: true },
										{ day: d("2026-11-30"), cents: 15_000, text: "Employer match", counted: true },
										{ day: d("2026-11-20"), cents: 3_210, text: "Dividend reinvestment", counted: false },
										{ day: d("2026-11-02"), cents: -1_200, text: "Plan fee", counted: false },
									],
								}
							: a.id === "a3"
								? { ...a, deposits: { since: d("2026-12-01"), soFarCents: 0 } }
								: a,
					),
				},
			}),
		},
		{ title: "Retirement: Remove asking first", node: page({ ui: { confirmingRemove: "a2" } }) },
		{
			title: "Retirement: a write on its way",
			node: page({
				ui: {
					confirmingRemove: "a2",
					removing: "a2",
					notice: { kind: "working", title: W.working, lines: [] },
				},
			}),
		},
		{
			title: "Retirement: saved",
			node: page({ ui: { notice: { kind: "saved", title: "Saved.", lines: [] } } }),
		},
		{
			title: "Retirement: refused",
			node: page({
				ui: {
					notice: { kind: "refused", title: "A person can have at most 20 accounts.", lines: [] },
				},
			}),
		},
		{
			title: "Retirement: changed since it was opened",
			node: page({
				ui: {
					notice: {
						kind: "stale",
						title: "This was changed since you opened it. Reload the page and try again.",
						lines: [],
					},
				},
			}),
		},
		{
			title: "Retirement: an account that is gone",
			node: page({
				ui: { notice: { kind: "gone", title: "That account is not on the list any more.", lines: [] } },
			}),
		},
		{
			title: "Retirement: a failed call",
			node: page({
				ui: {
					notice: {
						kind: "problem",
						title: "Couldn't reach the server.",
						lines: ["Press Save again to retry."],
					},
				},
			}),
		},
		{ title: "Retirement: figures that may be out of date", node: page({ ui: { stale: true } }) },
		{
			title: "Form: a birth month",
			node: form({
				...noErrors,
				kind: "profile",
				personId: "gomez",
				input: { month: "04", year: "1978" },
			}),
		},
		{ title: "Form: a new account, nothing typed", node: form(newAccount) },
		{
			title: "Form: every field of a new account wrong",
			node: form({
				...newAccount,
				input: {
					...newAccount.input,
					ownPercent: "six",
					salary: "lots",
					last4: "12",
					balance: "?",
					asOf: "",
				},
				errors: {
					name: "Enter a name.",
					ownPercent: "Enter a percent, like 6 or 4.5.",
					salary: "Enter an amount in dollars and cents, like 12.50.",
					last4: "Enter the last 4 digits, or leave this blank.",
					balance: "Enter an amount in dollars and cents, like 12.50.",
					asOf: "Choose a day that is today or earlier, from 2000 on.",
				},
			}),
		},
		{
			title: "Form: changing an IRA (no employer money)",
			node: form({
				...noErrors,
				kind: "account",
				personId: "gomez",
				accountId: "a2",
				input: {
					name: "Example IRA",
					kind: "ira",
					own: "500.00",
					last4: "",
					ownPercent: "",
					employerPercent: "",
					salary: "",
					balance: "",
					asOf: "",
				},
			}),
		},
		{
			title: "Form: this month's balance",
			node: form({
				...noErrors,
				kind: "balance",
				accountId: "a1",
				input: { balance: "", asOf: "2026-12-03" },
			}),
		},
		{
			title: "Form: Social Security estimates, out of order",
			node: form({
				...noErrors,
				kind: "estimate",
				personId: "morticia",
				input: { at62: "2100.00", at67: "1500.00", at70: "2600.00" },
				errors: { at67: "The amount at 67 can't be less than the amount at 62." },
			}),
		},
		{
			title: "Form: the assumptions, a save on its way",
			node: form(
				{
					...noErrors,
					kind: "assumptions",
					input: { growth: "5", spread: "2", withdrawal: "4", ssLow: "78" },
				},
				{ saving: true, notice: { kind: "working", title: W.saving, lines: [] } },
			),
		},
	];
}
