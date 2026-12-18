import { describe, expect, it } from "vitest";
import {
	BACKUP_FUND_TARGET_MAX_CENTS,
	backupFundTargetOk,
	backupFundView,
	fundsHeldCents,
	parseIsoDate,
	type Envelope,
	type EnvelopeEntry,
} from "../src/index.ts";

const d = parseIsoDate;
const fund = (id: string, startCents: number, over: Partial<Envelope> = {}): Envelope => ({
	id,
	name: id,
	tag: id,
	kind: "fund",
	cadence: { kind: "custom", start: d("2026-11-01"), end: d("2026-12-31"), cents: startCents },
	private: false,
	createdBy: "gomez",
	builtIn: false,
	...over,
});
const spend = (envelopeId: string, cents: number): EnvelopeEntry => ({
	date: d("2026-11-20"),
	amountCents: -cents,
	status: "posted",
	parts: [{ envelopeId, cents }],
});
const today = d("2026-12-03");

describe("backupFundView (MR-380)", () => {
	it("no target: says so, and does not name a state of progress", () => {
		const v = backupFundView({ savingsCents: 840_000, fundsHeldCents: 0 });
		expect(v).toMatchObject({ state: "no-target", targetCents: 0, percent: 0, label: "No target" });
		expect(v.text).toBe("Backup fund: no target set. Set one in Settings.");
	});

	it("savings unknown: not connected, no label", () => {
		const v = backupFundView({ targetCents: 500_000, fundsHeldCents: 0 });
		expect(v).toMatchObject({ state: "no-savings", heldCents: 0, remainingCents: 500_000, label: "" });
		expect(v.text).toBe("Backup fund: savings isn't connected yet.");
	});

	it("building: savings less the funds' money against the target, with the percent rounded down", () => {
		const v = backupFundView({ targetCents: 1_000_000, savingsCents: 840_000, fundsHeldCents: 25_000 });
		expect(v).toMatchObject({
			state: "building",
			heldCents: 815_000,
			remainingCents: 185_000,
			percent: 81,
			label: "Building",
		});
		expect(v.text).toBe("Backup fund: $8,150.00 of $10,000.00 (81%). $1,850.00 to go.");
	});

	it("boundary: one cent short is building at 99%, exactly the target is reached at 100%", () => {
		const short = backupFundView({ targetCents: 1_000_000, savingsCents: 999_999, fundsHeldCents: 0 });
		expect(short).toMatchObject({ state: "building", percent: 99, remainingCents: 1 });
		const done = backupFundView({ targetCents: 1_000_000, savingsCents: 1_000_000, fundsHeldCents: 0 });
		expect(done).toMatchObject({ state: "reached", percent: 100, remainingCents: 0, label: "Reached" });
		expect(done.text).toBe("Backup fund: $10,000.00 of $10,000.00 (100%). The target is reached.");
	});

	it("one cent under a whole percent rounds down: 99.99% is 99%", () => {
		expect(backupFundView({ targetCents: 10_000, savingsCents: 9_999, fundsHeldCents: 0 }).percent).toBe(99);
		expect(backupFundView({ targetCents: 10_000, savingsCents: 9_900, fundsHeldCents: 0 }).percent).toBe(99);
		expect(backupFundView({ targetCents: 10_000, savingsCents: 9_899, fundsHeldCents: 0 }).percent).toBe(98);
	});

	it("over the target stays at 100% and the text shows what is held", () => {
		const v = backupFundView({ targetCents: 1_000_000, savingsCents: 1_250_000, fundsHeldCents: 0 });
		expect(v).toMatchObject({ state: "reached", percent: 100, heldCents: 1_250_000 });
	});

	it("funds holding more than savings leave nothing, never a negative", () => {
		const v = backupFundView({ targetCents: 1_000_000, savingsCents: 10_000, fundsHeldCents: 50_000 });
		expect(v).toMatchObject({ heldCents: 0, percent: 0, state: "building", remainingCents: 1_000_000 });
	});

	it("an unusable target (zero, over the ceiling, a fraction) reads as none", () => {
		for (const bad of [0, -1, BACKUP_FUND_TARGET_MAX_CENTS + 1, 10.5]) {
			expect(backupFundView({ targetCents: bad, savingsCents: 1, fundsHeldCents: 0 }).state).toBe(
				"no-target",
			);
		}
	});

	it("the target's own limits: $0.01 and $1,000,000.00 are fine", () => {
		expect(backupFundTargetOk(1)).toBe(true);
		expect(backupFundTargetOk(BACKUP_FUND_TARGET_MAX_CENTS)).toBe(true);
		expect(backupFundTargetOk(0)).toBe(false);
		expect(backupFundTargetOk(BACKUP_FUND_TARGET_MAX_CENTS + 1)).toBe(false);
	});
});

describe("fundsHeldCents (MR-380, MR-135)", () => {
	it("adds what each open fund has left: its start less what was spent", () => {
		const envelopes = [fund("gift", 25_000), fund("trip", 100_000)];
		expect(fundsHeldCents(envelopes, [spend("gift", 6_400)], [], today)).toBe(18_600 + 100_000);
	});
	it("a fund that is over holds nothing, and does not take from the others", () => {
		const envelopes = [fund("gift", 5_000), fund("trip", 100_000)];
		expect(fundsHeldCents(envelopes, [spend("gift", 9_000)], [], today)).toBe(100_000);
	});
	it("a closed fund, a savings plan's holder, a budget envelope and a weekly one hold nothing here", () => {
		const envelopes = [
			fund("open", 7_000),
			fund("closed", 10_000, { closedOn: d("2026-11-25") }),
			fund("plan", 10_000, { plan: true }),
			fund("budget", 10_000, { kind: "budget" }),
			fund("weekly", 10_000, {
				cadence: { kind: "weekly", amounts: [{ from: d("2026-01-01"), cents: 100 }] },
			}),
		];
		expect(fundsHeldCents(envelopes, [], [], today)).toBe(7_000);
	});
	it("no funds, nothing held", () => {
		expect(fundsHeldCents([], [], [], today)).toBe(0);
	});
});
