/**
 * The Taxes page's states for `/gallery`: each is the pure `TaxesView` on made-up Addams forms (read through core's own `taxesPage`, so
 * the words are the real ones), with the open form and the notices set by hand. Kept out of `Gallery.tsx` so that file stays a list.
 * Nothing here is real data: every name, employer and amount is made up, and employer numbers are built from parts.
 */

import {
	parseIsoDate,
	taxesPage,
	TAX_FORM_KINDS,
	TAX_FORM_WORDS,
	type IsoDate,
	type TaxesPage,
	type TaxFormKind,
	type TaxItem,
	type TaxPerson,
	type TaxValues,
} from "@home-budget/core";
import type { TaxPrefillResult as PrefillResult } from "@home-budget/core/wire";
import type { ComponentChildren } from "preact";
import type { PrefillState, Screen } from "./pages/taxes/taxes-controller.ts";
import { blankTaxDraft, blankTaxItemForm, taxDraftOf, taxItemFormOf } from "./pages/taxes/taxes-form.ts";
import { TaxesView, type TaxesUi } from "./pages/taxes/TaxesPage.tsx";
import { TAXES_WORDS as W } from "./pages/taxes/taxes-words.ts";

const d = parseIsoDate;
const PEOPLE: readonly TaxPerson[] = [
	{ id: "gomez", name: "Gomez" },
	{ id: "morticia", name: "Morticia" },
];

/** What a Social Security number looks like, built from parts (the page refuses it everywhere); shown only to draw its refusal. */
const ssnShape = ["123", "45", "6789"].join("-");

/** A made-up employer number, built from two parts so no digit run sits in the source. */
const ein = (head: string, tail: string): string => `${head}-${tail}`;

const w2Values: TaxValues = {
	kind: "w2",
	employerName: "Example Works",
	employerEin: ein("12", "3450001"),
	wagesCents: 9_100_000,
	federalWithheldCents: 910_000,
	ssWagesCents: 9_100_000,
	ssWithheldCents: 564_200,
	medicareWagesCents: 9_100_000,
	medicareWithheldCents: 131_950,
	box12: [{ code: "D", cents: 620_000 }],
	stateWagesCents: 9_100_000,
	stateWithheldCents: 330_000,
};

const base = { whereItLives: "Filen, Taxes folder", carriedFrom: true } as const;

function items(): readonly TaxItem[] {
	return [
		{
			...base,
			id: "t1",
			formKind: "w2",
			label: "Example Works",
			holder: "gomez",
			status: "entered",
			values: w2Values,
		},
		{ ...base, id: "t2", formKind: "w2", label: "Sample Bakery", holder: "morticia", status: "received" },
		{
			...base,
			id: "t3",
			formKind: "1099-int",
			label: "Example Savings",
			holder: "household",
			status: "entered",
			values: {
				kind: "1099-int",
				payerName: "Example Savings",
				interestCents: 41_200,
				federalWithheldCents: 0,
			},
		},
		{
			...base,
			id: "t4",
			formKind: "1099-r",
			label: "Sample Retirement Plan",
			holder: "gomez",
			status: "expected",
		},
		{
			...base,
			id: "t5",
			formKind: "5498",
			label: "Sample IRA Trustee",
			holder: "gomez",
			status: "received",
			values: {
				kind: "5498",
				trusteeName: "Sample IRA Trustee",
				iraContributionsCents: 650_000,
				fairMarketValueCents: 5_600_000,
			},
		},
		{
			id: "t6",
			formKind: "childcare",
			label: "Sample Daycare",
			holder: "household",
			status: "expected",
			whereItLives: "",
			carriedFrom: false,
		},
	];
}

type Scenario = "list" | "none" | "empty" | "done" | "refund" | "owed" | "care" | "aside" | "old";

function pageOf(scenario: Scenario, role: "admin" | "member", today: IsoDate = d("2026-02-20")): TaxesPage {
	const all = items();
	switch (scenario) {
		case "none":
			return taxesPage({ years: [], people: PEOPLE }, role, today);
		case "aside":
		case "old": {
			// A year that is set aside: 2024 is too young to delete; 2019 is more than four tax years old.
			const taxYear = scenario === "old" ? 2019 : 2024;
			return taxesPage(
				{
					years: [2025],
					archivedYears: [2024, 2019],
					year: { taxYear, archived: true, items: all.slice(0, 4) },
					people: PEOPLE,
				},
				role,
				today,
			);
		}
		case "empty":
			return taxesPage({ years: [2025], year: { taxYear: 2025, items: [] }, people: PEOPLE }, role, today);
		case "done":
			return taxesPage(
				{
					years: [2025],
					year: {
						taxYear: 2025,
						items: all
							.filter((item) => item.values !== undefined)
							.map((item) => ({ ...item, status: "entered" })),
					},
					people: PEOPLE,
				},
				role,
				today,
			);
		case "list":
		case "refund":
		case "owed":
		case "care": {
			const typed =
				scenario === "refund"
					? { result: { kind: "refund", cents: 142_500 } as const }
					: scenario === "owed"
						? { result: { kind: "owed", cents: 38_000 } as const }
						: {};
			// A childcare form saved and entered with no provider tax ID: it still counts as entered, and warns.
			const care: TaxItem = {
				...base,
				id: "t7",
				formKind: "childcare",
				label: "Sample After-School Care",
				holder: "household",
				status: "entered",
				values: {
					kind: "childcare",
					providerName: "Sample After-School Care",
					providerTaxId: "",
					amountPaidCents: 240_000,
					childLabel: "Wednesday",
				},
			};
			return taxesPage(
				{
					years: [2025, 2024],
					year: {
						taxYear: 2025,
						appointmentDate: d("2026-03-05"),
						items: scenario === "care" ? [...all, care] : all,
						priorItems: all.slice(0, 5),
						...typed,
					},
					people: PEOPLE,
				},
				role,
				today,
			);
		}
	}
}

const none = (): void => undefined;
const LIST: Screen = { kind: "list" };

const ui = (over: Partial<TaxesUi> = {}): TaxesUi => ({
	screen: LIST,
	working: undefined,
	people: PEOPLE,
	notice: undefined,
	confirmingRemove: undefined,
	confirmingDelete: false,
	stale: false,
	onShowYear: none,
	onAdd: none,
	onEnterNumbers: none,
	onEditItem: none,
	onStartYear: none,
	onChangeAppointment: none,
	onChangeResult: none,
	onMove: none,
	onAskRemove: none,
	onCancelRemove: none,
	onRemove: none,
	onSetAside: none,
	onBringBack: none,
	onAskDelete: none,
	onCancelDelete: none,
	onDeleteYear: none,
	onCopy: none,
	onRefresh: none,
	onValue: none,
	onCode: none,
	onAddCode: none,
	onRemoveCode: none,
	onItemField: none,
	onAppointment: none,
	onResultKind: none,
	onResultAmount: none,
	onSaveResult: none,
	onClearResult: none,
	onSaveValues: none,
	onSaveItem: none,
	onSaveYear: none,
	onSaveAppointment: none,
	onCancel: none,
	onGoToField: none,
	...over,
});

const FOCUS = { id: "status", seq: 0 } as const;

function show(
	view: TaxesPage | undefined,
	over: Partial<TaxesUi> = {},
	state: "loading" | "error" | "ready" = "ready",
): ComponentChildren {
	return (
		<div class="taxes">
			<h2>{W.title}</h2>
			<TaxesView
				state={state}
				message={state === "error" ? "Check the connection and try again." : ""}
				view={view}
				ui={ui(over)}
				focus={FOCUS}
				onRetry={none}
			/>
		</div>
	);
}

const valuesScreen = (
	kind: TaxFormKind,
	draft = blankTaxDraft(),
	errors: Extract<Screen, { kind: "values" }>["errors"] = {},
): Screen => ({
	kind: "values",
	id: "t-form",
	formKind: kind,
	label: `Sample ${TAX_FORM_WORDS[kind].short}`,
	draft,
	errors,
});

const SUGGESTION = {
	kind: "proposal",
	taxYear: 2025,
	proposals: [
		{
			formKind: "childcare",
			fieldKey: "amountPaidCents",
			label: "Amount paid for child care",
			names: [
				{ ref: "n1", name: "Little Lynx Day Care", count: 6, totalCents: 312_000 },
				{ ref: "n2", name: "Summer Day Camp Cobweb", count: 1, totalCents: 45_000 },
			],
			totalCents: 357_000,
		},
	],
	dropped: 0,
	looked: 120,
	omitted: 14,
} as const;

/** The "Suggest from my spending" box on a childcare form, in each state it can be in. */
function suggestStates(
	view: TaxesPage | undefined,
): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const box = (title: string, state: PrefillState, draft = blankTaxDraft()) => ({
		title: `Form: childcare numbers, Bob's suggestion ${title}`,
		node: show(view, {
			screen: valuesScreen("childcare", draft),
			prefill: { state, onSuggest: none, onTick: none, onUse: none },
		}),
	});
	const done = (result: PrefillResult, ticked: readonly string[], used = false): PrefillState => ({
		kind: "done",
		result,
		ticked: new Set(ticked),
		used,
	});
	return [
		box("not asked yet", { kind: "idle" }),
		box("while Bob reads", { kind: "working" }),
		box("with both places ticked", done(SUGGESTION, ["n1", "n2"])),
		box("with one place unticked", done(SUGGESTION, ["n1"])),
		box(
			"used (the box is filled, not saved)",
			done(SUGGESTION, ["n1", "n2"], true),
			taxDraftOf("childcare", {
				kind: "childcare",
				providerName: "",
				providerTaxId: "",
				amountPaidCents: 357_000,
				childLabel: "",
			}),
		),
		box(
			"when Bob is resting",
			done(
				{
					kind: "resting",
					text: "I'm resting for now: the model shares a daily allowance, and today's is used up. It starts over at 7:00 PM today. You can still type the amounts yourself.",
					back: "2026-12-04T01:00:00.000Z",
				},
				[],
			),
		),
		box(
			"with no model",
			done(
				{
					kind: "unavailable",
					text: "Bob's model isn't available right now, so there is nothing to suggest. Nothing was changed. Try again later.",
				},
				[],
			),
		),
		box(
			"with nothing that fits",
			done({ kind: "proposal", taxYear: 2025, proposals: [], dropped: 0, looked: 40, omitted: 0 }, []),
		),
		box("when the call failed", { kind: "problem" }),
	];
}

/** Every `/gallery` state of the Taxes page: both people's views of a tax year, what follows a write and the forms. */
export function taxesStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const admin = pageOf("list", "admin");
	const member = pageOf("list", "member");
	const first = items().at(0);
	const second = items().at(1);
	return [
		{ title: "Taxes: loading", node: show(undefined, {}, "loading") },
		{ title: "Taxes: error with Try again", node: show(undefined, {}, "error") },
		{ title: "Taxes: no year yet, the admin (offered the start)", node: show(pageOf("none", "admin")) },
		{ title: "Taxes: no year yet, a Member", node: show(pageOf("none", "member")) },
		{ title: "Taxes: a year with no forms, the admin", node: show(pageOf("empty", "admin")) },
		{ title: "Taxes: a year with no forms, a Member", node: show(pageOf("empty", "member")) },
		{ title: "Taxes: the admin's list (reminders, every status, the worksheet)", node: show(admin) },
		{ title: "Taxes: a Member's list (read only: no numbers, no worksheet)", node: show(member) },
		{
			title: "Taxes: a year set aside, the admin (read only; bring it back, delete blocked as too young)",
			node: show(pageOf("aside", "admin")),
		},
		{
			title: "Taxes: a year set aside, a Member (read only, no buttons)",
			node: show(pageOf("aside", "member")),
		},
		{
			title: "Taxes: a year set aside and old enough to delete, the admin",
			node: show(pageOf("old", "admin")),
		},
		{
			title: "Taxes: deleting a year asks first (plain words)",
			node: show(pageOf("old", "admin"), { confirmingDelete: true }),
		},
		{ title: "Taxes: a refund typed, the admin", node: show(pageOf("refund", "admin")) },
		{ title: "Taxes: a refund typed, a Member", node: show(pageOf("refund", "member")) },
		{ title: "Taxes: an amount owed typed, the admin", node: show(pageOf("owed", "admin")) },
		{ title: "Taxes: an amount owed typed, a Member", node: show(pageOf("owed", "member")) },
		{
			title: "Taxes: a childcare form with no provider tax ID (card and worksheet row warn), the admin",
			node: show(pageOf("care", "admin")),
		},
		{
			title: "Taxes: a childcare form with no provider tax ID, a Member (the warning, no worksheet)",
			node: show(pageOf("care", "member")),
		},
		{ title: "Taxes: every form entered", node: show(pageOf("done", "admin", d("2026-02-20"))) },
		{
			title: "Taxes: reminders overdue (the missing-forms check, three weeks late)",
			node: show(pageOf("list", "admin", d("2026-03-10"))),
		},
		{
			title: "Taxes: a week before the appointment",
			node: show(pageOf("list", "admin", d("2026-02-27"))),
		},
		{ title: "Taxes: January kickoff", node: show(pageOf("list", "admin", d("2026-01-03"))) },
		{
			title: "Taxes: a write on its way",
			node: show(admin, {
				working: "move:t2:entered",
				notice: { kind: "working", title: W.working, lines: [] },
			}),
		},
		{ title: "Taxes: removing a form asks first", node: show(admin, { confirmingRemove: "t4" }) },
		{ title: "Taxes: saved", node: show(admin, { notice: { kind: "saved", title: "Saved.", lines: [] } }) },
		{
			title: "Taxes: refused (entering without numbers)",
			node: show(admin, {
				notice: {
					kind: "refused",
					title: "Some of what you entered needs another look.",
					lines: ["Save the numbers from the form before marking it entered."],
				},
			}),
		},
		{
			title: "Taxes: stale",
			node: show(admin, {
				notice: {
					kind: "stale",
					title: "This form was changed since you opened it. Reload the page and try again.",
					lines: [],
				},
			}),
		},
		{
			title: "Taxes: gone",
			node: show(admin, {
				notice: { kind: "gone", title: "That form is not on the list any more.", lines: [] },
			}),
		},
		{
			title: "Taxes: a failed call",
			node: show(admin, {
				notice: { kind: "problem", title: "Couldn't reach the server.", lines: ["Press it again to retry."] },
			}),
		},
		{ title: "Taxes: a list that may be out of date", node: show(admin, { stale: true }) },
		{
			title: "Taxes: copied a worksheet line",
			node: show(admin, {
				notice: { kind: "saved", title: W.copied("Box 1: Wages, tips, other compensation"), lines: [] },
			}),
		},
		...TAX_FORM_KINDS.map((kind) => ({
			title: `Form: numbers from a ${TAX_FORM_WORDS[kind].short}, nothing typed`,
			node: show(admin, { screen: valuesScreen(kind) }),
		})),
		...suggestStates(admin),
		{
			title: "Form: a W-2 with saved numbers and its box 12 line",
			node: show(admin, { screen: valuesScreen("w2", taxDraftOf("w2", w2Values)) }),
		},
		{
			title: "Form: a W-2 with every kind of mistake",
			node: show(admin, {
				screen: valuesScreen(
					"w2",
					{
						texts: { employerName: "", employerEin: ssnShape, wagesCents: "lots" },
						box12: [{ code: "D1", amountText: "x" }],
					},
					{
						employerName: "Type the employer's name.",
						employerEin: "That looks like a Social Security number. Never type one here.",
						box1: "Enter an amount in dollars and cents, like 12.50.",
						box12: "A code is one or two letters, like D or DD.",
					},
				),
			}),
		},
		{
			title: "Form: a refused save names a box",
			node: show(admin, {
				screen: valuesScreen(
					"ne-vehicle-tax",
					{ texts: { totalPaidCents: "100", taxPortionCents: "200" }, box12: [] },
					{
						taxPortion: "The part that is tax can't be more than the total paid.",
					},
				),
			}),
		},
		{
			title: "Form: add a form",
			node: show(admin, {
				screen: { kind: "item", mode: { kind: "new" }, input: blankTaxItemForm(), errors: {} },
			}),
		},
		{
			title: "Form: add a form, every field wrong",
			node: show(admin, {
				screen: {
					kind: "item",
					mode: { kind: "new" },
					input: { ...blankTaxItemForm(), holder: "nobody" },
					errors: {
						label: "Type a name for this form, like the employer's name.",
						holder: "Pick whose form this is, or the household.",
					},
				},
			}),
		},
		{
			title: "Form: change a form's details (its kind is fixed)",
			node:
				second === undefined
					? null
					: show(admin, {
							screen: {
								kind: "item",
								mode: { kind: "edit", id: second.id },
								input: taxItemFormOf(second),
								errors: {},
							},
						}),
		},
		{
			title: "Form: start the next tax year",
			node: show(pageOf("list", "admin", d("2027-01-04")), {
				screen: { kind: "year", taxYear: 2026, appointment: "", errors: {} },
			}),
		},
		{
			title: "Form: type the result of the return",
			node: show(admin, {
				screen: {
					kind: "result",
					taxYear: 2025,
					resultKind: "",
					amountText: "",
					hasResult: false,
					errors: {},
				},
			}),
		},
		{
			title: "Form: change or clear the result",
			node: show(pageOf("owed", "admin"), {
				screen: {
					kind: "result",
					taxYear: 2025,
					resultKind: "owed",
					amountText: "380.00",
					hasResult: true,
					errors: {},
				},
			}),
		},
		{
			title: "Form: the result is refused",
			node: show(admin, {
				screen: {
					kind: "result",
					taxYear: 2025,
					resultKind: "",
					amountText: "lots",
					hasResult: false,
					errors: {
						resultKind: "Say whether it is a refund or an amount owed.",
						resultAmount: "Enter an amount in dollars and cents, like 12.50.",
					},
				},
			}),
		},
		{
			title: "Form: the appointment is refused",
			node: show(admin, {
				screen: {
					kind: "appointment",
					taxYear: 2025,
					appointment: "2025-03-05",
					errors: { appointmentDate: "Pick a day in 2026, the year the return is filed." },
				},
			}),
		},
		{
			title: "Form: a save on its way",
			node:
				first === undefined
					? null
					: show(admin, {
							screen: valuesScreen("w2", taxDraftOf("w2", w2Values)),
							working: "values:t-form",
							notice: { kind: "working", title: W.saving, lines: [] },
						}),
		},
	];
}
