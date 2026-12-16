import {
	dashboardHome,
	dateInZone,
	ledgerView,
	parseIsoDate,
	partnerCheck,
	partnerHome,
	recentlyAdded,
	weekday,
} from "@home-budget/core";
import { demoNow, demoToday, settings, unlockedNow } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

/**
 * The public demo follows today: the ordinary state moves by whole weeks to the latest Thursday on or before the real day.
 * The real moment is always passed in here, so every test pins it (the mocks package sweeps every week for three years;
 * these hold the data source's own part: what moves, what doesn't, and that the writes still work on the moved days).
 */

const DAY = 86_400_000;
/** A real Wednesday in the spring of 2027: the latest Thursday on or before it is 11 March. */
const REAL = new Date("2027-03-17T16:00:00Z");
const THURSDAY = "2027-03-11";
const DAYS = 98;

const zoneDay = (moment: Date): string => dateInZone(moment, settings.timeZone);

describe("following today", () => {
	it("is off unless the build hands over the real moment: the fixtures' own Thursday", () => {
		const source = createMockDataSource();
		expect(source.now()).toBe(demoNow);
		expect(zoneDay(source.now())).toBe(demoToday);
		expect(source.suggestedCheck.date).toBe("2026-12-03");
	});

	it("is never read from the address, even in mock mode", () => {
		expect(
			mockOptionsFromSearch("?followToday=2027-03-17T16:00:00Z&follow=1&today=2027-03-17", true),
		).toEqual({});
	});

	it("moves the clock to the latest Thursday on or before the real day, at the same time of day", () => {
		const source = createMockDataSource({ followToday: REAL });
		expect(zoneDay(source.now())).toBe(THURSDAY);
		expect(weekday(parseIsoDate(THURSDAY))).toBe(4);
		expect(source.now().getTime()).toBe(demoNow.getTime() + DAYS * DAY);
		expect(source.suggestedCheck.date).toBe(THURSDAY);
	});

	it("on the fixtures' own Thursday, or before it, nothing moves", () => {
		expect(
			createMockDataSource({ followToday: new Date("2026-12-03T20:00:00Z") })
				.now()
				.getTime(),
		).toBe(demoNow.getTime());
		expect(
			createMockDataSource({ followToday: new Date("2026-01-01T00:00:00Z") })
				.now()
				.getTime(),
		).toBe(demoNow.getTime());
	});

	it("Partner's page reads as this week: today, the next payday, this week's envelopes, and the bank read this morning", async () => {
		const source = createMockDataSource({ followToday: REAL });
		const home = partnerHome(await source.partnerSnapshot(), source.now());
		expect(home.today).toBe(THURSDAY);
		expect(home.nextPayday?.date).toBe("2027-03-12");
		expect(home.freshness.stale).toBe(false);
		expect(home.freshness.updated?.daysAgo).toBe(0);
		for (const card of home.envelopes.cards) {
			expect(card.periodStart <= THURSDAY && THURSDAY <= card.periodEnd, card.id).toBe(true);
		}
		const check = partnerCheck(await source.partnerSnapshot(), source.suggestedCheck, source.now());
		expect(check).toMatchObject({ ok: true, answer: "yes" });
	});

	it("the dashboard reads as this week too, with its savings reading from this morning", async () => {
		const source = createMockDataSource({ followToday: REAL, as: "admin" });
		const snapshot = await source.dashboardSnapshot();
		const home = dashboardHome(snapshot, source.now());
		expect(home.today).toBe(THURSDAY);
		expect(home.verdict.tone).toBe("good");
		expect(home.freshness.stale).toBe(false);
		expect(snapshot.savings?.asOfAt).toBe(source.now().getTime() - 3 * 3_600_000);
		expect(home.savings.text).toBe("Savings: $8,400.00 · as of today, 7:00 AM");
	});

	it("the Reconcile page's runs are this week's, and each button still works on its moved item", async () => {
		const source = createMockDataSource({ followToday: REAL, as: "admin" });
		const snapshot = await source.reconcileSnapshot();
		expect(snapshot.runs.at(0)?.startedAt).toBe("2027-03-11T08:00:00Z");
		expect(snapshot.needsAdmin.didntPost.map((i) => i.entry.date)).toEqual(["2027-03-01", "2027-03-03"]);
		const result = await source.reconcileAction({
			itemId: "didnt-post:entry-006",
			action: "ended",
			requestId: "end-0001",
		});
		expect(result.kind).toBe("done");
		// The manicure's rule ends the day before the Monday it stopped on: moved with the item.
		expect(source.reconcileWrites().at(0)?.plan).toMatchObject({
			archive: true,
			endRecurring: { id: "recurring-manicure", on: "2027-02-28" },
		});
	});

	it("a scenario, or a clock in the address, is exactly what was asked for: nothing moves", () => {
		expect(createMockDataSource({ followToday: REAL, scenario: "stale" }).now()).toBe(demoNow);
		expect(createMockDataSource({ followToday: REAL, scenario: "unlocked" }).now()).toBe(unlockedNow);
		expect(createMockDataSource({ followToday: REAL, scenario: "over" }).suggestedCheck.date).toBe(
			"2026-12-03",
		);
		const pinned = new Date("2026-12-05T15:00:00Z");
		expect(createMockDataSource({ followToday: REAL, now: pinned }).now()).toBe(pinned);
	});

	it("a clock named in the address keeps the whole household on the fixtures' dates, not just the clock", async () => {
		const pinned = new Date("2026-12-05T15:00:00Z");
		const plain = await createMockDataSource({ now: pinned }).partnerSnapshot();
		expect(await createMockDataSource({ now: pinned, followToday: REAL }).partnerSnapshot()).toEqual(plain);
	});

	it("the Lynx Ledger follows too: today is the moved Thursday, and the bank's posted day moves with its entry", async () => {
		const plain = createMockDataSource({ as: "admin" });
		const source = createMockDataSource({ followToday: REAL, as: "admin" });
		const snapshot = await source.ledgerSnapshot();
		const view = ledgerView(snapshot, source.now());
		expect(view.today).toBe(THURSDAY);
		expect(view.focusKey).toBe(THURSDAY);
		expect(view.columns.some((c) => c.key === THURSDAY)).toBe(true);
		const was = await plain.ledgerSnapshot();
		const posted = was.entryFacts.filter((f) => f.postedOn !== undefined);
		expect(posted.length).toBeGreaterThan(0);
		for (const fact of posted) {
			const now = snapshot.entryFacts.find((f) => f.entryId === fact.entryId)?.postedOn;
			expect(now).toBe(
				new Date(Date.parse(`${fact.postedOn ?? ""}T00:00:00Z`) + DAYS * DAY).toISOString().slice(0, 10),
			);
		}
	});

	it("the Lynx Ledger's scenarios keep the fixtures' own days, whatever the real day", async () => {
		for (const scenario of ["red", "clear", "over", "empty"] as const) {
			const plain = await createMockDataSource({ scenario, as: "admin" }).ledgerSnapshot();
			const following = await createMockDataSource({
				scenario,
				as: "admin",
				followToday: REAL,
			}).ledgerSnapshot();
			expect(following, scenario).toEqual(plain);
		}
	});

	it("a scenario's snapshot is the fixtures' own, whatever the real day", async () => {
		const plain = await createMockDataSource({ scenario: "stale" }).partnerSnapshot();
		const following = await createMockDataSource({ scenario: "stale", followToday: REAL }).partnerSnapshot();
		expect(following).toEqual(plain);
		const reconcile = await createMockDataSource({
			as: "admin",
			followToday: REAL,
			scenario: "recent",
		}).reconcileSnapshot();
		expect(reconcile).toEqual(
			await createMockDataSource({ as: "admin", scenario: "recent" }).reconcileSnapshot(),
		);
	});

	it("an Add it on a moved day is checked, kept and shown in Recently added, and Undo takes it back", async () => {
		const source = createMockDataSource({ followToday: REAL });
		const request = { ...source.suggestedCheck, requestId: "add-0001" };
		const added = await source.addEntry(request);
		expect(added).toMatchObject({ kind: "write", entryId: "new-1" });
		const snapshot = await source.partnerSnapshot();
		expect(snapshot.ledger.entries.find((e) => e.id === "new-1")?.date).toBe(THURSDAY);
		const rows = recentlyAdded(snapshot, source.now()).rows;
		// The demo's own four seeded rows come after it, moved by the same weeks.
		expect(rows.map((r) => r.entryId)).toEqual(["new-1", "entry-3", "entry-4", "entry-2", "pay-2"]);
		expect(rows.at(0)).toMatchObject({ date: THURSDAY, canUndo: true });
		const undone = await source.undo("new-1", "undo-0001");
		expect(undone).toMatchObject({ kind: "undone", entryId: "new-1" });
		const after = recentlyAdded(await source.partnerSnapshot(), source.now()).rows;
		expect(after.map((r) => r.entryId)).toEqual(["entry-3", "entry-4", "entry-2", "pay-2"]);
	});

	it("a charge from the dashboard and a move between envelopes write on the moved week", async () => {
		const source = createMockDataSource({ followToday: REAL, as: "admin" });
		const charge = await source.addCharge({ ...source.suggestedCheck, requestId: "charge-0001" });
		expect(charge.kind).toBe("write");
		const moved = await source.moveBetweenEnvelopes({
			fromEnvelopeId: "shopping",
			toEnvelopeId: "eatingout",
			cents: 100,
			requestId: "move-0001",
		});
		expect(moved.kind).toBe("write");
		const move = source.moves().at(-1);
		expect(move?.madeOn).toBe(THURSDAY);
		expect(move?.periodStart).toBe("2027-03-09");
	});

	it("the Venmo notes that wait are the ones the fixtures hold, a week or a year on", async () => {
		const plain = createMockDataSource();
		const later = createMockDataSource({ followToday: new Date("2027-12-02T16:00:00Z") });
		const before = partnerHome(await plain.partnerSnapshot(), plain.now()).needsNote.map((n) => [
			n.entryId,
			n.cents,
		]);
		const after = partnerHome(await later.partnerSnapshot(), later.now()).needsNote.map((n) => [
			n.entryId,
			n.cents,
		]);
		expect(after).toEqual(before);
	});
});
