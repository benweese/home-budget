import { describe, expect, it } from "vitest";
import {
	cardRowOn,
	cardRowProblems,
	HOUSEHOLD,
	parseIsoDate,
	resolveOwner,
	type CardRow,
	type OwnerInputs,
} from "../src/index.ts";

const d = parseIsoDate;
const day = d("2026-12-10");
const settings = { virtualCardOwner: "pat" };
const cards: CardRow[] = [
	{ last4: "1111", owner: "pat" },
	{ last4: "2222", owner: "sam", to: d("2026-06-30") },
	{ last4: "3333", owner: "sam", from: d("2026-07-01") },
];
const owner = (inputs: OwnerInputs, date = day) => resolveOwner(inputs, date, cards, settings);

describe("resolveOwner: precedence, first match wins", () => {
	const everything: OwnerInputs = {
		manual: { owner: "sam", imported: false },
		alias: { name: "Corner Deli", owner: "pat" },
		recurringItem: "Water bill",
		bankLine: { virtualCard: true, cardPayment: false, last4: "1111" },
	};

	it("1. set by hand beats everything", () => {
		expect(owner(everything)).toEqual({ owner: "sam", reason: { rule: "manual", imported: false } });
	});

	it("marks a hand-set owner that came in with the history import", () => {
		expect(owner({ manual: { owner: HOUSEHOLD, imported: true } }).reason).toEqual({
			rule: "manual",
			imported: true,
		});
	});

	it("2. the card used beats the alias's default owner", () => {
		const alias = { name: "Corner Deli", owner: HOUSEHOLD };
		expect(owner({ alias, bankLine: { virtualCard: false, cardPayment: false, last4: "1111" } })).toEqual({
			owner: "pat",
			reason: { rule: "card", last4: "1111" },
		});
		expect(owner({ alias, bankLine: { virtualCard: true, cardPayment: false } }).reason).toEqual({
			rule: "virtual-card",
		});
	});

	it("2b. with no card used, the alias's default owner beats recurring and the card-payment rule", () => {
		const alias = { name: "Corner Deli", owner: "pat" };
		const reason = { rule: "alias", alias: "Corner Deli" };
		expect(owner({ alias, recurringItem: "Water bill" })).toEqual({ owner: "pat", reason });
		// A card the registry doesn't know, or a card payment's digits, is no card used.
		for (const bankLine of [
			{ virtualCard: false, cardPayment: false, last4: "9999" },
			{ virtualCard: false, cardPayment: true, last4: "1111" },
		]) {
			expect(owner({ alias, bankLine })).toEqual({ owner: "pat", reason });
		}
	});

	it("3. a recurring item with no card to go by is the household's", () => {
		expect(owner({ recurringItem: "Water bill" })).toEqual({
			owner: HOUSEHOLD,
			reason: { rule: "recurring", item: "Water bill" },
		});
		// A card the registry doesn't know says nothing: the recurring rule still reads (and the card isn't flagged).
		expect(
			owner({
				recurringItem: "Water bill",
				bankLine: { virtualCard: false, cardPayment: false, last4: "9999" },
			}).reason,
		).toEqual({ rule: "recurring", item: "Water bill" });
	});

	it("3b. a card beats a recurring item: a bill paid on a person's card is theirs (MR-186)", () => {
		expect(
			owner({
				recurringItem: "Water bill",
				bankLine: { virtualCard: false, cardPayment: false, last4: "1111" },
			}),
		).toEqual({ owner: "pat", reason: { rule: "card", last4: "1111" } });
		expect(
			owner({ recurringItem: "Water bill", bankLine: { virtualCard: true, cardPayment: false } }),
		).toEqual({ owner: "pat", reason: { rule: "virtual-card" } });
		expect(
			owner({ recurringItem: "Water bill", bankLine: { virtualCard: false, cardPayment: true } }),
		).toEqual({ owner: HOUSEHOLD, reason: { rule: "card-payment" } });
	});

	it("4a. a virtual-card charge goes to the settings' owner", () => {
		expect(owner({ bankLine: { virtualCard: true, cardPayment: true, last4: "3333" } })).toEqual({
			owner: "pat",
			reason: { rule: "virtual-card" },
		});
	});

	it("4b. a credit-card payment is the household's", () => {
		expect(owner({ bankLine: { virtualCard: false, cardPayment: true, last4: "1111" } })).toEqual({
			owner: HOUSEHOLD,
			reason: { rule: "card-payment" },
		});
	});

	it("4c. a debit purchase goes by the card registry on that date", () => {
		const line = (last4: string) => ({ bankLine: { virtualCard: false, cardPayment: false, last4 } });
		expect(owner(line("1111"))).toEqual({ owner: "pat", reason: { rule: "card", last4: "1111" } });
		expect(owner(line("3333"))).toEqual({
			owner: "sam",
			reason: { rule: "card", last4: "3333", from: "2026-07-01" },
		});
		expect(owner(line("2222"), d("2026-06-30")).owner).toBe("sam");
		expect(owner(line("3333"), d("2026-06-30")).reason).toEqual({ rule: "default", unknownCard: "3333" });
		expect(owner(line("2222"), d("2026-07-01")).reason).toEqual({ rule: "default", unknownCard: "2222" });
	});

	it("a card not in the registry on that date: household, and named for a flag", () => {
		const line = (last4: string) => ({ bankLine: { virtualCard: false, cardPayment: false, last4 } });
		expect(owner(line("2222"))).toEqual({
			owner: HOUSEHOLD,
			reason: { rule: "default", unknownCard: "2222" },
		});
		expect(owner(line("9999")).reason).toEqual({ rule: "default", unknownCard: "9999" });
	});

	it("5. nothing applies: household", () => {
		expect(owner({})).toEqual({ owner: HOUSEHOLD, reason: { rule: "default" } });
		expect(owner({ bankLine: { virtualCard: false, cardPayment: false } })).toEqual({
			owner: HOUSEHOLD,
			reason: { rule: "default" },
		});
	});
});

describe("Cards registry", () => {
	it("has no problems when dates don't overlap", () => {
		expect(cardRowProblems(cards).size).toBe(0);
	});

	it("flags the same card on overlapping rows, on both rows, and ignores both", () => {
		const rows: CardRow[] = [
			{ last4: "4444", owner: "pat", to: d("2026-08-31") },
			{ last4: "4444", owner: "sam", from: d("2026-08-01") },
		];
		expect(cardRowProblems(rows)).toEqual(
			new Map([
				[0, ["same card as row 2 with overlapping dates"]],
				[1, ["same card as row 1 with overlapping dates"]],
			]),
		);
		expect(cardRowOn(rows, "4444", d("2026-05-01"))).toBeUndefined();
		const line = { bankLine: { virtualCard: false, cardPayment: false, last4: "4444" } };
		expect(resolveOwner(line, d("2026-05-01"), rows, settings)).toEqual({
			owner: HOUSEHOLD,
			reason: { rule: "default", cardRowProblem: "4444" },
		});
	});

	it("treats both dates as inclusive: a handover on consecutive days is fine", () => {
		const rows: CardRow[] = [
			{ last4: "5555", owner: "pat", to: d("2026-08-31") },
			{ last4: "5555", owner: "sam", from: d("2026-09-01") },
		];
		expect(cardRowProblems(rows).size).toBe(0);
		expect(cardRowOn(rows, "5555", d("2026-08-31"))?.owner).toBe("pat");
		expect(cardRowOn(rows, "5555", d("2026-09-01"))?.owner).toBe("sam");
	});

	it("flags a card that isn't four digits and a to before its from", () => {
		expect(
			cardRowProblems([{ last4: "123", owner: "pat", from: d("2026-05-01"), to: d("2026-04-30") }]),
		).toEqual(new Map([[0, ["card must be the last 4 digits", "effective to is before effective from"]]]));
	});

	it("a reversed row is a registry problem, not an unknown card, and not also an overlap", () => {
		const rows: CardRow[] = [
			{ last4: "6666", owner: "pat", from: d("2026-05-01"), to: d("2026-04-30") },
			{ last4: "6666", owner: "sam", from: d("2026-01-01"), to: d("2026-12-31") },
		];
		expect(cardRowProblems(rows)).toEqual(new Map([[0, ["effective to is before effective from"]]]));
		const line = { bankLine: { virtualCard: false, cardPayment: false, last4: "6666" } };
		expect(resolveOwner(line, d("2027-02-01"), rows, settings).reason).toEqual({
			rule: "default",
			cardRowProblem: "6666",
		});
		expect(resolveOwner(line, d("2026-06-01"), rows, settings).owner).toBe("sam");
	});

	it("keeps a leading zero", () => {
		expect(cardRowOn([{ last4: "0123", owner: "pat" }], "0123", day)?.owner).toBe("pat");
	});
});
