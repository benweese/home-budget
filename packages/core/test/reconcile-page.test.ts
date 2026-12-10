import { describe, expect, it } from "vitest";
import {
	datedWords,
	DROP_CONFIRM,
	DRY_RUN_NOTE,
	FAILED_PULL_WORDS,
	filterRuns,
	HISTORY_PAGE,
	INFO_HEADING,
	modeWords,
	needsItemIds,
	NO_RUNS_WORDS,
	NOTHING_NEEDS_YOU,
	parseIsoDate,
	reconcilePage,
	RELOGIN_WORDS,
	RUN_FILTERS,
	runFailed,
	runFilterOf,
	runMatches,
	type PullFacts,
	type ReconcilePageEntry,
	type ReconcileSnapshot,
	type RunFacts,
	DROP_ASK_DAYS,
	dateInZone,
} from "../src/index.ts";

const d = parseIsoDate;
// Thu Dec 3 2026, 10:00 in New York (UTC-5).
const now = new Date("2026-12-03T15:00:00Z");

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

const pull = (id: string, runId: string, pulledAt: string, over: Partial<PullFacts> = {}): PullFacts => ({
	id,
	runId,
	accountRole: "checking",
	pulledAt,
	ok: true,
	itemCount: 18,
	pendingCount: 1,
	bankUpdatedOn: d("2026-12-03"),
	...over,
});

const entry = (id: string, over: Partial<ReconcilePageEntry> = {}): ReconcilePageEntry => ({
	id,
	date: d("2026-11-23"),
	amountCents: -3_500,
	previousAmountCents: null,
	note: "Manicure #shopping",
	status: "charged",
	createdBy: null,
	...over,
});

const people = [
	{ id: "gomez", name: "Gomez", avatar: "badge-1" as const },
	{ id: "morticia", name: "Morticia", avatar: null },
];

const base: ReconcileSnapshot = {
	timeZone: "America/New_York",
	mode: "live",
	runs: [],
	pulls: [],
	people,
	needsAdmin: { amountDiffers: [], dropAsks: [], didntPost: [], notAtBank: [] },
};

describe("run filter", () => {
	const live = run("a", "2026-12-03T08:00:00Z");
	const dry = run("b", "2026-12-02T08:00:00Z", { mode: "dry-run" });
	const failed = run("c", "2026-12-01T08:00:00Z", { outcome: "error" });
	const relogin = run("d", "2026-11-30T08:00:00Z", { outcome: "needs-relogin" });
	const failedDry = run("e", "2026-11-29T08:00:00Z", { mode: "dry-run", outcome: "error" });
	const all = [live, dry, failed, relogin, failedDry];

	it("all keeps every run, in order", () => {
		expect(filterRuns(all, "all")).toEqual(all);
	});
	it("live keeps live runs, failed ones too", () => {
		expect(filterRuns(all, "live").map((r) => r.id)).toEqual(["a", "c", "d"]);
	});
	it("dry-run keeps dry runs, failed ones too", () => {
		expect(filterRuns(all, "dry-run").map((r) => r.id)).toEqual(["b", "e"]);
	});
	it("failed keeps every run that didn't work, whatever its mode", () => {
		expect(filterRuns(all, "failed").map((r) => r.id)).toEqual(["c", "d", "e"]);
	});
	it("runFailed and runMatches agree", () => {
		expect(runFailed(live)).toBe(false);
		expect(runFailed(failed)).toBe(true);
		expect(runFailed(relogin)).toBe(true);
		expect(runMatches(dry, "live")).toBe(false);
		expect(runMatches(live, "dry-run")).toBe(false);
		expect(runMatches(live, "failed")).toBe(false);
	});
	it("a filter value reads from text, and anything else is all", () => {
		for (const f of RUN_FILTERS) expect(runFilterOf(f)).toBe(f);
		expect(runFilterOf("nonsense")).toBe("all");
		expect(runFilterOf("")).toBe("all");
	});
});

describe("no runs yet", () => {
	const page = reconcilePage(base, now);
	it("says so and has nothing else to show", () => {
		expect(page.noRuns).toBe(true);
		expect(page.noRunsText).toBe(NO_RUNS_WORDS);
		expect(page.lastRun).toBeUndefined();
		expect(page.needs).toEqual({ count: 0, text: NOTHING_NEEDS_YOU, groups: [] });
		expect(page.info).toEqual({ heading: INFO_HEADING, count: 0, groups: [] });
		expect(page.history.rows).toEqual([]);
		expect(page.history.emptyText).toBe(NO_RUNS_WORDS);
		expect(page.history.pullsEmptyText).toBe("No bank pulls in this list.");
	});
});

describe("the mode", () => {
	it("is worded for each setting; only live is not a warning", () => {
		for (const mode of ["live", "dry-run", "off"] as const) {
			const page = reconcilePage({ ...base, mode }, now);
			expect(page.modeText).toBe(modeWords(mode));
			expect(page.modeWarning).toBe(mode !== "live");
		}
	});
});

describe("the last run", () => {
	const at = "2026-12-03T08:00:00Z"; // 3:00 AM in New York, today

	it("a live run that worked: good, with its time and counts", () => {
		const page = reconcilePage(
			{
				...base,
				runs: [
					run("r1", at, {
						matched: 15,
						amountDiffers: 1,
						missing: 3,
						extra: 2,
						pending: 4,
						added: 5,
						updated: 6,
					}),
				],
			},
			now,
		);
		expect(page.noRuns).toBe(false);
		expect(page.lastRun).toEqual({
			id: "r1",
			whenText: "today, 3:00 AM",
			dryRun: false,
			modeLabel: "Live run",
			outcomeText: "It worked.",
			reasonText: null,
			tone: "good",
			icon: "check",
			counts: [
				{ label: "Matched", value: 15 },
				{ label: "Amount differs", value: 1 },
				{ label: "At the bank, not in the record", value: 3 },
				{ label: "In the record, not at the bank", value: 2 },
				{ label: "Still pending", value: 4 },
				{ label: "Added", value: 5 },
				{ label: "Changed", value: 6 },
			],
			balanceText: "The bank's balance and the record match.",
		});
	});

	it("a dry run that worked is a warning: nothing was written", () => {
		const last = reconcilePage({ ...base, runs: [run("r1", at, { mode: "dry-run" })] }, now).lastRun;
		expect(last).toMatchObject({
			dryRun: true,
			modeLabel: "Dry run",
			tone: "caution",
			icon: "alert",
			outcomeText: "It was a dry run: it reported what it would do and wrote nothing.",
		});
	});

	it("a failed run says only the fixed failed-pull words, never the bank's own", () => {
		const last = reconcilePage({ ...base, runs: [run("r1", at, { outcome: "error" })] }, now).lastRun;
		expect(last).toMatchObject({ tone: "bad", icon: "alert", outcomeText: FAILED_PULL_WORDS });
		expect(FAILED_PULL_WORDS).toBe("The latest bank pull failed.");
	});

	it("a failed run shows the reason it saved, under the fixed words; a run with none shows no reason", () => {
		const why = "SimpleFIN answered with an error (HTTP 503).";
		const view = (over: Partial<RunFacts>) =>
			reconcilePage({ ...base, runs: [run("r1", at, { outcome: "error", ...over })] }, now);
		expect(view({ error: why }).lastRun).toMatchObject({
			outcomeText: FAILED_PULL_WORDS,
			reasonText: `Why: ${why}`,
		});
		expect(view({ error: why }).history.rows[0]).toMatchObject({ reasonText: `Why: ${why}` });
		expect(view({ error: null }).lastRun?.reasonText).toBeNull();
		expect(view({ error: "  " }).lastRun?.reasonText).toBeNull();
		expect(view({ error: null }).history.rows[0]?.reasonText).toBeNull();
		// A needs-relogin run is a failure too, and its saved sentence is shown.
		expect(view({ outcome: "needs-relogin", error: why }).lastRun?.reasonText).toBe(`Why: ${why}`);
		// A run that worked never shows a reason, even if a note was saved with it.
		const worked = reconcilePage({ ...base, runs: [run("r1", at, { error: "The bank reported: x." })] }, now);
		expect(worked.lastRun?.reasonText).toBeNull();
		expect(worked.history.rows[0]?.reasonText).toBeNull();
	});

	it("a failed dry run is still a failure, not just a warning", () => {
		const last = reconcilePage(
			{ ...base, runs: [run("r1", at, { mode: "dry-run", outcome: "error" })] },
			now,
		).lastRun;
		expect(last).toMatchObject({ tone: "bad", outcomeText: FAILED_PULL_WORDS, dryRun: true });
	});

	it("a bank that needs a new login says so", () => {
		const last = reconcilePage({ ...base, runs: [run("r1", at, { outcome: "needs-relogin" })] }, now).lastRun;
		expect(last).toMatchObject({ tone: "bad", outcomeText: RELOGIN_WORDS });
	});

	it("the newest run by start moment is the last one, whatever order they come in", () => {
		const older = run("older", "2026-12-02T08:00:00Z");
		const newer = run("newer", at);
		expect(reconcilePage({ ...base, runs: [older, newer] }, now).lastRun?.id).toBe("newer");
		expect(reconcilePage({ ...base, runs: [newer, older] }, now).lastRun?.id).toBe("newer");
	});

	it("two runs at one moment keep a steady order by id", () => {
		const a = run("a", at);
		const b = run("b", at);
		expect(reconcilePage({ ...base, runs: [b, a] }, now).history.rows.map((r) => r.id)).toEqual(["a", "b"]);
		expect(reconcilePage({ ...base, runs: [a, b] }, now).history.rows.map((r) => r.id)).toEqual(["a", "b"]);
	});

	it("the balance check reads each way, in cents without floats", () => {
		const words = (cents: number | null) =>
			reconcilePage({ ...base, runs: [run("r1", at, { balanceDiffCents: cents })] }, now).lastRun
				?.balanceText;
		expect(words(1_250)).toBe("The bank is $12.50 higher than the record.");
		expect(words(-5)).toBe("The bank is $0.05 lower than the record.");
		expect(words(0)).toBe("The bank's balance and the record match.");
		expect(words(null)).toBe("The balance check isn't turned on yet.");
	});

	it("shows the time on the household's clock, yesterday and older days by name", () => {
		const row = (iso: string) => reconcilePage({ ...base, runs: [run("r1", iso)] }, now).lastRun?.whenText;
		expect(row("2026-12-02T23:30:00Z")).toBe("yesterday, 6:30 PM");
		expect(row("2026-11-30T12:00:00Z")).toBe("Mon, Nov 30, 7:00 AM");
		// 03:30 UTC on Dec 3 is still Dec 2 evening in New York.
		expect(row("2026-12-03T03:30:00Z")).toBe("yesterday, 10:30 PM");
	});
});

describe("items that need the admin", () => {
	const didntPost = {
		id: "didnt-post:e1",
		kind: "didnt-post" as const,
		entryId: "e1",
		actions: ["still-coming", "skip", "ended"] as const,
		origin: d("2026-11-23"),
		businessDays: 6,
		paycheck: false,
		entry: entry("e1"),
	};
	const paycheck = {
		...didntPost,
		id: "didnt-post:e2",
		entryId: "e2",
		paycheck: true,
		businessDays: 1,
		entry: entry("e2", { amountCents: 125_000, note: "Dividends" }),
	};
	const dropAsk = {
		id: "drop-ask:e3",
		kind: "drop-ask" as const,
		entryId: "e3",
		actions: ["drop"] as const,
		vanishedOn: d("2026-11-24"),
		days: 1,
		entry: entry("e3", { createdBy: "morticia", note: "" }),
	};
	const notAtBank = {
		id: "not-at-bank:e4",
		kind: "not-at-bank" as const,
		entryId: "e4",
		actions: [] as const,
		daysAgo: 0,
		entry: entry("e4", { createdBy: "gomez", date: d("2026-12-03") }),
	};
	const differs = entry("e5", {
		amountCents: -14_218,
		previousAmountCents: -14_000,
		date: d("2026-12-02"),
		note: "Electric",
	});
	const page = reconcilePage(
		{
			...base,
			runs: [run("r1", "2026-12-03T08:00:00Z")],
			needsAdmin: {
				amountDiffers: [differs],
				dropAsks: [dropAsk],
				didntPost: [didntPost, paycheck],
				notAtBank: [notAtBank],
			},
		},
		now,
	);

	it("counts only the entries with a button and groups them in order, with only the groups that have items", () => {
		expect(page.needs.count).toBe(3);
		expect(page.needs.text).toBe("3 items need you.");
		expect(page.needs.groups.map((g) => [g.kind, g.heading, g.items.length])).toEqual([
			["didnt-post", "Didn't post", 2],
			["drop-ask", "Drop this?", 1],
		]);
		const one = reconcilePage({ ...base, needsAdmin: { ...base.needsAdmin, dropAsks: [dropAsk] } }, now);
		expect(one.needs.text).toBe("1 item needs you.");
		expect(one.needs.groups.map((g) => g.kind)).toEqual(["drop-ask"]);
	});

	it("keeps Not at bank and Amount differs apart, listed for reading and never counted", () => {
		expect(page.info.heading).toBe("For your information");
		expect(page.info.count).toBe(2);
		expect(page.info.groups.map((g) => [g.kind, g.heading, g.items.length])).toEqual([
			["not-at-bank", "Not at bank", 1],
			["amount-differs", "Amount differs", 1],
		]);
		for (const group of page.info.groups) for (const item of group.items) expect(item.actions).toEqual([]);
	});

	it("'Nothing needs you.' is reachable while read-only entries are listed", () => {
		const onlyInfo = reconcilePage(
			{
				...base,
				runs: [run("r1", "2026-12-03T08:00:00Z")],
				needsAdmin: { ...base.needsAdmin, notAtBank: [notAtBank], amountDiffers: [differs] },
			},
			now,
		);
		expect(onlyInfo.needs).toEqual({ count: 0, text: NOTHING_NEEDS_YOU, groups: [] });
		expect(onlyInfo.info.count).toBe(2);
	});

	it("needsItemIds gives the ids of the entries with a button, in the order shown, with no read-only ones", () => {
		const snapshot = {
			...base,
			needsAdmin: {
				amountDiffers: [differs],
				dropAsks: [dropAsk],
				didntPost: [didntPost, paycheck],
				notAtBank: [notAtBank],
			},
		};
		expect(needsItemIds(snapshot)).toEqual(["didnt-post:e1", "didnt-post:e2", "drop-ask:e3"]);
		expect(needsItemIds(snapshot)).toEqual(
			reconcilePage(snapshot, now).needs.groups.flatMap((g) => g.items.map((i) => i.id)),
		);
		expect(needsItemIds(base)).toEqual([]);
	});

	it("says the lists are from the last live run only in dry run, and only when something is listed", () => {
		const waiting = { ...base.needsAdmin, didntPost: [didntPost] };
		expect(reconcilePage({ ...base, mode: "dry-run", needsAdmin: waiting }, now).needs.note).toBe(
			DRY_RUN_NOTE,
		);
		expect(reconcilePage({ ...base, mode: "off", needsAdmin: waiting }, now).needs.note).toBeUndefined();
		expect(reconcilePage({ ...base, mode: "live", needsAdmin: waiting }, now).needs.note).toBeUndefined();
		expect(reconcilePage({ ...base, mode: "dry-run" }, now).needs.note).toBeUndefined();
	});

	it("Didn't post: the reason, the wait, and its three buttons named with the item", () => {
		const item = page.needs.groups[0]?.items[0];
		expect(item).toEqual({
			id: "didnt-post:e1",
			kind: "didnt-post",
			kindLabel: "Didn't post",
			entryId: "e1",
			dayText: "Mon, Nov 23",
			label: "Manicure",
			amountText: "−$35.00",
			amountCents: -3_500,
			reason: "It was expected Mon, Nov 23 and has not shown up at the bank.",
			ageText: "Waiting 6 business days.",
			actions: [
				{
					action: "still-coming",
					label: "Still coming",
					name: "Still coming: Manicure, Mon, Nov 23",
					confirm: false,
				},
				{
					action: "skip",
					label: "Skip this one",
					name: "Skip this one: Manicure, Mon, Nov 23",
					confirm: false,
				},
				{ action: "ended", label: "Ended", name: "Ended: Manicure, Mon, Nov 23", confirm: false },
			],
		});
	});

	it("a paycheck says it gets one business day, and money in shows with a plus", () => {
		const item = page.needs.groups[0]?.items[1];
		expect(item?.amountText).toBe("$1,250.00");
		expect(item?.reason).toBe(
			"Money in that should have come Mon, Nov 23. A paycheck gets one business day, and it has not shown up at the bank.",
		);
		expect(item?.ageText).toBe("Waiting 1 business day.");
	});

	it("Drop this? asks first, names who added it, and says No note for an empty note", () => {
		const item = page.needs.groups[1]?.items[0];
		expect(item?.label).toBe("No note");
		expect(item?.reason).toBe("It was pending at the bank, then vanished on Tue, Nov 24.");
		expect(item?.ageText).toBe("Gone for 1 day.");
		expect(item?.addedBy).toEqual({ id: "morticia", name: "Morticia", avatar: null });
		expect(item?.actions).toEqual([
			{ action: "drop", label: "Drop this?", name: "Drop this?: No note, Mon, Nov 23", confirm: true },
		]);
		expect(DROP_CONFIRM).toEqual({
			question: "Drop this? It is archived, not deleted.",
			yes: "Yes, drop it",
			no: "No, keep it",
		});
	});

	it("Not at bank has no button and says how old it is (today is a word)", () => {
		const item = page.info.groups[0]?.items[0];
		expect(item?.actions).toEqual([]);
		expect(item?.reason).toBe("It is typed as posted, but no bank line matches it.");
		expect(item?.ageText).toBe("Dated today.");
		expect(item?.addedBy).toEqual({ id: "gomez", name: "Gomez", avatar: "badge-1" });
		const older = reconcilePage(
			{
				...base,
				needsAdmin: {
					...base.needsAdmin,
					notAtBank: [{ ...notAtBank, daysAgo: 2, entry: entry("e4", { date: d("2026-12-01") }) }],
				},
			},
			now,
		).info.groups[0]?.items[0];
		expect(older?.ageText).toBe("Dated 2 days ago.");
	});

	it("Amount differs shows both amounts, no button", () => {
		const item = page.info.groups[1]?.items[0];
		expect(item).toMatchObject({
			id: "amount-differs:e5",
			amountText: "−$142.18",
			amounts: { nowText: "−$142.18", wasText: "−$140.00", nowCents: -14_218, wasCents: -14_000 },
			reason: "Reconcile set the bank's amount: now −$142.18, was −$140.00.",
			ageText: "Dated 1 day ago.",
			actions: [],
		});
		expect(item?.addedBy).toBeUndefined();
	});

	it("an amount-differs entry with no earlier amount still shows, without a 'was'", () => {
		const bare = reconcilePage(
			{
				...base,
				needsAdmin: { ...base.needsAdmin, amountDiffers: [entry("e6", { previousAmountCents: null })] },
			},
			now,
		).info.groups[0]?.items[0];
		expect(bare?.reason).toBe("Reconcile set the bank's amount.");
		expect(bare?.amounts).toBeUndefined();
	});

	it("an entry added by someone the household doesn't list has no person", () => {
		const stranger = reconcilePage(
			{
				...base,
				needsAdmin: {
					...base.needsAdmin,
					notAtBank: [{ ...notAtBank, entry: entry("e4", { createdBy: "nobody" }) }],
				},
			},
			now,
		).info.groups[0]?.items[0];
		expect(stranger?.addedBy).toBeUndefined();
	});

	it("a zero amount is just $0.00, with no plus", () => {
		const zero = reconcilePage(
			{ ...base, needsAdmin: { ...base.needsAdmin, amountDiffers: [entry("e7", { amountCents: 0 })] } },
			now,
		).info.groups[0]?.items[0];
		expect(zero?.amountText).toBe("$0.00");
	});

	it("nothing waiting reads 'Nothing needs you.'", () => {
		expect(reconcilePage({ ...base, runs: [run("r1", "2026-12-03T08:00:00Z")] }, now).needs).toEqual({
			count: 0,
			text: "Nothing needs you.",
			groups: [],
		});
	});
});

describe("history and pulls", () => {
	const runs = [
		run("live-1", "2026-12-03T08:00:00Z", {
			matched: 15,
			amountDiffers: 1,
			missing: 3,
			extra: 2,
			added: 4,
			updated: 5,
		}),
		run("dry-1", "2026-12-02T20:00:00Z", { mode: "dry-run", matched: 14, balanceDiffCents: -1_250 }),
		run("bad-1", "2026-12-02T14:00:00Z", { outcome: "error", balanceDiffCents: null }),
	];
	const pulls = [
		pull("p-live-checking", "live-1", "2026-12-03T08:00:05Z"),
		pull("p-live-savings", "live-1", "2026-12-03T08:00:05Z", {
			accountRole: "savings",
			itemCount: 1,
			pendingCount: 0,
		}),
		pull("p-dry", "dry-1", "2026-12-02T20:00:05Z", { bankUpdatedOn: null }),
		pull("p-bad", "bad-1", "2026-12-02T14:00:05Z", {
			ok: false,
			itemCount: 0,
			pendingCount: 0,
			bankUpdatedOn: null,
		}),
	];
	const snap: ReconcileSnapshot = { ...base, runs, pulls };

	it("lists every run newest first, dry runs marked, failures in words, with a summary and a balance line", () => {
		const { rows } = reconcilePage(snap, now).history;
		expect(rows.map((r) => r.id)).toEqual(["live-1", "dry-1", "bad-1"]);
		expect(rows[0]).toEqual({
			id: "live-1",
			whenText: "today, 3:00 AM",
			dryRun: false,
			modeLabel: "Live run",
			failed: false,
			outcomeText: "Worked.",
			reasonText: null,
			summary: "15 matched, 1 amount differs, 3 not in the record, 2 not at the bank, 4 added, 5 changed.",
			balanceText: "The bank's balance and the record match.",
		});
		expect(rows[1]).toMatchObject({
			dryRun: true,
			modeLabel: "Dry run",
			summary: "14 matched, 0 amount differs, 0 not in the record, 0 not at the bank.",
			balanceText: "The bank is $12.50 lower than the record.",
		});
		expect(rows[2]).toMatchObject({ failed: true, outcomeText: FAILED_PULL_WORDS });
	});

	it("filters by run and counts each filter on its label", () => {
		const live = reconcilePage(snap, now, "live").history;
		expect(live.filter).toBe("live");
		expect(live.rows.map((r) => r.id)).toEqual(["live-1", "bad-1"]);
		expect(live.filters).toEqual([
			{ value: "all", label: "All runs", count: 3 },
			{ value: "live", label: "Live runs", count: 2 },
			{ value: "dry-run", label: "Dry runs", count: 1 },
			{ value: "failed", label: "Failed runs", count: 1 },
		]);
		expect(reconcilePage(snap, now, "dry-run").history.rows.map((r) => r.id)).toEqual(["dry-1"]);
		expect(reconcilePage(snap, now, "failed").history.rows.map((r) => r.id)).toEqual(["bad-1"]);
	});

	it("an empty filter says no runs match, and keeps the last run and the needs-you list whatever the filter", () => {
		const only = reconcilePage({ ...base, runs: runs.slice(0, 1) }, now, "failed");
		expect(only.history.rows).toEqual([]);
		expect(only.history.emptyText).toBe("No runs match this filter.");
		expect(only.history.pullsEmptyText).toBe("No bank pulls in this list.");
		expect(only.lastRun?.id).toBe("live-1");
	});

	it("shows one line per account per pull for the runs shown, newest first, with words for failures", () => {
		const all = reconcilePage(snap, now).history.pulls;
		expect(all.map((p) => p.id)).toEqual(["p-live-checking", "p-live-savings", "p-dry", "p-bad"]);
		expect(all[0]).toEqual({
			id: "p-live-checking",
			runId: "live-1",
			whenText: "today, 3:00 AM",
			accountText: "Checking",
			failed: false,
			resultText: "Worked",
			itemsText: "18 items",
			pendingText: "1 pending",
			bankUpdatedText: "Thu, Dec 3",
		});
		expect(all[1]).toMatchObject({ accountText: "Savings", itemsText: "1 item", pendingText: "0 pending" });
		expect(all[2]).toMatchObject({ bankUpdatedText: "Not given" });
		expect(all[3]).toMatchObject({ failed: true, resultText: "Failed" });
		expect(reconcilePage(snap, now, "dry-run").history.pulls.map((p) => p.id)).toEqual(["p-dry"]);
		expect(reconcilePage(snap, now, "live").history.pulls.map((p) => p.id)).toEqual([
			"p-live-checking",
			"p-live-savings",
			"p-bad",
		]);
	});

	it("names the trust account", () => {
		const trust = reconcilePage(
			{
				...base,
				runs: runs.slice(0, 1),
				pulls: [pull("t", "live-1", "2026-12-03T08:00:05Z", { accountRole: "trust" })],
			},
			now,
		).history.pulls[0];
		expect(trust?.accountText).toBe("Trust");
	});
});

describe("how old an entry is", () => {
	const today = d("2026-12-03");
	it("one wording: today, N days ago, or in N days (a day is singular)", () => {
		expect(datedWords(d("2026-12-03"), today)).toBe("Dated today.");
		expect(datedWords(d("2026-12-02"), today)).toBe("Dated 1 day ago.");
		expect(datedWords(d("2026-11-28"), today)).toBe("Dated 5 days ago.");
		expect(datedWords(d("2026-12-04"), today)).toBe("Dated in 1 day.");
		expect(datedWords(d("2026-12-09"), today)).toBe("Dated in 6 days.");
	});

	it("is what both read-only lists say, so an entry dated today never reads '0 days ago'", () => {
		const page = reconcilePage(
			{
				...base,
				needsAdmin: {
					...base.needsAdmin,
					notAtBank: [
						{
							id: "not-at-bank:n1",
							kind: "not-at-bank",
							entryId: "n1",
							actions: [],
							daysAgo: 0,
							entry: entry("n1", { date: d("2026-12-03") }),
						},
					],
					amountDiffers: [entry("a1", { date: d("2026-12-03") }), entry("a2", { date: d("2026-12-05") })],
				},
			},
			now,
		);
		expect(page.info.groups.flatMap((g) => g.items.map((i) => i.ageText))).toEqual([
			"Dated today.",
			"Dated today.",
			"Dated in 2 days.",
		]);
	});

	it("the Drop this? intro uses the rule's own number of days", () => {
		const page = reconcilePage(
			{
				...base,
				needsAdmin: {
					...base.needsAdmin,
					dropAsks: [
						{
							id: "drop-ask:x",
							kind: "drop-ask",
							entryId: "x",
							actions: ["drop"],
							vanishedOn: d("2026-11-24"),
							days: DROP_ASK_DAYS,
							entry: entry("x"),
						},
					],
				},
			},
			now,
		);
		expect(page.needs.groups[0]?.intro).toContain(`${String(DROP_ASK_DAYS)} days`);
	});
});

describe("a long history", () => {
	/** `n` live runs, one a minute apart, the newest first in time (so the list order is the id order reversed). */
	const many = (n: number): { runs: RunFacts[]; pulls: PullFacts[] } => {
		const runs: RunFacts[] = [];
		const pulls: PullFacts[] = [];
		for (let i = 0; i < n; i++) {
			const at = new Date(Date.UTC(2026, 10, 1, 0, 0) + i * 60_000).toISOString();
			runs.push(run(`run-${String(i).padStart(5, "0")}`, at, i % 10 === 0 ? { outcome: "error" } : {}));
			pulls.push(pull(`pull-${String(i)}-c`, `run-${String(i).padStart(5, "0")}`, at));
			pulls.push(
				pull(`pull-${String(i)}-s`, `run-${String(i).padStart(5, "0")}`, at, { accountRole: "savings" }),
			);
		}
		return { runs, pulls };
	};

	it("shows the newest 25 runs and only their pulls, and says how many there are", () => {
		const { runs, pulls } = many(60);
		const { history } = reconcilePage({ ...base, runs, pulls }, now);
		expect(HISTORY_PAGE).toBe(25);
		expect(history.rows).toHaveLength(25);
		expect(history.rows.at(0)?.id).toBe("run-00059");
		expect(history.rows.at(-1)?.id).toBe("run-00035");
		expect(history.pulls).toHaveLength(50);
		expect(history.total).toBe(60);
		expect(history.shown).toBe(25);
		expect(history.hasMore).toBe(true);
		expect(history.statusText).toBe("Showing 25 of 60 runs.");
		expect(history.filters.find((f) => f.value === "all")?.count).toBe(60);
	});

	it("a bigger limit shows more, up to all of them, and then there is no more", () => {
		const { runs, pulls } = many(60);
		const fifty = reconcilePage({ ...base, runs, pulls }, now, "all", 50).history;
		expect(fifty.rows).toHaveLength(50);
		expect(fifty.statusText).toBe("Showing 50 of 60 runs.");
		const all = reconcilePage({ ...base, runs, pulls }, now, "all", 75).history;
		expect(all.rows).toHaveLength(60);
		expect(all.hasMore).toBe(false);
		expect(all.statusText).toBe("Showing 60 of 60 runs.");
	});

	it("counts the filter's own runs: 'x of y' is about what the filter shows", () => {
		const { runs, pulls } = many(60);
		const failed = reconcilePage({ ...base, runs, pulls }, now, "failed", 4).history;
		expect(failed.total).toBe(6);
		expect(failed.rows).toHaveLength(4);
		expect(failed.statusText).toBe("Showing 4 of 6 runs.");
		expect(failed.hasMore).toBe(true);
		expect(failed.pulls).toHaveLength(8);
	});

	it("an exact page has no 'more', and an empty filter says nothing about counts", () => {
		const { runs, pulls } = many(25);
		expect(reconcilePage({ ...base, runs, pulls }, now).history.hasMore).toBe(false);
		const none = reconcilePage({ ...base, runs: runs.slice(1, 2) }, now, "failed").history;
		expect(none.statusText).toBe("");
		expect(none.hasMore).toBe(false);
		expect(none.total).toBe(0);
	});

	it("builds the view for about 1,500 runs well inside a loose time bound", () => {
		const { runs, pulls } = many(1_500);
		const started = performance.now();
		for (let i = 0; i < 5; i++) reconcilePage({ ...base, runs, pulls }, now);
		const each = (performance.now() - started) / 5;
		// Only 25 rows are worded; the rest are sorted and counted. Generous on purpose: this guards against
		// a view that words every run (or builds a formatter for each), not against a slow machine.
		expect(each).toBeLessThan(250);
	});
});

describe("formatting a moment in a zone", () => {
	it("gives the same answers with the formatter kept for the zone, and still throws on an unknown zone", () => {
		const a = dateInZone(new Date("2026-12-03T03:00:00Z"), "America/New_York");
		const b = dateInZone(new Date("2026-12-03T03:00:00Z"), "America/New_York");
		expect(a).toBe("2026-12-02");
		expect(b).toBe(a);
		expect(dateInZone(new Date("2026-12-03T03:00:00Z"), "Asia/Tokyo")).toBe("2026-12-03");
		expect(() => dateInZone(new Date("2026-12-03T03:00:00Z"), "Not/AZone")).toThrow();
		expect(() => dateInZone(new Date("2026-12-03T03:00:00Z"), "Not/AZone")).toThrow();
	});
});

describe("Amount differs at a store whose amount varies (MR-210)", () => {
	const at = new Date("2026-12-03T15:00:00Z");
	const prior = [9_000, 11_000, 10_000];
	const differs = (id: string, cents: number, varying?: ReconcilePageEntry["varying"]) =>
		entry(id, {
			amountCents: -cents,
			previousAmountCents: -10_000,
			status: "posted",
			...(varying === undefined ? {} : { varying }),
		});
	const itemsOf = (entries: ReconcilePageEntry[]) =>
		reconcilePage({ ...base, needsAdmin: { ...base.needsAdmin, amountDiffers: entries } }, at).info.groups[0]
			?.items ?? [];

	it("is tagged Expected to vary, with how far from usual, and still reads Amount differs", () => {
		const [item] = itemsOf([differs("v1", 12_400, { merchant: "Corner Grocer", priorCents: prior })]);
		expect(item?.kindLabel).toBe("Amount differs");
		expect(item?.expected).toEqual({
			tagText: "Expected to vary",
			usualText:
				"Usual at Corner Grocer: $100.00, the middle of the last 3 amounts (from $90.00 to $110.00).",
			differenceText: "$24.00 more than usual.",
			typicalCents: 10_000,
			differenceCents: 2_400,
		});
		expect(item?.reason).toBe(
			"Reconcile set the bank's amount: now −$124.00, was −$100.00. This store's amount is different every time, so this is expected.",
		);
		expect(item?.amounts?.nowText).toBe("−$124.00");
		expect(item?.actions).toEqual([]);
	});

	it("is an ordinary problem far beyond the usual range, with fewer than three amounts, and for any other store", () => {
		const [far] = itemsOf([differs("v2", 16_501, { merchant: "Corner Grocer", priorCents: prior })]);
		expect(far?.expected).toBeUndefined();
		expect(far?.reason).toBe("Reconcile set the bank's amount: now −$165.01, was −$100.00.");
		const [few] = itemsOf([
			differs("v3", 10_500, { merchant: "Corner Grocer", priorCents: [9_000, 11_000] }),
		]);
		expect(few?.expected).toBeUndefined();
		const [plain] = itemsOf([differs("v4", 10_500)]);
		expect(plain?.expected).toBeUndefined();
	});

	it("lists the problems first and the expected differences after, and counts both under For your information", () => {
		const page = reconcilePage(
			{
				...base,
				needsAdmin: {
					...base.needsAdmin,
					amountDiffers: [
						differs("a", 10_500, { merchant: "Corner Grocer", priorCents: prior }),
						differs("b", 10_500),
						differs("c", 10_800, { merchant: "Corner Grocer", priorCents: prior }),
						differs("d", 99_000, { merchant: "Corner Grocer", priorCents: prior }),
					],
				},
			},
			at,
		);
		expect(page.info.groups[0]?.items.map((i) => i.entryId)).toEqual(["b", "d", "a", "c"]);
		expect(page.info.count).toBe(4);
		expect(page.needs.count).toBe(0);
	});

	it("tags nothing outside Amount differs, even for a marked store's line", () => {
		const page = reconcilePage(
			{
				...base,
				needsAdmin: {
					...base.needsAdmin,
					notAtBank: [
						{
							id: "not-at-bank:n1",
							kind: "not-at-bank" as const,
							entryId: "n1",
							actions: [] as const,
							daysAgo: 0,
							entry: entry("n1", {
								amountCents: -10_500,
								status: "posted",
								varying: { merchant: "Corner Grocer", priorCents: prior },
							}),
						},
					],
				},
			},
			at,
		);
		const items = page.info.groups.flatMap((g) => g.items);
		expect(items).toHaveLength(1);
		expect(items[0]?.expected).toBeUndefined();
	});

	it("does not tag money in at a marked store", () => {
		const [item] = itemsOf([
			entry("r", {
				amountCents: 10_500,
				previousAmountCents: 10_000,
				status: "posted",
				varying: { merchant: "Corner Grocer", priorCents: prior },
			}),
		]);
		expect(item?.expected).toBeUndefined();
	});
});
