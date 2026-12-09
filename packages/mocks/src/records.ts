/**
 * What the app's record adds to the Addams household: the ids, sources and bank facts the stored data needs but
 * the money-rule fixtures don't (see `addams.ts`), plus a reconcile run history. All made up. The Worker's local
 * seed loads these together with `addams.ts`.
 */

import {
	HOUSEHOLD,
	parseIsoDate,
	type AccountRole,
	type EntrySource,
	type EntryStatus,
	type EnvelopePart,
	type IsoDate,
	type MovementKind,
} from "@home-budget/core";
import { entries, mortgageEntries } from "./addams.ts";

const d = parseIsoDate;

/** One entry as stored: the demo entries plus the mortgage set-asides, borrows and paybacks. */
export interface MockEntryRecord {
	readonly id: string;
	readonly date: IsoDate;
	/** Integer cents, negative = money out. */
	readonly amountCents: number;
	readonly note: string;
	/** A person id or 'household'. */
	readonly owner: string;
	readonly status: EntryStatus;
	readonly source: EntrySource;
	/** Reconcile matched this Posted entry. */
	readonly confirmed: boolean;
	/** Amount changed: what it was before the bank's amount. */
	readonly previousAmountCents?: number;
	/** The tip-style expected final amount on a Pending entry. */
	readonly expectedFinalCents?: number;
	readonly parts: readonly EnvelopePart[];
	readonly merchant?: string;
	readonly movementKind?: MovementKind;
	/** The name of the recurring item that placed it. */
	readonly recurring?: string;
	/** The day its schedule said, before a shift moved it. */
	readonly scheduledDate?: IsoDate;
	/** The day the bank posted it, once it did. */
	readonly postedOn?: IsoDate;
	/** The person who typed it; none for entries from the bank or the forecast. */
	readonly createdBy?: string;
}

interface EntryDetail {
	readonly id: string;
	readonly source: EntrySource;
	readonly confirmed: boolean;
	readonly previousAmountCents?: number;
	readonly expectedFinalCents?: number;
	readonly merchant?: string;
	readonly recurring?: string;
	readonly scheduledDate?: IsoDate;
	readonly postedOn?: IsoDate;
	readonly createdBy?: string;
}

/** What each demo entry adds, keyed by `date|note`. */
const details = new Map<string, EntryDetail>([
	[
		"2026-12-01|Graveside Grocer",
		{
			id: "entry-001",
			source: "bank",
			confirmed: true,
			merchant: "Graveside Grocer",
			postedOn: d("2026-12-01"),
		},
	],
	[
		"2026-12-01|Hemlock & Co. #groceries:30 #shopping",
		{
			// Typed at $40.00, then reconcile set the bank's $42.00: Amount changed.
			id: "entry-002",
			source: "typed",
			confirmed: true,
			previousAmountCents: -4_000,
			merchant: "Hemlock & Co.",
			// The bank posted it the next day; the typed entry stays on the day it was typed.
			postedOn: d("2026-12-02"),
			createdBy: "morticia",
		},
	],
	[
		"2026-12-02|The Raven's Roost",
		{
			id: "entry-003",
			source: "bank",
			confirmed: false,
			expectedFinalCents: -3_200,
			merchant: "The Raven's Roost",
		},
	],
	[
		"2026-12-02|Model Rail Emporium #trains",
		{
			id: "entry-004",
			source: "typed",
			confirmed: false,
			merchant: "Model Rail Emporium",
			createdBy: "gomez",
		},
	],
	[
		"2026-12-04|Gomez's dividends",
		{
			id: "entry-005",
			source: "typed",
			confirmed: false,
			recurring: "Gomez's dividends",
			scheduledDate: d("2026-12-04"),
		},
	],
	[
		"2026-10-30|Transfer from savings",
		{
			id: "entry-007",
			source: "typed",
			confirmed: true,
			createdBy: "gomez",
		},
	],
	[
		"2026-12-05|Thing's manicure",
		{
			id: "entry-006",
			source: "typed",
			confirmed: false,
			recurring: "Thing's manicure",
			scheduledDate: d("2026-12-05"),
		},
	],
]);

const MORTGAGE_NOTES = {
	"set-aside": { note: "Mortgage set-aside", kind: undefined },
	borrow: { note: "Mortgage borrow", kind: "mortgage borrow" },
	payback: { note: "Mortgage payback", kind: "mortgage payback" },
} as const;

/** A set-aside on a mortgage payday a bank holiday moved: it counts toward the scheduled day's month. */
const SHIFTED_SET_ASIDE = { actual: d("2026-12-31"), scheduled: d("2027-01-01") };

const demoEntryRecords: readonly MockEntryRecord[] = entries.map((e) => {
	const detail = details.get(`${e.date}|${e.note}`);
	if (detail === undefined) throw new Error(`No record details for the entry ${e.date} ${e.note}`);
	return {
		...detail,
		date: e.date,
		amountCents: e.amountCents,
		note: e.note,
		owner: e.owner,
		status: e.status,
		parts: e.parts,
	};
});

const mortgageEntryRecords: readonly MockEntryRecord[] = mortgageEntries.map((m, i) => {
	const { note, kind } = MORTGAGE_NOTES[m.kind];
	const scheduled = m.date === SHIFTED_SET_ASIDE.actual ? SHIFTED_SET_ASIDE.scheduled : m.date;
	return {
		id: `entry-${String(101 + i)}`,
		date: m.date,
		amountCents: m.amountCents,
		note,
		owner: HOUSEHOLD,
		status: "planned",
		source: "typed",
		confirmed: false,
		parts: [],
		...(kind === undefined
			? { recurring: "Mortgage set-aside", scheduledDate: scheduled }
			: { movementKind: kind }),
	};
});

/** Every entry of the household as the record keeps it. */
export const entryRecords: readonly MockEntryRecord[] = [...demoEntryRecords, ...mortgageEntryRecords];

/** The bank's last reported balances (integer cents) for each account role. */
export const accountBalances: Readonly<
	Record<
		AccountRole,
		{ readonly balanceCents: number; readonly availableCents: number; readonly asOf: string }
	>
> = {
	checking: { balanceCents: 482_150, availableCents: 479_500, asOf: "2026-12-03T14:05:00.000Z" },
	savings: { balanceCents: 1_250_000, availableCents: 1_250_000, asOf: "2026-12-03T14:05:00.000Z" },
	trust: { balanceCents: 960_000, availableCents: 960_000, asOf: "2026-12-03T14:05:00.000Z" },
};

/** One reconcile run, as the Reconcile page lists it. */
export interface MockReconcileRun {
	readonly id: string;
	readonly startedAt: string;
	readonly finishedAt: string;
	readonly mode: "live" | "dry-run";
	readonly outcome: "ok" | "error" | "needs-relogin";
	readonly windowFrom: IsoDate;
	readonly windowTo: IsoDate;
	readonly today: IsoDate;
	readonly matched: number;
	readonly amountDiffers: number;
	readonly missing: number;
	readonly extra: number;
	readonly pending: number;
	readonly added: number;
	readonly updated: number;
	readonly balanceDiffCents?: number;
}

export const reconcileRuns: readonly MockReconcileRun[] = [
	{
		id: "run-001",
		startedAt: "2026-12-02T14:00:00.000Z",
		finishedAt: "2026-12-02T14:00:09.000Z",
		mode: "live",
		outcome: "ok",
		windowFrom: d("2026-11-18"),
		windowTo: d("2026-12-02"),
		today: d("2026-12-02"),
		matched: 3,
		amountDiffers: 0,
		missing: 1,
		extra: 0,
		pending: 1,
		added: 1,
		updated: 0,
		balanceDiffCents: 0,
	},
	{
		id: "run-002",
		startedAt: "2026-12-03T10:00:00.000Z",
		finishedAt: "2026-12-03T10:00:07.000Z",
		mode: "dry-run",
		outcome: "ok",
		windowFrom: d("2026-11-19"),
		windowTo: d("2026-12-03"),
		today: d("2026-12-03"),
		matched: 4,
		amountDiffers: 1,
		missing: 0,
		extra: 0,
		pending: 1,
		added: 0,
		updated: 0,
		balanceDiffCents: 0,
	},
	{
		id: "run-003",
		startedAt: "2026-12-03T14:00:00.000Z",
		finishedAt: "2026-12-03T14:00:08.000Z",
		mode: "live",
		outcome: "ok",
		windowFrom: d("2026-11-19"),
		windowTo: d("2026-12-03"),
		today: d("2026-12-03"),
		matched: 4,
		amountDiffers: 1,
		missing: 0,
		extra: 0,
		pending: 1,
		added: 0,
		updated: 1,
		balanceDiffCents: 0,
	},
];

/** One line of the pull log: one account in one run. */
export interface MockPull {
	readonly id: string;
	readonly runId: string;
	readonly accountRole: AccountRole;
	readonly pulledAt: string;
	readonly ok: boolean;
	readonly itemCount: number;
	readonly pendingCount: number;
	readonly bankUpdatedOn: IsoDate;
}

export const pullLog: readonly MockPull[] = reconcileRuns.flatMap((run, i) =>
	(["checking", "savings", "trust"] as const).map((accountRole, j) => ({
		id: `pull-${String(i + 1).padStart(3, "0")}-${accountRole}`,
		runId: run.id,
		accountRole,
		pulledAt: run.startedAt,
		ok: true,
		itemCount: accountRole === "checking" ? 18 + i : j,
		pendingCount: accountRole === "checking" ? 1 : 0,
		bankUpdatedOn: run.today,
	})),
);

/** The run state the job-health line reads: healthy, last good live run on Dec 3. */
export const jobHealth: {
	readonly lastGoodPullAt: string;
	readonly lastGoodLiveRunAt: string;
	readonly needsRelogin: boolean;
	readonly updatedAt: string;
} = {
	lastGoodPullAt: "2026-12-03T14:00:00.000Z",
	lastGoodLiveRunAt: "2026-12-03T14:00:08.000Z",
	needsRelogin: false,
	updatedAt: "2026-12-03T14:00:08.000Z",
};

/** Roll state kept per entry: the Raven's Roost charge sat on Dec 1 before the pending lookup moved it. */
export const rollStates: readonly { readonly entryId: string; readonly origin: IsoDate }[] = [
	{ entryId: "entry-003", origin: d("2026-12-01") },
];

/** One line of the audit log (fictional): reconcile set the bank's amount on the Hemlock charge. */
export interface MockAuditLine {
	readonly at: string;
	readonly actor: "reconcile" | { readonly person: string };
	readonly action: string;
	readonly table: string;
	readonly recordId: string;
	readonly runId?: string;
	readonly before?: Readonly<Record<string, unknown>>;
	readonly after?: Readonly<Record<string, unknown>>;
}

export const auditLines: readonly MockAuditLine[] = [
	{
		at: "2026-12-03T14:00:05.000Z",
		actor: "reconcile",
		action: "update",
		table: "entries",
		recordId: "entry-002",
		runId: "run-003",
		before: { amountCents: -4_000 },
		after: { amountCents: -4_200, previousAmountCents: -4_000 },
	},
	{
		at: "2026-12-03T15:30:00.000Z",
		actor: { person: "gomez" },
		action: "create",
		table: "entries",
		recordId: "entry-004",
		after: { amountCents: -12_900, status: "charged" },
	},
];

/** When the demo's rows were created: the demo opens on Thu Dec 3 2026. */
export const SEEDED_AT = "2026-12-03T15:00:00.000Z";
