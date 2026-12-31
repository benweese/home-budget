import { describe, expect, it } from "vitest";
import {
	blankEnvelopeStepInput,
	blankPaydayInput,
	envelopeStepCheck,
	isSetupStepId,
	missingRequiredSettings,
	neighbourStep,
	parseIsoDate,
	paydayCheck,
	settingsSnapshotOf,
	settingsStepCheck,
	envelopeSkip,
	ENVELOPE_SKIP_BLOCKED_WORDS,
	setupBannerWords as bannerWords,
	setupFactsOf,
	setupProgress,
	setupSettingFields,
	setupStepTitle,
	setupStepWords,
	starterEnvelopeInput,
	weeklyStart,
	weeklyStepCheck,
	STARTER_ENVELOPES,
	type EnvelopeRecord,
	type EnvelopesSnapshot,
	type RecurringSnapshot,
	type SetupFacts,
	type SettingsSnapshot,
	paydayErrorsOf,
	envelopeStepErrorsOf,
} from "../src/index.ts";
import type { SimplefinStatus } from "../src/wire.ts";

// Built from parts so no phone-shaped number sits in the source.
const PHONE = ["555", "0142"].join("");

const d = parseIsoDate;
// Thu Dec 3, 2026.
const TODAY = d("2026-12-03");
const PEOPLE = [
	{ value: "gomez", label: "Gomez" },
	{ value: "morticia", label: "Morticia" },
];

const row = (key: string, value: string, from = "2026-01-01") => ({
	key,
	effectiveFrom: d(from),
	value,
	label: key,
});

const settings = (rows: ReturnType<typeof row>[]): SettingsSnapshot =>
	settingsSnapshotOf({ today: TODAY, timeZone: "America/New_York", people: PEOPLE, rows });

const SET_ALL = [
	row("time_zone", "America/New_York"),
	row("cushion", "50000"),
	row("escrow", "150000"),
	row("family_loan_owed", "0"),
	row("mortgage_words", '["mortgage"]'),
	row("paycheck_words", '["payroll"]'),
	row("virtual_card_owner", "gomez"),
	row("reconcile_mode", "dry-run"),
	row("roll_cap_days", "3"),
	row("bank_virtual_card_start", "x"),
	row("bank_virtual_card_marker", "y"),
	row("bank_debit_leads", '["a"]'),
	row("bank_card_word", "Card"),
	row("bank_place_codes", '["NY"]'),
	row("bank_transfer_words", '["transfer"]'),
];

const weekly = (id: string, name: string, cents: number | null): EnvelopeRecord => ({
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
	madeBy: "Gomez",
	version: 0,
	fund: null,
});

const custom = (over: Partial<EnvelopeRecord> = {}): EnvelopeRecord => ({
	...weekly("trip", "Summer trip", 50_000),
	builtIn: false,
	cadence: "custom",
	start: d("2026-12-01"),
	end: d("2027-06-01"),
	...over,
});

const envelopes = (list: EnvelopeRecord[]): EnvelopesSnapshot => ({
	today: TODAY,
	envelopes: list,
	taken: [],
});

const RECURRING_EMPTY: RecurringSnapshot = { today: TODAY, items: [] };

const BANK_OFF: SimplefinStatus = {
	connected: false,
	key: "ready",
	unreadable: false,
	lastTestAt: null,
	needsRelogin: false,
};
const BANK_ON: SimplefinStatus = { ...BANK_OFF, connected: true };

const facts = (over: Partial<Parameters<typeof setupFactsOf>[0]> = {}): SetupFacts =>
	setupFactsOf({
		settings: settings(SET_ALL),
		recurring: {
			today: TODAY,
			items: [
				{
					id: "r1",
					name: "Gomez paycheck",
					amountCents: 210_000,
					kind: "income",
					paycheck: "paycheck",
					schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
					entriesAhead: 2,
				},
			],
		},
		envelopes: envelopes([weekly("groceries", "Groceries", 22_500), weekly("shopping", "Shopping", 9_000)]),
		bank: BANK_ON,
		...over,
	});

describe("the steps", () => {
	it("says which step of six", () => {
		expect(setupStepWords("welcome")).toBe("Step 1 of 6");
		expect(setupStepWords("bank")).toBe("Step 2 of 6");
		expect(setupStepWords("done")).toBe("Step 6 of 6");
		expect(setupStepTitle("paydays")).toBe("Paydays");
	});

	it("walks back and next, and stops at each end", () => {
		expect(neighbourStep("welcome", "back")).toBeUndefined();
		expect(neighbourStep("welcome", "next")).toBe("bank");
		expect(neighbourStep("settings", "next")).toBe("done");
		expect(neighbourStep("done", "next")).toBeUndefined();
		expect(neighbourStep("done", "back")).toBe("settings");
		expect(neighbourStep("bank", "back")).toBe("welcome");
		expect(neighbourStep("paydays", "back")).toBe("bank");
	});

	it("reads a step id from text only when it is one", () => {
		expect(isSetupStepId("paydays")).toBe(true);
		expect(isSetupStepId("Paydays")).toBe(false);
		expect(isSetupStepId("")).toBe(false);
	});
});

describe("the facts", () => {
	it("keeps only paychecks that are running or still to come", () => {
		const base = {
			amountCents: 1000,
			kind: "income" as const,
			entriesAhead: 0,
		};
		const monthly = (end?: string) => ({
			unit: "month" as const,
			every: 1,
			day: 1,
			start: d("2026-01-01"),
			shift: "before" as const,
			...(end === undefined ? {} : { end: d(end) }),
		});
		const f = facts({
			recurring: {
				today: TODAY,
				items: [
					{ ...base, id: "old", name: "Old paycheck", paycheck: "paycheck", schedule: monthly("2026-12-02") },
					{ ...base, id: "today", name: "Ends today", paycheck: "paycheck", schedule: monthly("2026-12-03") },
					{ ...base, id: "open", name: "No end", paycheck: "paycheck", schedule: monthly() },
					{ ...base, id: "bill", name: "Bill", kind: "fixed", amountCents: -500, schedule: monthly() },
				],
			},
		});
		expect(f.paychecks.map((p) => p.id)).toEqual(["today", "open"]);
	});

	it("words each paycheck with its schedule and amount", () => {
		expect(facts().paychecks).toEqual([
			{ id: "r1", name: "Gomez paycheck", amountCents: 210_000, words: "Every 2 weeks on Friday" },
		]);
	});

	it("counts open custom envelopes the viewer can see, not closed or hidden ones", () => {
		const f = facts({
			envelopes: envelopes([
				weekly("groceries", "Groceries", 22_500),
				custom(),
				custom({ id: "old", closedOn: d("2026-11-01") }),
				custom({ id: "hidden", hidden: true, name: null }),
			]),
		});
		expect(f.customEnvelopes).toBe(1);
		expect(f.weekly).toEqual([{ id: "groceries", name: "Groceries", cents: 22_500 }]);
	});

	it("lists only the built-in weekly envelopes in the open: not a built-in of another kind, a hidden one or a custom one", () => {
		const f = facts({
			envelopes: envelopes([
				weekly("groceries", "Groceries", 22_500),
				{ ...weekly("other", "Other", 1_000), cadence: "custom" },
				{ ...weekly("secret", "Secret", 1_000), hidden: true },
				{ ...weekly("mine", "Mine", 1_000), builtIn: false },
			]),
		});
		expect(f.weekly.map((w) => w.id)).toEqual(["groceries"]);
	});

	it("treats a blank row (turned off) as no value, and a phone as set without showing it", () => {
		const f = facts({
			settings: settings([
				...SET_ALL.filter((r) => r.key !== "cushion"),
				row("cushion", "50000", "2026-01-01"),
				row("cushion", "", "2026-12-01"),
				row("admin_phone", PHONE),
			]),
		});
		expect(f.settingsSet).toContain("admin_phone");
		expect(f.settingsSet).not.toContain("cushion");
	});

	it("flags a bank key or a saved connection that is no use", () => {
		expect(facts({ bank: { ...BANK_OFF, key: "missing" } }).bank).toEqual({
			connected: false,
			problem: true,
		});
		expect(facts({ bank: { ...BANK_OFF, unreadable: true } }).bank).toEqual({
			connected: false,
			problem: true,
		});
		expect(facts({ bank: BANK_OFF }).bank).toEqual({ connected: false, problem: false });
		expect(facts({ bank: BANK_ON }).bank).toEqual({ connected: true, problem: false });
	});

	it("names required settings outside the wizard that have no value", () => {
		const f = facts({ settings: settings(SET_ALL.filter((r) => r.key !== "roll_cap_days")) });
		expect(f.otherMissing).toEqual(["Roll cap"]);
		expect(facts().otherMissing).toEqual([]);
	});
});

describe("progress", () => {
	it("counts one person and one weekly envelope with an amount as done", () => {
		const p = setupProgress(
			facts({
				settings: settings(SET_ALL),
				envelopes: envelopes([weekly("groceries", "Groceries", 22_500)]),
			}),
		);
		expect(p.steps.find((s) => s.id === "envelopes")?.state).toBe("done");
		const one = setupProgress({ ...facts(), people: [{ value: "gomez", label: "Gomez" }] });
		expect(one.steps.find((s) => s.id === "welcome")).toMatchObject({
			state: "done",
			summary: "1 person can sign in: Gomez.",
		});
	});

	it("is complete when everything is set up", () => {
		const p = setupProgress(facts());
		expect(p.complete).toBe(true);
		expect(p.doneCount).toBe(5);
		expect(p.total).toBe(5);
		expect(p.next).toBeUndefined();
		expect(p.words).toBe("5 of 5 steps are done.");
		expect(p.steps.map((s) => [s.id, s.state, s.stateWords])).toEqual([
			["welcome", "done", "Done"],
			["bank", "done", "Done"],
			["paydays", "done", "Done"],
			["envelopes", "done", "Done"],
			["settings", "done", "Done"],
			["done", "done", "Done"],
		]);
		expect(p.steps.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6]);
	});

	it("is not complete while another required setting has no value, even when all five steps are done", () => {
		const p = setupProgress(facts({ settings: settings(SET_ALL.filter((r) => r.key !== "roll_cap_days")) }));
		expect(p.doneCount).toBe(5);
		expect(p.words).toBe("5 of 5 steps are done.");
		expect(p.tasksDone).toBe(true);
		expect(p.otherMissing).toBe(1);
		expect(p.complete).toBe(false);
		expect(p.next).toBeUndefined();
		expect(p.steps.at(-1)).toMatchObject({
			id: "done",
			state: "todo",
			stateWords: "To do",
			summary: "The steps are done, but 1 setting still needs a value.",
		});
		const many = setupProgress(
			facts({
				settings: settings(SET_ALL.filter((r) => !["roll_cap_days", "reconcile_mode"].includes(r.key))),
			}),
		);
		expect(many.otherMissing).toBe(2);
		expect(many.steps.at(-1)?.summary).toBe("The steps are done, but 2 settings still need a value.");
	});

	it("says a step is still to do before it says a setting is, and complete only with both clear", () => {
		const p = setupProgress(
			facts({
				recurring: RECURRING_EMPTY,
				settings: settings(SET_ALL.filter((r) => r.key !== "roll_cap_days")),
			}),
		);
		expect(p.tasksDone).toBe(false);
		expect(p.complete).toBe(false);
		expect(p.steps.at(-1)?.summary).toBe("Some steps are still to do. You can come back any time.");
		const clear = setupProgress(facts());
		expect(clear.tasksDone).toBe(true);
		expect(clear.otherMissing).toBe(0);
		expect(clear.complete).toBe(true);
	});

	it("is empty for a brand new household, and points at the first thing to do", () => {
		const p = setupProgress(
			facts({
				settings: settings(SET_ALL.filter((r) => !["time_zone", "cushion", "escrow"].includes(r.key))),
				recurring: RECURRING_EMPTY,
				envelopes: envelopes([weekly("groceries", "Groceries", null), weekly("shopping", "Shopping", null)]),
				bank: BANK_OFF,
			}),
		);
		expect(p.complete).toBe(false);
		expect(p.doneCount).toBe(1);
		expect(p.next).toBe("bank");
		expect(p.steps.map((s) => s.state)).toEqual(["done", "todo", "todo", "todo", "todo", "todo"]);
		expect(p.steps.map((s) => s.summary)).toEqual([
			"2 people can sign in: Gomez and Morticia.",
			"The bank is not connected.",
			"No paycheck is set up.",
			"0 of 2 weekly envelopes have an amount.",
			"Still to set: Household time zone, Cushion and Escrow.",
			"Some steps are still to do. You can come back any time.",
		]);
	});

	it("says a saved but unusable bank connection needs a look", () => {
		const p = setupProgress(facts({ bank: { ...BANK_OFF, unreadable: true } }));
		const bank = p.steps.find((s) => s.id === "bank");
		expect(bank).toMatchObject({
			state: "attention",
			stateWords: "Needs a look",
			summary: "The bank connection is saved but can't be used right now.",
		});
		expect(p.next).toBe("bank");
		expect(p.doneCount).toBe(4);
	});

	it("counts partly set weekly envelopes, and singular words", () => {
		const p = setupProgress(
			facts({
				envelopes: envelopes([
					weekly("groceries", "Groceries", 22_500),
					weekly("shopping", "Shopping", null),
				]),
			}),
		);
		expect(p.steps.find((s) => s.id === "envelopes")).toMatchObject({
			state: "todo",
			summary: "1 of 2 weekly envelopes have an amount.",
		});
		const one = setupProgress(
			facts({ settings: { ...settings(SET_ALL), people: [{ value: "gomez", label: "Gomez" }] } }),
		);
		expect(one.steps.at(0)?.summary).toBe("1 person can sign in: Gomez.");
		expect(
			setupProgress(facts({ settings: { ...settings(SET_ALL), people: [] } })).steps.at(0),
		).toMatchObject({
			state: "todo",
			summary: "Nobody can sign in yet.",
		});
	});

	it("falls back on custom envelopes when there are no weekly ones", () => {
		const none = setupProgress(facts({ envelopes: envelopes([]) }));
		expect(none.steps.find((s) => s.id === "envelopes")).toMatchObject({
			state: "todo",
			summary: "0 custom envelopes.",
		});
		const some = setupProgress(facts({ envelopes: envelopes([custom()]) }));
		expect(some.steps.find((s) => s.id === "envelopes")).toMatchObject({
			state: "done",
			summary: "1 custom envelope.",
		});
	});

	it("words paychecks and lists them by name", () => {
		const p = setupProgress(facts());
		expect(p.steps.find((s) => s.id === "paydays")?.summary).toBe("1 paycheck: Gomez paycheck.");
		expect(p.steps.find((s) => s.id === "settings")?.summary).toBe("Time zone, cushion and escrow are set.");
	});

	it("lists the settings still to set in the order the step asks", () => {
		expect(missingRequiredSettings(facts({ settings: settings([]) }))).toEqual([
			"time_zone",
			"cushion",
			"escrow",
		]);
		expect(missingRequiredSettings(facts())).toEqual([]);
	});
});

// The notice's cases read a household that has said nothing about envelopes, unless a case says otherwise.
const setupBannerWords = (input: Omit<Parameters<typeof bannerWords>[0], "settings">) =>
	bannerWords({ settings: settings(SET_ALL), ...input });

describe("the Finish setting up notice", () => {
	const noPay = RECURRING_EMPTY;
	const withPay: RecurringSnapshot = {
		today: TODAY,
		items: [
			{
				id: "r1",
				name: "Gomez paycheck",
				amountCents: 210_000,
				kind: "income",
				paycheck: "paycheck",
				schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
				entriesAhead: 2,
			},
		],
	};
	const blank = envelopes([weekly("groceries", "Groceries", null), weekly("shopping", "Shopping", null)]);
	const amounts = envelopes([
		weekly("groceries", "Groceries", 22_500),
		weekly("shopping", "Shopping", 9_000),
	]);

	it("names what the spend check needs and is missing", () => {
		expect(setupBannerWords({ recurring: noPay, envelopes: blank })).toEqual({
			title: "Finish setting up",
			body: "Still to do: paydays and envelopes. The spend check is only as good as these.",
			asksEnvelopes: true,
		});
		expect(setupBannerWords({ recurring: noPay, envelopes: amounts })).toEqual({
			title: "Finish setting up",
			body: "Still to do: paydays. The spend check is only as good as these.",
			asksEnvelopes: false,
		});
		expect(setupBannerWords({ recurring: withPay, envelopes: blank })?.body).toBe(
			"Still to do: envelopes. The spend check is only as good as these.",
		);
	});

	it("says nothing when a payday and a weekly amount are there", () => {
		expect(setupBannerWords({ recurring: withPay, envelopes: amounts })).toBeUndefined();
	});

	it("does not nag a household that leaves one weekly envelope blank on purpose", () => {
		const oneBlank = envelopes([
			weekly("groceries", "Groceries", 22_500),
			weekly("shopping", "Shopping", null),
		]);
		expect(setupBannerWords({ recurring: withPay, envelopes: oneBlank })).toBeUndefined();
	});

	it("counts an open custom envelope when there are no weekly ones, and not otherwise", () => {
		expect(setupBannerWords({ recurring: withPay, envelopes: envelopes([custom()]) })).toBeUndefined();
		expect(setupBannerWords({ recurring: withPay, envelopes: envelopes([]) })?.body).toBe(
			"Still to do: envelopes. The spend check is only as good as these.",
		);
	});

	it("does not ask for another envelope when the only ones were closed", () => {
		const closed = envelopes([custom({ closedOn: d("2026-11-01") })]);
		expect(setupBannerWords({ recurring: withPay, envelopes: closed })).toBeUndefined();
		const f = facts({ envelopes: closed });
		expect(f.customEnvelopes).toBe(0);
		const step = setupProgress(f).steps.find((s) => s.id === "envelopes");
		expect(step?.state).toBe("done");
		expect(step?.summary).toBe("No open custom envelopes (earlier ones are closed).");
		const hidden = envelopes([custom({ hidden: true, name: null })]);
		expect(setupBannerWords({ recurring: withPay, envelopes: hidden })?.body).toContain("envelopes");
		// Only custom and fund envelopes count: not a built-in one, and not a made one of another cadence.
		const builtIn = envelopes([{ ...custom(), builtIn: true }]);
		expect(setupBannerWords({ recurring: withPay, envelopes: builtIn })?.body).toContain("envelopes");
		expect(facts({ envelopes: builtIn }).customEver).toBe(false);
		const made = envelopes([{ ...custom(), cadence: "weekly" }]);
		expect(facts({ envelopes: made }).customEver).toBe(false);
	});

	it("ignores a paycheck that has ended, like the wizard does", () => {
		const ended: RecurringSnapshot = {
			today: TODAY,
			items: withPay.items.map((i) => ({ ...i, schedule: { ...i.schedule, end: d("2026-12-02") } })),
		};
		expect(setupBannerWords({ recurring: ended, envelopes: amounts })?.body).toBe(
			"Still to do: paydays. The spend check is only as good as these.",
		);
	});

	it("says only what it can read: a part that could not be read is not called missing", () => {
		expect(setupBannerWords({ recurring: undefined, envelopes: blank })?.body).toBe(
			"Still to do: envelopes. The spend check is only as good as these.",
		);
		expect(setupBannerWords({ recurring: noPay, envelopes: undefined })?.body).toBe(
			"Still to do: paydays. The spend check is only as good as these.",
		);
		expect(setupBannerWords({ recurring: undefined, envelopes: amounts })).toBeUndefined();
		expect(setupBannerWords({ recurring: withPay, envelopes: undefined })).toBeUndefined();
		expect(setupBannerWords({ recurring: undefined, envelopes: undefined })).toBeUndefined();
	});
});

describe("a payday", () => {
	const good = { ...blankPaydayInput("gomez"), next: "2026-12-11", amount: "2,100" };
	const check = (over: Partial<typeof good> = {}, recurring = RECURRING_EMPTY) =>
		paydayCheck(recurring, PEOPLE, { ...good, ...over });

	it("builds the Recurring page's own request for a paycheck every 2 weeks", () => {
		expect(check()).toEqual({
			ok: true,
			request: {
				name: "Gomez paycheck",
				amountCents: 210_000,
				kind: "income",
				paycheck: "paycheck",
				schedule: { unit: "week", every: 2, weekday: 5, start: "2026-12-11", shift: "before" },
			},
			words: "Gomez paycheck: Every 2 weeks on Friday, $2,100.00.",
			warnings: [],
		});
	});

	it("builds a weekly one on the day of the week of the next payday", () => {
		expect(check({ repeat: "weekly", next: "2026-12-07" })).toMatchObject({
			ok: true,
			request: { schedule: { unit: "week", every: 1, weekday: 1, start: "2026-12-07" } },
			words: "Gomez paycheck: Every Monday, $2,100.00.",
		});
	});

	it("builds a monthly one on the day of the month, and a mortgage paycheck when asked", () => {
		const monthly = check({ repeat: "monthly", next: "2026-12-15", who: "morticia", mortgage: true });
		expect(monthly).toMatchObject({
			ok: true,
			request: {
				name: "Morticia paycheck",
				paycheck: "mortgage paycheck",
				schedule: { unit: "month", every: 1, day: 15, start: "2026-12-15", shift: "before" },
			},
			words: "Morticia paycheck: On the 15th of every month, $2,100.00.",
		});
	});

	it("takes today as the next payday and refuses a day that has gone by", () => {
		expect(check({ next: "2026-12-03" }).ok).toBe(true);
		expect(check({ next: "2026-12-02" })).toEqual({
			ok: false,
			errors: { next: "Pick today or a later day: the next payday is the first one to come." },
			first: "next",
		});
	});

	it("says every mistake at once, in the order the form shows them", () => {
		expect(
			paydayCheck(RECURRING_EMPTY, PEOPLE, { who: "", repeat: "", next: "", amount: "", mortgage: false }),
		).toEqual({
			ok: false,
			errors: {
				who: "Pick who gets this paycheck.",
				repeat: "Pick how often it comes.",
				next: "Pick the next payday.",
				amount: "Enter an amount in dollars and cents, like 12.50.",
			},
			first: "who",
		});
		expect(check({ who: "nobody" })).toMatchObject({ ok: false, first: "who" });
		expect(check({ repeat: "daily" })).toMatchObject({ ok: false, first: "repeat" });
	});

	it("passes on the Recurring page's words for an amount", () => {
		expect(check({ amount: "abc" })).toEqual({
			ok: false,
			errors: { amount: "Enter an amount in dollars and cents, like 12.50." },
			first: "amount",
		});
		const zero = check({ amount: "0" });
		expect(zero.ok).toBe(false);
		expect(zero.ok ? "" : zero.errors.amount).toContain("$0.00");
		expect(check({ amount: "2000000" })).toMatchObject({ ok: false, first: "amount" });
	});

	it("reports the amount mistake beside a bad day or person", () => {
		const noWho = check({ who: "", amount: "x" });
		expect(noWho).toMatchObject({ ok: false, first: "who" });
		expect(noWho.ok ? [] : Object.keys(noWho.errors)).toEqual(["who", "amount"]);
		const noDay = check({ next: "", amount: "x" });
		expect(noDay.ok).toBe(false);
		expect(noDay.ok ? [] : Object.keys(noDay.errors)).toEqual(["next", "amount"]);
	});

	it("refuses a second paycheck with the same name on the same days", () => {
		const first = check();
		if (!first.ok) throw new Error("setup");
		const running: RecurringSnapshot = {
			today: TODAY,
			items: [{ ...first.request, id: "r1", entriesAhead: 0 }],
		};
		expect(check({}, running)).toMatchObject({ ok: false, first: "who" });
		// Someone else's paycheck has another name, so it is fine.
		expect(check({ who: "morticia" }, running).ok).toBe(true);
	});

	it("takes a mortgage paycheck that comes at least monthly", () => {
		expect(check({ mortgage: true })).toMatchObject({ ok: true, request: { paycheck: "mortgage paycheck" } });
	});
});

describe("weekly amounts", () => {
	const snap = envelopes([
		weekly("groceries", "Groceries", null),
		weekly("shopping", "Shopping", 9_000),
		custom(),
	]);

	it("starts each weekly field on what the envelope holds, and leaves custom ones out", () => {
		expect(weeklyStart(snap)).toEqual({ groceries: "", shopping: "90.00" });
	});

	it("sends only what changed, starting this week", () => {
		expect(weeklyStepCheck(snap, { groceries: "225", shopping: "90" })).toEqual({
			ok: true,
			saves: [
				{
					id: "groceries",
					name: "Groceries",
					version: 0,
					request: { cents: 22_500, start: "this-week" },
					warnings: [],
				},
			],
		});
	});

	it("skips blank fields", () => {
		expect(weeklyStepCheck(snap, { groceries: "  ", shopping: "" })).toEqual({ ok: true, saves: [] });
		expect(weeklyStepCheck(snap, {})).toEqual({ ok: true, saves: [] });
	});

	it("puts each mistake on its own envelope and names the first", () => {
		expect(weeklyStepCheck(snap, { groceries: "abc", shopping: "-5" })).toEqual({
			ok: false,
			errors: {
				groceries: "Enter an amount in dollars and cents, like 12.50.",
				shopping: "Enter an amount in dollars and cents, like 12.50.",
			},
			first: "groceries",
		});
		expect(weeklyStepCheck(snap, { groceries: "10", shopping: "x" })).toMatchObject({
			ok: false,
			first: "shopping",
		});
	});

	it("carries the heads-up that the check gives", () => {
		const spent = envelopes([{ ...weekly("groceries", "Groceries", 22_500), spentCents: 10_000 }]);
		const result = weeklyStepCheck(spent, { groceries: "50" });
		expect(result.ok && result.saves.at(0)?.warnings.length).toBe(1);
	});

	it("a hidden or custom envelope is never asked for", () => {
		const hidden = envelopes([{ ...weekly("private-1", "x", 100), hidden: true }, custom()]);
		expect(weeklyStepCheck(hidden, { "private-1": "5", trip: "5" })).toEqual({ ok: true, saves: [] });
	});
});

describe("a custom envelope", () => {
	const snap = envelopes([weekly("groceries", "Groceries", 22_500)]);
	const good = { name: "Summer trip", total: "500", last: "2027-06-01", private: false };

	it("starts today and makes its tag from its name", () => {
		expect(envelopeStepCheck(snap, good)).toEqual({
			ok: true,
			request: {
				name: "Summer trip",
				tag: "summertrip",
				kind: "budget",
				start: "2026-12-03",
				end: "2027-06-01",
				cents: 50_000,
				private: false,
			},
			warnings: [],
		});
	});

	it("carries Private", () => {
		expect(envelopeStepCheck(snap, { ...good, private: true })).toMatchObject({
			ok: true,
			request: { private: true },
		});
	});

	it("puts each mistake on the field the person sees", () => {
		expect(envelopeStepCheck(snap, { name: "", total: "", last: "", private: false })).toEqual({
			ok: false,
			errors: {
				name: "Enter a name.",
				total: "Enter an amount in dollars and cents, like 12.50.",
				last: "Pick the last day.",
			},
			first: "name",
		});
		expect(envelopeStepCheck(snap, { ...good, last: "2026-11-01" })).toEqual({
			ok: false,
			errors: { last: "The last day can't be before the first day." },
			first: "last",
		});
		expect(envelopeStepCheck(snap, { ...good, total: "0" })).toMatchObject({ ok: false, first: "total" });
	});

	it("says so when a name can't make a tag", () => {
		const result = envelopeStepCheck(snap, { ...good, name: "2026" });
		expect(result).toMatchObject({
			ok: false,
			first: "name",
			errors: { name: "Use some letters in the name: the envelope's tag is made from them." },
		});
	});

	it("refuses a tag that is already taken, by name", () => {
		const taken: EnvelopesSnapshot = { ...snap, taken: [{ tag: "summertrip", by: "Gomez's trip" }] };
		expect(envelopeStepCheck(taken, good)).toMatchObject({
			ok: false,
			errors: { name: "Another envelope already has a name like this. Pick another name." },
		});
	});

	it("words a tag clash as a name clash, whatever the tag's owner is, and never names the other envelope", () => {
		const car = (taken: EnvelopesSnapshot["taken"]) =>
			envelopeStepCheck({ ...snap, taken }, { ...good, name: "Car repairs" });
		const clash = "Another envelope already has a name like this. Pick another name.";
		// "Carrepairs" is the same tag as "Car repairs": the person never sees a tag.
		expect(car([{ tag: "carrepairs", by: "Private fund" }])).toMatchObject({ errors: { name: clash } });
		expect(car([{ tag: "carrepairs" }])).toMatchObject({ errors: { name: clash } });
		expect(car([{ tag: "carrepairs", word: true }])).toMatchObject({
			errors: { name: "That name is too close to a word the app already uses. Pick another name." },
		});
		expect(JSON.stringify(car([{ tag: "carrepairs", by: "Private fund" }]))).not.toContain("Private fund");
	});

	it("makes a blank form and a starter form from the day", () => {
		expect(blankEnvelopeStepInput(TODAY)).toEqual({
			name: "",
			total: "",
			last: "2027-12-03",
			private: false,
		});
		const birthday = STARTER_ENVELOPES.find((s) => s.name === "Birthday party");
		if (birthday === undefined) throw new Error("starter");
		expect(starterEnvelopeInput(TODAY, birthday)).toEqual({
			name: "Birthday party",
			total: "",
			last: "2027-03-03",
			private: false,
		});
		expect(STARTER_ENVELOPES.map((s) => s.name)).toEqual([
			"Holiday gifts",
			"Summer trip",
			"Car repairs",
			"Birthday party",
		]);
		expect(STARTER_ENVELOPES.map((s) => s.days)).toEqual([365, 365, 365, 90]);
	});
});

describe("settings", () => {
	const bare = settings(SET_ALL.filter((r) => !["time_zone", "cushion", "escrow"].includes(r.key)));

	it("draws a field for each key with what it holds now, and never a phone number", () => {
		const fields = setupSettingFields(settings([...SET_ALL, row("admin_phone", PHONE)]), [
			"cushion",
			"admin_phone",
			"sales_tax_place",
			"nope",
		]);
		expect(fields.map((f) => f.key)).toEqual(["cushion", "admin_phone", "sales_tax_place"]);
		expect(fields.at(0)).toMatchObject({
			label: "Cushion in dollars",
			value: "500.00",
			now: "$500.00",
			required: true,
		});
		expect(fields.at(1)).toMatchObject({ value: "", now: "A number ending in 42", required: false });
		expect(fields.at(2)).toMatchObject({ value: "", now: "Not set yet.", required: false });
		expect(fields.at(2)?.choices.length).toBeGreaterThan(1);
	});

	it("leaves out a key the snapshot holds no record of", () => {
		const snap = settings(SET_ALL);
		const without = { ...snap, settings: snap.settings.filter((r) => r.key !== "cushion") };
		expect(setupSettingFields(without, ["cushion", "escrow"]).map((f) => f.key)).toEqual(["escrow"]);
	});

	it("says a key with no value is not set yet", () => {
		expect(setupSettingFields(bare, ["cushion"]).at(0)).toMatchObject({ value: "", now: "Not set yet." });
	});

	it("sends only what changed, from today", () => {
		const result = settingsStepCheck(bare, ["time_zone", "cushion", "escrow"], {
			time_zone: "America/Chicago",
			cushion: "$500",
			escrow: "",
		});
		expect(result).toEqual({
			ok: true,
			saves: [
				{
					key: "time_zone",
					label: "Household time zone",
					request: {
						key: "time_zone",
						value: "America/Chicago",
						effectiveFrom: "2026-12-03",
						expected: "0@none",
					},
					summary: "Household time zone is now America/Chicago.",
				},
				{
					key: "cushion",
					label: "Cushion",
					request: { key: "cushion", value: "$500", effectiveFrom: "2026-12-03", expected: "0@none" },
					summary: "Cushion is now $500.00.",
				},
			],
		});
	});

	it("leaves a value that is already in force alone", () => {
		const set = settings(SET_ALL);
		expect(settingsStepCheck(set, ["cushion"], { cushion: "500.00" })).toEqual({ ok: true, saves: [] });
		expect(settingsStepCheck(set, ["cushion"], { cushion: "$500" })).toEqual({ ok: true, saves: [] });
		expect(settingsStepCheck(set, ["time_zone"], { time_zone: "America/New_York" })).toEqual({
			ok: true,
			saves: [],
		});
		expect(settingsStepCheck(set, ["cushion"], { cushion: "600" })).toMatchObject({ ok: true });
	});

	it("puts the Settings page's words on each mistake", () => {
		expect(
			settingsStepCheck(bare, ["time_zone", "cushion"], { time_zone: "Mars/Base", cushion: "lots" }),
		).toEqual({
			ok: false,
			errors: {
				time_zone: "That isn't a time zone the app knows. Use a name like America/New_York.",
				cushion: "Enter an amount in dollars and cents, like 12.50.",
			},
			first: "time_zone",
		});
	});

	it("checks a phone number's shape without ever comparing it", () => {
		const set = settings([...SET_ALL, row("admin_phone", PHONE)]);
		expect(settingsStepCheck(set, ["admin_phone"], { admin_phone: PHONE })).toMatchObject({ ok: true });
		expect(settingsStepCheck(set, ["admin_phone"], { admin_phone: "12" })).toMatchObject({
			ok: false,
			first: "admin_phone",
		});
	});

	it("says a key that already changed today has to wait for another day", () => {
		const set = settings([...SET_ALL, row("cushion", "70000", "2026-12-03")]);
		const waits = settingsStepCheck(set, ["cushion"], { cushion: "800" });
		expect(waits.ok).toBe(false);
		expect(waits.ok ? "" : waits.errors["cushion"]).toContain("already has a value that starts on that day");
	});

	it("passes over a field left empty or blank, however many keys are asked for", () => {
		expect(settingsStepCheck(bare, ["time_zone", "cushion"], { time_zone: "", cushion: "   " })).toEqual({
			ok: true,
			saves: [],
		});
		expect(settingsStepCheck(bare, ["time_zone", "cushion"], {})).toEqual({ ok: true, saves: [] });
	});

	it("passes over a key it doesn't know", () => {
		expect(
			settingsStepCheck(bare, ["nope", "simplefin_access"], { nope: "x", simplefin_access: "y" }),
		).toEqual({
			ok: true,
			saves: [],
		});
	});
});

describe("a refusal from the server, on the wizard's fields", () => {
	it("maps a Recurring refusal to who, how often, the day and the amount, first mistake winning", () => {
		expect(
			paydayErrorsOf({
				name: "Enter a name.",
				paycheck: "A paycheck is income.",
				amount: "Enter an amount.",
				every: "Enter a whole number from 1 to 99.",
				unit: "Pick weeks, months or years.",
				weekday: "Choose the day of the week.",
				day: "Choose the day of the month.",
				start: "Pick a real day.",
				effective: "Pick a real day.",
				end: "The end day is before the start day.",
				shift: "Pick what happens when the bank is closed.",
			}),
		).toEqual({
			who: "Enter a name.",
			amount: "Enter an amount.",
			repeat: "Enter a whole number from 1 to 99.",
			next: "Choose the day of the week.",
		});
		expect(paydayErrorsOf({})).toEqual({});
		// A mistake on a field the wizard has no box for is shown on the person.
		expect(paydayErrorsOf(Object.fromEntries([["colour", "Pick a colour."]]))).toEqual({
			who: "Pick a colour.",
		});
	});

	it("maps an Envelopes refusal to the name, the total and the last day", () => {
		expect(
			envelopeStepErrorsOf(
				{
					tag: "That tag is already taken. Pick another.",
					name: "Enter a name.",
					kind: "Pick budget or fund.",
					start: "Pick the first day.",
					end: "Pick the last day.",
					amount: "Enter a total more than $0.",
					private: "A fund can't be private.",
				},
				"Trip",
			),
		).toEqual({
			name: "Another envelope already has a name like this. Pick another name.",
			last: "Pick the first day.",
			total: "Enter a total more than $0.",
		});
		expect(envelopeStepErrorsOf(Object.fromEntries([["colour", "Pick a colour."]]), "Trip")).toEqual({
			name: "Pick a colour.",
		});
		expect(envelopeStepErrorsOf({ tag: "Enter a tag" }, "123")).toEqual({
			name: "Use some letters in the name: the envelope's tag is made from them.",
		});
	});
});

describe("the household's Don't ask about envelopes", () => {
	const declined = settings([...SET_ALL, row("setup_envelopes", "skip")]);
	const none = envelopes([]);

	it("stops the notice asking about envelopes, and only envelopes", () => {
		expect(bannerWords({ recurring: RECURRING_EMPTY, envelopes: none, settings: declined })).toEqual({
			title: "Finish setting up",
			body: "Still to do: paydays. The spend check is only as good as these.",
			asksEnvelopes: false,
		});
		expect(bannerWords({ recurring: undefined, envelopes: none, settings: declined })).toBeUndefined();
	});

	it("is asked again when it is set back to Ask, or its day has not come", () => {
		const asks = [
			settings([row("setup_envelopes", "skip"), row("setup_envelopes", "ask", "2026-06-01")]),
			settings([row("setup_envelopes", "skip", "2026-12-04")]),
		];
		for (const s of asks) {
			expect(bannerWords({ recurring: undefined, envelopes: none, settings: s })?.asksEnvelopes).toBe(true);
		}
	});

	it("never calls envelopes missing when Settings could not be read", () => {
		expect(bannerWords({ recurring: undefined, envelopes: none, settings: undefined })).toBeUndefined();
	});

	it("marks the wizard's envelope step done, in words that say why", () => {
		const step = (f: SetupFacts) => setupProgress(f).steps.find((s) => s.id === "envelopes");
		expect(step(facts({ envelopes: none }))).toMatchObject({ state: "todo" });
		const said = facts({ envelopes: none, settings: declined });
		expect(said.envelopesDeclined).toBe(true);
		expect(step(said)).toMatchObject({
			state: "done",
			summary: "Not asking about envelopes. You can change this on the Settings page.",
		});
		// With envelopes filled in, the summary still counts them.
		const filled = facts({
			envelopes: envelopes([weekly("groceries", "Groceries", 100)]),
			settings: declined,
		});
		expect(step(filled)?.summary).toBe("All 1 weekly envelopes have an amount.");
	});

	it("is saved as a setting from today, against the version shown, and not twice", () => {
		expect(envelopeSkip(settings(SET_ALL))).toEqual({
			kind: "save",
			request: { key: "setup_envelopes", value: "skip", effectiveFrom: TODAY, expected: "0@none" },
		});
		expect(envelopeSkip(declined)).toEqual({ kind: "already" });
	});

	it("is never called saved when today's value is taken or the setting is not there", () => {
		const blocked = { kind: "blocked", message: ENVELOPE_SKIP_BLOCKED_WORDS };
		expect(envelopeSkip(settings([row("setup_envelopes", "ask", "2026-12-03")]))).toEqual(blocked);
		expect(envelopeSkip({ ...settings(SET_ALL), settings: [] })).toEqual(blocked);
	});
});
