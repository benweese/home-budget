/**
 * The Settings editor's states for `/gallery`: each is the pure `ValuesView` on made-up data (made-up rows and a few made-up changes). The admin's number in these states is made up and built from parts, and only ever shown masked.
 */

import type { ComponentChildren } from "preact";
import {
	parseIsoDate,
	settingEditCheck,
	settingEditStart,
	settingFormCheck,
	settingFormStart,
	settingOffCheck,
	settingRemoveCheck,
	settingsPage,
	settingsSnapshotOf,
	type SettingsSnapshot,
} from "@home-budget/core";
import type { SimplefinStatus } from "@home-budget/core/wire";
import { ConnectionPanel, DisconnectPanel, type SettingsUi } from "./pages/settings/SettingsPage.tsx";
import { ValuesView, type ValuesUi, type ValuesViewProps } from "./pages/settings/ValuesEditor.tsx";
import type { SectionId } from "./pages/settings/settings-sections.ts";
import { SETTINGS_WORDS } from "./pages/settings/settings-words.ts";
import { PAGE_WORDS, VALUES_WORDS as W } from "./pages/settings/values-words.ts";

// The rows are made up here, in the gallery's own file: the gallery ships in every build, so it never reads the mocks package.
const row = (key: string, value: string, from = "2026-01-01") => ({
	key,
	effectiveFrom: parseIsoDate(from),
	value,
	label: key,
});
/** The rows a household that has set only what the app needs has. */
const requiredRows = () => [
	row("time_zone", "America/New_York"),
	row("cushion", "50000"),
	row("escrow", "150000"),
	row("family_loan_owed", "0"),
	row("mortgage_words", '["mortgage"]'),
	row("paycheck_words", '["payroll"]'),
	row("virtual_card_owner", "gomez"),
	row("reconcile_mode", "dry-run"),
	row("roll_cap_days", "3"),
	row("bank_virtual_card_start", "VCX"),
	row("bank_virtual_card_marker", "VCARDCO"),
	row("bank_debit_leads", '["Purchase authorized on"]'),
	row("bank_card_word", "Card"),
	row("bank_place_codes", '["NJ"]'),
	row("bank_transfer_words", '["transfer"]'),
];
/** A made-up number built from parts, so no number-shaped run sits in the source. */
const PHONE = ["+1", "555", "010", "0199"].join("");
const snapshotOf = (rows: ReturnType<typeof requiredRows>): SettingsSnapshot =>
	settingsSnapshotOf({
		today: parseIsoDate("2026-12-03"),
		timeZone: "America/New_York",
		people: [
			{ value: "gomez", label: "Gomez" },
			{ value: "morticia", label: "Morticia" },
		],
		rows,
	});
const usualRows = () => [
	row("cushion", "40000", "2025-09-01"),
	...requiredRows(),
	row("add_sanity_cap", "10000000"),
	row("admin_phone", PHONE),
];

const LIST = snapshotOf(usualRows());
const BARE = snapshotOf(requiredRows());
const SCHEDULED = snapshotOf([
	...usualRows(),
	row("cushion", "60000", "2026-12-20"),
	row("job_pull_hours", "[3,9,15,21]", "2026-12-10"),
	row("reconcile_mode", "live", "2027-01-04"),
]);

const UI: ValuesUi = {
	editing: undefined,
	form: { value: "", effectiveFrom: "" },
	errors: {},
	preview: undefined,
	saving: false,
	confirming: undefined,
	removing: undefined,
	notice: undefined,
	stale: false,
	find: "",
	onFind: () => {},
	onClearFind: () => {},
	onGoToField: () => {},
	onChange: () => {},
	onTurnOff: () => {},
	onEdit: () => {},
	onRemove: () => {},
	onRemoveYes: () => {},
	onRemoveNo: () => {},
	onField: () => {},
	onSave: () => {},
	onCancel: () => {},
	onConfirmYes: () => {},
	onConfirmNo: () => {},
	onRefresh: () => {},
};
const FOCUS = { id: "status", seq: 0 } as const;

/** The editor in one state: `snapshot` is the rows, `ui` what is typed and said, `extra` the slots and the folds held open. */
function view(
	snapshot: SettingsSnapshot,
	ui: Partial<ValuesUi> = {},
	extra: Partial<ValuesViewProps> = {},
): ComponentChildren {
	return (
		<ValuesView
			state="ready"
			message=""
			view={settingsPage(snapshot)}
			ui={{ ...UI, ...ui }}
			focus={FOCUS}
			onRetry={() => {}}
			{...extra}
		/>
	);
}

// Made-up SimpleFIN state for the Bank and risky sections: nothing here is a connection, only whether there is one.
const BANK_STATUS: SimplefinStatus = {
	connected: true,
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
const BANK_FOCUS = { id: "status", seq: 0 } as const;
/** The connection in Bank and Disconnect with the risky changes, as the page fills them. */
const slots = (status: SimplefinStatus, ui: Partial<SettingsUi> = {}): Partial<ValuesViewProps> => ({
	bank: <ConnectionPanel status={status} ui={{ ...BANK_UI, ...ui }} focus={BANK_FOCUS} />,
	risky: <DisconnectPanel status={status} ui={{ ...BANK_UI, ...ui }} focus={BANK_FOCUS} />,
	hints: {
		keepSlots: ["bank", "risky"],
		facts: {
			bank: PAGE_WORDS.bankFact(status.connected ? SETTINGS_WORDS.connected : SETTINGS_WORDS.notConnected),
		},
	},
});

/** The same state with one section open (a narrow screen starts on the list; a wide one shows the first section beside it anyway). */
const inSection = (id: SectionId, extra: Partial<ValuesViewProps> = {}): Partial<ValuesViewProps> => ({
	...extra,
	hints: { ...extra.hints, startSection: id },
});

/** A change open for `key` with `value` typed on `day` (today when none): the form, its mistakes or its preview, as core words them. */
function editor(
	snapshot: SettingsSnapshot,
	key: string,
	value: string,
	extra: Partial<ValuesUi> = {},
	day?: string,
): ComponentChildren {
	const start = settingFormStart(snapshot, key);
	if (start === undefined) throw new Error(`no form for ${key}`);
	const input = { ...start, value, ...(day === undefined ? {} : { effectiveFrom: day }) };
	const check = settingFormCheck(snapshot, input);
	return view(snapshot, {
		editing: { key, expected: start.expected, mode: "change", day: undefined },
		form: { value: input.value, effectiveFrom: input.effectiveFrom },
		preview: check.ok ? { summary: check.summary, warnings: check.warnings } : undefined,
		...extra,
	});
}

/** The words core gives for a refused form, shown on the fields. */
function refused(snapshot: SettingsSnapshot, key: string, value: string, day?: string): ComponentChildren {
	const start = settingFormStart(snapshot, key);
	if (start === undefined) throw new Error(`no form for ${key}`);
	const check = settingFormCheck(snapshot, {
		...start,
		value,
		...(day === undefined ? {} : { effectiveFrom: day }),
	});
	return editor(
		snapshot,
		key,
		value,
		check.ok || check.kind !== "refused" ? {} : { errors: check.errors },
		day,
	);
}

/** The key's rows as they stand, so a state can ask core for the stamp. */
const stampOf = (snapshot: SettingsSnapshot, key: string): string =>
	snapshot.settings.find((r) => r.key === key)?.version ?? "";

/** The turn-off form for `key` on `day` (today when none), as core words it. */
function offForm(
	snapshot: SettingsSnapshot,
	key: string,
	extra: Partial<ValuesUi> = {},
	day = "2026-12-03",
): ComponentChildren {
	const expected = stampOf(snapshot, key);
	const check = settingOffCheck(snapshot, { key, effectiveFrom: day, expected });
	return view(snapshot, {
		editing: { key, expected, mode: "off", day: undefined },
		form: { value: "", effectiveFrom: day },
		preview: check.ok ? { summary: check.summary, warnings: check.warnings } : undefined,
		errors: !check.ok && check.kind === "refused" ? check.errors : {},
		...extra,
	});
}

/** The form for editing the change waiting on `day`, with `value` typed. */
function editForm(
	snapshot: SettingsSnapshot,
	key: string,
	day: string,
	value?: string,
	extra: Partial<ValuesUi> = {},
): ComponentChildren {
	const start = settingEditStart(snapshot, key, day);
	if (start === undefined) throw new Error(`no waiting change for ${key} on ${day}`);
	const typed = value ?? start.value;
	const check = settingEditCheck(snapshot, { ...start, value: typed });
	return view(snapshot, {
		editing: { key, expected: start.expected, mode: "edit", day },
		form: { value: typed, effectiveFrom: day },
		preview: check.ok ? { summary: check.summary, warnings: check.warnings } : undefined,
		errors: !check.ok && check.kind === "refused" ? check.errors : {},
		...extra,
	});
}

/** The question before removing the change waiting on `day`. */
function removeAsk(snapshot: SettingsSnapshot, key: string, day: string, extra: Partial<ValuesUi> = {}) {
	const expected = stampOf(snapshot, key);
	const check = settingRemoveCheck(snapshot, { key, effectiveFrom: day, expected });
	if (!check.ok) throw new Error(`cannot remove ${key} on ${day}`);
	return view(snapshot, {
		removing: { key, day, expected, label: check.label, question: check.summary },
		...extra,
	});
}

const OFF = snapshotOf([...usualRows(), row("add_sanity_cap", "", "2026-12-01")]);
const FLOOR = snapshotOf([...usualRows(), row("low_balance_floor", "30000")]);
const FLOOR_OFF = snapshotOf([
	...usualRows(),
	row("low_balance_floor", "30000"),
	row("low_balance_floor", "", "2026-12-01"),
]);

const LIVE = (() => {
	const start = settingFormStart(LIST, "reconcile_mode");
	if (start === undefined) throw new Error("no form for reconcile_mode");
	const check = settingFormCheck(LIST, { ...start, value: "live" });
	if (!check.ok || check.confirm === undefined) throw new Error("live must ask first");
	return check.confirm;
})();

/** The cushion form with two things wrong at once: "There is a problem" at the top of the form, a link to each field. */
const TWO_MISTAKES = refused(LIST, "cushion", "abc", "2026-12-01");

export const valuesStates = (): readonly (readonly [string, ComponentChildren])[] => [
	["The list of sections (a wide screen also opens the first beside it)", view(LIST)],
	["Money open: each setting with its value and one Change button", view(LIST, {}, inSection("money"))],
	["Jobs open", view(LIST, {}, inSection("jobs"))],
	["People open: the admin's number only ever masked", view(LIST, {}, inSection("people"))],
	["Words the app looks for open, with the bank's own wording", view(LIST, {}, inSection("words"))],
	["Household open", view(LIST, {}, inSection("household"))],
	["Bank open: the connection", view(LIST, {}, inSection("bank", slots(BANK_STATUS)))],
	[
		"Bank open, not connected",
		view(LIST, {}, inSection("bank", slots({ ...BANK_STATUS, connected: false }))),
	],
	[
		"The list, the encryption key missing (Bank is flagged)",
		view(
			LIST,
			{},
			{
				...slots({ ...BANK_STATUS, key: "missing" }),
				hints: {
					keepSlots: ["bank", "risky"],
					attention: ["bank"],
					facts: { bank: PAGE_WORDS.bankFact(SETTINGS_WORDS.connected) },
				},
			},
		),
	],
	[
		"Risky changes open: going live, turning a setting off, Disconnect",
		view(LIST, {}, inSection("risky", slots(BANK_STATUS))),
	],
	[
		"Risky changes open, not connected (nothing to disconnect)",
		view(LIST, {}, inSection("risky", slots({ ...BANK_STATUS, connected: false }))),
	],
	[
		"Risky changes open: a Disconnect that failed says so beside the button",
		view(
			LIST,
			{},
			inSection(
				"risky",
				slots(BANK_STATUS, {
					noticeFrom: "disconnect",
					notice: { kind: "problem", text: "Couldn't reach the server, so nothing changed. Try again." },
				}),
			),
		),
	],
	[
		"Disconnect asking first, under the risky changes",
		view(LIST, {}, inSection("risky", slots(BANK_STATUS, { confirming: true }))),
	],
	["Find a setting, one match", view(LIST, { find: "cushion" })],
	["Find a setting, one match, its section open", view(LIST, { find: "cushion" }, inSection("money"))],
	["Find a setting, a match in what a setting does", view(LIST, { find: "danger zone" })],
	["Find a setting, nothing matches", view(LIST, { find: "zzzz" })],
	[
		"Find a setting, with a required setting missing (it stays in the list)",
		view(
			{
				...LIST,
				settings: LIST.settings.map((s) => (s.key === "escrow" ? { ...s, rows: [] } : s)),
			},
			{ find: "cushion" },
		),
	],
	["The cushion form, two things wrong: There is a problem, a link to each", TWO_MISTAKES],
	["Changes waiting for a day", view(SCHEDULED, {}, inSection("money"))],
	["A household with only what the app needs", view(BARE, {}, inSection("money"))],
	["The cushion form, nothing changed yet", editor(LIST, "cushion", "500.00")],
	["The cushion form, a good change from today", editor(LIST, "cushion", "600")],
	["The cushion form, a good change from a later day", editor(LIST, "cushion", "600", {}, "2026-12-20")],
	["The cushion form, an amount that isn't one", refused(LIST, "cushion", "abc")],
	["The cushion form, a day that has gone by", refused(LIST, "cushion", "600", "2026-12-01")],
	["The cushion form, a day that already has a value", refused(SCHEDULED, "cushion", "650", "2026-12-20")],
	["The reconcile mode form, a fixed list", editor(LIST, "reconcile_mode", "off")],
	["Going live asks first", editor(LIST, "reconcile_mode", "live", { confirming: LIVE })],
	["The pull hours form, too many hours", refused(LIST, "job_pull_hours", "1, 2, 3, 4, 5")],
	["The pull hours form, a good change", editor(LIST, "job_pull_hours", "2, 8, 14, 20")],
	["The admin's phone form, empty (the saved number isn't shown)", editor(LIST, "admin_phone", "")],
	["The admin's phone form, not a number", refused(LIST, "admin_phone", "12")],
	["The escrow form", editor(LIST, "escrow", "1,600")],
	[
		"The sales tax place form, a good change (a place from the list)",
		editor(LIST, "sales_tax_place", "omaha-ne"),
	],
	["The sales tax place form, something that is not a place", refused(LIST, "sales_tax_place", "atlantis")],
	["The low-balance alert floor, set (Money open)", view(FLOOR, {}, inSection("money"))],
	["The low-balance alert floor, turned off", view(FLOOR_OFF, {}, inSection("money"))],
	["The low-balance alert floor form, a good amount", editor(LIST, "low_balance_floor", "250")],
	["The low-balance alert floor form, zero is allowed", editor(LIST, "low_balance_floor", "0")],
	["The low-balance alert floor form, a negative amount", refused(LIST, "low_balance_floor", "-5")],
	["The low-balance alert floor form, not an amount", refused(LIST, "low_balance_floor", "abc")],
	["Turn off the low-balance alert, from today", offForm(FLOOR, "low_balance_floor")],
	["The spending limit, turned off", view(OFF, {}, inSection("money"))],
	["Turn off the spending limit, from today", offForm(LIST, "add_sanity_cap")],
	["Turn off the spending limit, a day that has gone by", offForm(LIST, "add_sanity_cap", {}, "2026-12-01")],
	["Edit the waiting cushion change, a good new amount", editForm(SCHEDULED, "cushion", "2026-12-20", "650")],
	[
		"Edit the waiting cushion change, an amount that isn't one",
		editForm(SCHEDULED, "cushion", "2026-12-20", "abc"),
	],
	["Remove the waiting cushion change", removeAsk(SCHEDULED, "cushion", "2026-12-20")],
	[
		"After removing a change",
		view(LIST, {
			notice: { kind: "saved", title: W.removedTitle("Cushion"), lines: [W.removedLine] },
		}),
	],
	[
		"After turning a setting off",
		view(OFF, {
			notice: {
				kind: "saved",
				title: W.turnedOffTitle("Spending limit for Add it"),
				lines: ["Spending limit for Add it is now turned off."],
			},
		}),
	],
	[
		"That change has gone or started",
		view(LIST, {
			notice: { kind: "stale", title: W.goneTitle, lines: [W.goneBody] },
		}),
	],
	[
		"A save on its way",
		editor(LIST, "cushion", "600", {
			saving: true,
			notice: { kind: "working", title: W.workingSave, lines: [] },
		}),
	],
	[
		"After saving",
		view(LIST, {
			notice: { kind: "saved", title: W.savedTitle("Cushion"), lines: ["Cushion is now $600.00."] },
		}),
	],
	[
		"After saving a change for later",
		view(SCHEDULED, {
			notice: {
				kind: "saved",
				title: W.savedTitle("Cushion"),
				lines: ["Cushion will be $600.00 from Sun, Dec 20, 2026. Until then it stays as it is."],
			},
		}),
	],
	[
		"A refusal from the server",
		editor(LIST, "cushion", "600", {
			errors: {
				effectiveFrom: "This setting already has a value that starts on that day. Pick another day.",
			},
			notice: { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] },
		}),
	],
	[
		"Someone changed it first",
		view(LIST, {
			notice: {
				kind: "stale",
				title: W.staleNoticeTitle,
				lines: [
					"This setting was changed by someone else since you opened it. The page has been read again.",
				],
			},
		}),
	],
	[
		"A key the page doesn't change",
		view(LIST, {
			notice: {
				kind: "unknown",
				title: W.unknownTitle,
				lines: ["That isn't a setting you can change here."],
			},
		}),
	],
	[
		"A call that failed",
		editor(LIST, "cushion", "600", {
			notice: { kind: "problem", title: W.problemTitle, lines: [W.unreachable] },
		}),
	],
	["The settings may be out of date", view(LIST, { stale: true })],
	[
		"Required settings with no value",
		view(
			{
				...LIST,
				settings: LIST.settings.map((s) =>
					s.key === "escrow" || s.key === "roll_cap_days" ? { ...s, rows: [] } : s,
				),
			},
			{},
		),
	],
	[
		"Loading",
		<ValuesView state="loading" message="" view={undefined} ui={UI} focus={FOCUS} onRetry={() => {}} />,
	],
	[
		"Couldn't load",
		<ValuesView
			state="error"
			message={W.unreadable}
			view={undefined}
			ui={UI}
			focus={FOCUS}
			onRetry={() => {}}
		/>,
	],
];
