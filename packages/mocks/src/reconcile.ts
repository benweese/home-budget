/**
 * What the Reconcile page reads for the Addams household (Gomez, the admin, is the only one who opens it), at the demo's
 * Thursday Dec 3: a run history with every kind of outcome, the bank pulls, and an item of each kind that needs the
 * admin. The scenarios put it in the states the page has to show. Every name, merchant and amount here is made up.
 */

import {
	parseIsoDate,
	type BankAccountFacts,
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
export type ReconcileScenario = "items" | "clean" | "none" | "failed" | "undone";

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

const bankAccount = (
	id: string,
	institution: string,
	name: string,
	last4: string,
	balanceCents: number,
	over: Partial<BankAccountFacts> = {},
): BankAccountFacts => ({
	id,
	name,
	institution,
	last4,
	balanceCents,
	balanceAt: "2026-12-03T07:00:00Z",
	state: "ok",
	stuckSince: null,
	...over,
});

/** The household's own three accounts, all updating. */
const homeAccounts = (): BankAccountFacts[] => [
	bankAccount("ba-checking", "Cemetery Lane Bank", "Everyday Checking", "4401", 123_456),
	bankAccount("ba-savings", "Cemetery Lane Bank", "Vault Savings", "7702", 500_000),
	bankAccount("ba-trust", "Cemetery Lane Bank", "Vault Trust", "9903", 90_000),
];

/** The same, plus a card that wants a new login and a retirement account that stopped updating. */
const troubledAccounts = (): BankAccountFacts[] => [
	bankAccount("ba-card", "Crypt Card", "Rewards Card", "3141", -42_050, {
		balanceAt: "2026-12-01T07:00:00Z",
		state: "needs-login",
		stuckSince: "2026-12-01T15:00:00Z",
	}),
	bankAccount("ba-retirement", "Nevermore Investments", "Retirement Plan", "0042", 13_000_000, {
		balanceAt: "2026-11-26T07:00:00Z",
		state: "stuck",
		stuckSince: "2026-11-26T07:00:00Z",
	}),
	...homeAccounts(),
];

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

/**
 * What "Undo the last reconcile" offers in each state (MR-370). The ordinary state is ready with one line left alone (edited
 * since); a clean run is ready with nothing to leave; no runs and a failed latest pull have nothing to take back.
 */
const undoRun = (runRecord: RunFacts) => ({
	runId: runRecord.id,
	startedAt: runRecord.startedAt,
	added: runRecord.added,
	changed: runRecord.updated,
});

/** The page's data in a state, as plain JSON. Each call builds a fresh copy. */
export function reconcileSnapshot(scenario: ReconcileScenario = "items"): ReconcileSnapshot {
	const base = {
		timeZone: settings.timeZone,
		people: people.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar ?? null })),
	};
	const none = { amountDiffers: [], dropAsks: [], didntPost: [], notAtBank: [] };
	switch (scenario) {
		case "none":
			return {
				...base,
				mode: "live",
				runs: [],
				bankAccounts: [],
				pulls: [],
				undo: { kind: "none", reason: "never" },
				needsAdmin: none,
			};
		case "clean": {
			const runs = [
				run("run-005", "2026-12-03T08:00:00Z", { added: 1 }),
				run("run-004", "2026-12-02T08:00:00Z"),
			];
			const [newest] = runs;
			return {
				...base,
				mode: "live",
				runs,
				bankAccounts: homeAccounts(),
				pulls: runs.flatMap((r) => pullsOf(r)),
				undo:
					newest === undefined
						? { kind: "none", reason: "never" }
						: {
								kind: "ready",
								run: undoRun(newest),
								revertAdded: 1,
								revertChanged: 0,
								leftEdited: 0,
								leftGone: 0,
							},
				needsAdmin: none,
			};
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
				bankAccounts: homeAccounts(),
				pulls: [
					...pullsOf(failed, { ok: false, itemCount: 0, pendingCount: 0, bankUpdatedOn: null }),
					...pullsOf(earlier),
				],
				// Nothing was written by the last run, and the one before it wrote nothing either.
				undo: { kind: "none", reason: "never" },
				needsAdmin: none,
			};
		}
		case "items": {
			const runs = [liveToday, dryYesterday, failedYesterday, offBalance, dryFirst];
			return {
				...base,
				mode: "live",
				runs,
				bankAccounts: troubledAccounts(),
				pulls: [
					...pullsOf(liveToday),
					...pullsOf(dryYesterday),
					...pullsOf(failedYesterday, { ok: false, itemCount: 0, pendingCount: 0, bankUpdatedOn: null }),
					...pullsOf(offBalance),
					...pullsOf(dryFirst),
				],
				// The run wrote one line and changed one; the admin edited one of them since, so an undo would leave it alone.
				undo: {
					kind: "ready",
					run: undoRun(liveToday),
					revertAdded: 1,
					revertChanged: 0,
					leftEdited: 1,
					leftGone: 0,
				},
				needsAdmin: { amountDiffers: [electric], dropAsks, didntPost, notAtBank },
			};
		}
		case "undone": {
			const undoneAt = "2026-12-03T09:30:00Z";
			const runs = [{ ...liveToday, undoneAt }, dryYesterday, failedYesterday, offBalance, dryFirst];
			return {
				...base,
				mode: "live",
				runs,
				bankAccounts: troubledAccounts(),
				pulls: runs.flatMap((r) => pullsOf(r)),
				undo: { kind: "undone", run: undoRun(liveToday), at: undoneAt, reverted: 1, leftAlone: 1 },
				needsAdmin: none,
			};
		}
	}
}
