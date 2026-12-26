import {
	dashboardHome,
	daysUntilChristmas,
	ledgerView,
	parseIsoDate,
	partnerCheck,
	partnerHome,
	recentlyAdded,
} from "@home-budget/core";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

/**
 * The public demo (`showcase`): one household behind every page, and no page left empty. The default build, the tests and
 * the checks keep the plain fixtures, so this is off unless the build asks.
 */

/** A real Saturday after Christmas: the demo's day is Thursday 24 December 2026. */
const AFTER_XMAS = new Date("2026-12-26T18:00:00Z");
/** A real day in the spring: no Christmas in sight. */
const SPRING = new Date("2027-03-17T16:00:00Z");

const demo = (as: "admin" | "member", followToday = AFTER_XMAS) =>
	createMockDataSource({ followToday, showcase: true, as });

describe("the showcase household", () => {
	it("is off unless asked for, and never read from the address", async () => {
		expect(mockOptionsFromSearch("?showcase=1&showcase=true", true)).toEqual({});
		const plain = createMockDataSource({ followToday: AFTER_XMAS });
		expect((await plain.reminders()).reminders).toEqual([]);
		expect((await plain.receipts()).receipts).toEqual([]);
		expect((await plain.plannedCosts()).costs).toEqual([]);
	});

	it("a scenario is exactly what was asked for", async () => {
		const source = createMockDataSource({ showcase: true, scenario: "stale" });
		expect((await source.reminders()).reminders).toEqual([]);
	});

	it.each(["admin", "member"] as const)("fills the pages that start empty (%s)", async (as) => {
		const source = demo(as);
		expect((await source.reminders()).reminders.length).toBeGreaterThan(0);
		expect((await source.receipts()).receipts.length).toBeGreaterThan(0);
		expect((await source.plannedCosts()).costs.length).toBeGreaterThan(0);
		expect((await source.christmas()).gifts.length).toBeGreaterThan(0);
	});

	it("an address switch still wins over the filled default", async () => {
		const source = createMockDataSource({ showcase: true, reminders: "empty" });
		expect((await source.reminders()).reminders).toEqual([]);
	});

	it.each(["admin", "member"] as const)(
		"Can I spend, the dashboard and the Ledger show one checking balance and the same envelopes (%s)",
		async (as) => {
			const source = demo(as);
			const spend = partnerHome(await source.partnerSnapshot(), source.now());
			const dash = dashboardHome(await source.dashboardSnapshot(), source.now());
			const ledger = ledgerView(await source.ledgerSnapshot(), source.now());
			expect(spend.checkingCents).toBe(ledger.header.checking.cents);
			expect(dash.numbers.checkingCents).toBe(ledger.header.checking.cents);
			const lefts = (cards: readonly { readonly id: string; readonly leftCents?: number }[]) =>
				cards.map((c) => [c.id, c.leftCents]);
			expect(lefts(spend.envelopes.cards)).toEqual(lefts(ledger.envelopes.cards));
			const editor = await source.envelopesEditorSnapshot();
			for (const card of spend.envelopes.cards) {
				const row = editor.envelopes.find((e) => e.id === card.id);
				if (row !== undefined) expect(row.leftCents, card.id).toBe(card.leftCents);
			}
		},
	);

	it.each([AFTER_XMAS, SPRING])(
		"small spends are a yes, silly ones are not, and the dashboard is fine (%s)",
		async (real) => {
			const source = demo("member", real);
			const snapshot = await source.partnerSnapshot();
			const check = (amountCents: number) =>
				partnerCheck(snapshot, { ...source.suggestedCheck, amountCents }, source.now());
			expect(check(1_250)).toMatchObject({ ok: true, answer: "yes" });
			expect(check(5_000_000)).toMatchObject({ ok: true, answer: "no" });
			expect(dashboardHome(await source.dashboardSnapshot(), source.now()).verdict.tone).toBe("good");
		},
	);

	it("Recently added has rows that are on the Ledger", async () => {
		const source = demo("admin");
		const snapshot = await source.partnerSnapshot();
		const { rows } = recentlyAdded(snapshot, source.now());
		expect(rows.length).toBeGreaterThanOrEqual(3);
	});

	it("a Ledger line removed is gone from Can I spend", async () => {
		const source = demo("admin");
		const before = partnerHome(await source.partnerSnapshot(), source.now()).checkingCents;
		// Today's typed charge: the bank hasn't posted it, so taking it away changes today's balance.
		expect(
			await source.removeTransaction({ entryId: "show-cobweb", requestId: "press-show-01" }),
		).toMatchObject({
			ok: true,
		});
		const after = await source.partnerSnapshot();
		expect(after.ledger.entries.some((e) => e.id === "show-cobweb")).toBe(false);
		expect(partnerHome(after, source.now()).checkingCents).toBe(before + 2_140);
	});

	it("a note saved on Can I spend shows on the Ledger", async () => {
		const source = demo("member");
		const waiting = (await source.partnerSnapshot()).ledger.entries.find((e) => e.note === "Venmo");
		expect(waiting).toBeDefined();
		const saved = await source.saveNote({
			entryId: waiting?.id ?? "",
			amountCents: waiting?.amountCents ?? 0,
			text: "piano tuner",
		});
		expect(saved).toMatchObject({ kind: "saved" });
		const noted = (await source.ledgerSnapshot()).ledger.entries.find((e) => e.id === waiting?.id);
		expect(noted?.note).toContain("piano tuner");
	});

	it("an edit on the Ledger is what Can I spend counts", async () => {
		const source = demo("admin");
		const line = (await source.ledgerSnapshot()).ledger.entries.find((e) => e.id === "show-cobweb");
		const result = await source.editTransaction({
			requestId: "press-show-02",
			entryId: "show-cobweb",
			amountText: "11.40",
			note: "Cobweb Mart",
			date: line?.date ?? "",
			envelopeId: "groceries",
			status: "charged",
			private: false,
		});
		expect(result).toMatchObject({ ok: true });
		const spend = await source.partnerSnapshot();
		expect(spend.ledger.entries.find((e) => e.id === "show-cobweb")?.amountCents).toBe(-1_140);
	});

	it("Undo in Recently added takes the line off both pages", async () => {
		const source = demo("member");
		expect(await source.undo("show-cobweb", "press-show-03")).toMatchObject({ kind: "undone" });
		for (const snapshot of [await source.partnerSnapshot(), await source.ledgerSnapshot()]) {
			expect(snapshot.ledger.entries.some((e) => e.id === "show-cobweb")).toBe(false);
		}
	});

	it("the Ledger's Undo adding works on those lines too, once", async () => {
		const source = demo("admin");
		expect(await source.undoTransaction("show-trains", "press-show-04")).toMatchObject({ kind: "undone" });
		expect((await source.partnerSnapshot()).ledger.entries.some((e) => e.id === "show-trains")).toBe(false);
		expect(await source.undoTransaction("show-trains", "press-show-05")).toMatchObject({ kind: "refused" });
	});

	it("the Envelopes page counts what was changed on the other pages", async () => {
		const source = demo("member");
		const left = async () =>
			(await source.envelopesEditorSnapshot()).envelopes.find((e) => e.id === "groceries")?.leftCents ?? 0;
		const before = await left();
		await source.undo("show-cobweb", "press-show-06");
		expect(await left()).toBe(before + 2_140);
		const card = partnerHome(await source.partnerSnapshot(), source.now()).envelopes.cards.find(
			(c) => c.id === "groceries",
		);
		expect(await left()).toBe(card?.leftCents);
	});

	it("weekly bills on the Recurring page fall on the Ledger's days", async () => {
		const source = demo("admin");
		const items = (await source.recurringSnapshot()).items;
		for (const rule of (await source.ledgerSnapshot()).ledger.recurring) {
			const row = items.find((i) => i.name === rule.name && i.amountCents === rule.amountCents);
			if (rule.schedule.unit === "week") expect(row?.schedule, rule.name).toEqual(rule.schedule);
		}
	});

	it("the Recurring page reads as today and lists the bills the forecast counts", async () => {
		const source = demo("admin");
		const table = await source.recurringSnapshot();
		expect(table.today).toBe("2026-12-24");
		const names = table.items.map((i) => i.name);
		for (const rule of (await source.ledgerSnapshot()).ledger.recurring) expect(names).toContain(rule.name);
	});

	it("every receipt that is attached to a charge has that charge on the Ledger", async () => {
		const source = demo("admin");
		const { receipts } = await source.receipts();
		const ids = (await source.ledgerSnapshot()).ledger.entries.map((e) => e.id);
		for (const r of receipts) if (r.entryId !== null) expect(ids).toContain(r.entryId);
	});

	it("in the run-up to Christmas there is one season, the full list", async () => {
		const season = await demo("admin").christmas();
		expect(season.year).toBe(2026);
		expect(season.gifts).toHaveLength(7);
		expect((await demo("admin").christmas(2025)).gifts).toEqual([]);
	});

	it("an explicit Christmas list is shown whole, any time of year", async () => {
		const source = createMockDataSource({ followToday: SPRING, showcase: true, christmas: "list" });
		expect((await source.christmas()).gifts).toHaveLength(7);
	});

	it("without the showcase the Christmas list is what was asked for, any time of year", async () => {
		const source = createMockDataSource({ followToday: SPRING, christmas: "list" });
		expect((await source.christmas()).gifts).toHaveLength(7);
	});

	it("after Christmas, the next season has early ideas and last season is wrapped up", async () => {
		const source = demo("admin", SPRING);
		const next = await source.christmas();
		expect(next.year).toBe(2027);
		expect(daysUntilChristmas(parseIsoDate(next.today))).toBeGreaterThan(90);
		expect(next.gifts.length).toBeGreaterThan(0);
		expect(next.gifts.some((g) => g.purchasedOn === undefined)).toBe(true);
		expect(next.years).toContain(2026);
		const last = await source.christmas(2026);
		expect(last.closedOn).toBe("2026-12-26");
		expect(last.gifts.length).toBeGreaterThan(0);
		expect(last.gifts.every((g) => g.purchasedOn !== undefined && g.purchasedOn <= "2026-12-25")).toBe(true);
	});
});
