import { describe, expect, it } from "vitest";
import {
	bankAccountsView,
	NO_BANK_ACCOUNTS,
	SIMPLEFIN_BRIDGE_URL,
	type BankAccountsContext,
} from "../src/bank-accounts.ts";
import type { BankAccountFacts } from "../src/reconcile-page.ts";

const NOW = new Date("2026-12-29T15:00:00Z");
const AT = { now: NOW, timeZone: "America/Chicago", mode: "live", pullFailed: false } as const;

const account = (over: Partial<BankAccountFacts> = {}): BankAccountFacts => ({
	id: "a",
	name: "Checking",
	institution: "Nevermore Credit Union",
	last4: "1101",
	balanceCents: 421_863,
	balanceAt: "2026-12-29T09:00:00Z",
	state: "ok",
	stuckSince: null,
	...over,
});

const login = account({
	id: "card",
	name: "Raven card",
	institution: "Crypt Bank",
	last4: "4404",
	balanceCents: -61_240,
	balanceAt: "2026-12-22T09:00:00Z",
	state: "needs-login",
	stuckSince: "2026-12-23T09:00:00Z",
});
const stuck = account({
	id: "col",
	name: "College fund",
	institution: "Tombstone 529",
	last4: null,
	balanceAt: "2026-12-22T09:00:00Z",
	state: "stuck",
	stuckSince: "2026-12-23T03:00:00Z",
});

const tile = (over: Partial<BankAccountFacts> = {}, pullFailed = false) =>
	bankAccountsView([account(over)], { ...AT, pullFailed }).tiles.at(0);

describe("a tile", () => {
	it("says the name, the last four, the balance, when it is from and that it is up to date", () => {
		expect(tile()).toEqual({
			id: "a",
			title: "Checking",
			last4Text: "··1101",
			balanceCents: 421_863,
			updatedText: "As of today, 3:00 AM",
			tone: "good",
			icon: "check",
			statusText: "Up to date",
		});
	});

	it("leaves the last four off when the bank gives none", () => {
		expect(tile({ last4: null })?.last4Text).toBeNull();
	});

	it("has no figure and no date when the bank gave none", () => {
		expect(tile({ balanceCents: null, balanceAt: null })).toMatchObject({
			balanceCents: null,
			updatedText: "No balance date",
		});
	});

	it("shows the date on the household's clock, not UTC's", () => {
		expect(tile({ balanceAt: "2026-12-29T03:00:00Z" })?.updatedText).toBe("As of yesterday, 9:00 PM");
		expect(tile({ balanceAt: "2026-12-22T09:00:00Z" })?.updatedText).toBe("As of Tue, Dec 22, 3:00 AM");
	});

	it("says what is wrong in a couple of words", () => {
		expect(tile({ state: "needs-login" })).toMatchObject({
			tone: "bad",
			icon: "alert",
			statusText: "Needs a new login",
		});
		expect(tile({ state: "stuck" })).toMatchObject({
			tone: "caution",
			icon: "alert",
			statusText: "Stopped updating",
		});
	});

	it("says it was not checked when the latest pull failed", () => {
		expect(tile({}, true)).toMatchObject({ tone: "caution", icon: "alert", statusText: "Not checked" });
	});

	it("keeps the account's own trouble when the latest pull also failed", () => {
		expect(tile({ state: "needs-login" }, true)?.statusText).toBe("Needs a new login");
		expect(tile({ state: "stuck" }, true)?.statusText).toBe("Stopped updating");
	});
});

describe("the accounts in trouble", () => {
	it("is empty when every account is fine, failed pull or not", () => {
		expect(bankAccountsView([account()], AT).trouble).toEqual([]);
		expect(bankAccountsView([account()], { ...AT, pullFailed: true }).trouble).toEqual([]);
	});

	it("gives the steps for a new login, naming the bank", () => {
		expect(bankAccountsView([login], AT).trouble).toEqual([
			{
				id: "card",
				title: "Raven card",
				last4Text: "··4404",
				tone: "bad",
				statusText: "Needs a new login",
				text: "Crypt Bank signed SimpleFIN out. The balance shown is from Tue, Dec 22.",
				steps: ["Open SimpleFIN Bridge.", "Sign in to Crypt Bank again.", "Come back and press Pull now."],
				note: null,
			},
		]);
	});

	it("says since when a stuck account has had nothing new, on the household's clock", () => {
		expect(bankAccountsView([stuck], AT).trouble).toEqual([
			{
				id: "col",
				title: "College fund",
				last4Text: null,
				tone: "caution",
				statusText: "Stopped updating",
				text: "No new balance since Tue, Dec 22. The last good one is shown.",
				steps: [],
				note: "Check it in SimpleFIN Bridge. If it says connected there, the bank is slow and there is nothing to do.",
			},
		]);
	});

	it("counts from when the trouble began, not from the last balance", () => {
		const item = bankAccountsView([{ ...stuck, stuckSince: "2026-12-26T09:00:00Z" }], AT).trouble.at(0);
		expect(item?.text).toBe("No new balance since Sat, Dec 26. The last good one is shown.");
	});

	it("falls back to the balance's own day", () => {
		const item = bankAccountsView([{ ...stuck, stuckSince: null }], AT).trouble.at(0);
		expect(item?.text).toBe("No new balance since Tue, Dec 22. The last good one is shown.");
	});

	it("does without a bank name", () => {
		const item = bankAccountsView([{ ...login, institution: null }], AT).trouble.at(0);
		expect(item?.text).toBe("The bank signed SimpleFIN out. The balance shown is from Tue, Dec 22.");
		expect(item?.steps.at(1)).toBe("Sign in to the bank again.");
	});

	it("does without dates", () => {
		const bare = { balanceAt: null, stuckSince: null };
		expect(bankAccountsView([{ ...login, ...bare }], AT).trouble.at(0)?.text).toBe(
			"Crypt Bank signed SimpleFIN out.",
		);
		expect(bankAccountsView([{ ...stuck, ...bare }], AT).trouble.at(0)?.text).toBe(
			"No new balance has arrived. The last good one is shown.",
		);
	});

	it("points at SimpleFIN Bridge", () => {
		expect(SIMPLEFIN_BRIDGE_URL).toBe("https://beta-bridge.simplefin.org/");
	});
});

describe("the list", () => {
	const summary = (accounts: readonly BankAccountFacts[], pullFailed = false) => {
		const view = bankAccountsView(accounts, { ...AT, pullFailed });
		return [view.summaryTone, view.summaryText];
	};

	it("keeps the order it is given", () => {
		expect(bankAccountsView([login, stuck, account()], AT).tiles.map((t) => t.id)).toEqual([
			"card",
			"col",
			"a",
		]);
		expect(bankAccountsView([login, stuck, account()], AT).trouble.map((t) => t.id)).toEqual(["card", "col"]);
	});

	it("says there are none yet", () => {
		expect(bankAccountsView([], AT)).toMatchObject({ tiles: [], trouble: [], emptyText: NO_BANK_ACCOUNTS });
		expect(bankAccountsView([account()], AT).emptyText).toBeUndefined();
	});

	it("marks the line with a tick only when all is well", () => {
		expect(bankAccountsView([account()], AT).summaryIcon).toBe("check");
		expect(bankAccountsView([login], AT).summaryIcon).toBe("alert");
		expect(bankAccountsView([stuck], AT).summaryIcon).toBe("alert");
		expect(bankAccountsView([account()], { ...AT, pullFailed: true }).summaryIcon).toBe("alert");
	});

	it("says all are up to date", () => {
		expect(summary([account(), account({ id: "b" })])).toEqual(["good", "All 2 are up to date."]);
		expect(summary([account()])).toEqual(["good", "Your account is up to date."]);
	});

	it("counts the ones that need a new login, bad", () => {
		expect(summary([login, account()])).toEqual(["bad", "1 of 2 needs a new login."]);
		expect(summary([login, { ...login, id: "x" }, account()])).toEqual(["bad", "2 of 3 need a new login."]);
	});

	it("counts the ones that stopped updating, careful", () => {
		expect(summary([stuck, account()])).toEqual(["caution", "1 of 2 stopped updating."]);
	});

	it("counts a mix together, bad", () => {
		expect(summary([login, stuck, account()])).toEqual(["bad", "2 of 3 need attention."]);
	});

	it("says none were checked when the pull failed and no account has its own trouble", () => {
		expect(summary([account()], true)).toEqual(["caution", "None checked this time."]);
		expect(summary([stuck, account()], true)).toEqual(["caution", "1 of 2 stopped updating."]);
	});
});

describe("never claiming more than is known", () => {
	const view = (over: Partial<BankAccountFacts>, context: Partial<BankAccountsContext> = {}) =>
		bankAccountsView([account(over)], { ...AT, ...context });
	const words = (v: ReturnType<typeof view>) => [
		v.tiles.at(0)?.tone,
		v.tiles.at(0)?.statusText,
		v.summaryTone,
		v.summaryText,
	];

	it("says nothing is updating when bank pulls are off, even after a failed run", () => {
		const expected = ["caution", "Not updating", "caution", "Bank pulls are off, so nothing is updating."];
		expect(words(view({}, { mode: "off" }))).toEqual(expected);
		expect(words(view({}, { mode: "off", pullFailed: true }))).toEqual(expected);
	});

	it("reads a dry run like a live one: it saves balances and states too", () => {
		expect(words(view({}, { mode: "dry-run" }))).toEqual(words(view({})));
		expect(words(view({}, { mode: "dry-run", pullFailed: true }))).toEqual([
			"caution",
			"Not checked",
			"caution",
			"None checked this time.",
		]);
	});

	it("does not call an account with no balance up to date", () => {
		expect(words(view({ balanceCents: null }))).toEqual([
			"caution",
			"No balance yet",
			"caution",
			"1 of 1 has no balance yet.",
		]);
		const two = bankAccountsView(
			[account({ balanceCents: null }), account({ id: "b", balanceCents: null })],
			AT,
		);
		expect(two.summaryText).toBe("2 of 2 have no balance yet.");
	});

	it("only says connected when the bank gave no date", () => {
		expect(words(view({ balanceAt: null }))).toEqual([
			"good",
			"Connected",
			"good",
			"Your account is connected.",
		]);
		const two = bankAccountsView([account(), account({ id: "b", balanceAt: null })], AT);
		expect(two.summaryText).toBe("All 2 are connected.");
	});

	it("promises no balance in the trouble words when there is none", () => {
		const text = (over: Partial<BankAccountFacts>) => view(over).trouble.at(0)?.text;
		expect(text({ ...login, balanceCents: null })).toBe("Crypt Bank signed SimpleFIN out.");
		expect(text({ ...stuck, balanceCents: null })).toBe("No balance since Tue, Dec 22.");
		expect(text({ ...stuck, balanceCents: null, balanceAt: null, stuckSince: null })).toBe(
			"No balance has arrived.",
		);
	});
});

describe("a bank that reports a problem while balances still come", () => {
	const sending = account({
		id: "col",
		name: "College fund",
		last4: null,
		balanceAt: "2026-12-29T09:00:00Z",
		state: "stuck",
		stuckSince: "2026-12-23T09:00:00Z",
	});

	it("is not said to have stopped updating", () => {
		const view = bankAccountsView([sending, account()], AT);
		expect(view.tiles.at(0)).toMatchObject({ tone: "caution", statusText: "Bank problem" });
		expect(view.summaryText).toBe("1 of 2 needs attention.");
		expect(view.trouble).toEqual([
			{
				id: "col",
				title: "College fund",
				last4Text: null,
				tone: "caution",
				statusText: "Bank problem",
				text: "The bank has reported a problem since Wed, Dec 23. New balances still come.",
				steps: [],
				note: "It clears by itself once the bank stops reporting it.",
			},
		]);
	});

	it("is stopped when the last balance is the moment the trouble began", () => {
		const view = bankAccountsView([{ ...sending, balanceAt: sending.stuckSince }], AT);
		expect(view.tiles.at(0)?.statusText).toBe("Stopped updating");
		expect(view.summaryText).toBe("1 of 1 stopped updating.");
	});

	it("says two need attention when one stopped and one has a problem", () => {
		expect(bankAccountsView([sending, stuck], AT).summaryText).toBe("2 of 2 need attention.");
	});
});
