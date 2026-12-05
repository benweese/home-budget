import { describe, expect, it } from "vitest";
import {
	addDays,
	dashboardHome,
	daysBetween,
	entriesForSnapshot,
	columnRules,
	ledgerRange,
	ledgerView,
	NEEDS_NOTE_LOOKBACK_DAYS,
	partnerHome,
	PICK_DAY_BACK_DAYS,
	RECENT_ADDS_DAYS,
	SNAPSHOT_BACK_DAYS,
	snapshotCutoff,
	type Envelope,
	type ForecastEntry,
	type ForecastRecurring,
	type IsoDate,
	type LedgerSnapshot,
} from "../src/index.ts";
import { d, entry, ledgerOf, weekly } from "./ledger-fixture.ts";

const today = d("2026-12-03");

const fund = (start: string): Envelope => ({
	id: "trip",
	name: "Trip",
	tag: "trip",
	kind: "fund",
	cadence: { kind: "custom", start: d(start), end: d("2027-03-01"), cents: 90_000 },
	private: false,
	createdBy: "gomez",
	builtIn: false,
});

describe("the window", () => {
	it("is longer than every page's lookback (and the month's 1st plus a shift week for the pot)", () => {
		expect(SNAPSHOT_BACK_DAYS).toBeGreaterThan(NEEDS_NOTE_LOOKBACK_DAYS);
		expect(SNAPSHOT_BACK_DAYS).toBeGreaterThan(PICK_DAY_BACK_DAYS + 8);
		expect(SNAPSHOT_BACK_DAYS).toBeGreaterThan(RECENT_ADDS_DAYS + PICK_DAY_BACK_DAYS);
		expect(SNAPSHOT_BACK_DAYS).toBeGreaterThanOrEqual(30 + 7);
	});

	it("starts that many days back, or at the earliest fund's start when that is earlier", () => {
		expect(snapshotCutoff(today, [])).toBe(addDays(today, -SNAPSHOT_BACK_DAYS));
		expect(snapshotCutoff(today, [weekly("groceries", "Groceries", 20_000)])).toBe(
			addDays(today, -SNAPSHOT_BACK_DAYS),
		);
		expect(snapshotCutoff(today, [fund("2026-03-10")])).toBe("2026-03-10");
		// A fund that starts inside the window moves nothing.
		expect(snapshotCutoff(today, [fund("2026-12-01")])).toBe(addDays(today, -SNAPSHOT_BACK_DAYS));
	});
});

describe("entriesForSnapshot", () => {
	const edge = addDays(today, -SNAPSHOT_BACK_DAYS);
	const before = addDays(edge, -1);
	const posted = (date: IsoDate, extra: Partial<ForecastEntry> = {}) =>
		entry(date, -1_000, { status: "posted", ...extra });

	it("drops a Posted entry before the window and keeps the one on its first day", () => {
		const old = posted(before);
		const first = posted(edge);
		expect(entriesForSnapshot([old, first], today, [])).toEqual([first]);
	});

	it("keeps an old entry that is not Posted, whatever its status", () => {
		const kept = (["planned", "charged", "pending"] as const).map((status) =>
			entry(d("2025-01-05"), -500, { status }),
		);
		expect(entriesForSnapshot(kept, today, [])).toEqual(kept);
	});

	it("keeps an old Posted entry that stands for an occurrence inside the window", () => {
		const stands = posted(before, { recurring: { itemId: "rent", scheduled: edge } });
		const gone = posted(before, { recurring: { itemId: "rent", scheduled: before } });
		expect(entriesForSnapshot([stands, gone], today, [])).toEqual([stands]);
	});

	it("keeps what a fund counts from its start, and drops what is before the fund", () => {
		const inFund = posted(d("2026-03-10"));
		const beforeFund = posted(d("2026-03-09"));
		expect(entriesForSnapshot([beforeFund, inFund], today, [fund("2026-03-10")])).toEqual([inFund]);
	});

	it("keeps the entries' order and their own objects", () => {
		const a = posted(addDays(today, 3));
		const b = posted(addDays(today, -2));
		const c = posted(before);
		const out = entriesForSnapshot([a, c, b], today, []);
		expect(out).toEqual([a, b]);
		expect(out.at(0)).toBe(a);
	});
});

// A year of made-up history, then the same pages read from the full and the trimmed snapshot.
describe("a trimmed snapshot reads exactly like the full one", () => {
	const payday: ForecastRecurring = {
		id: "pay",
		name: "Gomez's dividends",
		amountCents: 310_000,
		schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
		paycheck: "mortgage paycheck",
	};
	const setAside: ForecastRecurring = {
		id: "pot",
		name: "Mortgage set-aside",
		amountCents: -50_000,
		schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "before" },
		setAside: true,
	};

	function history(): ForecastEntry[] {
		const out: ForecastEntry[] = [];
		const start = d("2026-01-01");
		for (let i = 0; i < 420; i++) {
			const date = addDays(start, i);
			const cents = -(1_000 + ((i * 7919) % 9_000));
			const envelopeId = i % 3 === 0 ? "groceries" : i % 3 === 1 ? "shopping" : "trip";
			const status = daysBetween(date, today) < 0 ? "planned" : i % 41 === 0 ? "charged" : "posted";
			out.push(
				entry(date, cents, {
					status,
					note: i % 29 === 0 ? "Venmo - Cousin Itt" : `Store ${String(i % 11)}`,
					parts: [{ envelopeId, cents: -cents }],
				}),
			);
			if (i % 14 === 0) {
				out.push(
					entry(date, 310_000, {
						status: daysBetween(date, today) < 0 ? "planned" : "posted",
						note: "Dividends",
						recurring: { itemId: "pay", scheduled: date },
					}),
				);
			}
			if (i % 30 === 5) {
				out.push(
					entry(date, i % 60 === 5 ? -50_000 : 20_000, {
						status: "posted",
						note: "Mortgage pot",
						mortgage: i % 60 === 5 ? "set-aside" : "payback",
					}),
				);
			}
		}
		// Old things that never posted still count in every balance.
		out.push(entry("2026-02-02", -2_500, { status: "planned", note: "Never posted" }));
		out.push(entry("2026-03-02", 4_000, { status: "pending", note: "Stuck" }));
		return out;
	}

	const envelopes = [
		weekly("groceries", "Groceries", 20_000),
		weekly("shopping", "Shopping", 15_000),
		fund("2026-06-15"),
	];

	const snapshotOn = (entries: readonly ForecastEntry[]): LedgerSnapshot => {
		const base = ledgerOf({
			entries,
			recurring: [payday, setAside],
			envelopes,
			openingCents: 250_000,
		});
		return {
			...base,
			ledger: { ...base.ledger, setAside: [{ from: d("2026-01-01"), cents: 50_000 }] },
		};
	};

	const nows = [
		"2026-12-03T15:00:00Z", // the fixture's Thursday
		"2026-12-01T15:00:00Z", // the month's first day
		"2026-12-31T15:00:00Z", // the month's last day
		"2026-11-27T15:00:00Z", // the day after Thanksgiving
		"2026-08-14T15:00:00Z", // mid-history
	].map((t) => new Date(t));

	for (const now of nows) {
		it(`on ${now.toISOString().slice(0, 10)}: Partner, the dashboard and the ledger match`, () => {
			const all = history();
			const day = d(now.toISOString().slice(0, 10));
			const trimmed = entriesForSnapshot(all, day, envelopes);
			expect(trimmed.length).toBeLessThan(all.length);
			const full = snapshotOn(all);
			const small = snapshotOn(trimmed);
			expect(partnerHome(small, now)).toEqual(partnerHome(full, now));
			expect(dashboardHome(small, now)).toEqual(dashboardHome(full, now));
			expect(ledgerView(small, now)).toEqual(ledgerView(full, now));
			// The oldest and newest days the ledger can open on, where the window's margin matters most.
			const range = ledgerRange(columnRules(day, all));
			for (const focus of [range.min, range.max]) {
				expect(ledgerView(small, now, focus)).toEqual(ledgerView(full, now, focus));
			}
		});
	}

	it("also matches with a fund that started a few weeks ago", () => {
		const recent = [...envelopes.slice(0, 2), fund("2026-11-10")];
		const all = history();
		const withFund = (entries: readonly ForecastEntry[]): LedgerSnapshot => {
			const s = snapshotOn(entries);
			return { ...s, ledger: { ...s.ledger, envelopes: recent } };
		};
		const trimmed = entriesForSnapshot(all, today, recent);
		expect(trimmed.length).toBeLessThan(all.length);
		const now = nows[0] ?? new Date("2026-12-03T15:00:00Z");
		expect(dashboardHome(withFund(trimmed), now)).toEqual(dashboardHome(withFund(all), now));
		expect(ledgerView(withFund(trimmed), now)).toEqual(ledgerView(withFund(all), now));
	});

	it("actually trims: far fewer entries, and the ones left include every unposted old one", () => {
		const all = history();
		const trimmed = entriesForSnapshot(all, today, envelopes);
		const names = trimmed.map((e) => e.note);
		expect(names).toContain("Never posted");
		expect(names).toContain("Stuck");
		// Posted history before the fund's start (June 15) is gone; the fund's own year stays.
		expect(trimmed.some((e) => e.status === "posted" && e.date < "2026-06-15")).toBe(false);
		expect(trimmed.some((e) => e.status === "posted" && e.date === "2026-06-15")).toBe(true);
	});
});
