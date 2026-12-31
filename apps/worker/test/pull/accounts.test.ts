import { describe, expect, test } from "vitest";
import { matchAccounts, type AccountRowFacts } from "../../src/pull/accounts.ts";
import type { BankAccount } from "../../src/simplefin/client.ts";

const bank = (id: string, name: string): BankAccount => ({
	id,
	name,
	balanceCents: 0,
	availableCents: null,
	transactions: [],
});
const row = (
	id: string,
	role: AccountRowFacts["role"],
	last4: string,
	bankAccountId: string,
): AccountRowFacts => ({
	id,
	role,
	last4,
	bankAccountId,
});

describe("matchAccounts", () => {
	const rows = [
		row("c", "checking", "4401", "acct-checking"),
		row("s", "savings", "7702", "acct-savings"),
		row("t", "trust", "9903", "acct-trust"),
	];

	test("a row finds its bank account by id and nothing is rebound", () => {
		const out = matchAccounts(rows, [
			bank("acct-trust", "Vault"),
			bank("acct-checking", "Everyday"),
			bank("acct-savings", "Vault"),
		]);
		expect(out.map((m) => [m.row.id, m.bank?.id, m.rebind])).toEqual([
			["c", "acct-checking", undefined],
			["s", "acct-savings", undefined],
			["t", "acct-trust", undefined],
		]);
	});

	test("a row whose id isn't there is found by the name (checking) or the last 4 in the name (savings, trust), and rebound", () => {
		const out = matchAccounts(rows, [
			bank("x1", "Everyday CHECKING"),
			bank("x2", "Vault Savings 7702"),
			bank("x3", "Vault Savings 9903"),
		]);
		expect(out.map((m) => [m.row.id, m.rebind])).toEqual([
			["c", "x1"],
			["s", "x2"],
			["t", "x3"],
		]);
	});

	test("two possible accounts is no match, never a guess", () => {
		const out = matchAccounts(
			[row("c", "checking", "4401", "gone")],
			[bank("x1", "Checking A"), bank("x2", "Checking B")],
		);
		expect(out[0]).toEqual({ row: row("c", "checking", "4401", "gone") });
	});

	test("several called Checking (a second bank): only the one whose name holds the row's last 4", () => {
		const out = matchAccounts(
			[row("c", "checking", "4401", "gone")],
			[bank("x1", "Checking (1111)"), bank("x2", "Checking (4401)")],
		);
		expect(out[0]?.rebind).toBe("x2");
	});

	test("while the bank reports an error, a name alone finds nothing", () => {
		const out = matchAccounts(
			[row("c", "checking", "4401", "gone"), row("s", "savings", "7702", "gone2")],
			[bank("x1", "Other Bank Checking"), bank("x2", "Card 7702")],
			{ answerHasErrors: true },
		);
		expect(out.map((m) => m.bank)).toEqual([undefined, undefined]);
	});

	test("while the bank reports an error, checking is still found by a name that holds its last 4", () => {
		const out = matchAccounts(
			[row("c", "checking", "4401", "gone")],
			[bank("x1", "Other Bank Checking"), bank("x2", "Checking (4401)")],
			{ answerHasErrors: true },
		);
		expect(out[0]?.rebind).toBe("x2");
	});

	test("with no last 4 on the row, an error means no guess at all", () => {
		const out = matchAccounts([row("c", "checking", "", "")], [bank("x1", "Checking")], {
			answerHasErrors: true,
		});
		expect(out[0]?.bank).toBeUndefined();
	});

	test("an id two connections both use is no match when the names can't tell them apart", () => {
		const out = matchAccounts(
			[row("c", "checking", "4401", "a")],
			[bank("a", "Everyday Checking"), bank("a", "Other Checking")],
		);
		expect(out[0]?.bank).toBeUndefined();
	});

	test("an id two connections both use goes to the one the name fits", () => {
		const out = matchAccounts(
			[row("c", "checking", "4401", "a")],
			[bank("a", "Rewards Card"), bank("a", "Everyday Checking")],
		);
		expect(out[0]?.bank?.name).toBe("Everyday Checking");
	});

	test("an account another row already has by id can't be claimed by name", () => {
		const out = matchAccounts(
			[row("c", "checking", "4401", "a"), row("c2", "checking", "1111", "gone")],
			[bank("a", "Checking")],
		);
		expect(out[1]?.bank).toBeUndefined();
	});

	test("a word like 'checking' inside another word doesn't count, and a savings row needs its digits", () => {
		const out = matchAccounts(
			[row("c", "checking", "4401", "gone"), row("s", "savings", "7702", "gone2")],
			[bank("x1", "Rechecking fund"), bank("x2", "Vault Savings 1111")],
		);
		expect(out.map((m) => m.bank)).toEqual([undefined, undefined]);
	});

	test("no bank accounts means no matches", () => {
		expect(matchAccounts(rows, []).every((m) => m.bank === undefined)).toBe(true);
	});
});
