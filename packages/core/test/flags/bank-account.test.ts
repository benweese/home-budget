import { describe, expect, it } from "vitest";
import {
	BANK_UNNAMED_LOGIN,
	bankTroublesOf,
	computeFlags,
	explainFlag,
	flagForViewer,
	flagsFor,
	parseIsoDate,
	type BankAccountFacts,
	type FlagBankTrouble,
} from "../../src/index.ts";

const day = (text: string) => parseIsoDate(text);

const trouble = (over: Partial<FlagBankTrouble> = {}): FlagBankTrouble => ({
	accountId: "a1",
	name: "Retirement Plan",
	institution: "Nevermore Investments",
	state: "stuck",
	since: day("2026-12-02"),
	...over,
});

const flagsOf = (...bankTroubles: FlagBankTrouble[]) =>
	computeFlags({
		today: day("2026-12-10"),
		entries: [],
		recurring: [],
		envelopes: [],
		moves: [],
		bankTroubles,
	});

const login = (over: Partial<FlagBankTrouble> = {}) =>
	trouble({ state: "needs-login", institution: "Crypt Card", name: "Rewards Card", ...over });

describe("the fix-this-account flag", () => {
	it("says which account stopped updating, and since when", () => {
		const flags = flagsOf(trouble());
		expect(flags).toHaveLength(1);
		expect(flags[0]).toMatchObject({
			rule: "bank-account",
			severity: "medium",
			title: "Fix this account",
			chip: "Flag: fix this account",
			reason: "Retirement Plan at Nevermore Investments hasn't updated since Wed, Dec 2.",
			amountCents: 0,
			date: "2026-12-02",
			subject: { entryIds: [] },
			facts: { rule: "bank-account", state: "stuck", since: "2026-12-02", accounts: 1 },
		});
	});

	it("leaves the bank out when the name already says it, or when there is none", () => {
		expect(flagsOf(trouble({ name: "Nevermore Investments 401k" }))[0]?.reason).toBe(
			"Nevermore Investments 401k hasn't updated since Wed, Dec 2.",
		);
		expect(flagsOf(trouble({ institution: null }))[0]?.reason).toBe(
			"Retirement Plan hasn't updated since Wed, Dec 2.",
		);
	});

	it("asks for one new login per bank, naming its accounts, from the earliest day", () => {
		const flags = flagsOf(
			login({ accountId: "c1" }),
			login({ accountId: "c2", name: "Store Card", since: day("2026-12-01") }),
		);
		expect(flags.map((f) => [f.severity, f.date, f.reason])).toEqual([
			[
				"high",
				"2026-12-01",
				"Crypt Card needs a new login in SimpleFIN Bridge (Rewards Card and Store Card).",
			],
		]);
		expect(flags[0]?.facts).toMatchObject({ state: "needs-login", accounts: 2 });
	});

	it("names three accounts at most", () => {
		const four = ["A", "B", "C", "D"].map((name) => login({ accountId: name, name }));
		expect(flagsOf(...four)[0]?.reason).toContain("(A, B, C and 1 more)");
		const names = ["A", "B", "C", "D", "E"];
		const [flag] = flagsOf(...names.map((name) => login({ accountId: name, name })));
		expect(flag?.reason).toBe("Crypt Card needs a new login in SimpleFIN Bridge (A, B, C and 2 more).");
	});

	it("words a login with no accounts, or no bank name", () => {
		expect(flagsOf(login({ name: undefined }))[0]?.reason).toBe(
			"Crypt Card needs a new login in SimpleFIN Bridge.",
		);
		expect(flagsOf(login({ institution: null }))[0]?.reason).toBe(
			"Rewards Card needs a new login in SimpleFIN Bridge.",
		);
		expect(flagsOf(login({ institution: null, name: undefined }))[0]?.reason).toBe(
			"A bank connection needs a new login in SimpleFIN Bridge.",
		);
		// Two banks with no name are two logins.
		expect(flagsOf(login({ institution: null }), login({ institution: null, accountId: "c2" }))).toHaveLength(
			2,
		);
	});

	it("is a new flag for a new spell of trouble, and the same one while it lasts", () => {
		const id = (over: Partial<FlagBankTrouble>) => flagsOf(trouble(over))[0]?.id;
		expect(id({})).toBe(id({ name: "Renamed" }));
		expect(id({ since: day("2026-12-03") })).not.toBe(id({}));
		expect(id({ accountId: "a2" })).not.toBe(id({}));
		expect(flagsOf(login())[0]?.id).not.toBe(id({ accountId: "a1" }));
	});

	it("keeps one login flag while the bank's accounts change, until the spell does", () => {
		const id = (...troubles: FlagBankTrouble[]) => flagsOf(...troubles)[0]?.id;
		const first = login({ accountId: "c1" });
		const second = login({ accountId: "c2", name: "Store Card" });
		expect(id(second, first)).toBe(id(first));
		// Another of the bank's logins asking later is a new spell, still shown from the first day.
		const later = login({ accountId: "c2", since: day("2026-12-09") });
		expect(id(first, later)).not.toBe(id(first));
		expect(flagsOf(first, later)[0]?.date).toBe("2026-12-02");
		expect(id(login({ accountId: "c1", since: day("2026-12-05") }))).not.toBe(id(first));
	});

	it("words an error on an account that still updates, not as a balance that stopped", () => {
		const [raw] = flagsOf(trouble({ state: "error" }));
		expect(raw?.reason).toBe(
			"Retirement Plan at Nevermore Investments has had a problem at the bank since Wed, Dec 2.",
		);
		expect(raw?.severity).toBe("medium");
		if (raw === undefined) throw new Error("no flag");
		const explained = explainFlag(flagForViewer(raw, "x"));
		expect(explained.compared.join(" ")).toContain("New balances still come");
		expect(explained.clears.join(" ")).toContain("reports no problem");
	});

	it("goes to the admin only", () => {
		const view = (viewerIsAdmin: boolean) =>
			flagsFor(flagsOf(trouble()), {
				viewerId: "x",
				viewerIsAdmin,
				dismissed: new Set<string>(),
				now: new Date("2026-12-10T12:00:00Z"),
				timeZone: "UTC",
			});
		expect(view(true).flags).toHaveLength(1);
		expect(view(false).flags).toHaveLength(0);
	});

	it("explains what raised it and what clears it", () => {
		const explain = (given: FlagBankTrouble) => {
			const [raw] = flagsOf(given);
			if (raw === undefined) throw new Error("no flag");
			return explainFlag(flagForViewer(raw, "x"));
		};
		const stuck = explain(trouble());
		expect(stuck.ruleId).toBe("MR-601");
		expect(stuck.compared.join(" ")).toContain("since Wed, Dec 2");
		expect(stuck.rated).toContain("Worth a look");
		expect(stuck.clears.join(" ")).toContain("by itself");
		const asks = explain(login());
		expect(asks.compared.join(" ")).toContain("new login on Wed, Dec 2");
		expect(asks.rated).toContain("Check soon");
		expect(asks.clears.join(" ")).toContain("SimpleFIN Bridge");
	});
});

describe("bankTroublesOf", () => {
	it("tells an error from a balance that stopped by which is newer", () => {
		const of = (balanceAt: string) =>
			bankTroublesOf(
				[
					{
						id: "a1",
						name: "Retirement Plan",
						institution: null,
						last4: null,
						balanceCents: 1,
						balanceAt,
						state: "stuck",
						stuckSince: "2026-12-02T03:00:00.000Z",
					},
				],
				(moment) => day(moment.slice(0, 10)),
			)[0]?.state;
		expect(of("2026-12-02T03:00:00.000Z")).toBe("stuck");
		expect(of("2026-12-04T00:00:00.000Z")).toBe("error");
	});

	const fact = (over: Partial<BankAccountFacts>): BankAccountFacts => ({
		id: "a1",
		name: "Retirement Plan",
		institution: "Nevermore Investments",
		last4: "0042",
		balanceCents: 1,
		balanceAt: null,
		state: "stuck",
		stuckSince: "2026-12-02T03:00:00.000Z",
		...over,
	});
	const dayOf = (moment: string) => day(moment.slice(0, 10));

	it("keeps only the accounts in trouble, on the household's day", () => {
		expect(
			bankTroublesOf(
				[
					fact({}),
					fact({ id: "ok", state: "ok", stuckSince: null }),
					fact({ id: "held", name: BANK_UNNAMED_LOGIN, state: "needs-login" }),
				],
				dayOf,
			),
		).toEqual([trouble(), trouble({ accountId: "held", name: undefined, state: "needs-login" })]);
	});
});
