/**
 * The switches that put the mock data source in each state a page has to show, for tests, screenshots and the
 * dev server. They come from the address (`?mock=stale&as=admin&now=2026-12-05T15:00:00Z`) and only when the
 * caller says mock mode is on, so a production build ignores them.
 */

import { TAX_PLACES } from "@home-budget/core";
import type {
	AliasesScenario,
	CleanupScenario,
	CardsScenario,
	SaleEventsScenario,
	TagsScenario,
	EnvelopesScenario,
	InsightsScenario,
	YearReviewScenario,
	RecapScenario,
	RecurringScenario,
	MovementsScenario,
	PlansScenario,
	DebtsScenario,
	TaxesScenario,
	RetirementScenario,
	PlannedScenario,
	ChristmasScenario,
	CollegeScenario,
	ReminderScenario,
	ReceiptScenario,
	SettingsScenario,
} from "@home-budget/mocks";
import type { Role } from "./data-source.ts";

/** The values `?mock=` accepts. */
export const MOCK_SCENARIOS = [
	"stale",
	"empty",
	"error",
	"loading",
	"over",
	"lock",
	"unknown",
	"tight",
	"bad",
	"locked",
	"unlocked",
	"recent",
	"noruns",
	"cleanrun",
	"failedpull",
	"undone",
	"red",
	"clear",
] as const;
/** One named state of the mock household, picked with `?mock=`. */
export type MockScenario = (typeof MOCK_SCENARIOS)[number];

/** What the mock data source can be told: who is looking, the clock and each page's starting state. */
export interface MockOptions {
	/** Which state the data is in; none = the ordinary Addams Thursday. */
	readonly scenario?: MockScenario;
	/** Who is using the page: Morticia (member, the default) or Gomez (admin). */
	readonly as?: Role;
	/** The server's "now" (an instant). */
	readonly now?: Date;
	/**
	 * The real moment, so the ordinary state follows today (the public demo, see `follow-today.ts` in the mocks): the household
	 * moves by whole weeks to the latest Thursday on or before it. Never read from the address; the build passes it, and a
	 * scenario or `now` switch turns it off.
	 */
	readonly followToday?: Date;
	/**
	 * True: the public demo's filled household (`showcase.ts` in the mocks), one ledger behind every page and no page left
	 * empty. Never read from the address; the build passes it, and a scenario turns it off.
	 */
	readonly showcase?: boolean;
	/** True: nobody has an avatar picked, so every badge shows initials (`?avatars=none`). */
	readonly noAvatars?: boolean;
	/** Where Settings' SimpleFIN connection starts (`?simplefin=connected|nokey|badkey|unreadable`); none = not connected, key ready. */
	readonly simplefin?: MockSimplefinStart;
	/** Which table the Aliases page starts with (`?aliases=list|empty|problems`); none = the usual list. */
	readonly aliases?: AliasesScenario;
	/** Which names the Merchant cleanup wizard starts with (`?cleanup=list|one|empty|elsewhere`); none = several. */
	readonly cleanup?: CleanupScenario;
	/** Which table the Cards page starts with (`?cards=list|empty|problems`); none = the usual list. */
	readonly cards?: CardsScenario;
	/** Which list the Tags page starts with (`?tags=list|empty|problems`); none = the usual list. */
	readonly tags?: TagsScenario;
	/** Which sale events the Envelopes page's Sale events section starts with (`?sales=list|empty`); none = the usual list. */
	readonly sales?: SaleEventsScenario;
	/** Which table the Recurring items page starts with (`?recurring=list|empty|problems|history|kinds|subscriptions`); none = the usual list. */
	readonly recurring?: RecurringScenario;
	/** Which rows the Settings editor starts with (`?settings=list|bare|scheduled|off|unset|fresh`); none = the usual rows. */
	readonly settings?: SettingsScenario;
	/** Which envelopes the Envelopes page starts with (`?envelopes=list|empty|goals|unset`); none = the usual household. */
	readonly envelopes?: EnvelopesScenario;
	/** Which plans the Savings plans page starts with (`?plans=list|empty|lean`); none = the usual household. */
	readonly plans?: PlansScenario;
	/** Which debts the Debts page starts with (`?debts=list|empty|promo|never|kinds|plan`); none = the usual household. */
	readonly debts?: DebtsScenario;
	/** Which tax years the Taxes page starts with (`?taxes=list|none|empty|done|owed|aside|old`); none = the usual household (2025 and 2024). */
	readonly taxes?: TaxesScenario;
	/** Which household the Retirement page starts with (`?retirement=list|empty|over|due|stale`); none = the usual household. */
	readonly retirement?: RetirementScenario;
	/** Which planned costs the Planned costs page starts with (`?planned=list|empty`); none = nothing planned, so every other page reads the ordinary household. */
	readonly planned?: PlannedScenario;
	/** Which season the Christmas page starts with (`?christmas=list|empty|over|closed|tagged`); none = an empty list, so every other page reads the ordinary household. */
	readonly christmas?: ChristmasScenario;
	/** Which kids the College page starts with (`?college=list|empty|edges`); none = the three demo kids. */
	readonly college?: CollegeScenario;
	/** Which reminders the Reminders page starts with (`?reminders=list|empty`); none = no reminders, so every other page reads the ordinary household. */
	readonly reminders?: ReminderScenario;
	/** Which receipts the Receipts page starts with (`?receipts=list|empty`); none = none. */
	readonly receipts?: ReceiptScenario;
	/** `?tax=off`: a household whose sales tax rate is 0, so the checks add no tax and the page has no "No sales tax" box (MR-182). */
	readonly tax?: "off";
	/** `?place=omaha-ne`: the household's default tax place (an id from core's table of tax places); none = the app's default. */
	readonly place?: string;
	/** Which table the Money movements page starts with (`?movements=list|empty|problems`); none = the usual list. */
	readonly movements?: MovementsScenario;
	/** How "Report a problem" starts (`?bugreport=on|off|limit|fail`): set up (the usual), not set up, over the hourly limit, or GitHub refusing. */
	readonly bugReport?: MockBugReportStart;
	/** How much history the Insights widgets have (`?insights=history|one-month|partial|empty`); none = four months. */
	readonly insights?: InsightsScenario;
	/** How much history the Year in review has (`?yearreview=full|partial|one-month|empty|no-hours`); none = fifteen months, with hours set. */
	readonly yearReview?: YearReviewScenario;
	/** How much history the Monthly recap has (`?recap=full|short|thin|one-month|empty`); none = eight months. */
	readonly recap?: RecapScenario;
}

/** The states "Report a problem" can start in on the mock (`?bugreport=...`). */
export const MOCK_BUG_REPORT_STARTS = ["on", "off", "limit", "fail"] as const;
/** A starting state of the mock "Report a problem". */
export type MockBugReportStart = (typeof MOCK_BUG_REPORT_STARTS)[number];

/** The histories the mock Insights widgets can start with (`?insights=...`). */
export const MOCK_INSIGHTS_STARTS = [
	"history",
	"one-month",
	"partial",
	"empty",
] as const satisfies readonly InsightsScenario[];

/** The histories the mock Year in review can start with (`?yearreview=...`). */
export const MOCK_YEAR_REVIEW_STARTS = [
	"full",
	"partial",
	"one-month",
	"empty",
	"no-hours",
] as const satisfies readonly YearReviewScenario[];

/** The histories the mock Monthly recap can start with (`?recap=...`). */
export const MOCK_RECAP_STARTS = [
	"full",
	"short",
	"thin",
	"one-month",
	"empty",
] as const satisfies readonly RecapScenario[];

/** The tables the mock Recurring items page can start with (`?recurring=...`). */
export const MOCK_RECURRING_STARTS = [
	"list",
	"empty",
	"problems",
	"history",
	"kinds",
	"subscriptions",
] as const satisfies readonly RecurringScenario[];
/** The states the mock Settings editor can start in (`?settings=...`). */
export const MOCK_SETTINGS_STARTS = [
	"list",
	"bare",
	"scheduled",
	"off",
	"unset",
	"fresh",
] as const satisfies readonly SettingsScenario[];

/** The households the mock Envelopes page can start with (`?envelopes=...`). */
export const MOCK_ENVELOPES_STARTS = [
	"list",
	"empty",
	"unset",
	"goals",
] as const satisfies readonly EnvelopesScenario[];

/** The households the mock Debts page can start with (`?debts=...`). */
export const MOCK_DEBTS_STARTS = [
	"list",
	"empty",
	"promo",
	"never",
	"kinds",
	"plan",
] as const satisfies readonly DebtsScenario[];

/** The households the mock Retirement page can start with (`?retirement=...`). */
export const MOCK_RETIREMENT_STARTS = [
	"list",
	"empty",
	"over",
	"due",
	"stale",
] as const satisfies readonly RetirementScenario[];

/** The households the mock Taxes page can start with (`?taxes=...`). */
export const MOCK_TAXES_STARTS = [
	"list",
	"none",
	"empty",
	"done",
	"owed",
	"aside",
	"old",
] as const satisfies readonly TaxesScenario[];

/** The households the mock Savings plans page can start with (`?plans=...`). */
export const MOCK_PLANS_STARTS = ["list", "empty", "lean"] as const satisfies readonly PlansScenario[];

/** The lists the mock Reminders page can start with (`?reminders=...`). */
export const MOCK_REMINDERS_STARTS = ["list", "empty"] as const satisfies readonly ReminderScenario[];

/** The households the mock College page can start with (`?college=...`). */
export const MOCK_COLLEGE_STARTS = ["list", "empty", "edges"] as const satisfies readonly CollegeScenario[];

/** The seasons the mock Christmas page can start with (`?christmas=...`). */
export const MOCK_CHRISTMAS_STARTS = [
	"list",
	"empty",
	"over",
	"closed",
	"tagged",
] as const satisfies readonly ChristmasScenario[];

/** The lists the mock Planned costs page can start with (`?planned=...`). */
export const MOCK_PLANNED_STARTS = ["list", "empty"] as const satisfies readonly PlannedScenario[];

/** The tables the mock Aliases page can start with (`?aliases=...`). */
export const MOCK_ALIASES_STARTS = [
	"list",
	"empty",
	"problems",
] as const satisfies readonly AliasesScenario[];

/** The names the mock Merchant cleanup wizard can start with (`?cleanup=...`). */
export const MOCK_CLEANUP_STARTS = [
	"list",
	"one",
	"empty",
	"elsewhere",
] as const satisfies readonly CleanupScenario[];

/** The tables the mock Cards page can start with (`?cards=...`). */
export const MOCK_CARDS_STARTS = ["list", "empty", "problems"] as const satisfies readonly CardsScenario[];
/** The lists the mock Tags page can start with (`?tags=...`). */
export const MOCK_TAGS_STARTS = ["list", "empty", "problems"] as const satisfies readonly TagsScenario[];
/** The lists the mock Sale events section can start with (`?sales=...`). */
export const MOCK_SALES_STARTS = ["list", "empty"] as const satisfies readonly SaleEventsScenario[];
/** The tables the mock Money movements page can start with (`?movements=...`). */
export const MOCK_MOVEMENTS_STARTS = [
	"list",
	"empty",
	"problems",
] as const satisfies readonly MovementsScenario[];

/** The states a mock SimpleFIN connection can start in. */
export const MOCK_SIMPLEFIN_STARTS = ["connected", "nokey", "badkey", "unreadable"] as const;
/** A starting state of the mock SimpleFIN connection. */
export type MockSimplefinStart = (typeof MOCK_SIMPLEFIN_STARTS)[number];

/**
 * The household the first-run setup wizard starts from (`?setup=empty|partial|done`). It only fills in the switches that were not
 * given, so a page switch on the same address still wins: `empty` is a new household (no bank, no paycheck, no weekly amount, and no
 * setting has a value, as on a new database), `partial` has the bank and the paychecks but nothing else, `done` has everything.
 */
export const MOCK_SETUP_STARTS = ["empty", "partial", "done"] as const;
/** A starting household for the mock setup wizard. */
export type MockSetupStart = (typeof MOCK_SETUP_STARTS)[number];

const SETUP_DEFAULTS: Readonly<
	Record<MockSetupStart, Pick<MockOptions, "simplefin" | "recurring" | "envelopes" | "settings">>
> = {
	empty: { recurring: "empty", envelopes: "unset", settings: "fresh" },
	partial: { simplefin: "connected", envelopes: "unset", settings: "unset" },
	done: { simplefin: "connected" },
};

/** Reads the switches from a query string. With `enabled` false (not mock mode) every one is ignored. */
export function mockOptionsFromSearch(search: string, enabled: boolean): MockOptions {
	if (!enabled) return {};
	const params = new URLSearchParams(search);
	const scenario = MOCK_SCENARIOS.find((s) => s === params.get("mock"));
	const as = (["member", "admin"] as const).find((r) => r === params.get("as"));
	const simplefin = MOCK_SIMPLEFIN_STARTS.find((s) => s === params.get("simplefin"));
	const aliases = MOCK_ALIASES_STARTS.find((s) => s === params.get("aliases"));
	const cleanup = MOCK_CLEANUP_STARTS.find((s) => s === params.get("cleanup"));
	const cards = MOCK_CARDS_STARTS.find((s) => s === params.get("cards"));
	const tags = MOCK_TAGS_STARTS.find((s) => s === params.get("tags"));
	const sales = MOCK_SALES_STARTS.find((s) => s === params.get("sales"));
	const recurring = MOCK_RECURRING_STARTS.find((s) => s === params.get("recurring"));
	const settings = MOCK_SETTINGS_STARTS.find((s) => s === params.get("settings"));
	const envelopes = MOCK_ENVELOPES_STARTS.find((s) => s === params.get("envelopes"));
	const plans = MOCK_PLANS_STARTS.find((s) => s === params.get("plans"));
	const debts = MOCK_DEBTS_STARTS.find((s) => s === params.get("debts"));
	const taxes = MOCK_TAXES_STARTS.find((s) => s === params.get("taxes"));
	const retirement = MOCK_RETIREMENT_STARTS.find((s) => s === params.get("retirement"));
	const planned = MOCK_PLANNED_STARTS.find((s) => s === params.get("planned"));
	const christmas = MOCK_CHRISTMAS_STARTS.find((s) => s === params.get("christmas"));
	const college = MOCK_COLLEGE_STARTS.find((s) => s === params.get("college"));
	const receipts = (["empty", "list"] as const).find((start) => start === params.get("receipts"));
	const reminders = MOCK_REMINDERS_STARTS.find((s) => s === params.get("reminders"));
	const movements = MOCK_MOVEMENTS_STARTS.find((s) => s === params.get("movements"));
	const insights = MOCK_INSIGHTS_STARTS.find((s) => s === params.get("insights"));
	const setup = MOCK_SETUP_STARTS.find((s) => s === params.get("setup"));
	const fromSetup = setup === undefined ? {} : SETUP_DEFAULTS[setup];
	const yearReview = MOCK_YEAR_REVIEW_STARTS.find((s) => s === params.get("yearreview"));
	const recap = MOCK_RECAP_STARTS.find((s) => s === params.get("recap"));
	const bugReport = MOCK_BUG_REPORT_STARTS.find((s) => s === params.get("bugreport"));
	const place = TAX_PLACES.find((p) => p.id === params.get("place"))?.id;
	const raw = params.get("now");
	const now = raw === null || raw === "" ? undefined : new Date(raw);
	return {
		...(scenario === undefined ? {} : { scenario }),
		...(as === undefined ? {} : { as }),
		...(now === undefined || Number.isNaN(now.getTime()) ? {} : { now }),
		...(params.get("avatars") === "none" ? { noAvatars: true } : {}),
		...(simplefin === undefined
			? fromSetup.simplefin === undefined
				? {}
				: { simplefin: fromSetup.simplefin }
			: { simplefin }),
		...(aliases === undefined ? {} : { aliases }),
		...(cleanup === undefined ? {} : { cleanup }),
		...(cards === undefined ? {} : { cards }),
		...(tags === undefined ? {} : { tags }),
		...(sales === undefined ? {} : { sales }),
		...(recurring === undefined
			? fromSetup.recurring === undefined
				? {}
				: { recurring: fromSetup.recurring }
			: { recurring }),
		...(settings === undefined
			? fromSetup.settings === undefined
				? {}
				: { settings: fromSetup.settings }
			: { settings }),
		...(envelopes === undefined
			? fromSetup.envelopes === undefined
				? {}
				: { envelopes: fromSetup.envelopes }
			: { envelopes }),
		...(plans === undefined ? {} : { plans }),
		...(debts === undefined ? {} : { debts }),
		...(taxes === undefined ? {} : { taxes }),
		...(retirement === undefined ? {} : { retirement }),
		...(planned === undefined ? {} : { planned }),
		...(christmas === undefined ? {} : { christmas }),
		...(college === undefined ? {} : { college }),
		...(reminders === undefined ? {} : { reminders }),
		...(receipts === undefined ? {} : { receipts }),
		...(movements === undefined ? {} : { movements }),
		...(insights === undefined ? {} : { insights }),
		...(yearReview === undefined ? {} : { yearReview }),
		...(recap === undefined ? {} : { recap }),
		...(bugReport === undefined ? {} : { bugReport }),
		...(params.get("tax") === "off" ? { tax: "off" as const } : {}),
		...(place === undefined ? {} : { place }),
	};
}
