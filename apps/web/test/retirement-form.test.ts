import { parseIsoDate, RETIREMENT_DEFAULT_ASSUMPTIONS } from "@home-budget/core";
import { retirementFixture } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import {
	accountFormOf,
	assumptionsFormOf,
	estimateFormOf,
	profileFormOf,
	readAccount,
	readAssumptions,
	readBalance,
	readEstimate,
	readProfile,
	type AccountForm,
	type AssumptionsForm,
} from "../src/pages/retirement/retirement-form.ts";

const today = parseIsoDate("2026-12-03");

const account = (over: Partial<AccountForm> = {}): AccountForm => ({
	name: "Sample 401(k)",
	kind: "workplace",
	own: "900",
	last4: " 0042 ",
	ownPercent: "",
	employerPercent: "",
	salary: "",
	balance: "",
	asOf: "2026-12-03",
	...over,
});

const assumptions = (over: Partial<AssumptionsForm> = {}): AssumptionsForm => ({
	growth: "5",
	spread: "2.5",
	withdrawal: "4%",
	ssLow: " 78 % ",
	...over,
});

describe("the birth month form", () => {
	it("joins the month and the year, or clears both", () => {
		expect(readProfile({ month: "04", year: "1978" }, 65, today)).toEqual({
			ok: true,
			value: { birthMonth: "1978-04", targetAge: 65 },
		});
		expect(readProfile({ month: "", year: "" }, 63, today)).toEqual({
			ok: true,
			value: { birthMonth: null, targetAge: 63 },
		});
	});

	it("asks for both halves", () => {
		for (const half of [
			{ month: "04", year: "" },
			{ month: "", year: "1978" },
		]) {
			expect(readProfile(half, 65, today)).toEqual({
				ok: false,
				first: "birthMonth",
				errors: { birthMonth: "Choose both the month and the year, or neither." },
			});
		}
	});

	it("starts from what is saved", () => {
		expect(profileFormOf("1978-04")).toEqual({ month: "04", year: "1978" });
		expect(profileFormOf(undefined)).toEqual({ month: "", year: "" });
	});
});

describe("the account form", () => {
	it("starts a workplace plan's amount blank: it is worked out, not typed", () => {
		expect(accountFormOf(retirementFixture().accounts[0], today).own).toBe("");
	});

	it("reads percents and a salary for a workplace plan, and none for an IRA", () => {
		const typed = { ownPercent: "6%", employerPercent: " 4.5 ", salary: "$60,000" };
		const read = readAccount(account(typed), today);
		expect(read.ok && read.value.account.pay).toEqual({
			ownPercentBp: 600,
			employerPercentBp: 450,
			salaryCents: 6_000_000,
		});
		const ira = readAccount(account({ ...typed, kind: "ira" }), today);
		expect(ira.ok && ira.value.account.pay).toEqual({});
	});

	it("says what is wrong with a percent or a salary", () => {
		const read = readAccount(account({ ownPercent: "six", employerPercent: "101", salary: "lots" }), today);
		expect(read).toMatchObject({
			ok: false,
			first: "ownPercent",
			errors: {
				ownPercent: "Enter a percent, like 6 or 4.5.",
				employerPercent: "Enter a percent from 0 to 100, or leave this blank.",
				salary: "Enter an amount in dollars and cents, like 12.50.",
			},
		});
	});

	it("starts a saved account with its percents and salary", () => {
		const saved = retirementFixture().accounts[0];
		expect(accountFormOf(saved, today)).toMatchObject({
			ownPercent: "6",
			employerPercent: "2",
			salary: "180000.00",
		});
	});

	it("reads an IRA's amount into cents and trims the last four", () => {
		expect(readAccount(account({ kind: "ira", own: "900.50" }), today)).toEqual({
			ok: true,
			value: {
				account: {
					name: "Sample 401(k)",
					kind: "ira",
					ownMonthlyCents: 90_050,
					employerMonthlyCents: 0,
					last4: "0042",
					pay: {},
				},
			},
		});
	});

	it("sends no typed amount for a workplace plan, whatever is left in the box", () => {
		const read = readAccount(account({ own: "lots", balance: "1,000.25" }), today);
		expect(read).toMatchObject({
			ok: true,
			value: {
				account: { ownMonthlyCents: 0, employerMonthlyCents: 0 },
				balance: { cents: 100_025, asOf: "2026-12-03" },
			},
		});
	});

	it("reads an IRA's blank amount as none", () => {
		const read = readAccount(account({ kind: "ira", own: " " }), today);
		expect(read).toMatchObject({ ok: true, value: { account: { ownMonthlyCents: 0 } } });
	});

	it("names every mistake, with the first field in the form's order", () => {
		const typed = { name: " ", ownPercent: "six", last4: "12", balance: "?", asOf: "" };
		const read = readAccount(account(typed), today);
		expect(read.ok).toBe(false);
		if (read.ok) return;
		expect(read.first).toBe("name");
		expect(Object.keys(read.errors).sort()).toEqual(["asOf", "balance", "last4", "name", "ownPercent"]);
	});

	it("a balance dated ahead of today is refused on its day", () => {
		const read = readAccount(account({ balance: "5", asOf: "2026-12-04" }), today);
		expect(read).toMatchObject({ ok: false, first: "asOf" });
	});

	it("shows a saved account as typed text, zero contributions blank", () => {
		expect(
			accountFormOf(
				{
					id: "a",
					personId: "gomez",
					name: "Example IRA",
					kind: "ira",
					ownMonthlyCents: 50_000,
					employerMonthlyCents: 0,
					linked: false,
				},
				today,
			),
		).toEqual({
			name: "Example IRA",
			kind: "ira",
			own: "500.00",
			last4: "",
			ownPercent: "",
			employerPercent: "",
			salary: "",
			balance: "",
			asOf: "2026-12-03",
		});
		expect(accountFormOf(undefined, today)).toMatchObject({ name: "", kind: "workplace", own: "" });
	});
});

describe("the balance form", () => {
	it("reads an amount and its day", () => {
		expect(readBalance({ balance: "$128,000", asOf: "2026-12-01" }, today)).toEqual({
			ok: true,
			value: { cents: 12_800_000, asOf: "2026-12-01" },
		});
	});

	it("a blank amount is a mistake, not a zero", () => {
		expect(readBalance({ balance: "", asOf: "2026-12-01" }, today)).toMatchObject({
			ok: false,
			first: "balance",
		});
	});
});

describe("the estimate form", () => {
	it("reads the three figures", () => {
		expect(readEstimate({ at62: "1900", at67: "2,700", at70: "3350.00" })).toEqual({
			ok: true,
			value: { at62Cents: 190_000, at67Cents: 270_000, at70Cents: 335_000 },
		});
	});

	it("says what can't be read before comparing the figures", () => {
		const read = readEstimate({ at62: "lots", at67: "1", at70: "" });
		expect(read).toMatchObject({ ok: false, first: "at62" });
		if (!read.ok) expect(Object.keys(read.errors).sort()).toEqual(["at62", "at70"]);
	});

	it("wants them rising", () => {
		expect(readEstimate({ at62: "2000", at67: "1900", at70: "2500" })).toMatchObject({
			ok: false,
			first: "at67",
		});
	});

	it("is blank unless the figures were entered this year", () => {
		const figures = { at62Cents: 190_000, at67Cents: 270_000, at70Cents: 335_000 };
		expect(estimateFormOf({ ...figures, enteredYear: 2026 }, 2026)).toEqual({
			at62: "1900.00",
			at67: "2700.00",
			at70: "3350.00",
		});
		const blank = { at62: "", at67: "", at70: "" };
		expect(estimateFormOf({ ...figures, enteredYear: 2025 }, 2026)).toEqual(blank);
		expect(estimateFormOf(undefined, 2026)).toEqual(blank);
	});
});

describe("the assumptions form", () => {
	it("reads percents into basis points", () => {
		expect(readAssumptions(assumptions())).toEqual({
			ok: true,
			value: { growthBp: 500, spreadBp: 250, withdrawalBp: 400, ssLowPercent: 78 },
		});
	});

	it("refuses words and figures out of bounds, field by field", () => {
		const read = readAssumptions(assumptions({ growth: "lots", withdrawal: "0", ssLow: "7.5" }));
		expect(read).toMatchObject({ ok: false, first: "growth" });
		if (!read.ok) expect(Object.keys(read.errors).sort()).toEqual(["growth", "ssLow", "withdrawal"]);
		expect(readAssumptions(assumptions({ ssLow: "101" }))).toMatchObject({ ok: false, first: "ssLow" });
		expect(readAssumptions(assumptions({ spread: "" }))).toMatchObject({ ok: false, first: "spread" });
	});

	it("shows the saved figures as percents", () => {
		expect(assumptionsFormOf(RETIREMENT_DEFAULT_ASSUMPTIONS)).toEqual({
			growth: "4",
			spread: "2",
			withdrawal: "4",
			ssLow: "78",
		});
	});
});
