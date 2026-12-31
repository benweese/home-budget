/**
 * The household setup wizard (first run, admin only): a guided front end over writes that already exist. Pure: the four
 * snapshots the admin's pages already read (Settings, Recurring, Envelopes and the SimpleFIN status) come in, and what is done,
 * what is still to do and the request each step sends go out. Nothing here reads or writes a database, and nothing here is a new
 * rule: a paycheck is checked by `recurringFormCheck`, a weekly amount by `weeklyAmountCheck`, an envelope by `envelopeFormCheck`
 * and a setting by `settingFormCheck`, so the wizard can never accept what the page behind it would refuse. The rule tables are
 * written only by the admin's own Save on a step, through the same routes as the pages.
 *
 * Progress is worked out from the household's data every time, never stored, so a step done anywhere (here, or on the Settings page)
 * shows as done, and a step can be skipped and entered again at any time.
 */

import { addDays, compareDates, isIsoDate, weekday, type IsoDate } from "./dates.ts";
import {
	blankEnvelopeForm,
	envelopeFormCheck,
	suggestEnvelopeTag,
	takenTagsOf,
	type EnvelopeFormField,
	type EnvelopeRecord,
	type EnvelopeSaveRequest,
	type EnvelopesSnapshot,
} from "./envelopes-page.ts";
import { formatMoney, parseAmountText } from "./format.ts";
import {
	recurringBlankForm,
	recurringFormCheck,
	scheduleWords,
	type RecurringErrors,
	type RecurringFormField,
	type RecurringSaveRequest,
	type RecurringSnapshot,
} from "./recurring-page.ts";
import {
	SETTING_SPECS,
	settingFormCheck,
	settingFormStart,
	settingInputText,
	settingSpec,
	settingValueCheck,
	settingValueText,
	valueInForce,
	type SettingChoice,
	type SettingSaveRequest,
	type SettingSpec,
	type SettingsSnapshot,
} from "./settings-page.ts";
import type { SimplefinStatus } from "./simplefin-wire.ts";
import { weeklyAmountCheck, type WeeklyAmountRequest } from "./weekly-amount.ts";

// ---------------------------------------------------------------------------------------------------------------
// The steps
// ---------------------------------------------------------------------------------------------------------------

/** The steps in the order the wizard shows them. `done` is the summary, not a task. */
export const SETUP_STEP_IDS = ["welcome", "bank", "paydays", "envelopes", "settings", "done"] as const;
/** A step of the first-run wizard. */
export type SetupStepId = (typeof SETUP_STEP_IDS)[number];

const TITLES: Readonly<Record<SetupStepId, string>> = {
	welcome: "Who is in the household",
	bank: "Bank connection",
	paydays: "Paydays",
	envelopes: "Envelopes",
	settings: "Settings",
	done: "All set",
};

/** "Step 2 of 6". */
export const setupStepWords = (id: SetupStepId): string =>
	`Step ${String(SETUP_STEP_IDS.indexOf(id) + 1)} of ${String(SETUP_STEP_IDS.length)}`;

/** The step's heading. */
// eslint-disable-next-line security/detect-object-injection -- the id is one of SETUP_STEP_IDS
export const setupStepTitle = (id: SetupStepId): string => TITLES[id];

/** The step before and after one (none at the ends), so Back and Next never run off the list. */
export function neighbourStep(id: SetupStepId, direction: "back" | "next"): SetupStepId | undefined {
	const index = SETUP_STEP_IDS.indexOf(id) + (direction === "next" ? 1 : -1);
	return index < 0 ? undefined : SETUP_STEP_IDS.at(index);
}

/** True for a step id read from outside (an address or a button), so nothing is narrowed from a string. */
export const isSetupStepId = (value: string): value is SetupStepId => SETUP_STEP_IDS.some((s) => s === value);

// ---------------------------------------------------------------------------------------------------------------
// What the wizard knows
// ---------------------------------------------------------------------------------------------------------------

/** The settings the Settings step asks for, and which of them the app can't run without. */
export const SETUP_REQUIRED_SETTINGS = ["time_zone", "cushion", "escrow"] as const;
/** Settings the wizard offers that the app can do without. */
export const SETUP_OPTIONAL_SETTINGS = [
	"sales_tax_place",
	"discord_user_admin",
	"discord_user_member",
] as const;
/** The admin's phone number is asked for on the first step (it is only the Text link), and is sensitive: it is never shown back. */
export const SETUP_PHONE_KEY = "admin_phone";

/** The setting that holds the household's "Don't ask about envelopes". */
export const SETUP_ENVELOPES_KEY = "setup_envelopes";

/** True when the household has said not to be asked about envelopes. */
const envelopesDeclinedIn = (settings: SettingsSnapshot): boolean => {
	const record = settings.settings.find((r) => r.key === SETUP_ENVELOPES_KEY);
	return record !== undefined && valueInForce(record.rows, settings.today)?.value === "skip";
};

/** What pressing "Don't ask about envelopes" has to do. */
export type EnvelopeSkip =
	/** Send this save. */
	| { readonly kind: "save"; readonly request: SettingSaveRequest }
	/** It is saved already (from another device, say): nothing to send. */
	| { readonly kind: "already" }
	/** It can't be saved now: a setting takes one value a day, and today's is taken. Never shown as saved. */
	| { readonly kind: "blocked"; readonly message: string };

/** Said when the reminder was already changed today, so today's "Don't ask" can't be written. */
export const ENVELOPE_SKIP_BLOCKED_WORDS =
	"The envelope reminder was already changed today. Try again tomorrow.";

/** The save that records "Don't ask about envelopes", through the Settings page's own check. */
export function envelopeSkip(settings: SettingsSnapshot): EnvelopeSkip {
	if (envelopesDeclinedIn(settings)) return { kind: "already" };
	const record = settings.settings.find((r) => r.key === SETUP_ENVELOPES_KEY);
	const checked = settingFormCheck(settings, {
		key: SETUP_ENVELOPES_KEY,
		value: "skip",
		effectiveFrom: settings.today,
		expected: record?.version ?? "",
	});
	return checked.ok
		? { kind: "save", request: checked.request }
		: { kind: "blocked", message: ENVELOPE_SKIP_BLOCKED_WORDS };
}

/** One paycheck the household already has. */
export interface SetupPaycheck {
	readonly id: string;
	readonly name: string;
	readonly amountCents: number;
	/** When it comes, in words ("Every 2 weeks on Friday"): the amount is drawn by the page, as money. */
	readonly words: string;
}

/** What the wizard reads: the household's own data in a small shape (no private envelope name ever reaches it). */
export interface SetupFacts {
	readonly today: IsoDate;
	/** People who can sign in. */
	readonly people: readonly SettingChoice[];
	/** The SimpleFIN status: connected, and whether its key or its saved connection has a problem. */
	readonly bank: { readonly connected: boolean; readonly problem: boolean };
	/** Paychecks that are running or still to start. */
	readonly paychecks: readonly SetupPaycheck[];
	/** The standing weekly envelopes and the amount each holds this week (null = none yet). */
	readonly weekly: readonly { readonly id: string; readonly name: string; readonly cents: number | null }[];
	/** Open custom and fund envelopes the viewer can see. */
	readonly customEnvelopes: number;
	/** The household has made a custom or fund envelope at some point (open or closed). */
	readonly customEver: boolean;
	/** The household said not to be asked about envelopes. */
	readonly envelopesDeclined: boolean;
	/** The settings the wizard asks for that have a value in force today. */
	readonly settingsSet: readonly string[];
	/** Required settings outside the wizard's list that still have no value, by name. */
	readonly otherMissing: readonly string[];
}

/** Paychecks that are running or still to start. */
const paychecksOf = (recurring: RecurringSnapshot): readonly SetupPaycheck[] =>
	recurring.items
		.filter(
			(i) =>
				i.paycheck !== undefined &&
				(i.schedule.end === undefined || compareDates(i.schedule.end, recurring.today) >= 0),
		)
		.map((i) => ({
			id: i.id,
			name: i.name,
			amountCents: i.amountCents,
			words: scheduleWords(i.schedule),
		}));

/** The standing weekly envelopes in the open, and the amount each holds this week. */
const weeklyOf = (envelopes: EnvelopesSnapshot): SetupFacts["weekly"] =>
	envelopes.envelopes
		.filter((e) => e.builtIn && e.cadence === "weekly" && !e.hidden)
		.map((e) => ({ id: e.id, name: e.name ?? "", cents: e.amountCents }));

/** Open custom and fund envelopes the viewer can see. */
const customCountOf = (envelopes: EnvelopesSnapshot): number =>
	envelopes.envelopes.filter((e) => !e.builtIn && !e.hidden && e.closedOn === null && e.cadence === "custom")
		.length;

/** Any custom or fund envelope the viewer can see, closed ones too: a household that made one has been through this step. */
const customEverOf = (envelopes: EnvelopesSnapshot): boolean =>
	envelopes.envelopes.some((e) => !e.builtIn && !e.hidden && e.cadence === "custom");

/** The facts from the four snapshots the pages already read. */
export function setupFactsOf(input: {
	readonly settings: SettingsSnapshot;
	readonly recurring: RecurringSnapshot;
	readonly envelopes: EnvelopesSnapshot;
	readonly bank: SimplefinStatus;
}): SetupFacts {
	const { settings, recurring, envelopes, bank } = input;
	const today = settings.today;
	const wanted: readonly string[] = [...SETUP_REQUIRED_SETTINGS, ...SETUP_OPTIONAL_SETTINGS, SETUP_PHONE_KEY];
	const has = (key: string): boolean => {
		const record = settings.settings.find((r) => r.key === key);
		const row = record === undefined ? undefined : valueInForce(record.rows, today);
		return row !== undefined && row.value !== "";
	};
	return {
		today,
		people: settings.people,
		bank: { connected: bank.connected, problem: bank.unreadable || bank.key !== "ready" },
		paychecks: paychecksOf(recurring),
		weekly: weeklyOf(envelopes),
		customEnvelopes: customCountOf(envelopes),
		customEver: customEverOf(envelopes),
		envelopesDeclined: envelopesDeclinedIn(settings),
		settingsSet: wanted.filter(has),
		otherMissing: SETTING_SPECS.filter((s) => s.required && !wanted.includes(s.key) && !has(s.key)).map(
			(s) => s.label,
		),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------------------------------------------

/** `attention` is a bank connection that is saved but can't be used (or has no working key): it needs a look, not a start. */
export type SetupState = "done" | "todo" | "attention";

/** One step in the wizard's progress list. */
export interface SetupStepView {
	readonly id: SetupStepId;
	readonly number: number;
	readonly title: string;
	readonly state: SetupState;
	/** "Done", "To do" or "Needs a look": a state is always said in words, never only by a mark. */
	readonly stateWords: string;
	/** One plain line saying where the step stands. */
	readonly summary: string;
}

/** How far setup has got, worked out from the household's data each time. */
export interface SetupProgress {
	readonly steps: readonly SetupStepView[];
	/** How many of the five tasks are done (the summary step is not counted). */
	readonly doneCount: number;
	readonly total: number;
	/** All five tasks are done (the app can still be missing other required settings: see `otherMissing`). */
	readonly tasksDone: boolean;
	/** How many required settings outside the wizard's own list still have no value. */
	readonly otherMissing: number;
	/** Every task is done and no required setting is missing: the only state that says "Everything is set up". */
	readonly complete: boolean;
	/** The first task that is not done, for "Continue where you left off". */
	readonly next: SetupStepId | undefined;
	/** "3 of 5 steps are done." */
	readonly words: string;
}

const STATE_WORDS: Readonly<Record<SetupState, string>> = {
	done: "Done",
	todo: "To do",
	attention: "Needs a look",
};

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

const listOf = (names: readonly string[]): string => {
	if (names.length <= 1) return names.join("");
	return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
};

/** Which of the wizard's required settings still have no value, in the order the Settings step asks for them. */
export function missingRequiredSettings(facts: SetupFacts): readonly string[] {
	return SETUP_REQUIRED_SETTINGS.filter((key) => !facts.settingsSet.includes(key));
}

/** What is done and what is not. A pure function of the household's data: nothing is remembered between visits. */
export function setupProgress(facts: SetupFacts): SetupProgress {
	const missing = missingRequiredSettings(facts);
	const unset = facts.weekly.filter((e) => e.cents === null);
	const envelopesFilled =
		facts.weekly.length > 0 ? unset.length === 0 : facts.customEnvelopes > 0 || facts.customEver;
	const envelopesDone = envelopesFilled || facts.envelopesDeclined;
	const bankState: SetupState = facts.bank.connected ? "done" : facts.bank.problem ? "attention" : "todo";
	const states: Readonly<Record<Exclude<SetupStepId, "done">, { state: SetupState; summary: string }>> = {
		welcome: {
			state: facts.people.length > 0 ? "done" : "todo",
			summary:
				facts.people.length === 0
					? "Nobody can sign in yet."
					: `${plural(facts.people.length, "person can", "people can")} sign in: ${listOf(facts.people.map((p) => p.label))}.`,
		},
		bank: {
			state: bankState,
			summary: facts.bank.connected
				? "The bank is connected."
				: facts.bank.problem
					? "The bank connection is saved but can't be used right now."
					: "The bank is not connected.",
		},
		paydays: {
			state: facts.paychecks.length > 0 ? "done" : "todo",
			summary:
				facts.paychecks.length === 0
					? "No paycheck is set up."
					: `${plural(facts.paychecks.length, "paycheck", "paychecks")}: ${listOf(facts.paychecks.map((p) => p.name))}.`,
		},
		envelopes: {
			state: envelopesDone ? "done" : "todo",
			summary:
				!envelopesFilled && facts.envelopesDeclined
					? "Not asking about envelopes. You can change this on the Settings page."
					: facts.weekly.length === 0
						? facts.customEnvelopes === 0 && facts.customEver
							? "No open custom envelopes (earlier ones are closed)."
							: `${plural(facts.customEnvelopes, "custom envelope", "custom envelopes")}.`
						: unset.length === 0
							? `All ${String(facts.weekly.length)} weekly envelopes have an amount.`
							: `${String(facts.weekly.length - unset.length)} of ${String(facts.weekly.length)} weekly envelopes have an amount.`,
		},
		settings: {
			state: missing.length === 0 ? "done" : "todo",
			summary:
				missing.length === 0
					? "Time zone, cushion and escrow are set."
					: `Still to set: ${listOf(missing.map((key) => settingSpec(key)?.label ?? key))}.`,
		},
	};
	const tasks = SETUP_STEP_IDS.filter((id): id is Exclude<SetupStepId, "done"> => id !== "done");
	const taskViews: SetupStepView[] = tasks.map((id) => {
		// eslint-disable-next-line security/detect-object-injection -- the id is one of SETUP_STEP_IDS
		const found = states[id];
		return {
			id,
			number: SETUP_STEP_IDS.indexOf(id) + 1,
			// eslint-disable-next-line security/detect-object-injection -- the id is one of SETUP_STEP_IDS
			title: TITLES[id],
			state: found.state,
			stateWords: STATE_WORDS[found.state],
			summary: found.summary,
		};
	});
	const doneCount = taskViews.filter((s) => s.state === "done").length;
	const tasksDone = doneCount === taskViews.length;
	const otherMissing = facts.otherMissing.length;
	const complete = tasksDone && otherMissing === 0;
	const lastSummary = complete
		? "Everything is set up."
		: tasksDone
			? `The steps are done, but ${plural(otherMissing, "setting still needs", "settings still need")} a value.`
			: "Some steps are still to do. You can come back any time.";
	const last: SetupStepView = {
		id: "done",
		number: SETUP_STEP_IDS.length,
		title: TITLES.done,
		state: complete ? "done" : "todo",
		stateWords: STATE_WORDS[complete ? "done" : "todo"],
		summary: lastSummary,
	};
	return {
		steps: [...taskViews, last],
		doneCount,
		total: taskViews.length,
		tasksDone,
		otherMissing,
		complete,
		next: taskViews.find((s) => s.state !== "done")?.id,
		words: `${String(doneCount)} of ${String(taskViews.length)} steps are done.`,
	};
}

/**
 * The "Finish setting up" notice on Can I spend this? and the dashboard, for the admin only: shown while the two things the spend
 * check needs (a payday and a weekly amount) are missing. It reads only the Recurring, Envelopes and Settings snapshots, each of
 * which may be undefined (that read failed): a part that could not be read is never called missing, so one bad read cannot hide the
 * other. Envelopes are asked about only when Settings could be read too, since that is where a household's "Don't ask" is kept. The
 * bank and the other settings are left out on purpose (the bank is optional and its own status says when it is old). A household that
 * leaves one weekly envelope blank on purpose is not nagged: one amount is enough here (the wizard's own step still wants every one).
 * Returns the words, or undefined when nothing needs saying.
 */
export function setupBannerWords(input: {
	readonly recurring: RecurringSnapshot | undefined;
	readonly envelopes: EnvelopesSnapshot | undefined;
	readonly settings: SettingsSnapshot | undefined;
}): { readonly title: string; readonly body: string; readonly asksEnvelopes: boolean } | undefined {
	const { recurring, envelopes, settings } = input;
	const todo: string[] = [];
	if (recurring !== undefined && paychecksOf(recurring).length === 0) todo.push("paydays");
	let asksEnvelopes = false;
	if (envelopes !== undefined && settings !== undefined && !envelopesDeclinedIn(settings)) {
		const weekly = weeklyOf(envelopes);
		const done = weekly.length > 0 ? weekly.some((e) => e.cents !== null) : customEverOf(envelopes);
		asksEnvelopes = !done;
		if (asksEnvelopes) todo.push("envelopes");
	}
	if (todo.length === 0) return undefined;
	return {
		title: "Finish setting up",
		body: `Still to do: ${listOf(todo)}. The spend check is only as good as these.`,
		asksEnvelopes,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Paydays
// ---------------------------------------------------------------------------------------------------------------

/** How often a paycheck can come, as the Paydays step offers it. */
export const PAY_REPEATS = [
	{ value: "weekly", label: "Every week" },
	{ value: "every-2-weeks", label: "Every 2 weeks" },
	{ value: "monthly", label: "Once a month" },
] as const;
/** One of {@link PAY_REPEATS}. */
export type PayRepeat = (typeof PAY_REPEATS)[number]["value"];

/** A field of the paycheck form. */
export type PaydayField = "who" | "repeat" | "next" | "amount";

/** A paycheck as typed in the wizard. */
export interface PaydayInput {
	/** A person id from the household ("" = not picked). */
	readonly who: string;
	readonly repeat: string;
	/** The next payday, `YYYY-MM-DD` text from a date field. */
	readonly next: string;
	/** Dollars and cents as typed. */
	readonly amount: string;
	/** The paycheck the mortgage window starts from (`mortgage paycheck`), not a plain one. */
	readonly mortgage: boolean;
}

/** The paycheck form as it opens, every 2 weeks. */
export const blankPaydayInput = (who = ""): PaydayInput => ({
	who,
	repeat: "every-2-weeks",
	next: "",
	amount: "",
	mortgage: false,
});

/** The paycheck form's mistakes by field. */
export type PaydayErrors = Readonly<Partial<Record<PaydayField, string>>>;

/** The recurring item a typed paycheck makes, or the mistakes. */
export type PaydayCheck =
	| {
			readonly ok: true;
			/** The recurring item to save: exactly what the Recurring page's own form would send. */
			readonly request: RecurringSaveRequest;
			/** "Gomez paycheck: Every 2 weeks on Friday, $2,100.00." */
			readonly words: string;
			readonly warnings: readonly string[];
	  }
	| { readonly ok: false; readonly errors: PaydayErrors; readonly first: PaydayField };

const PAYDAY_ORDER: readonly PaydayField[] = ["who", "repeat", "next", "amount"];

/** Which wizard field a Recurring form field's mistake belongs to. */
const paydayFieldOf = (field: RecurringFormField): PaydayField => {
	switch (field) {
		case "amount":
			return "amount";
		case "unit":
		case "every":
			return "repeat";
		case "weekday":
		case "day":
		case "start":
		case "effective":
		case "end":
		case "shift":
			return "next";
		case "name":
		case "kind":
		case "paycheck":
			return "who";
	}
};

/**
 * Checks a paycheck as the wizard asks for it (who, how often, the next payday, the amount) by building the Recurring page's own
 * form and running its own check, so a refusal here is the words the Recurring page would give. A paycheck is income, moves to the
 * business day before when the bank is closed, and is named after its person ("Gomez paycheck").
 */
export function paydayCheck(
	recurring: RecurringSnapshot,
	people: readonly SettingChoice[],
	input: PaydayInput,
): PaydayCheck {
	const errors: Partial<Record<PaydayField, string>> = {};
	const person = people.find((p) => p.value === input.who);
	if (person === undefined) errors.who = "Pick who gets this paycheck.";
	const repeat = PAY_REPEATS.find((r) => r.value === input.repeat);
	if (repeat === undefined) errors.repeat = "Pick how often it comes.";
	const next = input.next.trim();
	if (!isIsoDate(next)) errors.next = "Pick the next payday.";
	else if (compareDates(next, recurring.today) < 0) {
		errors.next = "Pick today or a later day: the next payday is the first one to come.";
	}
	if (person === undefined || repeat === undefined || !isIsoDate(next) || errors.next !== undefined) {
		// The amount is checked too, so every mistake shows at once.
		const form = recurringBlankForm(recurring.today);
		const amountOnly = recurringFormCheck(recurring, {
			...form,
			name: "x",
			direction: "in",
			kind: "income",
			amount: input.amount,
			weekday: "0",
			unit: "week",
		});
		if (!amountOnly.ok && amountOnly.errors.amount !== undefined) errors.amount = amountOnly.errors.amount;
		return failure(errors);
	}
	const base = recurringBlankForm(recurring.today);
	const monthly = repeat.value === "monthly";
	const checked = recurringFormCheck(recurring, {
		...base,
		name: `${person.label} paycheck`,
		direction: "in",
		amount: input.amount,
		kind: "income",
		paycheck: input.mortgage ? "mortgage paycheck" : "paycheck",
		unit: monthly ? "month" : "week",
		every: repeat.value === "every-2-weeks" ? "2" : "1",
		weekday: monthly ? "" : String(weekday(next)),
		day: monthly ? String(Number(next.slice(8, 10))) : "",
		shift: "before",
		start: next,
	});
	if (!checked.ok) return failure({ ...errors, ...paydayErrorsOf(checked.errors) });
	return {
		ok: true,
		request: checked.request,
		words: `${checked.request.name}: ${scheduleWords(checked.request.schedule)}, ${formatMoney(checked.request.amountCents)}.`,
		warnings: checked.warnings,
	};
}

const RECURRING_FIELDS: readonly RecurringFormField[] = [
	"name",
	"amount",
	"kind",
	"paycheck",
	"unit",
	"every",
	"weekday",
	"day",
	"shift",
	"start",
	"effective",
	"end",
];
const isRecurringField = (value: string): value is RecurringFormField =>
	RECURRING_FIELDS.some((f) => f === value);

/**
 * A refusal from the Recurring page's own check (or from the Worker, which runs the same one), as the wizard's four fields: the
 * first mistake on a field wins, and a mistake on a field the wizard has no box for is shown on the person.
 */
export function paydayErrorsOf(errors: RecurringErrors): PaydayErrors {
	const out: Partial<Record<PaydayField, string>> = {};
	for (const [field, text] of Object.entries(errors)) {
		out[paydayFieldOf(isRecurringField(field) ? field : "name")] ??= text;
	}
	return out;
}

function failure(errors: Partial<Record<PaydayField, string>>): PaydayCheck {
	// eslint-disable-next-line security/detect-object-injection -- the field is one of PAYDAY_ORDER
	const first = PAYDAY_ORDER.find((f) => errors[f] !== undefined);
	if (first === undefined) throw new RangeError("a failed payday check named no field");
	return { ok: false, errors, first };
}

// ---------------------------------------------------------------------------------------------------------------
// Envelopes
// ---------------------------------------------------------------------------------------------------------------

/** What one weekly envelope will be saved as. */
export interface WeeklyStepSave {
	readonly id: string;
	readonly name: string;
	/** The envelope's version when the step was read: a stale save is refused by the Worker. */
	readonly version: number;
	readonly request: WeeklyAmountRequest;
	readonly warnings: readonly string[];
}

/** The weekly amounts to save, or a mistake per envelope. */
export type WeeklyStepCheck =
	| { readonly ok: true; readonly saves: readonly WeeklyStepSave[] }
	| {
			readonly ok: false;
			/** The mistake for each weekly envelope's amount field, by the envelope's id. */
			readonly errors: Readonly<Record<string, string>>;
			/** The first envelope to fix, in the order the step shows them. */
			readonly first: string;
	  };

/** The weekly envelopes the step asks an amount for: the standing ones the admin may change. */
export const weeklyRecords = (snapshot: EnvelopesSnapshot): readonly EnvelopeRecord[] =>
	snapshot.envelopes.filter((e) => e.builtIn && e.cadence === "weekly" && !e.hidden);

/** What each weekly envelope's field starts with: what it holds this week, as it is typed ("" = none yet). */
export function weeklyStart(snapshot: EnvelopesSnapshot): Readonly<Record<string, string>> {
	return Object.fromEntries(
		weeklyRecords(snapshot).map((e) => [e.id, e.amountCents === null ? "" : weeklyText(e.amountCents)]),
	);
}

const weeklyText = (cents: number): string =>
	`${String(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`;

/**
 * Checks the weekly amounts typed on the step. A blank field is left alone (skipped), and one equal to what the envelope holds
 * is left alone too, so only a change is sent. Each amount is checked by `weeklyAmountCheck` and starts this week.
 */
export function weeklyStepCheck(
	snapshot: EnvelopesSnapshot,
	typed: Readonly<Record<string, string>>,
): WeeklyStepCheck {
	const records = weeklyRecords(snapshot);
	const errors: Record<string, string> = {};
	const saves: WeeklyStepSave[] = [];
	for (const record of records) {
		const text = (typed[record.id] ?? "").trim();
		if (text === "") continue;
		const typedAmount = parseAmountText(text);
		if ("cents" in typedAmount && typedAmount.cents === record.amountCents) continue;
		const checked = weeklyAmountCheck(
			{ today: snapshot.today, current: record },
			{ amountText: text, start: "this-week" },
		);
		if (!checked.ok) {
			errors[record.id] = checked.errors.amount ?? checked.errors.start ?? "Enter an amount.";
		} else {
			saves.push({
				id: record.id,
				name: record.name ?? "",
				version: record.version,
				request: checked.request,
				warnings: checked.warnings,
			});
		}
	}
	const first = records.find((r) => errors[r.id] !== undefined)?.id;
	return first === undefined ? { ok: true, saves } : { ok: false, errors, first };
}

/** Ideas for an envelope of the household's own, with a last day that many days from today. Plain, neutral names. */
export const STARTER_ENVELOPES: readonly { readonly name: string; readonly days: number }[] = [
	{ name: "Holiday gifts", days: 365 },
	{ name: "Summer trip", days: 365 },
	{ name: "Car repairs", days: 365 },
	{ name: "Birthday party", days: 90 },
];

/** A field of the wizard's short envelope form. */
export type EnvelopeStepField = "name" | "total" | "last";

/** An envelope as typed in the wizard; `total` is dollars, `last` its last day. */
export interface EnvelopeStepInput {
	readonly name: string;
	readonly total: string;
	readonly last: string;
	readonly private: boolean;
}

/** A blank form: no name, no total, and the last day a year from today. */
export const blankEnvelopeStepInput = (today: IsoDate): EnvelopeStepInput => ({
	name: "",
	total: "",
	last: addDays(today, 365),
	private: false,
});

/** The starter's form: its name and the last day it suggests (the total is left for the person to say). */
export const starterEnvelopeInput = (
	today: IsoDate,
	starter: { readonly name: string; readonly days: number },
): EnvelopeStepInput => ({
	name: starter.name,
	total: "",
	last: addDays(today, starter.days),
	private: false,
});

/** The envelope to save, or the mistakes. */
export type EnvelopeStepCheck =
	| { readonly ok: true; readonly request: EnvelopeSaveRequest; readonly warnings: readonly string[] }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<EnvelopeStepField, string>>>;
			readonly first: EnvelopeStepField;
	  };

const ENVELOPE_STEP_ORDER: readonly EnvelopeStepField[] = ["name", "total", "last"];

const envelopeStepFieldOf = (field: EnvelopeFormField): EnvelopeStepField => {
	switch (field) {
		case "amount":
			return "total";
		case "end":
		case "start":
			return "last";
		case "name":
		case "tag":
		case "kind":
		case "private":
			return "name";
	}
};

/**
 * Checks a custom envelope as the step asks for it (a name, a total, a last day, Private). It builds the Envelopes page's form
 * (a budget starting today, its tag made from the name) and runs its own check. A tag that can't be made from the name says so on
 * the name.
 */
export function envelopeStepCheck(snapshot: EnvelopesSnapshot, input: EnvelopeStepInput): EnvelopeStepCheck {
	const form = blankEnvelopeForm(snapshot.today);
	const checked = envelopeFormCheck(
		{ today: snapshot.today, taken: takenTagsOf(snapshot) },
		{
			...form,
			name: input.name,
			tag: suggestEnvelopeTag(input.name),
			end: input.last,
			amountText: input.total,
			private: input.private,
		},
	);
	if (checked.ok) return { ok: true, request: checked.request, warnings: checked.warnings };
	const errors = envelopeStepErrorsOf(checked.errors, input.name);
	// eslint-disable-next-line security/detect-object-injection -- the field is one of ENVELOPE_STEP_ORDER
	const first = ENVELOPE_STEP_ORDER.find((f) => errors[f] !== undefined) ?? "name";
	return { ok: false, errors, first };
}

/**
 * A refusal from the Envelopes page's own check (or from the Worker, which runs the same one) as the step's three fields. A tag that
 * can't be made (the name has no letters) or is already used says so on the name, in words about the name.
 */
export function envelopeStepErrorsOf(
	errors: Readonly<Partial<Record<EnvelopeFormField, string>>>,
	name: string,
): Readonly<Partial<Record<EnvelopeStepField, string>>> {
	const out: Partial<Record<EnvelopeStepField, string>> = {};
	for (const [field, text] of Object.entries(errors)) {
		const wizardField = envelopeStepFieldOf(isEnvelopeFormField(field) ? field : "name");
		// The wizard never shows a tag: a tag problem is said as a problem with the name, without naming the other envelope.
		const said =
			field !== "tag"
				? text
				: suggestEnvelopeTag(name) === ""
					? "Use some letters in the name: the envelope's tag is made from them."
					: text.startsWith("A note already gives")
						? "That name is too close to a word the app already uses. Pick another name."
						: "Another envelope already has a name like this. Pick another name.";
		// eslint-disable-next-line security/detect-object-injection -- the field is one of the wizard's own fields
		out[wizardField] ??= said;
	}
	return out;
}

const ENVELOPE_FORM_FIELDS: readonly EnvelopeFormField[] = [
	"name",
	"tag",
	"kind",
	"start",
	"end",
	"amount",
	"private",
];
const isEnvelopeFormField = (value: string): value is EnvelopeFormField =>
	ENVELOPE_FORM_FIELDS.some((f) => f === value);

// ---------------------------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------------------------

/** One field of the Settings step (or the phone on the first step), as the form draws it. */
export interface SetupSettingField {
	readonly key: string;
	readonly label: string;
	readonly hint: string;
	readonly type: SettingSpec["type"];
	readonly choices: readonly SettingChoice[];
	readonly required: boolean;
	/** The value as it is typed now ("" for none, and always for the phone number, which is never shown). */
	readonly value: string;
	/** What the app says it holds now ("Not set yet." when there is none): the phone number as a mask only. */
	readonly now: string;
}

/** The fields for a list of keys, in the order given, with what each holds now. */
export function setupSettingFields(
	snapshot: SettingsSnapshot,
	keys: readonly string[],
): readonly SetupSettingField[] {
	const out: SetupSettingField[] = [];
	for (const key of keys) {
		const spec = settingSpec(key);
		const record = snapshot.settings.find((r) => r.key === key);
		if (spec === undefined || record === undefined) continue;
		const row = valueInForce(record.rows, snapshot.today);
		const has = row !== undefined && row.value !== "";
		out.push({
			key,
			label: labelFor(spec),
			hint: spec.fieldHint,
			type: spec.type,
			choices: spec.choices ?? [],
			required: spec.required,
			value: has ? settingInputText(spec, row.value) : "",
			now: has ? settingValueText(spec, row.value, snapshot.people) : "Not set yet.",
		});
	}
	return out;
}

/** The field's visible label: the key's own name, with the unit when it is money ("Cushion, in dollars"). */
const labelFor = (spec: SettingSpec): string =>
	spec.type === "cents" ? `${spec.label} in dollars` : spec.label;

/** One setting the Settings step will save. */
export interface SettingSaveStep {
	readonly key: string;
	readonly label: string;
	readonly request: SettingSaveRequest;
	/** What the save does, in a sentence ("Cushion is now $500.00."). */
	readonly summary: string;
}

/** The settings the step changes, or a mistake per key. */
export type SettingsStepCheck =
	| { readonly ok: true; readonly saves: readonly SettingSaveStep[] }
	| {
			readonly ok: false;
			/** The mistake for each key's field. */
			readonly errors: Readonly<Record<string, string>>;
			/** The first key to fix, in the order given. */
			readonly first: string;
	  };

/**
 * Checks what was typed for the keys of a step. A blank field, and a field equal to what is already in force, is left alone: only a
 * change is sent, from today, through the Settings page's own check (`settingFormCheck`). A change that needs a question first
 * (going live) is never part of this step.
 */
export function settingsStepCheck(
	snapshot: SettingsSnapshot,
	keys: readonly string[],
	typed: Readonly<Record<string, string>>,
): SettingsStepCheck {
	const errors: Record<string, string> = {};
	const saves: SettingSaveStep[] = [];
	for (const key of keys) {
		// eslint-disable-next-line security/detect-object-injection -- the key is one the wizard asked for
		const text = (typed[key] ?? "").trim();
		const start = settingFormStart(snapshot, key);
		const spec = settingSpec(key);
		if (text === "" || start === undefined || spec === undefined) continue;
		if (!spec.sensitive) {
			// The same value as the one in force, however it is typed ("500" for "500.00"), is not a change.
			const value = settingValueCheck(spec, text, snapshot.people);
			const now = valueInForce(snapshot.settings.find((r) => r.key === key)?.rows ?? [], snapshot.today);
			if (value.ok && now !== undefined && value.stored === now.value) continue;
		}
		const checked = settingFormCheck(snapshot, { ...start, value: text });
		if (checked.ok) {
			saves.push({ key, label: checked.label, request: checked.request, summary: checked.summary });
		} else if (checked.kind === "refused") {
			// eslint-disable-next-line security/detect-object-injection -- the key is one the wizard asked for
			errors[key] = checked.errors.value ?? checked.errors.effectiveFrom ?? "That value can't be used.";
		} else {
			// eslint-disable-next-line security/detect-object-injection -- the key is one the wizard asked for
			errors[key] = checked.message;
		}
	}
	// eslint-disable-next-line security/detect-object-injection -- the key is one the wizard asked for
	const first = keys.find((k) => errors[k] !== undefined);
	return first === undefined ? { ok: true, saves } : { ok: false, errors, first };
}
