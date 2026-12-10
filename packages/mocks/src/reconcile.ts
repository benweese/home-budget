/**
 * What the Reconcile page reads for the Addams household (Gomez, the admin, is the only one who opens it), at the demo's
 * Thursday Dec 3: a run history with every kind of outcome, the bank pulls, and an item of each kind that needs the
 * admin. The scenarios put it in the states the page has to show. Every name, merchant and amount here is made up.
 */

import {
	parseIsoDate,
	type DidntPostItem,
	type DropAskItem,
	type NotAtBankItem,
	type PullFacts,
	type ReconcilePageEntry,
	type ReconcileSnapshot,
	type RecurringFacts,
	type RunFacts,
} from "@home-budget/core";
import { people, settings } from "./addams.ts";

const d = parseIsoDate;

/** The states the page shows: items waiting, a clean run, no runs yet, and a failed latest pull. */
export type ReconcileScenario = "items" | "clean" | "none" | "failed" | "varies";

const run = (id: string, startedAt: string, over: Partial<RunFacts> = {}): RunFacts => ({
	id,
	startedAt,
	mode: "live",
	outcome: "ok",
	matched: 14,
	amountDiffers: 0,
	missing: 0,
	extra: 0,
	pending: 2,
	added: 0,
	updated: 0,
	balanceDiffCents: 0,
	error: null,
	...over,
});

/** One pull line per account of a run. */
const pullsOf = (runRecord: RunFacts, over: Partial<PullFacts> = {}): PullFacts[] =>
	(["checking", "savings", "trust"] as const).map((accountRole) => ({
		id: `${runRecord.id}-${accountRole}`,
		runId: runRecord.id,
		accountRole,
		pulledAt: runRecord.startedAt,
		ok: true,
		itemCount: accountRole === "checking" ? 18 : 3,
		pendingCount: accountRole === "checking" ? 2 : 0,
		bankUpdatedOn: d(runRecord.startedAt.slice(0, 10)),
		...over,
	}));

/** Newest first. */
const liveToday = run("run-005", "2026-12-03T08:00:00Z", {
	matched: 15,
	amountDiffers: 1,
	extra: 2,
	added: 1,
	updated: 1,
});
const dryYesterday = run("run-004", "2026-12-02T20:00:00Z", {
	mode: "dry-run",
	matched: 14,
	amountDiffers: 1,
});
const failedYesterday = run("run-003", "2026-12-02T14:00:00Z", {
	outcome: "error",
	error: "SimpleFIN answered with an error (HTTP 503).",
	matched: 0,
	pending: 0,
	balanceDiffCents: null,
});
const offBalance = run("run-002", "2026-12-02T08:00:00Z", { balanceDiffCents: -1_250, added: 2 });
const dryFirst = run("run-001", "2026-12-01T14:00:00Z", { mode: "dry-run" });

const entry = (
	id: string,
	date: string,
	amountCents: number,
	note: string,
	over: Partial<ReconcilePageEntry> = {},
): ReconcilePageEntry => ({
	id,
	date: d(date),
	amountCents,
	previousAmountCents: null,
	note,
	status: "charged",
	createdBy: null,
	...over,
});

const manicure = entry("entry-006", "2026-11-23", -3_500, "Thing's manicure");
const dividends = entry("entry-007", "2026-11-25", 125_000, "Gomez's dividends", { status: "planned" });
const subscription = entry("entry-008", "2026-11-20", -1_800, "Cobweb subscription box #shopping", {
	status: "pending",
	createdBy: "morticia",
});
const hardware = entry("entry-009", "2026-11-25", -2_760, "Hardware store #shopping", {
	status: "posted",
	createdBy: "gomez",
});
const electric = entry("entry-010", "2026-12-01", -14_218, "Electric company", {
	status: "posted",
	previousAmountCents: -14_000,
});

/**
 * Lines at the corner grocer, a store marked "The amount is different every time" (MR-210). Its earlier posted amounts run
 * from $80.00 to $110.00 (typical $100.00): one line is inside that range (expected), one is far above it (a problem), and one
 * is at a store with too few earlier amounts to judge (an ordinary difference).
 */
const grocerPrior = [9_000, 11_000, 10_000, 8_000, 10_500];
const grocerInRange = entry("entry-011", "2026-12-02", -12_400, "Graveside Grocer", {
	status: "posted",
	previousAmountCents: -10_000,
	varying: { merchant: "Graveside Grocer", priorCents: grocerPrior },
});
const grocerFar = entry("entry-012", "2026-12-02", -31_000, "Graveside Grocer", {
	status: "posted",
	previousAmountCents: -10_000,
	varying: { merchant: "Graveside Grocer", priorCents: grocerPrior },
});
const newStore = entry("entry-013", "2026-12-02", -6_300, "Moonlit Market", {
	status: "posted",
	previousAmountCents: -5_000,
	varying: { merchant: "Moonlit Market", priorCents: [4_000, 5_500] },
});

const didntPost: (DidntPostItem & { readonly entry: ReconcilePageEntry })[] = [
	{
		id: "didnt-post:entry-006",
		kind: "didnt-post",
		entryId: "entry-006",
		actions: ["still-coming", "skip", "ended"],
		origin: d("2026-11-23"),
		businessDays: 6,
		paycheck: false,
		entry: manicure,
	},
	{
		id: "didnt-post:entry-007",
		kind: "didnt-post",
		entryId: "entry-007",
		actions: ["still-coming", "skip", "ended"],
		origin: d("2026-11-25"),
		businessDays: 5,
		paycheck: true,
		entry: dividends,
	},
];
const dropAsks: (DropAskItem & { readonly entry: ReconcilePageEntry })[] = [
	{
		id: "drop-ask:entry-008",
		kind: "drop-ask",
		entryId: "entry-008",
		actions: ["drop"],
		vanishedOn: d("2026-11-24"),
		days: 9,
		entry: subscription,
	},
];
const notAtBank: (NotAtBankItem & { readonly entry: ReconcilePageEntry })[] = [
	{
		id: "not-at-bank:entry-009",
		kind: "not-at-bank",
		entryId: "entry-009",
		actions: [],
		daysAgo: 8,
		entry: hardware,
	},
];

/** The recurring item the manicure came from (a weekly Monday one, so Mon Nov 23 is one of its days), for "Ended". The dividends have none. */
export const reconcileRecurring: ReadonlyMap<string, RecurringFacts> = new Map([
	[
		"entry-006",
		{
			id: "recurring-manicure",
			schedule: { unit: "week", every: 1, weekday: 1, start: d("2026-01-05"), shift: "none" },
		},
	],
]);

/** The page's data in a state, as plain JSON. Each call builds a fresh copy. */
export function reconcileSnapshot(scenario: ReconcileScenario = "items"): ReconcileSnapshot {
	const base = {
		timeZone: settings.timeZone,
		people: people.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar ?? null })),
	};
	const none = { amountDiffers: [], dropAsks: [], didntPost: [], notAtBank: [] };
	switch (scenario) {
		case "none":
			return { ...base, mode: "live", runs: [], pulls: [], needsAdmin: none };
		case "clean": {
			const runs = [
				run("run-005", "2026-12-03T08:00:00Z", { added: 1 }),
				run("run-004", "2026-12-02T08:00:00Z"),
			];
			return { ...base, mode: "live", runs, pulls: runs.flatMap((r) => pullsOf(r)), needsAdmin: none };
		}
		case "failed": {
			const failed = run("run-005", "2026-12-03T08:00:00Z", {
				outcome: "error",
				error: "SimpleFIN answered with an error (HTTP 503).",
				matched: 0,
				pending: 0,
				balanceDiffCents: null,
			});
			const earlier = run("run-004", "2026-12-02T08:00:00Z");
			return {
				...base,
				mode: "live",
				runs: [failed, earlier],
				pulls: [
					...pullsOf(failed, { ok: false, itemCount: 0, pendingCount: 0, bankUpdatedOn: null }),
					...pullsOf(earlier),
				],
				needsAdmin: none,
			};
		}
		case "items":
		case "varies": {
			const runs = [liveToday, dryYesterday, failedYesterday, offBalance, dryFirst];
			return {
				...base,
				mode: "live",
				runs,
				pulls: [
					...pullsOf(liveToday),
					...pullsOf(dryYesterday),
					...pullsOf(failedYesterday, { ok: false, itemCount: 0, pendingCount: 0, bankUpdatedOn: null }),
					...pullsOf(offBalance),
					...pullsOf(dryFirst),
				],
				needsAdmin: {
					amountDiffers: scenario === "varies" ? [electric, grocerInRange, grocerFar, newStore] : [electric],
					dropAsks,
					didntPost,
					notAtBank,
				},
			};
		}
	}
}
