import { describe, expect, it } from "vitest";
import { RETIREMENT_DEFAULT_AGE } from "../../src/retirement/types.ts";
import { parseIsoDate } from "../../src/dates.ts";
import {
	retirementAccountCheck,
	retirementAssumptionsCheck,
	retirementBalanceCheck,
	retirementEstimateCheck,
	retirementProfileCheck,
} from "../../src/retirement/checks.ts";

const today = parseIsoDate("2026-12-03");

const errorsOf = (check: { ok: boolean; errors?: object }): string[] => Object.keys(check.errors ?? {});

describe("a birth month and target age", () => {
	it("takes a month, or none, and an age from 55 to 70", () => {
		expect(retirementProfileCheck({ birthMonth: "1980-04", targetAge: 65 }, today)).toEqual({
			ok: true,
			value: { birthMonth: "1980-04", targetAge: 65 },
		});
		expect(retirementProfileCheck({ birthMonth: null, targetAge: 55 }, today).ok).toBe(true);
		expect(retirementProfileCheck({ birthMonth: null, targetAge: 70 }, today).ok).toBe(true);
	});

	it.each([54, 71, 65.5, Number.NaN])("refuses the target age %s", (targetAge) => {
		expect(errorsOf(retirementProfileCheck({ birthMonth: null, targetAge }, today))).toEqual(["targetAge"]);
	});

	it("takes a person from 16 to 100 and nobody younger or older", () => {
		const ok = (birthMonth: string) => retirementProfileCheck({ birthMonth, targetAge: 65 }, today).ok;
		// 16 whole years before December 2026.
		expect(ok("2010-12")).toBe(true);
		expect(ok("2011-01")).toBe(false);
		// Still 100 in the eleventh month after the 100th birthday month.
		expect(ok("1926-01")).toBe(true);
		expect(ok("1925-12")).toBe(false);
	});

	it("refuses text that is not a month", () => {
		expect(errorsOf(retirementProfileCheck({ birthMonth: "1980", targetAge: 65 }, today))).toEqual([
			"birthMonth",
		]);
	});
});

const account = {
	name: "Sample 401(k)",
	kind: "workplace" as const,
	ownMonthlyCents: 90_000,
	employerMonthlyCents: 30_000,
	last4: "",
};

describe("a retirement account", () => {
	it("tidies the name", () => {
		expect(retirementAccountCheck({ ...account, name: "  Sample   401(k) " })).toEqual({
			ok: true,
			value: { ...account, ownMonthlyCents: 0, employerMonthlyCents: 0 },
		});
	});

	it.each([
		["an empty name", { name: "   " }, "name"],
		["a name of 61 characters", { name: "x".repeat(61) }, "name"],
		["a control character in the name", { name: "a\u0007b" }, "name"],
		[
			"a negative IRA contribution",
			{ kind: "ira" as const, ownMonthlyCents: -1, employerMonthlyCents: 0 },
			"own",
		],
		["part of a cent", { kind: "ira" as const, ownMonthlyCents: 1.5, employerMonthlyCents: 0 }, "own"],
		[
			"more than $10,000.00 a month",
			{ kind: "ira" as const, ownMonthlyCents: 1_000_001, employerMonthlyCents: 0 },
			"own",
		],
		["three digits", { last4: "123" }, "last4"],
		["letters", { last4: "12a4" }, "last4"],
		["five digits", { last4: "12345" }, "last4"],
	])("refuses %s", (_what, change, field) => {
		expect(errorsOf(retirementAccountCheck({ ...account, ...change }))).toEqual([field]);
	});

	it("takes the largest amounts, a name of 60 and four digits", () => {
		expect(
			retirementAccountCheck({
				...account,
				name: "x".repeat(60),
				kind: "ira",
				ownMonthlyCents: 1_000_000,
				employerMonthlyCents: 0,
				last4: "0042",
			}).ok,
		).toBe(true);
	});

	it("gives an IRA no employer money", () => {
		expect(errorsOf(retirementAccountCheck({ ...account, kind: "ira" }))).toEqual(["employer"]);
		expect(retirementAccountCheck({ ...account, kind: "ira", employerMonthlyCents: 0 }).ok).toBe(true);
	});
});

describe("a balance", () => {
	const check = (cents: number, asOf: string) => retirementBalanceCheck({ cents, asOf }, today);

	it("takes today or an earlier day", () => {
		expect(check(0, "2026-12-03")).toEqual({ ok: true, value: { cents: 0, asOf: "2026-12-03" } });
		expect(check(1_000_000_000, "2000-01-01").ok).toBe(true);
	});

	it.each([
		[-1, "2026-12-03", "balance"],
		[1_000_000_001, "2026-12-03", "balance"],
		[1.5, "2026-12-03", "balance"],
		[100, "2026-12-04", "asOf"],
		[100, "1999-12-31", "asOf"],
		[100, "", "asOf"],
		[100, "2026-02-30", "asOf"],
	])("refuses %s on %s", (cents, asOf, field) => {
		expect(errorsOf(check(cents, asOf))).toEqual([field]);
	});
});

describe("Social Security estimates", () => {
	const figures = { at62Cents: 190_000, at67Cents: 270_000, at70Cents: 335_000 };

	it("takes three figures that do not go down with age", () => {
		expect(retirementEstimateCheck(figures)).toEqual({ ok: true, value: figures });
		expect(retirementEstimateCheck({ at62Cents: 0, at67Cents: 0, at70Cents: 0 }).ok).toBe(true);
		expect(
			retirementEstimateCheck({ at62Cents: 2_000_000, at67Cents: 2_000_000, at70Cents: 2_000_000 }).ok,
		).toBe(true);
	});

	it.each([
		["a figure below zero", { at62Cents: -1 }, "at62"],
		["more than $20,000.00", { at70Cents: 2_000_001 }, "at70"],
		["part of a cent", { at67Cents: 1.5 }, "at67"],
		["67 below 62", { at67Cents: 189_999 }, "at67"],
		["70 below 67", { at70Cents: 269_999 }, "at70"],
	])("refuses %s", (_what, change, field) => {
		expect(errorsOf(retirementEstimateCheck({ ...figures, ...change }))).toEqual([field]);
	});
});

describe("the assumptions", () => {
	const base = { growthBp: 500, spreadBp: 200, withdrawalBp: 400, ssLowPercent: 78 };

	it("takes the defaults and the edges", () => {
		expect(retirementAssumptionsCheck(base)).toEqual({ ok: true, value: base });
		expect(
			retirementAssumptionsCheck({ growthBp: 0, spreadBp: 0, withdrawalBp: 100, ssLowPercent: 0 }).ok,
		).toBe(true);
		expect(
			retirementAssumptionsCheck({ growthBp: 1200, spreadBp: 500, withdrawalBp: 1000, ssLowPercent: 100 }).ok,
		).toBe(true);
	});

	it.each([
		[{ growthBp: -1 }, "growth"],
		[{ growthBp: 1201 }, "growth"],
		[{ spreadBp: -1 }, "spread"],
		[{ spreadBp: 501 }, "spread"],
		[{ withdrawalBp: 99 }, "withdrawal"],
		[{ withdrawalBp: 1001 }, "withdrawal"],
		[{ ssLowPercent: -1 }, "ssLow"],
		[{ ssLowPercent: 101 }, "ssLow"],
		[{ ssLowPercent: 7.5 }, "ssLow"],
	])("refuses %o", (change, field) => {
		expect(errorsOf(retirementAssumptionsCheck({ ...base, ...change }))).toEqual([field]);
	});
});

describe("the default retirement age", () => {
	it("is 65, and is one the slider offers", () => {
		expect(RETIREMENT_DEFAULT_AGE).toBe(65);
		expect(
			retirementProfileCheck(
				{ birthMonth: null, targetAge: RETIREMENT_DEFAULT_AGE },
				parseIsoDate("2026-12-03"),
			).ok,
		).toBe(true);
	});
});

describe("an account's percents and salary (MR-593)", () => {
	const account = {
		name: "Sample 401(k)",
		kind: "workplace" as const,
		ownMonthlyCents: 0,
		employerMonthlyCents: 0,
		last4: "",
	};

	it("takes 0% to 100% and a salary to $10,000,000, or nothing", () => {
		for (const pay of [
			{},
			{ ownPercentBp: 0, employerPercentBp: 0, salaryCents: 0 },
			{ ownPercentBp: 10_000, employerPercentBp: 10_000, salaryCents: 1_000_000_000 },
		]) {
			expect(retirementAccountCheck({ ...account, pay })).toEqual({ ok: true, value: { ...account, pay } });
		}
		expect(retirementAccountCheck(account)).toEqual({ ok: true, value: account });
	});

	it.each([
		["ownPercent", { ownPercentBp: -1 }],
		["ownPercent", { ownPercentBp: 10_001 }],
		["employerPercent", { employerPercentBp: -1 }],
		["employerPercent", { employerPercentBp: 10_001 }],
		["salary", { salaryCents: -1 }],
		["salary", { salaryCents: 1_000_000_001 }],
		["salary", { salaryCents: 1.5 }],
	])("refuses %s %o", (field, pay) => {
		expect(errorsOf(retirementAccountCheck({ ...account, pay }))).toEqual([field]);
	});

	it("always clears them for an IRA, and leaves a workplace plan's alone when none are sent", () => {
		const ira = retirementAccountCheck({ ...account, kind: "ira", pay: { ownPercentBp: 99_999 } });
		expect(ira).toEqual({ ok: true, value: { ...account, kind: "ira", pay: {} } });
		// A plan switched to an IRA by a client that sends no `pay` must not keep them.
		expect(retirementAccountCheck({ ...account, kind: "ira" })).toEqual({
			ok: true,
			value: { ...account, kind: "ira", pay: {} },
		});
		expect(retirementAccountCheck(account)).toEqual({ ok: true, value: account });
	});
});
