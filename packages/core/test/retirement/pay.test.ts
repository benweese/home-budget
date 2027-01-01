import { describe, expect, it } from "vitest";
import { accountDeposits } from "../../src/deposits.ts";
import { parseIsoDate } from "../../src/dates.ts";
import { retirementAccountCheck } from "../../src/retirement/checks.ts";
import { retirementPage } from "../../src/retirement/page.ts";
import { payContributions, withPayContributions } from "../../src/retirement/pay.ts";
import type { RetirementAccount } from "../../src/retirement/types.ts";
import { snapshot, today, workplace } from "./snapshot.ts";

const salaryCents = 10_000_000;

describe("a month's money from pay", () => {
	it("is a twelfth of each percent of the salary", () => {
		expect(payContributions({ ownPercentBp: 900, employerPercentBp: 300, salaryCents })).toEqual({
			ownMonthlyCents: 75_000,
			employerMonthlyCents: 25_000,
		});
	});

	it("rounds down, so twelve months never pass the percent", () => {
		// 10% of $245,000.00 is $24,500.00 a year: $2,041.66 a month, not $2,041.67.
		expect(payContributions({ ownPercentBp: 1_000, salaryCents: 24_500_000 }).ownMonthlyCents).toBe(204_166);
	});

	it("reads a blank percent beside a filled one as none", () => {
		expect(payContributions({ employerPercentBp: 600, salaryCents })).toEqual({
			ownMonthlyCents: 0,
			employerMonthlyCents: 50_000,
		});
		expect(payContributions({ ownPercentBp: 600, salaryCents })).toEqual({
			ownMonthlyCents: 50_000,
			employerMonthlyCents: 0,
		});
	});

	it("says which piece is missing", () => {
		const none = { ownMonthlyCents: 0, employerMonthlyCents: 0 };
		expect(payContributions(undefined)).toEqual({ ...none, missing: "percent" });
		expect(payContributions({ salaryCents })).toEqual({ ...none, missing: "percent" });
		expect(payContributions({ ownPercentBp: 600 })).toEqual({ ...none, missing: "salary" });
		expect(payContributions({ ownPercentBp: 0, employerPercentBp: 100 })).toEqual({
			...none,
			missing: "salary",
		});
	});

	it("needs no salary when every percent entered is 0", () => {
		expect(payContributions({ ownPercentBp: 0 })).toEqual({ ownMonthlyCents: 0, employerMonthlyCents: 0 });
		expect(payContributions({ ownPercentBp: 0, employerPercentBp: 0 })).toEqual({
			ownMonthlyCents: 0,
			employerMonthlyCents: 0,
		});
	});
});

describe("an account with its pay applied", () => {
	it("replaces whatever was stored for a workplace plan, and clears the missing mark once it can be worked out", () => {
		const filled = withPayContributions(
			workplace({ missingPay: "salary", pay: { ownPercentBp: 900, salaryCents } }),
		);
		expect(filled.ownMonthlyCents).toBe(75_000);
		expect(filled).not.toHaveProperty("missingPay");
		const empty = withPayContributions(workplace({ ownMonthlyCents: 50_000 }));
		expect(empty).toMatchObject({ ownMonthlyCents: 0, missingPay: "percent" });
	});

	it("leaves an IRA's typed figure alone", () => {
		const ira = workplace({ kind: "ira", ownMonthlyCents: 20_000 });
		expect(withPayContributions(ira)).toBe(ira);
	});
});

describe("the page with pay missing", () => {
	const unpaid: RetirementAccount = withPayContributions(workplace({ pay: { ownPercentBp: 600 } }));
	const gomez = (account: RetirementAccount) => {
		const [person] = retirementPage(snapshot({ accounts: [account] }), "admin").people;
		if (person === undefined) throw new Error("no person");
		return person;
	};

	it("says so on the account and under the savings, and projects the balance alone", () => {
		const person = gomez(unpaid);
		expect(person.accounts[0]).toMatchObject({
			missingPay: "salary",
			payNote: "What goes in each month isn't counted yet: the salary isn't entered.",
		});
		expect(person.savingsNote).toBe("Not counting money still going into Sample 401(k).");
		expect(retirementPage(snapshot({ accounts: [unpaid] }), "admin").household.notes).toContain(
			"Gomez's savings leave out some money still going in.",
		);
		expect(retirementPage(snapshot(), "admin").household.notes.join()).not.toContain("leave out");
		expect(gomez(withPayContributions(workplace())).accounts[0]?.payNote).toBe(
			"What goes in each month isn't counted yet: no percent of pay is entered.",
		);
	});

	it("says nothing of it once the bank's deposits give the figure", () => {
		const day = (text: string) => parseIsoDate(text);
		const deposits = accountDeposits(
			[
				{ day: day("2026-10-15"), cents: 50_000, text: "Employee contribution" },
				{ day: day("2026-11-13"), cents: 50_000, text: "Employee contribution" },
			],
			{ since: day("2026-10-01"), through: day("2026-12-02") },
			today,
		);
		const person = gomez({ ...unpaid, deposits });
		expect(person.accounts[0]?.payNote).toBe("");
		expect(person.accounts[0]).not.toHaveProperty("missingPay");
		expect(person.savingsNote).toBe("");
	});

	it("does not offer pay as the stand-in when there is none", () => {
		const day = parseIsoDate("2026-11-01");
		const deposits = accountDeposits([], { since: day, through: today }, today);
		expect(gomez({ ...unpaid, deposits }).accounts[0]?.depositsText).toBe(
			"No deposits seen in the bank's lines since Sun, Nov 1, 2026.",
		);
		const paid = withPayContributions(workplace({ pay: { ownPercentBp: 600, salaryCents } }));
		expect(gomez({ ...paid, deposits }).accounts[0]?.depositsText).toBe(
			"No deposits seen in the bank's lines since Sun, Nov 1, 2026, so the figure from pay is used.",
		);
	});
});

describe("who the note and the stand-in words are about", () => {
	const day = parseIsoDate("2026-11-01");
	const deposits = accountDeposits([], { since: day, through: today }, today);

	it("offers an IRA its typed figure, not pay", () => {
		const ira = workplace({ kind: "ira", deposits });
		const [person] = retirementPage(snapshot({ accounts: [ira] }), "admin").people;
		expect(person?.accounts[0]?.depositsText).toBe(
			"No deposits seen in the bank's lines since Sun, Nov 1, 2026, so the typed figure is used.",
		);
	});

	it("names only accounts that are counted as missing money going in", () => {
		const empty: RetirementAccount = withPayContributions(
			workplace({ id: "acct-new", name: "Example 403(b)", balance: undefined }),
		);
		const [person] = retirementPage(snapshot({ accounts: [workplace(), empty] }), "admin").people;
		expect(person?.savingsNote).toBe("Not counting Example 403(b): it has no balance yet.");
	});
});

describe("the account check", () => {
	const typed = { name: "Test", last4: "", ownMonthlyCents: 5_000_000, employerMonthlyCents: 7 };

	it("keeps no typed amount on a workplace plan", () => {
		expect(retirementAccountCheck({ ...typed, kind: "workplace" })).toMatchObject({
			ok: true,
			value: { ownMonthlyCents: 0, employerMonthlyCents: 0 },
		});
	});

	it("still checks an IRA's", () => {
		const checked = retirementAccountCheck({ ...typed, kind: "ira" });
		expect(checked).toMatchObject({ ok: false, first: "own" });
		if (!checked.ok) expect(Object.keys(checked.errors).sort()).toEqual(["employer", "own"]);
	});
});
