/**
 * "Follow today": the demo household moved forward by whole weeks. The real moment is always passed in, so every test pins
 * it; nothing here reads the machine's clock.
 */

import { describe, expect, it } from "vitest";
import {
	addDays,
	buildForecast,
	dashboardHome,
	dateInZone,
	daysBetween,
	parseIsoDate,
	partnerCheck,
	partnerHome,
	planReconcileAction,
	scheduledDates,
	weekday,
	type DashboardSnapshot,
	type ForecastEntry,
	type ForecastRecurring,
	type LedgerSnapshot,
	type PartnerSnapshot,
	type RecurringFacts,
	type ReconcileSnapshot,
} from "@home-budget/core";
import {
	atCushionLedgerSnapshot,
	badSnapshot,
	clearLedgerSnapshot,
	demoNow,
	demoToday,
	emptyLedgerSnapshot,
	emptySnapshot,
	followDays,
	ledgerSnapshot,
	lockSnapshot,
	overLedgerSnapshot,
	overSnapshot,
	partnerSnapshot,
	reconcileRecurring,
	reconcileSnapshot,
	recentSnapshot,
	redLedgerSnapshot,
	settings,
	shiftDashboardFacts,
	shiftDashboardSnapshot,
	shiftDay,
	shiftEpoch,
	shiftInstant,
	shiftLedgerSnapshot,
	shiftPartnerSnapshot,
	shiftReconcileRecurring,
	shiftReconcileSnapshot,
	shiftSchedule,
	staleSnapshot,
	tightSnapshot,
	unlockedNow,
	unlockedSnapshot,
	withDashboardFacts,
} from "../src/index.ts";

const d = parseIsoDate;
const DAY = 86_400_000;
const ZONE = settings.timeZone;

/** The real moments the sweeps pin: noon UTC every day for three years from the demo's Thursday. */
function realMoments(): Date[] {
	const first = Date.parse("2026-12-03T17:00:00Z");
	return Array.from({ length: 3 * 366 }, (_, i) => new Date(first + i * DAY));
}

/** Every distinct shift the pinned moments give, in whole weeks (the sweeps run each once). */
const SHIFTS = [...new Set(realMoments().map((m) => followDays(m)))];

describe("followDays", () => {
	it("is 0 on the fixtures' own Thursday and until the next Thursday", () => {
		expect(followDays(new Date("2026-12-03T15:00:00Z"))).toBe(0);
		expect(followDays(new Date("2026-12-09T23:59:00Z"))).toBe(0);
		expect(followDays(new Date("2026-12-10T15:00:00Z"))).toBe(7);
	});

	it("never goes back: a clock before the fixtures stays on them", () => {
		expect(followDays(new Date("2026-12-02T15:00:00Z"))).toBe(0);
		expect(followDays(new Date("2020-01-01T00:00:00Z"))).toBe(0);
	});

	it("counts the household's day, not UTC's (a new day starts at its midnight)", () => {
		// 05:00Z is midnight in New York in December (EST): the 10th has begun; an hour earlier it hasn't.
		expect(followDays(new Date("2026-12-10T04:59:00Z"))).toBe(0);
		expect(followDays(new Date("2026-12-10T05:00:00Z"))).toBe(7);
		// In summer (EDT) the same midnight is 04:00Z.
		expect(followDays(new Date("2027-06-10T03:59:00Z"))).toBe(followDays(new Date("2027-06-09T15:00:00Z")));
		expect(followDays(new Date("2027-06-10T04:00:00Z"))).toBe(
			followDays(new Date("2027-06-09T15:00:00Z")) + 7,
		);
	});

	it("takes a zone, because the household's is the one that counts", () => {
		const at = new Date("2026-12-10T03:00:00Z");
		expect(followDays(at, "America/New_York")).toBe(0);
		expect(followDays(at, "Asia/Tokyo")).toBe(7);
	});

	it("always lands the demo on the latest Thursday on or before the real day, every day for three years", () => {
		for (const moment of realMoments()) {
			const days = followDays(moment);
			const shifted = addDays(demoToday, days);
			const real = dateInZone(moment, ZONE);
			expect(days % 7, real).toBe(0);
			expect(weekday(shifted), real).toBe(4);
			expect(daysBetween(shifted, real), real).toBeGreaterThanOrEqual(0);
			expect(daysBetween(shifted, real), real).toBeLessThanOrEqual(6);
		}
	});
});

describe("the small movers", () => {
	it("shiftDay moves a calendar day, across month and year ends", () => {
		expect(shiftDay(d("2026-12-03"), 0)).toBe("2026-12-03");
		expect(shiftDay(d("2026-12-03"), 28)).toBe("2026-12-31");
		expect(shiftDay(d("2026-12-03"), 35)).toBe("2027-01-07");
		expect(shiftDay(d("2027-02-25"), 7)).toBe("2027-03-04");
		expect(shiftDay(d("2027-12-30"), 7)).toBe("2028-01-06");
		expect(shiftDay(d("2028-02-24"), 7)).toBe("2028-03-02");
	});

	it("shiftEpoch moves a moment by whole days", () => {
		expect(shiftEpoch(1_000, 0)).toBe(1_000);
		expect(shiftEpoch(1_000, 7)).toBe(1_000 + 7 * DAY);
	});

	it("shiftInstant keeps the way the moment was written", () => {
		expect(shiftInstant("2026-12-03T08:00:00Z", 0)).toBe("2026-12-03T08:00:00Z");
		expect(shiftInstant("2026-12-03T08:00:00Z", 7)).toBe("2026-12-10T08:00:00Z");
		expect(shiftInstant("2026-12-03T14:00:00.000Z", 7)).toBe("2026-12-10T14:00:00.000Z");
		expect(shiftInstant("2026-12-03T14:00:00.250Z", 28)).toBe("2026-12-31T14:00:00.250Z");
		expect(() => shiftInstant("nonsense", 7)).toThrow(RangeError);
	});

	it("shiftSchedule moves a weekly rule's first and last day and leaves a calendar rule alone", () => {
		const weekly = {
			unit: "week",
			every: 2,
			weekday: 5,
			start: d("2026-01-02"),
			end: d("2027-01-01"),
			shift: "before",
		} as const;
		expect(shiftSchedule(weekly, 14)).toEqual({ ...weekly, start: "2026-01-16", end: "2027-01-15" });
		const noEnd = { unit: "week", every: 1, weekday: 0, start: d("2026-01-04"), shift: "none" } as const;
		expect(shiftSchedule(noEnd, 7)).toEqual({ ...noEnd, start: "2026-01-11" });
		expect(Object.hasOwn(shiftSchedule(noEnd, 7), "end")).toBe(false);
		const monthly = { unit: "month", every: 1, day: 15, start: d("2026-01-01"), shift: "before" } as const;
		expect(shiftSchedule(monthly, 70)).toBe(monthly);
		const yearly = { unit: "year", every: 1, day: "last", start: d("2026-03-01"), shift: "none" } as const;
		expect(shiftSchedule(yearly, 70)).toBe(yearly);
		expect(shiftSchedule(weekly, 0)).toBe(weekly);
	});

	it("a weekly rule moved by whole weeks falls on the moved days, whatever its rhythm", () => {
		for (const every of [1, 2, 3, 4]) {
			const rule = { unit: "week", every, weekday: 5, start: d("2026-01-02"), shift: "none" } as const;
			for (const days of [7, 14, 21, 28, 91]) {
				const before = scheduledDates(rule, d("2026-12-01"), d("2027-02-28")).map((o) => o.scheduled);
				const after = scheduledDates(
					shiftSchedule(rule, days),
					addDays(d("2026-12-01"), days),
					addDays(d("2027-02-28"), days),
				).map((o) => o.scheduled);
				expect(after, `every ${String(every)} + ${String(days)}`).toEqual(
					before.map((x) => addDays(x, days)),
				);
			}
		}
	});
});

/** The fixtures' own ground rules: what the shift is built on. A change to them is a reason to look at the shift. */
describe("what the shift assumes of the fixtures", () => {
	const rules = new Map<string, ForecastRecurring>(
		partnerSnapshot("gomez").ledger.recurring.map((r) => [r.id, r]),
	);

	it("every entry that stands for a rule's occurrence stands for a weekly rule's (a calendar rule's can't move by weeks)", () => {
		const linked = partnerSnapshot("gomez").ledger.entries.filter((e) => e.recurring !== undefined);
		expect(linked.length).toBeGreaterThan(0);
		for (const entry of linked) {
			const rule = rules.get(entry.recurring?.itemId ?? "");
			expect(rule?.schedule.unit, entry.id).toBe("week");
		}
	});

	it("the Lynx Ledger's entries that stand for a rule's occurrence stand for a weekly rule's too", () => {
		const base = ledgerSnapshot("gomez");
		const byId = new Map(base.ledger.recurring.map((r) => [r.id, r]));
		const linked = base.ledger.entries.filter((e) => e.recurring !== undefined);
		expect(linked.length).toBeGreaterThan(0);
		for (const entry of linked) {
			expect(byId.get(entry.recurring?.itemId ?? "")?.schedule.unit, entry.id).toBe("week");
		}
	});

	it("the demo clock is the fixtures' Thursday, and the other demo clock is the Tuesday after", () => {
		expect(dateInZone(demoNow, ZONE)).toBe(demoToday);
		expect(weekday(demoToday)).toBe(4);
		expect(dateInZone(unlockedNow, ZONE)).toBe("2026-12-08");
	});

	it("an entry linked to a weekly rule sits where the rule puts it", () => {
		for (const entry of partnerSnapshot("gomez").ledger.entries) {
			const rule = rules.get(entry.recurring?.itemId ?? "");
			if (entry.recurring === undefined || rule === undefined) continue;
			const day = scheduledDates(
				rule.schedule,
				addDays(entry.recurring.scheduled, -7),
				addDays(entry.recurring.scheduled, 7),
			).find((o) => o.scheduled === entry.recurring?.scheduled);
			expect(day?.actual, entry.id).toBe(entry.date);
		}
	});
});

/** A dashboard snapshot with no savings reading (the household hasn't connected one). */
function withoutSavings(snapshot: DashboardSnapshot): DashboardSnapshot {
	const { savings, ...rest } = snapshot;
	return savings === undefined ? snapshot : rest;
}

describe("entries for rules the fixtures don't use", () => {
	const base = partnerSnapshot("gomez");
	const entry = (id: string, itemId: string, scheduled: string, date: string): ForecastEntry => ({
		id,
		date: d(date),
		amountCents: -1_000,
		status: "planned",
		note: id,
		parts: [],
		recurring: { itemId, scheduled: d(scheduled) },
	});
	const withEntries = (...entries: ForecastEntry[]): PartnerSnapshot => ({
		...base,
		ledger: { ...base.ledger, entries: [...base.ledger.entries, ...entries] },
	});

	it("an every-week rule's entry moves to the moved Sunday, with the neighbouring Sundays around it", () => {
		const moved = shiftPartnerSnapshot(
			withEntries(entry("allowance", "pugsley-s-allowance", "2026-12-06", "2026-12-06")),
			14,
		);
		const found = moved.ledger.entries.find((e) => e.id === "allowance");
		expect(found?.date).toBe("2026-12-20");
		expect(found?.recurring?.scheduled).toBe("2026-12-20");
	});

	it("an entry the rule no longer falls on (it rolled forward) moves by the shift, day and scheduled day alike", () => {
		const rolled = entry("rolled", "pugsley-s-allowance", "2026-12-02", "2026-12-06");
		const found = shiftPartnerSnapshot(withEntries(rolled), 14).ledger.entries.find((e) => e.id === "rolled");
		expect(found?.date).toBe("2026-12-20");
		expect(found?.recurring?.scheduled).toBe("2026-12-16");
	});

	it("a rule that falls on a holiday puts its entry on the business day before, the scheduled day staying the rule's", () => {
		// The set-aside is every second Friday with a shift before: Friday 25 December is a bank holiday.
		const found = shiftPartnerSnapshot(
			withEntries(entry("holiday", "mortgage-set-aside", "2026-12-04", "2026-12-04")),
			21,
		).ledger.entries.find((e) => e.id === "holiday");
		expect(found?.date).toBe("2026-12-24");
		expect(found?.recurring?.scheduled).toBe("2026-12-25");
	});

	it("a set-aside on the very day a new amount begins takes the new amount", () => {
		// With no bank-day shift the set-aside lands on Friday 1 January itself.
		const rules = base.ledger.recurring.map((r) =>
			r.setAside === true && r.schedule.unit === "week"
				? { ...r, schedule: { ...r.schedule, shift: "none" as const } }
				: r,
		);
		const planned: ForecastEntry = {
			...entry("set-aside", "mortgage-set-aside", "2026-12-04", "2026-12-04"),
			amountCents: -72_500,
			mortgage: "set-aside",
		};
		const snapshot: PartnerSnapshot = {
			...base,
			ledger: { ...base.ledger, recurring: rules, entries: [...base.ledger.entries, planned] },
		};
		const found = shiftPartnerSnapshot(snapshot, 28).ledger.entries.find((e) => e.id === "set-aside");
		expect([found?.date, found?.amountCents]).toEqual(["2027-01-01", -75_000]);
	});

	it("an entry a reconcile had rolled off its rule's day moves by the shift, not back onto the rule's day", () => {
		// The dividends are due Fri 4 December; this one was rolled to Mon 7 December. Three weeks on, Friday 25 December is a
		// bank holiday, but the entry sits where it was rolled to, three weeks later.
		const found = shiftPartnerSnapshot(
			withEntries(entry("rolled-over", "gomez-s-dividends", "2026-12-04", "2026-12-07")),
			21,
		).ledger.entries.find((e) => e.id === "rolled-over");
		expect(found?.date).toBe("2026-12-28");
		expect(found?.recurring?.scheduled).toBe("2026-12-25");
	});

	it("a monthly rule's entry stays where it was: the rule keeps its day of the month", () => {
		const stays = entry("electric", "electric-fester-s-light-bulbs", "2026-11-20", "2026-11-20");
		const moved = shiftPartnerSnapshot(withEntries(stays), 56);
		expect(moved.ledger.entries.find((e) => e.id === "electric")).toBe(stays);
	});

	it("an entry for a rule the snapshot doesn't carry moves like any other entry", () => {
		const moved = shiftPartnerSnapshot(
			withEntries(entry("gone", "no-such-rule", "2026-12-04", "2026-12-04")),
			21,
		);
		const found = moved.ledger.entries.find((e) => e.id === "gone");
		expect(found?.date).toBe("2026-12-25");
		expect(found?.recurring?.scheduled).toBe("2026-12-25");
	});
});

describe("shiftReconcileRecurring", () => {
	it("moves a weekly rule's start so a fortnightly rhythm keeps its weeks, and leaves a calendar rule", () => {
		const fortnightly = {
			id: "fortnightly",
			schedule: { unit: "week", every: 2, weekday: 1, start: d("2026-01-05"), shift: "none" },
		} as const;
		const monthly = {
			id: "monthly",
			schedule: { unit: "month", every: 1, day: 3, start: d("2026-01-01"), shift: "none" },
		} as const;
		const moved = shiftReconcileRecurring(
			new Map<string, RecurringFacts>([
				["a", fortnightly],
				["b", monthly],
			]),
			21,
		);
		expect(moved.get("a")?.schedule).toEqual({ ...fortnightly.schedule, start: "2026-01-26" });
		expect(moved.get("b")).toEqual(monthly);
		expect(shiftReconcileRecurring(reconcileRecurring, 0)).toBe(reconcileRecurring);
	});
});

describe("no shift", () => {
	it("returns what it was given, untouched", () => {
		const partner = partnerSnapshot("morticia");
		const dash = withDashboardFacts(partnerSnapshot("gomez"));
		const reconcile = reconcileSnapshot("items");
		expect(shiftPartnerSnapshot(partner, 0)).toBe(partner);
		expect(shiftDashboardSnapshot(dash, 0)).toBe(dash);
		expect(shiftDashboardFacts(dash, 0)).toBe(dash);
		expect(shiftReconcileSnapshot(reconcile, 0)).toBe(reconcile);
	});
});

// ---------------------------------------------------------------------------------------------------------------
// The shift of each page's snapshot, field by field

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MOMENT = /^\d{4}-\d{2}-\d{2}T[\d:.]{8,16}Z$/;
/** An epoch-millisecond field: anything this big is a moment (a cents amount never is). */
const EPOCH_FLOOR = 100_000_000_000;

interface Leaf {
	readonly path: string;
	readonly value: string | number;
}

/** Every date, moment and epoch in a value, with the path it was found at (list positions as `[]`, and as the real index in `at`). */
function leaves(value: unknown, path = "", at = ""): (Leaf & { readonly at: string })[] {
	if (typeof value === "string") {
		return ISO_DAY.test(value) || ISO_MOMENT.test(value) ? [{ path, at, value }] : [];
	}
	if (typeof value === "number") return value > EPOCH_FLOOR ? [{ path, at, value }] : [];
	if (Array.isArray(value)) {
		return value.flatMap((v: unknown, i) => leaves(v, `${path}[]`, `${at}[${String(i)}]`));
	}
	if (value !== null && typeof value === "object") {
		return Object.entries(value).flatMap(([k, v]) => leaves(v, `${path}.${k}`, `${at}.${k}`));
	}
	return [];
}

/**
 * The date fields that belong to the calendar and are never moved. Every other date, moment or epoch in a snapshot must
 * move by exactly the shift: a new field that shows up unmoved fails the test below, so it is looked at, not forgotten.
 */
const CALENDAR_PATHS = new Set([
	".ledger.setAside[].from",
	".escrow[].from",
	".familyLoanOwed[].from",
	".ledger.envelopes[].cadence.amounts[].from",
]);

/** Paths a calendar rule's own fields sit on, and the entry fields the rule decides. */
const RULE_SCHEDULE = /^\.ledger\.recurring\[\]\.schedule\.(start|end)$/;
const ENTRY_OF_RULE = /^\.ledger\.entries\[\]\.(date|recurring\.scheduled)$/;

function movedBy(before: string | number, after: string | number, days: number): boolean {
	if (typeof before === "number") return typeof after === "number" && after === before + days * DAY;
	if (typeof after !== "string") return false;
	if (ISO_DAY.test(before)) return after === addDays(d(before), days);
	return Date.parse(after) === Date.parse(before) + days * DAY;
}

function sameAt<T>(list: readonly T[], at: string, pick: (item: T, index: number) => boolean): boolean {
	const index = Number(/\[(\d+)\]/.exec(at)?.[1]);
	const item = list[index];
	return item !== undefined && pick(item, index);
}

function auditPartner(before: PartnerSnapshot, after: PartnerSnapshot, days: number, label: string): void {
	const afterLeaves = new Map(leaves(after).map((l) => [l.at, l]));
	const rules = before.ledger.recurring;
	const found = leaves(before);
	expect(found.length, label).toBeGreaterThan(20);
	for (const leaf of found) {
		const moved = afterLeaves.get(leaf.at);
		expect(moved, `${label}: ${leaf.at} is still there`).toBeDefined();
		if (moved === undefined) continue;
		if (CALENDAR_PATHS.has(leaf.path)) {
			expect(moved.value, `${label}: ${leaf.at} is a calendar setting and stays`).toBe(leaf.value);
		} else if (RULE_SCHEDULE.test(leaf.path)) {
			const weekly = sameAt(rules, leaf.at, (r) => r.schedule.unit === "week");
			if (weekly) expect(movedBy(leaf.value, moved.value, days), `${label}: ${leaf.at}`).toBe(true);
			else expect(moved.value, `${label}: ${leaf.at} is a calendar rule and stays`).toBe(leaf.value);
		} else if (ENTRY_OF_RULE.test(leaf.path)) {
			const entry = before.ledger.entries[Number(/\[(\d+)\]/.exec(leaf.at)?.[1])];
			if (entry?.recurring === undefined) {
				expect(movedBy(leaf.value, moved.value, days), `${label}: ${leaf.at}`).toBe(true);
			} else if (leaf.path.endsWith("scheduled")) {
				expect(movedBy(leaf.value, moved.value, days), `${label}: ${leaf.at}`).toBe(true);
			}
			// The day of a rule's entry is the rule's (it may sit on the business day before a holiday): tested below.
		} else {
			expect(
				movedBy(leaf.value, moved.value, days),
				`${label}: ${leaf.at} (${leaf.path}) moved by ${String(days)} days`,
			).toBe(true);
		}
	}
	expect(afterLeaves.size, `${label}: nothing was added`).toBe(found.length);
}

/** Everything the mock can show for Partner's page, before the shift. */
function partnerStates(): [string, PartnerSnapshot][] {
	const states: [string, PartnerSnapshot][] = [];
	for (const who of ["morticia", "gomez"] as const) {
		const base = partnerSnapshot(who);
		states.push(
			[who, base],
			[`${who} stale`, staleSnapshot(base)],
			[`${who} empty`, emptySnapshot(base)],
			[`${who} over`, overSnapshot(base)],
			[`${who} lock`, lockSnapshot(base)],
			[`${who} tight`, tightSnapshot(base)],
			[`${who} bad`, badSnapshot(base)],
			// (The mock's "unlocked" puts the bank's day, an Admin's fact, on a Member's small shape: only the Admin's is real.)
			[`${who} recent`, recentSnapshot(base)],
		);
		if (who === "gomez") states.push([`${who} unlocked`, unlockedSnapshot(base)]);
	}
	return states;
}

describe("shiftPartnerSnapshot", () => {
	it.each([7, 28, 91, 371])(
		"moves every date, moment and epoch by %i days, except the calendar's own",
		(days) => {
			for (const [label, snapshot] of partnerStates()) {
				auditPartner(snapshot, shiftPartnerSnapshot(snapshot, days), days, label);
			}
		},
	);

	it("leaves the amounts, the people and the words exactly as they were", () => {
		const before = partnerSnapshot("morticia");
		const after = shiftPartnerSnapshot(before, 70);
		expect(after.people).toBe(before.people);
		expect(after.tagVocabulary).toBe(before.tagVocabulary);
		expect(after.ledger.openingCents).toBe(before.ledger.openingCents);
		expect(after.ledger.setAside).toBe(before.ledger.setAside);
		// (The set-aside entry's amount follows the setting in force on its new day: tested with the month boundaries.)
		const plain = (e: ForecastEntry) => [
			e.id,
			e.mortgage === "set-aside" ? 0 : e.amountCents,
			e.status,
			e.note,
			e.parts,
		];
		expect(after.ledger.entries.map(plain)).toEqual(before.ledger.entries.map(plain));
		expect(after.ledger.envelopes.map((e) => [e.id, e.name, e.tag, e.kind, e.private])).toEqual(
			before.ledger.envelopes.map((e) => [e.id, e.name, e.tag, e.kind, e.private]),
		);
	});

	it("does not change the snapshot it was given", () => {
		const before = partnerSnapshot("gomez");
		const copy = structuredClone(before);
		shiftPartnerSnapshot(before, 119);
		expect(before).toEqual(copy);
	});

	it("moves a Member's small freshness facts and an Admin's full ones", () => {
		const member = shiftPartnerSnapshot(partnerSnapshot("morticia"), 7).freshness;
		expect(member).toEqual({
			trouble: false,
			lastLiveOkAt: Number(partnerSnapshot("morticia").freshness.lastLiveOkAt) + 7 * DAY,
		});
		const base = partnerSnapshot("gomez").freshness;
		const admin = shiftPartnerSnapshot(partnerSnapshot("gomez"), 7).freshness;
		expect(admin).toEqual({
			...base,
			lastLiveOkAt: Number(base.lastLiveOkAt) + 7 * DAY,
			bankDate: "2026-12-09",
		});
	});

	it("moves a failed pull's time and the last good pull's too (the dashboard's job-health facts)", () => {
		const base = withDashboardFacts(partnerSnapshot("gomez"));
		const facts = {
			mode: "live",
			needsReauth: false,
			lastLiveOkAt: 1_000_000_000_000,
			lastGoodPullAt: 1_000_000_100_000,
			lastFailedAt: 1_000_000_200_000,
			bankDate: d("2026-12-02"),
		} as const;
		const moved = shiftDashboardSnapshot({ ...base, freshness: facts }, 14).freshness;
		expect(moved).toEqual({
			...facts,
			lastLiveOkAt: facts.lastLiveOkAt + 14 * DAY,
			lastGoodPullAt: facts.lastGoodPullAt + 14 * DAY,
			lastFailedAt: facts.lastFailedAt + 14 * DAY,
			bankDate: "2026-12-16",
		});
	});

	it("keeps the written form of each 'added' moment", () => {
		const added = shiftPartnerSnapshot(recentSnapshot(partnerSnapshot("morticia")), 7).added ?? [];
		expect(added.length).toBeGreaterThan(0);
		for (const fact of added) {
			expect(fact.addedAt).toMatch(ISO_MOMENT);
			expect(fact.updatedAt).toMatch(ISO_MOMENT);
		}
	});
});

describe("shiftDashboardSnapshot", () => {
	it("moves the savings balance's reading and nothing else of the dashboard's facts", () => {
		const before = withDashboardFacts(partnerSnapshot("gomez"));
		const after = shiftDashboardSnapshot(before, 21);
		expect(after.savings).toEqual({
			cents: before.savings?.cents,
			asOfAt: Number(before.savings?.asOfAt) + 21 * DAY,
		});
		expect(after.escrow).toEqual(before.escrow);
		expect(after.familyLoanOwed).toEqual(before.familyLoanOwed);
	});

	it("is the same as moving Partner's half and then the facts, so the mock can add its own entries in between", () => {
		const before = withDashboardFacts(partnerSnapshot("gomez"));
		expect(shiftDashboardSnapshot(before, 21)).toEqual(
			shiftDashboardFacts(withDashboardFacts(shiftPartnerSnapshot(partnerSnapshot("gomez"), 21)), 21),
		);
	});

	it("leaves a household without a savings reading without one", () => {
		const none = withoutSavings(withDashboardFacts(partnerSnapshot("gomez")));
		expect(shiftDashboardFacts(none, 7)).toBe(none);
		expect(Object.hasOwn(shiftDashboardSnapshot(none, 7), "savings")).toBe(false);
	});

	it("moves the dashboard's states the same way", () => {
		for (const [label, snapshot] of [
			["plain", withDashboardFacts(partnerSnapshot("gomez"))],
			["unlocked", withDashboardFacts(unlockedSnapshot(partnerSnapshot("gomez")))],
		] as const) {
			const after = shiftDashboardSnapshot(snapshot, 35);
			auditPartner(snapshot, after, 35, label);
			const found = leaves(snapshot).filter((l) => l.path === ".savings.asOfAt");
			expect(found.length, label).toBe(1);
		}
	});
});

/** Everything the Lynx Ledger's mock can show, before the shift. */
function ledgerStates(): [string, LedgerSnapshot][] {
	const states: [string, LedgerSnapshot][] = [];
	for (const who of ["gomez", "morticia"] as const) {
		const base = ledgerSnapshot(who);
		states.push(
			[who, base],
			[`${who} empty`, emptyLedgerSnapshot(base)],
			[`${who} over`, overLedgerSnapshot(base)],
			[`${who} red`, redLedgerSnapshot(base)],
			[`${who} clear`, clearLedgerSnapshot(base)],
			[`${who} at the cushion`, atCushionLedgerSnapshot(base, d("2026-12-14"))],
		);
	}
	return states;
}

describe("shiftLedgerSnapshot", () => {
	it("is the same snapshot back when nothing moves", () => {
		const base = ledgerSnapshot("gomez");
		expect(shiftLedgerSnapshot(base, 0)).toBe(base);
	});

	it.each([7, 35, 371])("moves every date, moment and epoch of every ledger state by %i days", (days) => {
		for (const [label, snapshot] of ledgerStates()) {
			// An empty ledger has next to no dates left to move (the audit wants a state with plenty): it has its own test.
			if (label.endsWith("empty")) continue;
			auditPartner(snapshot, shiftLedgerSnapshot(snapshot, days), days, `${label} +${String(days)}`);
		}
	});

	it("moves what an empty ledger still holds, and adds nothing", () => {
		const base = emptyLedgerSnapshot(ledgerSnapshot("gomez"));
		const after = shiftLedgerSnapshot(base, 21);
		const before = leaves(base);
		expect(before.length).toBeGreaterThan(0);
		const moved = new Map(leaves(after).map((l) => [l.at, l]));
		expect(moved.size).toBe(before.length);
		for (const leaf of before) {
			const to = moved.get(leaf.at)?.value;
			if (CALENDAR_PATHS.has(leaf.path) || RULE_SCHEDULE.test(leaf.path)) continue;
			expect(to !== undefined && movedBy(leaf.value, to, 21), leaf.at).toBe(true);
		}
	});

	it("moves the day the bank posted a bank entry with it, and leaves every other fact as it was", () => {
		const base = ledgerSnapshot("gomez");
		const posted = base.entryFacts.filter((f) => f.postedOn !== undefined);
		expect(posted.length).toBeGreaterThan(0);
		const after = shiftLedgerSnapshot(base, 28);
		for (const [i, before] of base.entryFacts.entries()) {
			const fact = after.entryFacts[i];
			expect(fact?.entryId).toBe(before.entryId);
			const { postedOn: was, ...rest } = before;
			const { postedOn: now, ...restAfter } = fact ?? {};
			expect(restAfter).toEqual(rest);
			expect(now).toBe(was === undefined ? undefined : addDays(was, 28));
		}
	});

	it("keeps the viewer's own view: a Private entry stays withheld from the other person", () => {
		const before = ledgerSnapshot("morticia");
		const after = shiftLedgerSnapshot(before, 14);
		expect(after.viewerId).toBe("morticia");
		expect(after.ledger.entries.map((e) => [e.id, e.note])).toEqual(
			before.ledger.entries.map((e) => [e.id, e.note]),
		);
	});

	it("keeps the weekday of every entry that is not pinned to a rule, whatever the shift", () => {
		const before = ledgerSnapshot("gomez");
		const after = shiftLedgerSnapshot(before, 63);
		for (const [i, entry] of before.ledger.entries.entries()) {
			const moved = after.ledger.entries[i];
			if (entry.recurring !== undefined || moved === undefined) continue;
			expect(weekday(moved.date), entry.id).toBe(weekday(entry.date));
		}
	});
});

describe("shiftReconcileSnapshot", () => {
	const scenarios = ["items", "clean", "none", "failed"] as const;

	it.each(scenarios)("%s: every date and moment moves by the shift", (scenario) => {
		const before = reconcileSnapshot(scenario);
		const after = shiftReconcileSnapshot(before, 63);
		const moved = new Map(leaves(after).map((l) => [l.at, l]));
		const found = leaves(before);
		for (const leaf of found) {
			const m = moved.get(leaf.at);
			expect(m && movedBy(leaf.value, m.value, 63), leaf.at).toBe(true);
		}
		expect(moved.size).toBe(found.length);
		expect(found.length > 0 || scenario === "none").toBe(true);
	});

	it("keeps the counts, words and ids as they were, and the written form of each moment", () => {
		const before: ReconcileSnapshot = reconcileSnapshot("items");
		const after = shiftReconcileSnapshot(before, 14);
		expect(after.runs.map((r) => [r.id, r.mode, r.outcome, r.matched])).toEqual(
			before.runs.map((r) => [r.id, r.mode, r.outcome, r.matched]),
		);
		expect(after.runs.map((r) => r.startedAt)).toEqual([
			"2026-12-17T08:00:00Z",
			"2026-12-16T20:00:00Z",
			"2026-12-16T14:00:00Z",
			"2026-12-16T08:00:00Z",
			"2026-12-15T14:00:00Z",
		]);
		expect(after.needsAdmin.didntPost.map((i) => [i.id, i.businessDays])).toEqual(
			before.needsAdmin.didntPost.map((i) => [i.id, i.businessDays]),
		);
		expect(after.pulls.some((p) => p.bankUpdatedOn === null)).toBe(true);
	});

	it("moves the recurring item behind an item, so 'Ended' still finds the day on its rule", () => {
		for (const days of SHIFTS) {
			const moved = shiftReconcileRecurring(reconcileRecurring, days);
			const items = shiftReconcileSnapshot(reconcileSnapshot("items"), days).needsAdmin.didntPost;
			const item = items.find((i) => i.entryId === "entry-006");
			const rule = moved.get("entry-006");
			expect(item && rule).toBeDefined();
			if (item === undefined || rule === undefined) continue;
			const falls = scheduledDates(rule.schedule, item.entry.date, item.entry.date).map((o) => o.actual);
			expect(falls, String(days)).toEqual([item.entry.date]);
			const lists = { didntPost: [...items], dropAsks: [], notAtBank: [] };
			const plan = planReconcileAction({
				itemId: item.id,
				action: "ended",
				lists,
				entry: { id: item.entry.id, date: item.entry.date, locked: false, recurring: rule },
				today: addDays(demoToday, days),
			});
			expect(plan.ok, String(days)).toBe(true);
		}
	});
});

// ---------------------------------------------------------------------------------------------------------------
// The sweeps: every week for three years, on a pinned real clock

function clockAt(days: number): Date {
	return new Date(demoNow.getTime() + days * DAY);
}

describe("every week for three years", () => {
	it("covers more than a hundred and fifty weeks, from the first to the last", () => {
		expect(SHIFTS.length).toBeGreaterThan(150);
		expect(SHIFTS.at(0)).toBe(0);
		expect(SHIFTS.at(-1)).toBeGreaterThan(1_050);
	});

	it("Partner's page and the dashboard read without a problem, on the demo Thursday, with good news", () => {
		for (const days of SHIFTS) {
			const clock = clockAt(days);
			const today = addDays(demoToday, days);
			const label = today;
			const member = shiftPartnerSnapshot(partnerSnapshot("morticia"), days);
			const admin = shiftDashboardSnapshot(withDashboardFacts(partnerSnapshot("gomez")), days);
			const home = partnerHome(member, clock);
			const dash = dashboardHome(admin, clock);
			expect(home.today, label).toBe(today);
			expect(dash.today, label).toBe(today);
			expect(weekday(today), label).toBe(4);
			// Nothing is stale or wrong: the bank facts moved with the day.
			expect(home.freshness.stale, label).toBe(false);
			expect(dash.freshness.stale, label).toBe(false);
			expect(dash.verdict.tone, label).toBe("good");
			expect(dash.verdict.belowZeroDays, label).toBe(0);
			expect(JSON.stringify(dash.jobHealth), label).not.toMatch(/problem|isn't filled in/i);
			expect(dash.admin, label).toBeDefined();
			// A payday is always ahead, within a fortnight and a bit, and never before today.
			const next = home.nextPayday;
			expect(next, label).toBeDefined();
			if (next === undefined) continue;
			expect(daysBetween(today, next.date), label).toBeGreaterThanOrEqual(0);
			expect(daysBetween(today, next.date), label).toBeLessThanOrEqual(15);
			// The weekly envelopes are there, with their budgets, for both people.
			expect(home.envelopes.cards.length, label).toBeGreaterThanOrEqual(3);
			expect(dash.envelopes.cards.length, label).toBeGreaterThanOrEqual(3);
			for (const card of home.envelopes.cards) {
				if (card.cadence !== "weekly") continue;
				expect(
					daysBetween(card.periodStart, today),
					`${label}: ${card.id} starts on or before today`,
				).toBeGreaterThanOrEqual(0);
				expect(
					daysBetween(today, card.periodEnd),
					`${label}: ${card.id} ends on or after today`,
				).toBeGreaterThanOrEqual(0);
			}
			// The bank was read this morning, whatever the date.
			expect(home.freshness.updated?.daysAgo, label).toBe(0);
			expect(dash.jobHealth.lastGood?.daysAgo, label).toBe(0);
		}
	});

	it("'Can I spend this?' answers yes to a small purchase today, and gets the right day for it", () => {
		for (const days of SHIFTS) {
			const clock = clockAt(days);
			const today = addDays(demoToday, days);
			const member = shiftPartnerSnapshot(partnerSnapshot("morticia"), days);
			const answer = partnerCheck(member, { amountCents: 4_000, note: "shoes", date: today }, clock);
			expect(answer, today).toMatchObject({ ok: true, answer: "yes" });
		}
	});

	it("the forecast counts every rule's occurrence once: an entry that stands for one is not added again, and none is lost", () => {
		for (const days of SHIFTS) {
			const today = addDays(demoToday, days);
			const snapshot = shiftPartnerSnapshot(partnerSnapshot("gomez"), days);
			const forecast = buildForecast({ ...snapshot.ledger, today });
			const counted = new Map<string, number>();
			for (const day of forecast.days) {
				for (const line of day.lines) {
					if (line.kind === "recurring") {
						const key = `${line.itemId}@${line.scheduled}`;
						counted.set(key, (counted.get(key) ?? 0) + 1);
					}
				}
			}
			for (const entry of snapshot.ledger.entries) {
				if (entry.recurring === undefined) continue;
				const key = `${entry.recurring.itemId}@${entry.recurring.scheduled}`;
				expect(counted.has(key), `${today}: ${key} is counted by its entry, so not again`).toBe(false);
			}
			// Every rule falls somewhere in the next 90 days, one way or the other.
			for (const rule of snapshot.ledger.recurring) {
				const fell = scheduledDates(rule.schedule, today, addDays(today, 89));
				const lines = forecast.days.flatMap((day) =>
					day.lines.filter((l) => (l.kind === "recurring" ? l.itemId === rule.id : false)),
				);
				const entries = snapshot.ledger.entries.filter((e) => e.recurring?.itemId === rule.id);
				const covered =
					lines.length +
					entries.filter((e) => fell.some((o) => o.scheduled === e.recurring?.scheduled)).length;
				expect(covered, `${today}: ${rule.id}`).toBe(fell.length);
			}
		}
	});

	it("an entry for a weekly rule sits on the rule's own day for the moved date, every week", () => {
		for (const days of SHIFTS) {
			const snapshot = shiftPartnerSnapshot(partnerSnapshot("gomez"), days);
			const rules = new Map(snapshot.ledger.recurring.map((r) => [r.id, r]));
			for (const entry of snapshot.ledger.entries) {
				const rule = rules.get(entry.recurring?.itemId ?? "");
				if (entry.recurring === undefined || rule === undefined) continue;
				const scheduled = entry.recurring.scheduled;
				const found = scheduledDates(rule.schedule, addDays(scheduled, -7), addDays(scheduled, 7)).find(
					(o) => o.scheduled === scheduled,
				);
				expect(found, `${entry.id} on ${scheduled}: the rule falls there`).toBeDefined();
				expect(entry.date, `${entry.id} for ${scheduled}`).toBe(found?.actual);
			}
		}
	});

	it("keeps the fixtures' weekdays and rhythm: the paychecks stay on the same Fridays of the fortnight", () => {
		for (const days of SHIFTS) {
			const snapshot = shiftPartnerSnapshot(partnerSnapshot("gomez"), days);
			const dividends = snapshot.ledger.entries.find((e) => e.recurring?.itemId === "gomez-s-dividends");
			expect(dividends, String(days)).toBeDefined();
			if (dividends?.recurring === undefined) continue;
			expect(weekday(dividends.recurring.scheduled)).toBe(5);
			expect(daysBetween(addDays(demoToday, days), dividends.recurring.scheduled)).toBe(1);
		}
	});
});

describe("the month and year boundaries", () => {
	const forecastAt = (days: number) => {
		const snapshot = shiftPartnerSnapshot(partnerSnapshot("gomez"), days);
		return {
			snapshot,
			today: addDays(demoToday, days),
			forecast: buildForecast({ ...snapshot.ledger, today: addDays(demoToday, days) }),
		};
	};

	it("a payday that lands on a bank holiday sits on the business day before it (Christmas, then New Year's Day)", () => {
		// Dec 4 + 21 days is Fri Dec 25, the bank holiday: the dividends are paid Thu Dec 24.
		const christmas = shiftPartnerSnapshot(partnerSnapshot("gomez"), 21).ledger.entries.find(
			(e) => e.recurring?.itemId === "gomez-s-dividends",
		);
		expect(christmas?.recurring?.scheduled).toBe("2026-12-25");
		expect(christmas?.date).toBe("2026-12-24");
		// Dec 4 + 28 days is Fri Jan 1, the set-aside's and the dividends' own fortnight: paid Thu Dec 31.
		const newYear = shiftPartnerSnapshot(partnerSnapshot("gomez"), 28).ledger.entries.find(
			(e) => e.recurring?.itemId === "gomez-s-dividends",
		);
		expect(newYear?.recurring?.scheduled).toBe("2027-01-01");
		expect(newYear?.date).toBe("2026-12-31");
		const setAside = shiftPartnerSnapshot(partnerSnapshot("gomez"), 28).ledger.entries.find(
			(e) => e.recurring?.itemId === "mortgage-set-aside",
		);
		expect(setAside?.date).toBe("2026-12-31");
	});

	it("the set-aside change on 1 January stays on 1 January: the old amount on the days before it, the new one from it", () => {
		let before = 0;
		let after = 0;
		for (const days of [14, 21, 28, 35, 42]) {
			const { forecast } = forecastAt(days);
			for (const day of forecast.days) {
				for (const line of day.lines) {
					if (line.kind !== "recurring" || line.itemId !== "mortgage-set-aside") continue;
					// The amount is the one in force on the day it lands (a New Year's Day payday lands on Dec 31, the old amount).
					const newYear = day.date >= "2027-01-01";
					expect(line.amountCents, `${String(days)}: ${day.date}`).toBe(newYear ? -75_000 : -72_500);
					if (newYear) after += 1;
					else before += 1;
				}
			}
		}
		expect(before).toBeGreaterThan(0);
		expect(after).toBeGreaterThan(0);
	});

	it("the planned set-aside entry has the amount in force on the day it lands, before and after 1 January", () => {
		let before = 0;
		let after = 0;
		for (const days of SHIFTS) {
			const entry = shiftPartnerSnapshot(partnerSnapshot("gomez"), days).ledger.entries.find(
				(e) => e.mortgage === "set-aside",
			);
			expect(entry, String(days)).toBeDefined();
			if (entry === undefined) continue;
			const newYear = entry.date >= "2027-01-01";
			expect(entry.amountCents, `${String(days)}: ${entry.date}`).toBe(newYear ? -75_000 : -72_500);
			if (newYear) after += 1;
			else before += 1;
		}
		expect(before).toBeGreaterThan(0);
		expect(after).toBeGreaterThan(100);
		// The one that lands on New Year's Day is paid on 31 December, and takes December's amount.
		const holiday = shiftPartnerSnapshot(partnerSnapshot("gomez"), 28).ledger.entries.find(
			(e) => e.mortgage === "set-aside",
		);
		expect([holiday?.date, holiday?.amountCents]).toEqual(["2026-12-31", -72_500]);
	});

	it("the calendar rules keep their day of the month through the month ends, the year end and leap day", () => {
		for (const days of SHIFTS) {
			const { forecast, today } = forecastAt(days);
			const lines = forecast.days.flatMap((day) => day.lines).filter((l) => l.kind === "recurring");
			for (const line of lines) {
				if (line.itemId === "morticia-s-gallery") expect(line.scheduled.slice(8), today).toBe("15");
				if (line.itemId === "electric-fester-s-light-bulbs")
					expect(line.scheduled.slice(8), today).toBe("20");
				if (line.itemId === "crypt-insurance") {
					expect(
						addDays(line.scheduled, 1).slice(8),
						`${today}: ${line.scheduled} is a month's last day`,
					).toBe("01");
				}
			}
			// Each calendar rule shows up in the 90 days: a quarter of a year always has three of its months.
			for (const id of ["morticia-s-gallery", "electric-fester-s-light-bulbs", "crypt-insurance"]) {
				expect(lines.filter((l) => l.itemId === id).length, `${today}: ${id}`).toBeGreaterThanOrEqual(2);
			}
		}
	});

	it("a one-off envelope's period moves with its entries, so the same share of it is behind and ahead every week", () => {
		const base = partnerSnapshot("gomez").ledger.envelopes.filter((e) => e.cadence.kind === "custom");
		expect(base.length).toBeGreaterThan(0);
		for (const days of SHIFTS) {
			const moved = shiftPartnerSnapshot(partnerSnapshot("gomez"), days).ledger.envelopes.filter(
				(e) => e.cadence.kind === "custom",
			);
			for (const [i, envelope] of moved.entries()) {
				const was = base.at(i)?.cadence;
				const now = envelope.cadence;
				if (was?.kind !== "custom" || now.kind !== "custom") throw new Error("a one-off period");
				expect(daysBetween(was.start, now.start)).toBe(days);
				expect(daysBetween(was.end, now.end)).toBe(days);
				// The period keeps its length.
				expect(daysBetween(now.start, now.end)).toBe(daysBetween(was.start, was.end));
			}
		}
	});

	it("the first of a month, the last of a month and a leap day are all on the calendar of the sweep", () => {
		const days = SHIFTS.map((n) => addDays(demoToday, n));
		expect(
			days.some(
				(x) =>
					x.endsWith("-01") ||
					x.endsWith("-02") ||
					x.endsWith("-03") ||
					x.endsWith("-04") ||
					x.endsWith("-05") ||
					x.endsWith("-06") ||
					x.endsWith("-07"),
			),
		).toBe(true);
		expect(
			days.some(
				(x) => x.slice(5, 10) === "12-31" || x.slice(5, 10) === "01-01" || x.slice(5, 10) === "01-02",
			),
		).toBe(true);
		expect(days.includes(d("2028-03-02"))).toBe(true);
		expect(days.some((x) => x.slice(0, 7) === "2028-02")).toBe(true);
	});
});

describe("the other clock", () => {
	it("a Tuesday clock moved by whole weeks is still a Tuesday and the household's same date", () => {
		for (const days of [7, 49, 364]) {
			const moved = new Date(unlockedNow.getTime() + days * DAY);
			expect(dateInZone(moved, ZONE)).toBe(addDays(d("2026-12-08"), days));
			expect(weekday(addDays(d("2026-12-08"), days))).toBe(2);
		}
	});
});
