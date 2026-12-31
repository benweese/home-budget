import { describe, expect, it } from "vitest";
import {
	BANK_UNNAMED_LOGIN,
	bankAccountFacts,
	nextBankAccounts,
	type BankAccountRow,
	type BankAnswerSeen,
	type BankSeenAccount,
} from "../src/index.ts";

const NOW = "2026-12-10T15:00:00.000Z";
const BEFORE = "2026-12-10T09:00:00.000Z";

const row = (over: Partial<BankAccountRow> = {}): BankAccountRow => ({
	id: "row-1",
	bankAccountId: "acct-1",
	connectionId: "conn-1",
	name: "Savings",
	institution: "Cemetery Lane Bank",
	last4: "7702",
	balanceCents: 100_00,
	balanceAt: "2026-12-10T08:00:00.000Z",
	problem: null,
	problemSince: null,
	missingSince: null,
	checkedAt: BEFORE,
	...over,
});

const seen = (over: Partial<BankSeenAccount> = {}): BankSeenAccount => ({
	bankAccountId: "acct-1",
	connectionId: "conn-1",
	name: "Savings",
	last4: "7702",
	balanceCents: 250_00,
	balanceAt: "2026-12-10T14:00:00.000Z",
	...over,
});

const answer = (over: Partial<BankAnswerSeen> = {}): BankAnswerSeen => ({
	accounts: [seen()],
	connections: new Map([["conn-1", "Cemetery Lane Bank"]]),
	logins: [],
	troubleFor: () => undefined,
	...over,
});

let made = 0;
const plan = (rows: readonly BankAccountRow[], given: BankAnswerSeen, now = NOW) =>
	nextBankAccounts(rows, given, now, () => `new-${String(++made)}`);

describe("nextBankAccounts", () => {
	it("adds an account it hasn't seen, with the connection's name", () => {
		const next = plan([], answer());
		expect(next.remove).toEqual([]);
		expect(next.add).toEqual([
			{
				...row({ id: next.add.at(0)?.id ?? "" }),
				balanceCents: 250_00,
				balanceAt: "2026-12-10T14:00:00.000Z",
				checkedAt: NOW,
			},
		]);
		expect(next.change).toEqual([]);
	});

	it("updates a known account and clears its problem", () => {
		const next = plan([row({ problem: "missing", problemSince: BEFORE })], answer());
		expect(next.add).toEqual([]);
		expect(next.change).toEqual([
			row({ balanceCents: 250_00, balanceAt: "2026-12-10T14:00:00.000Z", checkedAt: NOW }),
		]);
	});

	it("takes an account the answer repeats once", () => {
		expect(plan([], answer({ accounts: [seen(), seen()] })).add).toHaveLength(1);
	});

	it("gives a held place the bank's newest name", () => {
		const held = row({ id: "held", bankAccountId: "", problem: "login", problemSince: BEFORE });
		const logins = [{ connectionId: "conn-1", institution: "Renamed Bank" }];
		const next = plan([held], answer({ accounts: [], logins }));
		expect(next.change.at(0)?.institution).toBe("Renamed Bank");
	});

	it("starts missing, not forgotten, after a long spell of another trouble", () => {
		const old = row({ problem: "login", problemSince: "2026-10-01T00:00:00.000Z" });
		const next = plan([old], answer({ accounts: [] }));
		expect(next.remove).toEqual([]);
		expect(next.change.at(0)?.problem).toBe("missing");
	});

	it("tells accounts apart by connection as well as id", () => {
		const next = plan([row()], answer({ accounts: [seen({ connectionId: "conn-2" }), seen()] }));
		expect(next.change.map((r) => r.id)).toEqual(["row-1"]);
		expect(next.add.map((r) => r.connectionId)).toEqual(["conn-2"]);
	});

	it("keeps the old balance, name of the bank and last 4 when the answer has none", () => {
		const next = plan(
			[row()],
			answer({
				accounts: [seen({ balanceCents: null, balanceAt: null, last4: null })],
				connections: undefined,
			}),
		);
		expect(next.change).toEqual([row({ checkedAt: NOW })]);
	});

	it("keeps the last good balance while a login is needed, and remembers since when", () => {
		const login = answer({ troubleFor: () => "login" });
		const first = plan([row()], login);
		expect(first.change).toEqual([row({ problem: "login", problemSince: NOW, checkedAt: NOW })]);
		const later = plan(first.change, login, "2026-12-11T09:00:00.000Z");
		expect(later.change.at(0)?.problemSince).toBe(NOW);
	});

	it("takes the balance of a new account even when it needs a login", () => {
		const next = plan([], answer({ troubleFor: () => "login" }));
		expect(next.add.at(0)).toMatchObject({ balanceCents: 250_00, problem: "login", problemSince: NOW });
	});

	it("takes a balance that comes with another kind of error", () => {
		const next = plan([row()], answer({ troubleFor: () => "error" }));
		expect(next.change.at(0)).toMatchObject({ balanceCents: 250_00, problem: "error", problemSince: NOW });
	});

	it("marks an account that stopped coming back as missing", () => {
		const next = plan([row()], answer({ accounts: [] }));
		expect(next.change).toEqual([
			row({ problem: "missing", problemSince: NOW, missingSince: NOW, checkedAt: NOW }),
		]);
		expect(next.remove).toEqual([]);
	});

	it("marks an absent account with its trouble, not as missing", () => {
		const next = plan([row()], answer({ accounts: [], troubleFor: () => "login" }));
		expect(next.change.at(0)).toMatchObject({ problem: "login", problemSince: NOW });
	});

	it("forgets an account whose connection is gone", () => {
		const next = plan([row()], answer({ accounts: [], connections: new Map([["conn-9", null]]) }));
		expect(next.remove).toEqual(["row-1"]);
		expect(next.change).toEqual([]);
	});

	it("keeps an account whose connection is gone while an error is about it", () => {
		const next = plan([row()], answer({ accounts: [], connections: new Map(), troubleFor: () => "error" }));
		expect(next.remove).toEqual([]);
		expect(next.change.at(0)?.problem).toBe("error");
	});

	it("can't tell a gone connection from a missing account without connections", () => {
		for (const given of [
			answer({ accounts: [], connections: undefined }),
			answer({ accounts: [], connections: new Map() }),
		]) {
			const next = plan([row({ connectionId: given.connections === undefined ? "conn-1" : "" })], given);
			expect(next.change.at(0)?.problem).toBe("missing");
		}
	});

	it("forgets an account missing for more than 30 days, and not a day sooner", () => {
		const since = (day: string) => row({ problem: "missing", problemSince: day, missingSince: day });
		const gone = answer({ accounts: [] });
		expect(plan([since("2026-11-10T14:59:59.000Z")], gone).remove).toEqual(["row-1"]);
		expect(plan([since("2026-11-10T15:00:00.000Z")], gone).remove).toEqual([]);
		// A login left for a month still asks.
		const login = answer({ accounts: [], troubleFor: () => "login" });
		expect(plan([since("2026-10-01T00:00:00.000Z")], login).remove).toEqual([]);
	});

	it("counts the 30 days from when it stopped coming back, not from an earlier trouble", () => {
		const old = row({ problem: "error", problemSince: "2026-10-01T00:00:00.000Z" });
		const first = plan([old], answer({ accounts: [] }));
		expect(first.change.at(0)).toMatchObject({ problem: "missing", missingSince: NOW });
		const second = plan(first.change, answer({ accounts: [] }), "2026-12-10T21:00:00.000Z");
		expect(second.remove).toEqual([]);
		expect(second.change.at(0)?.missingSince).toBe(NOW);
		// An error about it again, or the account itself, starts the count over.
		for (const given of [answer({ accounts: [], troubleFor: () => "error" }), answer()]) {
			expect(plan(second.change, given).change.at(0)?.missingSince).toBeNull();
		}
	});

	it("holds a place for a bank that needs a login and sent no accounts", () => {
		const logins = [{ connectionId: "conn-2", institution: "Crypt Card" }];
		const first = plan([], answer({ accounts: [], logins }));
		expect(first.add).toEqual([
			{
				id: first.add.at(0)?.id,
				bankAccountId: "",
				connectionId: "conn-2",
				name: BANK_UNNAMED_LOGIN,
				institution: "Crypt Card",
				last4: null,
				balanceCents: null,
				balanceAt: null,
				problem: "login",
				problemSince: NOW,
				missingSince: null,
				checkedAt: NOW,
			},
		]);
		const again = plan(first.add, answer({ accounts: [], logins }), "2026-12-11T09:00:00.000Z");
		expect(again.add).toEqual([]);
		expect(again.change.at(0)).toMatchObject({ problemSince: NOW, checkedAt: "2026-12-11T09:00:00.000Z" });
		expect(again.remove).toEqual([]);
	});

	it("drops the held place once the login clears or the bank's accounts come", () => {
		const held = row({ id: "held", bankAccountId: "", problem: "login", problemSince: BEFORE });
		expect(plan([held], answer({ accounts: [] })).remove).toEqual(["held"]);
		const logins = [{ connectionId: "conn-1", institution: null }];
		const came = plan([held], answer({ logins, troubleFor: () => "login" }));
		expect(came.remove).toEqual(["held"]);
		expect(came.add.map((r) => r.bankAccountId)).toEqual(["acct-1"]);
	});

	it("needs no held place when the bank's accounts are already known", () => {
		const logins = [{ connectionId: "conn-1", institution: "Cemetery Lane Bank" }];
		const next = plan([row()], answer({ accounts: [], logins, troubleFor: () => "login" }));
		expect(next.add).toEqual([]);
		expect(next.change.map((r) => r.id)).toEqual(["row-1"]);
	});
});

describe("bankAccountFacts", () => {
	const state = (over: Partial<BankAccountRow>) => {
		const fact = bankAccountFacts([row({ checkedAt: NOW, ...over })]).at(0);
		return [fact?.state, fact?.stuckSince];
	};

	it("says a fine account is ok, and shows nothing of the bank's ids", () => {
		expect(bankAccountFacts([row()])).toEqual([
			{
				id: "row-1",
				name: "Savings",
				institution: "Cemetery Lane Bank",
				last4: "7702",
				balanceCents: 100_00,
				balanceAt: "2026-12-10T08:00:00.000Z",
				state: "ok",
				stuckSince: null,
			},
		]);
	});

	it("asks for a login at once", () => {
		expect(state({ problem: "login", problemSince: NOW })).toEqual(["needs-login", NOW]);
	});

	it.each(["error", "missing"] as const)("calls %s stuck after a day, not before", (problem) => {
		const dayOld = "2026-12-09T15:00:00.000Z";
		expect(state({ problem, problemSince: dayOld })).toEqual(["stuck", dayOld]);
		expect(state({ problem, problemSince: "2026-12-09T15:00:00.001Z" })).toEqual(["ok", null]);
	});

	it("calls a balance more than five days older than the last answer stuck", () => {
		const old = "2026-12-05T14:59:59.000Z";
		expect(state({ balanceAt: old })).toEqual(["stuck", old]);
		expect(state({ balanceAt: "2026-12-05T15:00:00.000Z" })).toEqual(["ok", null]);
		// No date from the bank is no reason to call it stuck.
		expect(state({ balanceAt: null })).toEqual(["ok", null]);
	});

	it("dates a stuck account from its last balance, whatever error comes and goes", () => {
		const old = "2026-12-01T12:00:00.000Z";
		expect(state({ balanceAt: old })).toEqual(["stuck", old]);
		for (const problemSince of ["2026-12-08T15:00:00.000Z", "2026-12-10T15:00:00.000Z"]) {
			expect(state({ balanceAt: old, problem: "error", problemSince })).toEqual(["stuck", old]);
		}
		// Not old yet, but gone for a day: still from the last balance.
		const last = "2026-12-08T12:00:00.000Z";
		const gone = { problem: "missing", problemSince: "2026-12-09T09:00:00.000Z" } as const;
		expect(state({ balanceAt: last, ...gone })).toEqual(["stuck", last]);
		expect(state({ balanceAt: null, ...gone })).toEqual(["stuck", gone.problemSince]);
	});

	it("dates an error from the error while new balances still come", () => {
		const since = "2026-12-08T15:00:00.000Z";
		expect(state({ problem: "error", problemSince: since })).toEqual(["stuck", since]);
	});

	it("lists logins first, then stuck ones, then by bank and name", () => {
		const facts = bankAccountFacts([
			row({ id: "b", name: "B", institution: "Zed" }),
			row({ id: "a1", name: "Z", institution: "Abbey" }),
			row({ id: "a2", name: "A", institution: "Abbey" }),
			row({ id: "n", name: "N", institution: null }),
			row({ id: "s", problem: "missing", problemSince: "2026-12-01T00:00:00.000Z" }),
			row({ id: "l", problem: "login", problemSince: BEFORE }),
		]);
		expect(facts.map((f) => f.id)).toEqual(["l", "s", "n", "a2", "a1", "b"]);
	});
});
