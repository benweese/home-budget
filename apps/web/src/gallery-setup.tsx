/**
 * The Household setup wizard's states for `/gallery`: each is the pure `SetupView` (or the banner) on made-up data, with what is
 * typed, said and asked set by hand. The household is made-up (Sample One and Sample Two); the progress and the fields come from
 * core's own functions, so a gallery state can't say what the wizard would not. Kept out of `Gallery.tsx` so that file stays a list.
 */

import {
	parseIsoDate,
	settingsSnapshotOf,
	setupBannerWords,
	setupFactsOf,
	setupProgress,
	setupSettingFields,
	blankEnvelopeStepInput,
	blankPaydayInput,
	type EnvelopesSnapshot,
	type RecurringSnapshot,
	type SetupStepId,
} from "@home-budget/core";
import type { SimplefinStatus } from "@home-budget/core/wire";
import type { ComponentChildren } from "preact";
import { SetupBannerView } from "./pages/setup/SetupBanner.tsx";
import { NotForYou, SetupView } from "./pages/setup/SetupPage.tsx";
import type { SetupModel, SetupUi } from "./pages/setup/setup-model.ts";
import { SETUP_WORDS } from "./pages/setup/setup-words.ts";
import type { SettingsUi } from "./pages/settings/SettingsPage.tsx";

const d = parseIsoDate;
const TODAY = d("2026-12-03");
const PEOPLE = [
	{ value: "sample-1", label: "Sample One" },
	{ value: "sample-2", label: "Sample Two" },
];

const row = (key: string, value: string) => ({ key, effectiveFrom: d("2026-01-01"), value, label: key });
const OTHER_ROWS = [
	row("family_loan_owed", "0"),
	row("mortgage_words", '["mortgage"]'),
	row("paycheck_words", '["payroll"]'),
	row("virtual_card_owner", "sample-1"),
	row("reconcile_mode", "dry-run"),
	row("roll_cap_days", "3"),
	row("bank_virtual_card_start", "x"),
	row("bank_virtual_card_marker", "y"),
	row("bank_debit_leads", '["a"]'),
	row("bank_card_word", "Card"),
	row("bank_place_codes", '["NY"]'),
	row("bank_transfer_words", '["transfer"]'),
];
const SET_ROWS = [row("time_zone", "America/New_York"), row("cushion", "50000"), row("escrow", "150000")];

const settingsOf = (rows: ReturnType<typeof row>[]) =>
	settingsSnapshotOf({ today: TODAY, timeZone: "America/New_York", people: PEOPLE, rows });

const weekly = (id: string, name: string, cents: number | null): EnvelopesSnapshot["envelopes"][number] => ({
	id,
	hidden: false,
	name,
	tag: id,
	kind: "budget",
	builtIn: true,
	cadence: "weekly",
	start: null,
	end: null,
	amountCents: cents,
	spentCents: 0,
	leftCents: cents,
	closedOn: null,
	private: false,
	mine: true,
	madeBy: "Sample One",
	version: 0,
	fund: null,
});
const envelopesOf = (amounts: readonly (number | null)[]): EnvelopesSnapshot => ({
	today: TODAY,
	taken: [],
	envelopes: [
		weekly("groceries", "Groceries", amounts[0] ?? null),
		weekly("shopping", "Shopping", amounts[1] ?? null),
		weekly("eatingout", "Eating out", amounts[2] ?? null),
	],
});
const PAYCHECK: RecurringSnapshot = {
	today: TODAY,
	items: [
		{
			id: "pay-1",
			name: "Sample One paycheck",
			amountCents: 210_000,
			kind: "income",
			paycheck: "paycheck",
			schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
			entriesAhead: 2,
		},
	],
};
const NO_PAYCHECK: RecurringSnapshot = { today: TODAY, items: [] };

const BANK_OFF: SimplefinStatus = {
	connected: false,
	key: "ready",
	unreadable: false,
	lastTestAt: null,
	needsRelogin: false,
};

const BANK_UI: SettingsUi = {
	token: "",
	tokenError: undefined,
	connecting: false,
	disconnecting: false,
	confirming: false,
	notice: undefined,
	noticeFrom: "connect",
	onToken: () => {},
	onConnect: () => {},
	onAskDisconnect: () => {},
	onCancelDisconnect: () => {},
	onDisconnect: () => {},
};

const UI: SetupUi = {
	onGo: () => {},
	onBack: () => {},
	onNext: () => {},
	onSavePhoneNext: () => {},
	onSaveSettingsNext: () => {},
	onAddPayday: () => {},
	onSaveWeekly: () => {},
	onAddEnvelope: () => {},
	onSkipEnvelopes: () => {},
	onStarter: () => {},
	onPhone: () => {},
	onPayday: () => {},
	onWeekly: () => {},
	onEnvelope: () => {},
	onSetting: () => {},
	onPick: () => {},
};

interface Household {
	readonly bank?: SimplefinStatus;
	readonly recurring?: RecurringSnapshot;
	readonly weeklyAmounts?: readonly (number | null)[];
	readonly set?: boolean;
	/** False: the other required settings (outside the wizard's three) have no value either, as on a new database. */
	readonly others?: boolean;
	readonly custom?: number;
}

const rowsOf = (house: Household) => [
	...(house.set === true ? SET_ROWS : []),
	...(house.others === false ? [] : OTHER_ROWS),
];

/** A model for a household in some state at one step, with anything else set by hand. */
function model(step: SetupStepId, house: Household = {}, over: Partial<SetupModel> = {}): SetupModel {
	const settings = settingsOf(rowsOf(house));
	const recurring = house.recurring ?? NO_PAYCHECK;
	const envelopes = envelopesOf(house.weeklyAmounts ?? [null, null, null]);
	const bank = house.bank ?? BANK_OFF;
	const facts = setupFactsOf({ settings, recurring, envelopes, bank });
	const fields = (keys: readonly string[]) =>
		setupSettingFields(settings, keys).map((field) => ({ field, value: field.value, error: undefined }));
	const phone = fields(["admin_phone"]).at(0);
	if (phone === undefined) throw new Error("no phone field");
	return {
		step,
		progress: setupProgress(facts),
		people: [
			{ id: "sample-1", name: "Sample One", avatar: "badge-3", you: true },
			{ id: "sample-2", name: "Sample Two", avatar: null, you: false },
		],
		choices: PEOPLE,
		phone,
		bank: {
			status: bank,
			loading: false,
			error: undefined,
			ui: BANK_UI,
			focus: { id: "status", seq: 0 },
			onRetry: () => {},
		},
		paychecks: facts.paychecks,
		payday: { input: blankPaydayInput("sample-1"), errors: {} },
		weekly: envelopes.envelopes.map((e) => ({
			id: e.id,
			name: e.name ?? "",
			cents: e.amountCents,
			value: e.amountCents === null ? "" : `${String(Math.floor(e.amountCents / 100))}.00`,
			error: undefined,
		})),
		customCount: house.custom ?? 0,
		envelope: { input: blankEnvelopeStepInput(TODAY), errors: {} },
		settings: fields([
			"time_zone",
			"cushion",
			"escrow",
			"sales_tax_place",
			"discord_user_admin",
			"discord_user_member",
		]),
		otherMissing: facts.otherMissing,
		notice: undefined,
		saving: false,
		stale: false,
		...over,
	};
}

const FOCUS = { id: "heading", seq: 0 } as const;

const view = (
	m: SetupModel | undefined,
	state: "loading" | "error" | "ready" = "ready",
): ComponentChildren => (
	<SetupView
		state={state}
		message={
			state === "error" ? "Can't load the setup steps right now. Check the connection and try again." : ""
		}
		model={m}
		ui={UI}
		focus={FOCUS}
		onRetry={() => {}}
	/>
);

const DONE: Household = {
	bank: { ...BANK_OFF, connected: true },
	recurring: PAYCHECK,
	weeklyAmounts: [22_500, 9_000, 7_500],
	set: true,
	custom: 1,
};

const settingsWith = (m: SetupModel, errors: Readonly<Record<string, string>>): SetupModel => ({
	...m,
	settings: m.settings.map((s) => ({ ...s, error: errors[s.field.key] })),
});

/** Every state, in the order the gallery shows them: a caption and the wizard in that state. */
export const setupStates = (): readonly (readonly [string, ComponentChildren])[] => [
	["Loading", view(undefined, "loading")],
	["Couldn't load", view(undefined, "error")],
	["Step 1, a new household: one step done", view(model("welcome"))],
	["Step 1, everything done", view(model("welcome", DONE))],
	[
		"Step 1, a phone number that isn't one",
		view(
			model(
				"welcome",
				{},
				(() => {
					const base = model("welcome");
					return {
						phone: {
							...base.phone,
							value: "12",
							error: "That isn't a phone number: use 7 to 15 digits, with an optional + at the start.",
						},
					};
				})(),
			),
		),
	],
	["Step 2, the bank is not connected", view(model("bank"))],
	["Step 2, the bank is connected", view(model("bank", { bank: { ...BANK_OFF, connected: true } }))],
	["Step 2, the app's key is missing", view(model("bank", { bank: { ...BANK_OFF, key: "missing" } }))],
	["Step 3, no paycheck yet", view(model("paydays"))],
	["Step 3, one paycheck saved", view(model("paydays", { recurring: PAYCHECK }))],
	[
		"Step 3, one mistake",
		view(
			model(
				"paydays",
				{},
				{
					payday: {
						input: { ...blankPaydayInput("sample-1"), next: "2026-12-11", amount: "abc" },
						errors: { amount: "Enter an amount in dollars and cents, like 12.50." },
					},
				},
			),
		),
	],
	[
		"Step 3, several mistakes",
		view(
			model(
				"paydays",
				{},
				{
					payday: {
						input: blankPaydayInput(""),
						errors: {
							who: "Pick who gets this paycheck.",
							next: "Pick the next payday.",
							amount: "Enter an amount in dollars and cents, like 12.50.",
						},
					},
				},
			),
		),
	],
	[
		"Step 3, a paycheck was just added",
		view(
			model(
				"paydays",
				{ recurring: PAYCHECK },
				{
					notice: {
						kind: "saved",
						title: "Paycheck added",
						lines: ["Added. Sample One paycheck: Every 2 weeks on Friday, $2,100.00."],
					},
				},
			),
		),
	],
	["Step 4, no weekly amount yet", view(model("envelopes"))],
	["Step 4, weekly amounts set, one envelope of the household's own", view(model("envelopes", DONE))],
	[
		"Step 4, a mistake on a weekly amount and on the envelope",
		view(
			(() => {
				const base = model("envelopes");
				return {
					...base,
					weekly: base.weekly.map((w) =>
						w.id === "shopping"
							? { ...w, value: "abc", error: "Enter an amount in dollars and cents, like 12.50." }
							: w,
					),
					envelope: {
						input: { ...base.envelope.input, name: "Summer trip", total: "" },
						errors: { total: "Enter an amount in dollars and cents, like 12.50." },
					},
				};
			})(),
		),
	],
	["Step 5, nothing set", view(model("settings"))],
	[
		"Step 5, mistakes",
		view(
			settingsWith(model("settings"), {
				time_zone: "That isn't a time zone the app knows. Use a name like America/New_York.",
				cushion: "Enter an amount in dollars and cents, like 12.50.",
			}),
		),
	],
	["Step 5, everything set", view(model("settings", DONE))],
	["Step 6, still to do", view(model("done"))],
	["Step 6, complete", view(model("done", DONE))],
	[
		"Step 6, all five steps done but other settings still need a value",
		view(model("done", { ...DONE, others: false })),
	],
	[
		"Saving",
		view(model("settings", {}, { saving: true, notice: { kind: "working", title: "Saving…", lines: [] } })),
	],
	[
		"Saved",
		view(
			model("settings", DONE, {
				notice: { kind: "saved", title: "Settings saved", lines: ["Cushion is now $500.00."] },
			}),
		),
	],
	[
		"Someone changed it",
		view(
			model("settings", DONE, {
				notice: {
					kind: "problem",
					title: "Someone changed this",
					lines: ["This setting was changed by someone else since you opened it."],
				},
			}),
		),
	],
	["The list may be out of date", view(model("paydays", { recurring: PAYCHECK }, { stale: true }))],
];

/** The Finish setting up notice, and the page a Member is shown. */
export const setupBannerStates = (): readonly (readonly [string, ComponentChildren])[] => {
	const words = (house: Household) =>
		setupBannerWords({
			recurring: house.recurring ?? NO_PAYCHECK,
			envelopes: envelopesOf(house.weeklyAmounts ?? [null, null, null]),
			settings: settingsOf(rowsOf(house)),
		});
	const both = words({});
	const payday = words({ weeklyAmounts: [1, 1, 1] });
	return [
		[
			"Finish setting up: no payday and no weekly amounts",
			both === undefined ? null : <SetupBannerView {...both} onDismiss={() => {}} />,
		],
		[
			"Finish setting up: no payday",
			payday === undefined ? null : <SetupBannerView {...payday} onDismiss={() => {}} />,
		],
		[
			"Finish setting up: Don't ask was not saved",
			both === undefined ? null : (
				<SetupBannerView {...both} failure={SETUP_WORDS.bannerSkipFailed} onDismiss={() => {}} />
			),
		],
		["A Member opens the page: for the admin", <NotForYou />],
	];
};
