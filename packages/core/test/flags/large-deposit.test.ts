import { beforeEach, describe, expect, it } from "vitest";
import {
	ADMIN_ONLY_RULES,
	FLAG_LIMITS,
	computeFlags,
	explainFlag,
	flagForViewer,
	flagsFor,
	largeDepositFlags,
	largeDepositReason,
	largeDepositSeverity,
	type FlagEntry,
} from "../../src/index.ts";
import { TODAY, ago, charge, input, resetIds, weekly } from "./support.ts";

beforeEach(resetIds);

/** Money in that happened, `cents` positive. */
const deposit = (days: number, cents: number, note: string, over: Partial<FlagEntry> = {}): FlagEntry =>
	charge(ago(days), -cents, note, over);
const run = (entries: FlagEntry[], over = {}) => largeDepositFlags(input({ entries, ...over }), FLAG_LIMITS);

describe("large-deposit (MR-381)", () => {
	it("planted: a $1,500.00 refund nobody expected is flagged, with the numbers and the sentence", () => {
		const [flag] = run([deposit(2, 150_000, "Crypt Revenue Refund")]);
		expect(flag).toMatchObject({
			rule: "large-deposit",
			severity: "low",
			amountCents: 150_000,
			date: ago(2),
			name: "Crypt Revenue Refund",
			facts: { rule: "large-deposit", depositCents: 150_000, movedCents: 0 },
			title: "Large deposit",
			chip: "Flag: large deposit",
		});
		expect(flag?.reason).toBe(
			"A deposit of $1,500.00 from Crypt Revenue Refund on Tue, Dec 1 is not one of the usual ones. Move some to savings for the backup fund? Budget Bob never moves money: do it at your bank, and this clears when the transfer shows up.",
		);
		expect(flag?.id).toMatch(/^flag-large-deposit-[0-9a-z]{11}$/);
	});

	describe("near misses: nothing to say", () => {
		it("a deposit that looks like the household's usual ones (same source, at least half as much) is not unusual", () => {
			expect(
				run([deposit(40, 150_000, "Gargoyle Payroll"), deposit(2, 150_000, "Gargoyle Payroll")]),
			).toEqual([]);
			expect(run([deposit(40, 75_000, "Gargoyle Payroll"), deposit(2, 150_000, "Gargoyle Payroll")])).toEqual(
				[],
			);
		});
		it("a paycheck linked to a Recurring item is expected", () => {
			expect(
				run([deposit(2, 150_000, "Gargoyle Payroll", { recurring: { itemId: "pay", scheduled: ago(2) } })]),
			).toEqual([]);
		});
		it("money moved between the household's own accounts is not a deposit", () => {
			expect(run([deposit(2, 150_000, "Online transfer from savings", { movement: true })])).toEqual([]);
		});
		it("a plan, a mortgage entry, a fund's money back and money in drawn on a fund are not read", () => {
			const fund = weekly("xmas", "Xmas", 0, [], { kind: "fund" });
			expect(run([deposit(2, 150_000, "Plan", { status: "planned" })])).toEqual([]);
			expect(run([deposit(2, 150_000, "Mortgage", { mortgage: "borrow" })])).toEqual([]);
			expect(
				run([deposit(2, 150_000, "Back", { parts: [{ envelopeId: "xmas", cents: 150_000 }] })], {
					envelopes: [fund],
				}),
			).toEqual([]);
		});
		it("money out is never a deposit, and a deposit after today is not read yet", () => {
			expect(run([charge(ago(2), 150_000, "Big bill")])).toEqual([]);
			expect(run([deposit(-1, 150_000, "Tomorrow")])).toEqual([]);
		});
		it("an old deposit is not news", () => {
			expect(run([deposit(15, 150_000, "Crypt Revenue Refund")])).toEqual([]);
		});
	});

	describe("boundaries", () => {
		it("exactly $1,000.00 is flagged and $999.99 is not", () => {
			expect(run([deposit(2, 100_000, "Crypt Revenue Refund")])).toHaveLength(1);
			expect(run([deposit(2, 99_999, "Crypt Revenue Refund")])).toHaveLength(0);
		});
		it("the 14th day back is read and the 15th is not", () => {
			expect(run([deposit(14, 100_000, "Crypt Revenue Refund")])).toHaveLength(1);
			expect(run([deposit(15, 100_000, "Crypt Revenue Refund")])).toHaveLength(0);
		});
		it("an earlier deposit of exactly half makes it usual, a cent under does not", () => {
			expect(
				run([deposit(30, 75_000, "Crypt Revenue Refund"), deposit(2, 150_000, "Crypt Revenue Refund")]),
			).toHaveLength(0);
			expect(
				run([deposit(30, 74_999, "Crypt Revenue Refund"), deposit(2, 150_000, "Crypt Revenue Refund")]),
			).toHaveLength(1);
		});
		it("the look-back is 120 days: an earlier like deposit 120 days back counts, 121 does not", () => {
			expect(
				run([deposit(122, 150_000, "Crypt Revenue Refund"), deposit(2, 150_000, "Crypt Revenue Refund")]),
			).toHaveLength(0);
			expect(
				run([deposit(123, 150_000, "Crypt Revenue Refund"), deposit(2, 150_000, "Crypt Revenue Refund")]),
			).toHaveLength(1);
		});
		it("a like deposit from a different source does not make it usual", () => {
			expect(
				run([deposit(30, 150_000, "Gargoyle Payroll"), deposit(2, 150_000, "Crypt Revenue Refund")]),
			).toHaveLength(1);
		});
		it("two like deposits on one day do not cancel each other: the first is the usual one, the second is not flagged either, so exactly one is raised", () => {
			const flags = run([
				deposit(2, 150_000, "Crypt Revenue Refund"),
				deposit(2, 150_000, "Crypt Revenue Refund"),
			]);
			expect(flags).toHaveLength(1);
		});
		it("of two like deposits on one day, the one with the lower id is the one flagged", () => {
			const first = deposit(2, 150_000, "Crypt Revenue Refund");
			const second = deposit(2, 150_000, "Crypt Revenue Refund");
			expect(run([second, first]).map((f) => f.subject.entryIds)).toEqual([[first.id]]);
		});
		it("a deposit that posted today is read (not after today)", () => {
			expect(run([deposit(0, 150_000, "Crypt Revenue Refund")])).toHaveLength(1);
		});
		it("a payment app's own word has no source, so a large one is flagged", () => {
			expect(run([deposit(5, 150_000, "Venmo"), deposit(2, 150_000, "Venmo")])).toHaveLength(2);
		});
		it("medium from exactly $5,000.00, low a cent under", () => {
			expect(largeDepositSeverity(500_000, FLAG_LIMITS)).toBe("medium");
			expect(largeDepositSeverity(499_999, FLAG_LIMITS)).toBe("low");
		});
	});

	describe("moving it clears it (never automatic)", () => {
		const base = deposit(5, 150_000, "Crypt Revenue Refund");
		const out = (days: number, cents: number, over: Partial<FlagEntry> = {}) =>
			charge(ago(days), cents, "Online transfer to savings", { movement: true, savingsOut: true, ...over });
		it("half of it moved on the deposit's day or later is handled; a cent less is not", () => {
			expect(run([base, out(4, 75_000)])).toEqual([]);
			expect(run([base, out(5, 75_000)])).toEqual([]);
			const [flag] = run([base, out(4, 74_999)]);
			expect(flag?.facts).toMatchObject({ movedCents: 74_999 });
		});
		it("several smaller transfers add up", () => {
			expect(run([base, out(4, 40_000), out(3, 35_000)])).toEqual([]);
		});
		it("a transfer from before the deposit, a plan, money out that is not savings out or one after today does not count", () => {
			expect(run([base, out(6, 150_000)])).toHaveLength(1);
			expect(run([base, out(4, 150_000, { status: "planned" })])).toHaveLength(1);
			expect(
				run([base, charge(ago(4), 150_000, "Online transfer to trust", { movement: true })]),
			).toHaveLength(1);
			expect(run([base, out(-1, 150_000)])).toHaveLength(1);
		});
	});

	it("privacy: a deposit private to someone else keeps its amount but loses its name", () => {
		const raw = computeFlags(
			input({ entries: [deposit(2, 150_000, "Secret Gift", { privateBy: "morticia" })] }),
		);
		const flag = raw.find((f) => f.rule === "large-deposit");
		expect(flag).toBeDefined();
		if (flag === undefined) return;
		const seen = flagForViewer(flag, "gomez");
		expect(seen.hidden).toBe(true);
		expect(seen.name).toBeUndefined();
		expect(seen.reason).not.toContain("Secret Gift");
		expect(largeDepositReason(undefined, 150_000, ago(2))).toContain("A deposit of $1,500.00 on");
	});

	it("only the admin is sent it", () => {
		const raw = computeFlags(input({ entries: [deposit(2, 150_000, "Crypt Revenue Refund")] }));
		expect(ADMIN_ONLY_RULES.has("large-deposit")).toBe(true);
		const options = {
			dismissed: new Set<string>(),
			now: new Date("2026-12-03T17:00:00Z"),
			timeZone: "America/New_York",
		};
		expect(flagsFor(raw, { ...options, viewerId: "gomez", viewerIsAdmin: true }).flags).toHaveLength(1);
		const member = flagsFor(raw, { ...options, viewerId: "morticia", viewerIsAdmin: false });
		expect(member).toMatchObject({ flags: [], moreCount: 0, dismissedCount: 0 });
	});

	it("explains itself with its own numbers", () => {
		const raw = computeFlags(input({ entries: [deposit(2, 150_000, "Crypt Revenue Refund")] }));
		const flag = raw.find((f) => f.rule === "large-deposit");
		if (flag === undefined) throw new Error("no flag");
		const why = explainFlag(flagForViewer(flag, "gomez"));
		expect(why.ruleId).toBe("MR-381");
		expect(why.compared.join(" ")).toContain("$1,000.00");
		expect(why.clears.join(" ")).toContain("50%");
		expect(TODAY).toBeDefined();
	});
});
