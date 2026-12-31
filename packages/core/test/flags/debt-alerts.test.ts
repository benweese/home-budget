import { beforeEach, describe, expect, it } from "vitest";
import { computeFlags, explainFlag, flagForViewer, flagId } from "../../src/index.ts";
import { flagsViewSchema } from "../../src/wire.ts";
import { flagsFor } from "../../src/index.ts";
import { TODAY, ago, input, resetIds } from "./support.ts";

beforeEach(resetIds);

const missed = { debtId: "card-a", debtName: "Card A", dueDate: ago(9), monthlyCents: 8000 };
const bought = {
	debtId: "card-a",
	debtName: "Card A",
	lineId: "l1",
	day: ago(2),
	amountCents: -1200,
	description: "STREAMING CLUB",
};

describe("debt alerts (MR-624)", () => {
	it("raises nothing with nothing to say", () => {
		expect(computeFlags(input({}))).toEqual([]);
		expect(computeFlags(input({ missedPayments: [], closedCardCharges: [] }))).toEqual([]);
	});

	it("words a payment that hasn't shown up", () => {
		const [flag, ...more] = computeFlags(input({ missedPayments: [missed] }));
		expect(more).toEqual([]);
		expect(flag).toMatchObject({
			id: flagId("debt-payment", `card-a|${ago(9)}`),
			rule: "debt-payment",
			severity: "high",
			title: "A debt payment hasn't shown up",
			amountCents: -8000,
			date: ago(9),
			subject: { entryIds: [] },
			facts: { rule: "debt-payment", debtId: "card-a", monthlyCents: 8000, daysLate: 9 },
			name: "Card A",
		});
		expect(flag?.reason).toBe("The $80.00 payment to Card A due Tue, Nov 24 hasn't shown up on its account.");
	});

	it("words a charge on a closed card, with and without the bank's words", () => {
		const [flag] = computeFlags(input({ closedCardCharges: [bought] }));
		expect(flag).toMatchObject({
			id: flagId("closed-card-charge", "card-a|l1"),
			severity: "high",
			amountCents: -1200,
			facts: { rule: "closed-card-charge", debtId: "card-a", chargeCents: 1200 },
		});
		expect(flag?.reason).toBe(
			"Card A should be closed, but $12.00 was charged on Tue, Dec 1 (STREAMING CLUB).",
		);
		const [plain] = computeFlags(input({ closedCardCharges: [{ ...bought, description: "" }] }));
		expect(plain?.reason).toBe("Card A should be closed, but $12.00 was charged on Tue, Dec 1.");
	});

	it("reaches both people, can be dismissed, and passes the wire check", () => {
		const raw = computeFlags(input({ missedPayments: [missed], closedCardCharges: [bought] }));
		const options = {
			viewerId: "morticia",
			viewerIsAdmin: false,
			dismissed: new Set<string>(),
			now: new Date(`${TODAY}T20:00:00Z`),
			timeZone: "America/New_York",
		};
		const view = flagsFor(raw, options);
		expect(view.flags.map((f) => f.name)).toEqual(["Card A", "Card A"]);
		expect(flagsViewSchema.safeParse(view).success).toBe(true);
		expect(flagsFor(raw, { ...options, dismissed: new Set(raw.map((f) => f.id)) }).flags).toEqual([]);
	});

	it("explains both", () => {
		const raw = computeFlags(input({ missedPayments: [missed], closedCardCharges: [bought] }));
		for (const one of raw) {
			const explained = explainFlag(flagForViewer(one, "gomez"));
			expect(explained.ruleId).toBe("MR-624");
			expect(explained.compared.length).toBeGreaterThan(1);
			expect(explained.clears.length).toBe(2);
		}
	});
});
