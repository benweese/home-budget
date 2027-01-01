import { describe, expect, it } from "vitest";
import { parseIsoDate } from "../../src/dates.ts";
import { growthCents, projectBalanceCents } from "../../src/retirement/math.ts";
import { retirementPage, type RetirementPersonView } from "../../src/retirement/page.ts";
import { RETIREMENT_DEFAULT_ASSUMPTIONS, type RetirementSnapshot } from "../../src/retirement/types.ts";
import { snapshot, today, workplace } from "./snapshot.ts";

const personOf = (
	view: RetirementSnapshot,
	id: string,
	ages: Record<string, number> = {},
): RetirementPersonView => {
	const found = retirementPage(view, "admin", ages).people.find((p) => p.id === id);
	if (found === undefined) throw new Error(`no person ${id}`);
	return found;
};

/** Months from December 2026 to the month Gomez (born February 1980) turns 65, February 2045. */
const GOMEZ_MONTHS = 218;

describe("the starting assumptions", () => {
	it("are 4% growth after inflation, 2% either side, 4% taken a year and 78% of Social Security", () => {
		expect(RETIREMENT_DEFAULT_ASSUMPTIONS).toEqual({
			growthBp: 400,
			spreadBp: 200,
			withdrawalBp: 400,
			ssLowPercent: 78,
		});
	});
});

describe("one person's projection", () => {
	it("runs low, middle and high from the newest balances to the retirement month", () => {
		const gomez = personOf(snapshot(), "gomez");
		expect(gomez.age).toBe(65);
		expect(gomez.whenText).toBe("Retiring at 65, in February 2045");
		expect(gomez.ageValueText).toBe("65 years old, February 2045");
		expect(gomez.savings).toEqual({
			lowCents: projectBalanceCents(10_000_000, 50_000, 300, GOMEZ_MONTHS),
			middleCents: projectBalanceCents(10_000_000, 50_000, 500, GOMEZ_MONTHS),
			highCents: projectBalanceCents(10_000_000, 50_000, 700, GOMEZ_MONTHS),
		});
	});

	it("adds the person's accounts and both kinds of contribution before projecting", () => {
		const gomez = personOf(
			snapshot({
				accounts: [
					workplace({ employerMonthlyCents: 10_000 }),
					workplace({
						id: "acct-ira",
						kind: "ira",
						name: "Example IRA",
						ownMonthlyCents: 20_000,
						balance: { asOf: today, cents: 500_000, source: "manual" },
					}),
				],
			}),
			"gomez",
		);
		expect(gomez.savings?.middleCents).toBe(projectBalanceCents(10_500_000, 80_000, 500, GOMEZ_MONTHS));
	});

	it("takes 4% a year of the savings and adds Social Security, low with low and high with high", () => {
		const gomez = personOf(snapshot(), "gomez");
		const savings = gomez.savings;
		if (savings === undefined) throw new Error("no savings");
		// Claimed at 65: 190,000 + 80,000 x 3 / 5 = 238,000 cents, and 78% of it.
		expect(gomez.socialSecurity).toEqual({ claimAge: 65, lowCents: 185_640, highCents: 238_000 });
		expect(gomez.fromSavings).toEqual({
			lowCents: growthCents(savings.lowCents, 400),
			highCents: growthCents(savings.highCents, 400),
		});
		expect(gomez.income).toEqual({
			lowCents: growthCents(savings.lowCents, 400) + 185_640,
			highCents: growthCents(savings.highCents, 400) + 238_000,
		});
		expect(gomez.incomeNote).toBe("");
	});

	it("moves with the slider, held to 55 through 70, and leaves the saved target alone", () => {
		const gomez = personOf(snapshot(), "gomez", { gomez: 67 });
		expect(gomez.age).toBe(67);
		expect(gomez.targetAge).toBe(65);
		expect(gomez.savings?.middleCents).toBe(projectBalanceCents(10_000_000, 50_000, 500, GOMEZ_MONTHS + 24));
		expect(gomez.socialSecurity?.claimAge).toBe(67);
		expect(personOf(snapshot(), "gomez", { gomez: 40 }).age).toBe(55);
		expect(personOf(snapshot(), "gomez", { gomez: 90 }).age).toBe(70);
	});

	it("says Social Security starts at 62 when retiring sooner", () => {
		const gomez = personOf(snapshot(), "gomez", { gomez: 58 });
		expect(gomez.socialSecurity?.claimAge).toBe(62);
		expect(gomez.socialSecurityNote).toBe("Retiring before 62, Social Security starts at 62.");
		expect(personOf(snapshot(), "gomez", { gomez: 62 }).socialSecurityNote).toBe("");
	});

	it("never claims Social Security at an age already past", () => {
		const born = (birthMonth: string, age: number) =>
			personOf(snapshot({ people: [{ id: "gomez", name: "Gomez", birthMonth, targetAge: age }] }), "gomez")
				.socialSecurity?.claimAge;
		// Born December 1960: 66 on December 3, 2026.
		expect(born("1960-12", 65)).toBe(66);
		expect(born("1960-12", 68)).toBe(68);
		// Born January 1961: still 65.
		expect(born("1961-01", 65)).toBe(65);
		expect(born("1950-01", 65)).toBe(70);
	});

	it("adds no more months once the retirement age has come", () => {
		const gomez = personOf(
			snapshot({ people: [{ id: "gomez", name: "Gomez", birthMonth: "1960-01", targetAge: 65 }] }),
			"gomez",
		);
		expect(gomez.alreadyRetired).toBe(true);
		expect(gomez.savings).toEqual({
			lowCents: 10_000_000,
			middleCents: 10_000_000,
			highCents: 10_000_000,
		});
		expect(gomez.whenText).toBe(
			"Age 65 came in January 2025. Figures use today's balances with no more contributions.",
		);
		expect(gomez.ageValueText).toBe("65 years old, January 2025");
	});

	it("is still to come in the month before and already there in the month itself", () => {
		const at = (birthMonth: string) =>
			personOf(snapshot({ people: [{ id: "gomez", name: "Gomez", birthMonth, targetAge: 65 }] }), "gomez");
		expect(at("1962-01").alreadyRetired).toBe(false);
		expect(at("1961-12").alreadyRetired).toBe(true);
	});
});

describe("what is missing is said, never shown as zero", () => {
	it("needs a birth month before anything can be projected", () => {
		const gomez = personOf(snapshot({ people: [{ id: "gomez", name: "Gomez", targetAge: 65 }] }), "gomez");
		expect(gomez.birthText).toBe("Not entered");
		expect(gomez.whenText).toBe("Retiring at 65");
		expect(gomez.ageValueText).toBe("65 years old");
		expect(gomez.savings).toBeUndefined();
		expect(gomez.fromSavings).toBeUndefined();
		expect(gomez.income).toBeUndefined();
		expect(gomez.savingsNote).toBe("Add a birth month to see the savings at retirement.");
		expect(gomez.incomeNote).toBe("Add a birth month to see a monthly income estimate.");
		expect(gomez.socialSecurity?.highCents).toBe(238_000);
	});

	it("needs a balance for savings and an estimate for Social Security", () => {
		const morticia = personOf(snapshot(), "morticia");
		expect(morticia.savings).toBeUndefined();
		expect(morticia.savingsNote).toBe("No retirement accounts yet.");
		expect(morticia.socialSecurity).toBeUndefined();
		expect(morticia.socialSecurityNote).toBe("No estimate entered yet, so Social Security isn't counted.");
		expect(morticia.income).toBeUndefined();
		expect(morticia.incomeNote).toBe(
			"Add a balance or a Social Security estimate to see a monthly income estimate.",
		);
		expect(morticia.estimateText).toBe("No estimate entered yet.");
	});

	it("leaves out an account with no balance, and says so", () => {
		const bare = workplace({ id: "acct-new", name: "New 403(b)" });
		const noBalance = { ...bare, balance: undefined };
		const alone = personOf(snapshot({ accounts: [noBalance] }), "gomez");
		expect(alone.savings).toBeUndefined();
		expect(alone.savingsNote).toBe("No balance entered yet.");
		const both = personOf(snapshot({ accounts: [workplace(), noBalance] }), "gomez");
		expect(both.savingsNote).toBe("Not counting New 403(b): it has no balance yet.");
		expect(both.savings?.middleCents).toBe(projectBalanceCents(10_000_000, 50_000, 500, GOMEZ_MONTHS));
		const two = personOf(
			snapshot({ accounts: [workplace(), noBalance, { ...noBalance, id: "a3", name: "Old IRA" }] }),
			"gomez",
		);
		expect(two.savingsNote).toBe("Not counting New 403(b) and Old IRA: they have no balance yet.");
	});

	it("says when the income is from one source only", () => {
		const noEstimate = personOf(snapshot({ estimates: [] }), "gomez");
		expect(noEstimate.income).toEqual(noEstimate.fromSavings);
		expect(noEstimate.incomeNote).toBe(
			"Savings only: no Social Security estimate is entered, so it isn't counted.",
		);
		const noSavings = personOf(snapshot({ accounts: [] }), "gomez");
		expect(noSavings.income).toEqual({ lowCents: 185_640, highCents: 238_000 });
		expect(noSavings.incomeNote).toBe("Social Security only: no savings balance is counted.");
	});
});

describe("balances", () => {
	const viewOf = (asOf: string, source: "manual" | "bank" = "manual") => {
		const found = personOf(
			snapshot({
				accounts: [workplace({ balance: { asOf: parseIsoDate(asOf), cents: 100, source } })],
			}),
			"gomez",
		).accounts[0];
		if (found === undefined) throw new Error("no account");
		return found;
	};

	it("says the day and whether it was typed or came from the bank", () => {
		expect(viewOf("2026-12-01").asOfText).toBe("As of Tue, Dec 1, 2026, typed in.");
		expect(viewOf("2026-12-01", "bank").asOfText).toBe("As of Tue, Dec 1, 2026, from the bank.");
	});

	it("asks for a new one only when it is more than 35 days old", () => {
		// 35 days before December 3 is October 29.
		expect(viewOf("2026-10-29").staleText).toBe("");
		expect(viewOf("2026-10-28").staleText).toBe("Update this month's balance: the last one is 36 days old.");
	});

	it("words an account", () => {
		const [account] = personOf(
			snapshot({ accounts: [workplace({ linked: true, last4: "0042" })] }),
			"gomez",
		).accounts;
		expect(account).toMatchObject({
			kindLabel: "401(k) or 403(b)",
			balanceCents: 10_000_000,
			ownMonthlyCents: 50_000,
			employerMonthlyCents: 0,
			linkText: "The bank pull fills the balance.",
			last4: "0042",
		});
		expect(personOf(snapshot(), "gomez").accounts[0]?.linkText).toBe("");
		const waiting = personOf(snapshot({ accounts: [workplace({ last4: "0042" })] }), "gomez");
		expect(waiting.accounts[0]?.linkText).toBe("The bank pull looks for the account ending 0042.");
	});
});

describe("the household", () => {
	it("adds up what can be estimated and says what is left out", () => {
		const page = retirementPage(snapshot(), "admin");
		const gomez = page.people[0];
		expect(page.household.income).toEqual(gomez?.income);
		expect(page.household.savings).toEqual(gomez?.savings);
		expect(page.household.notes).toEqual([
			"Assumes both have retired, each at the age on their own slider.",
			"Not counted: Morticia, with nothing to estimate from yet.",
		]);
	});

	it("adds both people, and says when a figure is only part of one", () => {
		const view = snapshot({
			accounts: [
				workplace(),
				workplace({
					id: "acct-morticia",
					personId: "morticia",
					balance: { asOf: today, cents: 1_000_000, source: "manual" },
				}),
			],
		});
		const page = retirementPage(view, "admin");
		const [gomez, morticia] = page.people;
		expect(page.household.income).toEqual({
			lowCents: (gomez?.income?.lowCents ?? 0) + (morticia?.income?.lowCents ?? 0),
			highCents: (gomez?.income?.highCents ?? 0) + (morticia?.income?.highCents ?? 0),
		});
		expect(page.household.savings?.middleCents).toBe(
			(gomez?.savings?.middleCents ?? 0) + (morticia?.savings?.middleCents ?? 0),
		);
		expect(page.household.notes).toEqual([
			"Assumes both have retired, each at the age on their own slider.",
			"Morticia's figure is savings only.",
		]);
	});

	it("has no total at all, rather than zero, when nobody can be estimated", () => {
		const page = retirementPage(snapshot({ accounts: [], estimates: [] }), "admin");
		expect(page.household.income).toBeUndefined();
		expect(page.household.savings).toBeUndefined();
		expect(page.household.notes).toEqual(["Nothing to total yet."]);
		// Birth months are still something entered.
		expect(page.empty).toBe(false);
		const nothing = snapshot({
			people: [{ id: "gomez", name: "Gomez", targetAge: 65 }],
			accounts: [],
			estimates: [],
		});
		expect(retirementPage(nothing, "admin").empty).toBe(true);
	});

	it("says everyone when there are not exactly two", () => {
		const view = snapshot({ people: [{ id: "gomez", name: "Gomez", birthMonth: "1980-02", targetAge: 65 }] });
		expect(retirementPage(view, "admin").household.notes).toEqual([
			"Assumes everyone listed has retired, each at the age on their own slider.",
		]);
	});
});

describe("contribution limits", () => {
	const warningsFor = (
		own: number,
		birthMonth: string,
		kind: "workplace" | "ira" = "workplace",
		on = today,
	) =>
		personOf(
			snapshot({
				today: on,
				people: [{ id: "gomez", name: "Gomez", birthMonth, targetAge: 65 }],
				accounts: [workplace({ kind, ownMonthlyCents: own })],
			}),
			"gomez",
		).warnings;

	it("counts a month's own money twelve times and says how far over it is", () => {
		// Born 1980: 46 at the end of 2026, so $24,500.00.
		expect(warningsFor(204_166, "1980-02")).toEqual([]);
		expect(warningsFor(204_167, "1980-02")).toEqual([
			"Gomez's own 401(k) and 403(b) money comes to $24,500.04 a year, $0.04 over the 2026 limit of $24,500.00.",
		]);
	});

	it("is not over at exactly the limit", () => {
		// $7,500.00 a year in an IRA is $625.00 a month.
		expect(warningsFor(62_500, "1980-02", "ira")).toEqual([]);
		expect(warningsFor(62_501, "1980-02", "ira")).toEqual([
			"Gomez's own IRA money comes to $7,500.12 a year, $0.12 over the 2026 limit of $7,500.00.",
		]);
	});

	it("goes by the age at December 31", () => {
		// 50 at the end of 2026: $32,500.00 a year is $2,708.33 a month.
		expect(warningsFor(270_833, "1976-12")).toEqual([]);
		expect(warningsFor(270_833, "1977-01")).toHaveLength(1);
	});

	it("adds the person's accounts of one kind, and leaves employer money out", () => {
		const view = snapshot({
			accounts: [
				workplace({ ownMonthlyCents: 110_000, employerMonthlyCents: 1_000_000 }),
				workplace({ id: "a2", ownMonthlyCents: 100_000 }),
			],
		});
		expect(personOf(view, "gomez").warnings).toEqual([
			"Gomez's own 401(k) and 403(b) money comes to $25,200.00 a year, $700.00 over the 2026 limit of $24,500.00.",
		]);
	});

	it("uses the newest limits for a year that has none, and says so", () => {
		const page = retirementPage(snapshot({ today: parseIsoDate("2028-01-10") }), "admin");
		expect(page.limitsNote).toBe("No limits are listed for 2028 yet, so the 2027 limits are used.");
		expect(retirementPage(snapshot(), "admin").limitsNote).toBe("Contribution limits are the 2026 ones.");
	});

	it("needs a birth month to know the catch-up", () => {
		const view = snapshot({ people: [{ id: "gomez", name: "Gomez", targetAge: 65 }] });
		expect(personOf(view, "gomez").warnings).toEqual(["Add a birth month to check the contribution limits."]);
		const none = snapshot({ people: [{ id: "gomez", name: "Gomez", targetAge: 65 }], accounts: [] });
		expect(personOf(none, "gomez").warnings).toEqual([]);
	});
});

describe("who sees what", () => {
	it("lets only the admin change anything", () => {
		expect(retirementPage(snapshot(), "admin").canEdit).toBe(true);
		expect(retirementPage(snapshot(), "member").canEdit).toBe(false);
	});

	it("says the estimate's year", () => {
		expect(personOf(snapshot(), "gomez").estimateText).toBe("Entered in 2026.");
		const old = snapshot({
			estimates: [{ personId: "gomez", enteredYear: 2025, at62Cents: 1, at67Cents: 2, at70Cents: 3 }],
		});
		expect(personOf(old, "gomez").estimateText).toBe("Entered in 2025. This year's isn't in yet.");
	});

	it("words the assumptions", () => {
		expect(retirementPage(snapshot(), "admin").assumptionLines).toEqual([
			"Growth after inflation: 5% a year (low 3%, high 7%).",
			"Savings taken each year: 4%.",
			"Social Security, low case: 78% of the estimate.",
		]);
	});
});

describe("what counts as nothing entered, and a household with no savings", () => {
	const blank = [
		{ id: "gomez", name: "Gomez", targetAge: 65 },
		{ id: "morticia", name: "Morticia", targetAge: 65 },
	];
	const nothing = { people: blank, accounts: [], estimates: [] };

	it("is empty only with no birth month, no account and no estimate", () => {
		expect(retirementPage(snapshot(nothing), "admin").empty).toBe(true);
		expect(retirementPage(snapshot({ ...nothing, accounts: [workplace()] }), "admin").empty).toBe(false);
		expect(retirementPage(snapshot({ ...nothing, estimates: snapshot().estimates }), "admin").empty).toBe(
			false,
		);
	});

	it("totals no savings, rather than zero, when nobody has a balance", () => {
		const { household } = retirementPage(snapshot({ accounts: [] }), "admin");
		expect(household.income).toBeDefined();
		expect(household.savings).toBeUndefined();
	});
});

describe("deposits read from the bank (MR-592)", () => {
	const monthly = (cents: number, ownCents?: number) => ({
		since: parseIsoDate("2026-09-01"),
		soFarCents: cents * 3,
		monthly: {
			cents,
			...(ownCents === undefined ? {} : { ownCents }),
			fromMonth: "2026-09",
			toMonth: "2026-11",
		},
	});

	it("stands in for both figures from pay in the projection, and says where it came from", () => {
		const gomez = personOf(
			snapshot({ accounts: [workplace({ employerMonthlyCents: 10_000, deposits: monthly(90_000) })] }),
			"gomez",
		);
		expect(gomez.savings?.middleCents).toBe(projectBalanceCents(10_000_000, 90_000, 500, GOMEZ_MONTHS));
		expect(gomez.accounts[0]?.bankMonthlyCents).toBe(90_000);
		expect(gomez.accounts[0]?.depositsText).toBe(
			"Worked out from the bank's deposits, September 2026 to November 2026. The figure from pay is kept in case the bank stops showing deposits.",
		);
	});

	it("names one month once", () => {
		const one = monthly(1);
		const gomez = personOf(
			snapshot({
				accounts: [workplace({ deposits: { ...one, monthly: { ...one.monthly, fromMonth: "2026-11" } } })],
			}),
			"gomez",
		);
		expect(gomez.accounts[0]?.depositsText).toContain("deposits, November 2026. ");
	});

	it("keeps the figure from pay until there is a usual month, and says what has been seen", () => {
		const waiting = (soFarCents: number) =>
			personOf(
				snapshot({
					accounts: [workplace({ deposits: { since: parseIsoDate("2026-12-01"), soFarCents } })],
				}),
				"gomez",
			);
		expect(waiting(90_000).savings?.middleCents).toBe(
			projectBalanceCents(10_000_000, 50_000, 500, GOMEZ_MONTHS),
		);
		expect(waiting(90_000).accounts[0]).not.toHaveProperty("bankMonthlyCents");
		expect(waiting(90_000).accounts[0]?.depositsText).toBe(
			"The bank has shown $900.00 in deposits since Tue, Dec 1, 2026. Until a full month has two deposit days, the figure from pay is used.",
		);
		expect(waiting(0).accounts[0]?.depositsText).toBe(
			"No deposits seen in the bank's lines since Tue, Dec 1, 2026, so the figure from pay is used.",
		);
		expect(personOf(snapshot(), "gomez").accounts[0]?.depositsText).toBe("");
	});

	it("checks the limits against the own share when the lines say whose it is, else the typed one", () => {
		const warnings = (accounts: RetirementSnapshot["accounts"]) =>
			personOf(snapshot({ accounts }), "gomez").warnings;
		// $2,500 a month of the person's own is $30,000 a year, over any 401(k) limit; the typed $500 isn't.
		expect(warnings([workplace({ deposits: monthly(400_000, 250_000) })])).toHaveLength(1);
		expect(warnings([workplace({ ownMonthlyCents: 250_000, deposits: monthly(400_000, 50_000) })])).toEqual(
			[],
		);
		// Unlabelled lines could be the company's money: the typed figure decides.
		expect(warnings([workplace({ deposits: monthly(400_000) })])).toEqual([]);
		expect(warnings([workplace({ ownMonthlyCents: 250_000, deposits: monthly(1) })])).toHaveLength(1);
		// An IRA holds only the person's own money.
		expect(warnings([workplace({ kind: "ira", deposits: monthly(100_000) })])).toHaveLength(1);
	});

	it("passes the pay figures and the bank lines through for showing only (MR-593)", () => {
		const pay = { ownPercentBp: 600, employerPercentBp: 300, salaryCents: 6_000_000 };
		const line = { day: parseIsoDate("2026-12-01"), cents: 100, text: "Contribution", counted: true };
		const with_ = personOf(snapshot({ accounts: [workplace({ pay, bankLines: [line] })] }), "gomez");
		const without = personOf(snapshot(), "gomez");
		expect(with_.accounts[0]?.pay).toEqual(pay);
		expect(with_.accounts[0]?.bankLines).toEqual([
			{ dayText: "Tue, Dec 1, 2026", cents: 100, text: "Contribution", counted: true },
		]);
		expect(with_.savings).toEqual(without.savings);
		expect(with_.warnings).toEqual(without.warnings);
		expect(without.accounts[0]?.bankLines).toEqual([]);
		expect(without.accounts[0]).not.toHaveProperty("pay");
	});
});

describe("the bank's latest lines (MR-590)", () => {
	it("say whether each one was counted", () => {
		const fixture = snapshot();
		const lines = [
			{ day: parseIsoDate("2026-11-30"), cents: 500, text: "Dividend", counted: false },
			{ day: parseIsoDate("2026-11-13"), cents: 700, text: "Contribution", counted: true },
		];
		const page = retirementPage(
			{ ...fixture, accounts: fixture.accounts.map((a) => ({ ...a, bankLines: lines })) },
			"admin",
		);
		expect(
			page.people
				.at(0)
				?.accounts.at(0)
				?.bankLines.map((l) => l.counted),
		).toEqual([false, true]);
	});
});
