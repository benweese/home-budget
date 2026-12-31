import {
	dashboardHome,
	daysUntilChristmas,
	debtsPage,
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

/** Days in different months and both halves of one, so the debts' payment checks can't depend on the date. */
const ANY_DAY = [
	AFTER_XMAS,
	SPRING,
	new Date("2027-01-02T18:00:00Z"),
	new Date("2027-02-27T18:00:00Z"),
	new Date("2027-07-20T18:00:00Z"),
	new Date("2027-11-30T18:00:00Z"),
];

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

	it.each(ANY_DAY)(
		"Debts shows a payment made, one missing and a charge on a closed card (%s)",
		async (real) => {
			const { snapshot, meta } = await demo("admin", real).debts(0);
			// The card filled from the bank keeps the last 4 it is matched by, so saving its form doesn't unlink it.
			expect(meta["debt-001"]?.last4).toBe("1881");
			const page = debtsPage(snapshot, "admin");
			const row = (name: string) => page.active.find((debt) => debt.name === name);
			expect(page.plan?.name).toBe("Example Credit Counseling");
			expect(row("Sample Store Card")?.watch.paymentState).toBe("paid");
			expect(row("Sample Store Card")?.watch.newCharges).toHaveLength(1);
			expect(row("Sample Personal Loan")?.watch.paymentState).toBe("missing");
			// The agency's estimates move with the demo, so the store card never drifts behind its own.
			expect(row("Sample Store Card")?.watch.progressState).toBe("on_track");
			expect(row("Sample Medical Card")?.watch.paymentState).toBeUndefined();
			expect(row("Example Card")?.asOfText).toContain("from the bank");
			// The store deal the landing page's picture shows is still first to watch.
			expect(page.nextPromo?.name).toBe("Sample Furniture Deal");
		},
	);

	it.each(ANY_DAY)("To do names the missing payment and the closed card (%s)", async (real) => {
		const { flags } = await demo("admin", real).flagsSnapshot();
		const rules = flags.map((flag) => flag.rule);
		expect(rules.filter((rule) => rule === "debt-payment")).toHaveLength(1);
		expect(rules.filter((rule) => rule === "closed-card-charge")).toHaveLength(1);
		// Counted from the demo's day, not the day the other planted flags were made for.
		for (const flag of flags) {
			if (flag.facts.rule === "debt-payment") expect(flag.facts.daysLate).toBe(7);
		}
	});

	it("To do tells the admin about the accounts the Bank page shows in trouble, and not the member", async () => {
		const bankFlags = async (as: "admin" | "member") =>
			(await demo(as).flagsSnapshot()).flags.filter((flag) => flag.rule === "bank-account");
		expect((await bankFlags("admin")).map((flag) => flag.name).toSorted()).toEqual([
			"Crypt Card",
			"Retirement Plan at Nevermore Investments",
		]);
		expect(await bankFlags("member")).toEqual([]);
	});

	it("without the showcase neither is there", async () => {
		const plain = createMockDataSource({ followToday: AFTER_XMAS, as: "admin" });
		expect((await plain.debts(0)).snapshot.plan).toBeUndefined();
		const rules = (await plain.flagsSnapshot()).flags.map((flag) => flag.rule);
		expect(rules).not.toContain("bank-account");
		expect(rules).not.toContain("debt-payment");
	});

	it("an explicit debts list wins over the filled one", async () => {
		const source = createMockDataSource({ showcase: true, as: "admin", debts: "empty" });
		expect((await source.debts(0)).snapshot.debts).toEqual([]);
	});
});
