import { describe, expect, test } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import {
	cleanBankText,
	fetchBank,
	mergeBankFetches,
	connectionName,
	errorTouches,
	isLoginError,
	parseCents,
	readBankAnswer,
	windows,
	WINDOW_DAYS,
	type Fetch,
} from "../../src/simplefin/client.ts";

const d = parseIsoDate;
const ZONE = "America/New_York";
const epoch = (iso: string): number => Date.parse(iso) / 1000;

describe("parseCents", () => {
	test.each([
		["12.34", 1234],
		["-12.34", -1234],
		["+5", 500],
		["100", 10_000],
		["0.1", 10],
		["-0.05", -5],
		["12.340", 1234],
		["12.3400", 1234],
		[" 7.00 ", 700],
		[12.5, 1250],
		["999999999999.99", 99_999_999_999_999],
	])("%s is %s cents", (text, cents) => {
		expect(parseCents(text)).toBe(cents);
	});

	test.each([
		["12.345"],
		["1.2.3"],
		[""],
		["abc"],
		["--1"],
		["1e3"],
		["1e-7"],
		[1e-7],
		["12."],
		[".5"],
		[NaN],
		[null],
		[undefined],
		["1234567890123"],
	])("%s is not an amount", (text) => {
		expect(parseCents(text)).toBeUndefined();
	});
});

describe("cleanBankText", () => {
	test("one line, no control or broken characters, at most 200 characters", () => {
		expect(cleanBankText("  Moon\tMart \u0000 #12\n� ")).toBe("Moon Mart #12");
		expect(cleanBankText(undefined)).toBe("");
		expect(cleanBankText("x".repeat(300))).toHaveLength(200);
		// A cut never splits a character made of two UTF-16 units.
		expect(cleanBankText("a" + "😀".repeat(250))).toBe("a" + "😀".repeat(199));
	});
});

describe("readBankAnswer", () => {
	const account = (more: Record<string, unknown> = {}) => ({
		id: "a1",
		name: "Everyday Checking",
		balance: "10.00",
		"balance-date": epoch("2026-12-03T05:30:00Z"),
		transactions: [],
		...more,
	});

	test("reads accounts, lines (posted day in the household's zone, pending without one) and balances", () => {
		const r = readBankAnswer(
			{
				accounts: [
					account({
						"available-balance": "8.50",
						transactions: [
							{
								id: 7,
								posted: epoch("2026-12-03T03:00:00Z"),
								amount: "-1.25",
								description: " Cobweb  Cafe ",
							},
							{ id: "p", posted: 0, amount: "-2.00", description: "Pending thing", pending: true },
							{ id: "q", amount: "3.00", description: "No posted day, not marked pending" },
						],
					}),
				],
			},
			ZONE,
		);
		expect(r).toMatchObject({ ok: true, skipped: 0, errors: [] });
		if (!r.ok) throw new Error("not ok");
		const [a] = r.accounts;
		expect(a).toMatchObject({ id: "a1", name: "Everyday Checking", balanceCents: 1000, availableCents: 850 });
		// 05:30 UTC is still the 3rd... and 03:00 UTC on the 3rd is the evening of the 2nd in New York.
		expect(a?.balanceDate).toBe("2026-12-03");
		expect(a?.balanceAt).toBe("2026-12-03T05:30:00.000Z");
		expect(a?.transactions).toEqual([
			{
				id: "7",
				amountCents: -125,
				description: "Cobweb Cafe",
				pending: false,
				posted: "2026-12-02",
				postedAt: "2026-12-03T03:00:00.000Z",
			},
			{ id: "p", amountCents: -200, description: "Pending thing", pending: true },
			{ id: "q", amountCents: 300, description: "No posted day, not marked pending", pending: true },
		]);
	});

	test("a bad line or a bad account is skipped and counted, never fatal", () => {
		const r = readBankAnswer(
			{ accounts: [account({ transactions: [{ id: "x", amount: "oops" }, { amount: "1.00" }, "junk"] }), 5] },
			ZONE,
		);
		expect(r).toMatchObject({ ok: true, skipped: 4 });
		if (r.ok) expect(r.accounts[0]?.transactions).toEqual([]);
	});

	test("a balance it can't read is none, not zero", () => {
		const r = readBankAnswer({ accounts: [account({ balance: "n/a", "available-balance": null })] }, ZONE);
		if (!r.ok) throw new Error("not ok");
		expect(r.accounts[0]).toMatchObject({ balanceCents: null, availableCents: null });
	});

	test("a login problem (con.auth) is flagged; other errors keep only a short code and the account", () => {
		const r = readBankAnswer(
			{
				errlist: [
					{ code: "con.auth", msg: "Log in at https://secret.example/ with 1234" },
					{ code: "act.thing", account_id: "a9", msg: "details" },
					{ code: "has spaces and symbols!", msg: "x" },
					null,
				],
				accounts: [],
			},
			ZONE,
		);
		expect(r).toMatchObject({
			ok: true,
			errors: [
				{ code: "con.auth" },
				{ code: "act.thing", accountId: "a9" },
				{ code: "gen." },
				{ code: "gen." },
			],
		});
		expect(JSON.stringify(r)).not.toMatch(/secret|1234|details/);
	});

	test("accounts and errors keep their connection, and an error keeps the connection's name", () => {
		const r = readBankAnswer(
			{
				connections: [{ conn_id: "c1", name: "Crypt Credit (4401) <@everyone> https://x.example/" }, 7],
				errlist: [
					{ code: "con.auth", msg: "secret words", conn_id: "c1" },
					{ code: "con.auth", conn_id: "c2", account_id: null },
					{ code: "act.failed", account_id: "a1", conn_id: "" },
				],
				accounts: [account({ conn_id: "c1" }), account({ id: "a2", conn_id: null })],
			},
			ZONE,
		);
		if (!r.ok) throw new Error("not ok");
		expect(r.errors).toEqual([
			{ code: "con.auth", connectionId: "c1", connectionName: "Crypt Credit everyone https x.example" },
			{ code: "con.auth", connectionId: "c2" },
			{ code: "act.failed", accountId: "a1" },
		]);
		expect(r.accounts.map((a) => a.connectionId)).toEqual(["c1", undefined]);
		expect(JSON.stringify(r)).not.toMatch(/secret words|4401/);
	});

	test("a connections list that isn't a list never fails the answer", () => {
		expect(readBankAnswer({ connections: "no", accounts: [] }, ZONE)).toMatchObject({ ok: true });
	});

	test("the older plain-message errors count as one general error without their text", () => {
		const r = readBankAnswer({ errors: ["Please log in again at my bank 1234"], accounts: [] }, ZONE);
		expect(r).toMatchObject({ ok: true, errors: [{ code: "gen." }] });
		expect(JSON.stringify(r)).not.toMatch(/1234/);
	});

	test.each([[null], ["text"], [[]], [{ accounts: "no" }]])("%j is not bank data", (json) => {
		expect(readBankAnswer(json, ZONE)).toEqual({ ok: false, reason: "bad-answer" });
	});
});

describe("the connections an answer lists", () => {
	const read = (json: unknown) => {
		const r = readBankAnswer(json, ZONE);
		if (!r.ok) throw new Error(r.reason);
		return r;
	};
	const listed = {
		accounts: [],
		connections: [{ conn_id: "c1", name: "My Bank" }, { conn_id: 2 }, { name: "No id" }],
	};

	test("are kept with their safe names, and are absent when there is no list", () => {
		expect(read(listed).connections).toEqual([{ id: "c1", name: "My Bank" }, { id: "2" }]);
		expect("connections" in read({ accounts: [] })).toBe(false);
		expect("connections" in read({ accounts: [], connections: "no" })).toBe(false);
	});

	test("are put together across windows", () => {
		expect("connections" in mergeBankFetches([read({ accounts: [] })])).toBe(false);
		const both = mergeBankFetches([
			read(listed),
			read({ accounts: [], connections: [{ conn_id: "c1" }, { conn_id: "c3", name: "Other" }] }),
		]);
		expect(both.connections).toEqual([
			{ id: "c1", name: "My Bank" },
			{ id: "2" },
			{ id: "c3", name: "Other" },
		]);
	});
});

describe("windows", () => {
	test("one window for a short range, and 44-day windows that cover a long one exactly once", () => {
		expect(windows(d("2026-12-01"), d("2026-12-03"))).toEqual([{ from: "2026-12-01", to: "2026-12-03" }]);
		expect(windows(d("2026-12-03"), d("2026-12-03"))).toEqual([{ from: "2026-12-03", to: "2026-12-03" }]);
		const long = windows(d("2026-01-01"), d("2026-03-20"));
		expect(WINDOW_DAYS).toBe(44);
		expect(long).toEqual([
			{ from: "2026-01-01", to: "2026-02-13" },
			{ from: "2026-02-14", to: "2026-03-20" },
		]);
		expect(windows(d("2026-01-01"), d("2026-02-13"))).toHaveLength(1);
		expect(windows(d("2026-01-01"), d("2026-02-14"))).toHaveLength(2);
	});

	test("a range that ends before it starts has no window", () => {
		expect(windows(d("2026-12-03"), d("2026-12-01"))).toEqual([]);
	});
});

describe("mergeBankFetches", () => {
	const part = (id: string, balanceAt: string | undefined, lines: string[], code?: string) => ({
		ok: true as const,
		accounts: [
			{
				id: "a1",
				name: "Checking",
				balanceCents: Number(id),
				availableCents: null,
				...(balanceAt === undefined ? {} : { balanceAt }),
				transactions: lines.map((l) => ({ id: l, amountCents: -1, description: id, pending: false })),
			},
		],
		errors: code === undefined ? [] : [{ code }],
		skipped: 1,
	});

	test("one account with the newest balance, each line once (a later window wins) and each error once", () => {
		const merged = mergeBankFetches([
			part("1", "2026-12-01T10:00:00.000Z", ["x", "y"], "act.a"),
			part("2", "2026-12-02T10:00:00.000Z", ["y", "z"], "act.a"),
		]);
		expect(merged.accounts).toHaveLength(1);
		expect(merged.accounts[0]?.balanceCents).toBe(2);
		expect(merged.accounts[0]?.transactions.map((t) => [t.id, t.description])).toEqual([
			["x", "1"],
			["y", "2"],
			["z", "2"],
		]);
		expect(merged.errors).toEqual([{ code: "act.a" }]);
		expect(merged.skipped).toBe(2);
	});

	test("an older window can't replace a newer balance; an error from any window counts", () => {
		const merged = mergeBankFetches([
			part("2", "2026-12-02T10:00:00.000Z", []),
			part("1", "2026-12-01T10:00:00.000Z", [], "con.auth"),
		]);
		expect(merged.accounts[0]?.balanceCents).toBe(2);
		expect(merged.errors).toEqual([{ code: "con.auth" }]);
	});

	test("errors about different connections stay apart, and so do accounts that share an id across connections", () => {
		const one = (connectionId: string) => ({
			ok: true as const,
			accounts: [
				{
					id: "a1",
					connectionId,
					name: "Checking",
					balanceCents: 0,
					availableCents: null,
					transactions: [{ id: connectionId, amountCents: -1, description: "x", pending: false }],
				},
			],
			errors: [{ code: "con.auth", connectionId }],
			skipped: 0,
		});
		const merged = mergeBankFetches([one("c1"), one("c2")]);
		expect(merged.errors).toEqual([
			{ code: "con.auth", connectionId: "c1" },
			{ code: "con.auth", connectionId: "c2" },
		]);
		expect(merged.accounts.map((a) => [a.connectionId, a.transactions.map((t) => t.id)])).toEqual([
			["c1", ["c1"]],
			["c2", ["c2"]],
		]);
	});
});

describe("which account an error is about", () => {
	const acct = { id: "a1", connectionId: "c1" };
	test.each([
		["its own id", { code: "act.failed", accountId: "a1" }, true],
		[
			"another account, even on the same connection",
			{ code: "act.failed", accountId: "a2", connectionId: "c1" },
			false,
		],
		["its connection", { code: "con.auth", connectionId: "c1" }, true],
		["another connection", { code: "con.auth", connectionId: "c2" }, false],
		["the same id on another connection", { code: "act.failed", accountId: "a1", connectionId: "c2" }, false],
		["nothing at all", { code: "gen." }, true],
	])("%s", (_name, error, expected) => {
		expect(errorTouches(error, acct)).toBe(expected);
	});

	test("an account with no connection can't be ruled out by a connection", () => {
		expect(errorTouches({ code: "con.auth", connectionId: "c2" }, { id: "a1" })).toBe(true);
	});

	test("only con.auth is a login problem", () => {
		expect(
			["con.auth", "con.auth.mfa", "con.", "con.authx", "gen.auth"].map((code) => isLoginError({ code })),
		).toEqual([true, true, false, false, false]);
	});

	test("a connection's name is cut to plain words, and one with no letters is none", () => {
		expect(connectionName("  My Bank - Gomez's (cards) ")).toBe("My Bank - Gomez's (cards)");
		expect(connectionName("Crypt 529 [link](x) *bold*")).toBe("Crypt 529 link (x) bold");
		expect(connectionName("x".repeat(80))).toHaveLength(60);
		expect(connectionName("1234567 ()")).toBeUndefined();
		expect(connectionName("Crypt 123-456-789 Union")).toBe("Crypt Union");
		// A masked number goes with its x's; other x's stay.
		expect(connectionName("Rewards Card (xxxx" + "3141)")).toBe("Rewards Card");
		expect(connectionName("Tax" + "3141 Plan x 12")).toBe("Tax Plan x 12");
		expect(connectionName(undefined)).toBeUndefined();
	});
});

describe("fetchBank", () => {
	const access = { url: "https://bridge.example.com/simplefin", authorization: "Basic abc" };
	const ok = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });

	test("asks for each window with the header, and merges the answers", async () => {
		const urls: string[] = [];
		const send: Fetch = (input, init) => {
			urls.push(input);
			expect(new Headers(init.headers).get("Authorization")).toBe("Basic abc");
			expect(init).toMatchObject({ method: "GET", redirect: "manual" });
			return Promise.resolve(ok({ accounts: [] }));
		};
		const r = await fetchBank(access, { from: d("2026-01-01"), to: d("2026-03-20") }, ZONE, { send });
		expect(r.ok).toBe(true);
		expect(urls).toHaveLength(2);
		// Midnight New York on Jan 1 (UTC-5) to midnight after Feb 13 (UTC-5).
		expect(urls[0]).toBe(
			`https://bridge.example.com/simplefin/accounts?start-date=${String(epoch("2026-01-01T05:00:00Z"))}&end-date=${String(epoch("2026-02-14T05:00:00Z"))}&pending=1&version=2`,
		);
	});

	test("balances only adds that flag", async () => {
		let url = "";
		await fetchBank(access, { from: d("2026-12-01"), to: d("2026-12-01") }, ZONE, {
			balancesOnly: true,
			send: (input) => {
				url = input;
				return Promise.resolve(ok({ accounts: [] }));
			},
		});
		expect(url).toMatch(/&balances-only=1$/);
	});

	test.each([
		[403, "revoked"],
		[402, "payment-required"],
	])("status %i is %s", async (status, reason) => {
		const r = await fetchBank(access, { from: d("2026-12-01"), to: d("2026-12-01") }, ZONE, {
			send: () => Promise.resolve(new Response("x", { status })),
		});
		expect(r).toEqual({ ok: false, reason });
	});

	test.each([
		[300, "redirected", "HTTP 300", { retry: true }],
		[302, "redirected", "HTTP 302", { retry: true }],
		[399, "redirected", "HTTP 399", { retry: true }],
		[500, "bridge-error", "HTTP 500", { retry: true }],
		[404, "bridge-error", "HTTP 404", {}],
	])("status %i is %s, with its number kept", async (status, reason, detail, retry) => {
		const r = await fetchBank(access, { from: d("2026-12-01"), to: d("2026-12-01") }, ZONE, {
			send: () => Promise.resolve(new Response("x", { status })),
			pause: () => Promise.resolve(),
		});
		expect(r).toEqual({ ok: false, reason, detail, ...retry });
	});

	test("a redirect says where it pointed, by host only", async () => {
		const range = { from: d("2026-12-01"), to: d("2026-12-01") };
		const to =
			(location: string): Fetch =>
			() =>
				Promise.resolve(new Response("", { status: 302, headers: { Location: location } }));
		const pause = () => Promise.resolve();
		expect(
			await fetchBank(access, range, ZONE, {
				send: to("https://user9:pw9@other.example.net/login?token=abc#frag"),
				pause,
			}),
		).toEqual({ ok: false, reason: "redirected", detail: "HTTP 302, to other.example.net", retry: true });
		expect(await fetchBank(access, range, ZONE, { send: to("/simplefin/accounts?x=1"), pause })).toEqual({
			ok: false,
			reason: "redirected",
			detail: "HTTP 302, to the same host",
			retry: true,
		});
		// Not a plain host name: only the number is kept.
		expect(await fetchBank(access, range, ZONE, { send: to("http://[::1]/x"), pause })).toEqual({
			ok: false,
			reason: "redirected",
			detail: "HTTP 302",
			retry: true,
		});
		expect(
			await fetchBank(access, range, ZONE, { send: to(`https://${"a".repeat(80)}.example.net/`), pause }),
		).toEqual({
			ok: false,
			reason: "redirected",
			detail: "HTTP 302",
			retry: true,
		});
		for (const location of ["https://192.0.2.7/x", "https://[2001:db8::1]/x", "https://0x7f.1/x"]) {
			expect(await fetchBank(access, range, ZONE, { send: to(location), pause })).toEqual({
				ok: false,
				reason: "redirected",
				detail: "HTTP 302",
				retry: true,
			});
		}
		expect(await fetchBank(access, range, ZONE, { send: to("https://same.invalid/x"), pause })).toEqual({
			ok: false,
			reason: "redirected",
			detail: "HTTP 302, to same.invalid",
			retry: true,
		});
		expect(await fetchBank(access, range, ZONE, { send: to("http://"), pause })).toEqual({
			ok: false,
			reason: "redirected",
			detail: "HTTP 302",
			retry: true,
		});
	});

	test("a redirect or a server error is asked again once, after a pause, and a good answer then wins", async () => {
		const range = { from: d("2026-12-01"), to: d("2026-12-01") };
		for (const status of [302, 503]) {
			let calls = 0;
			const pauses: number[] = [];
			const r = await fetchBank(access, range, ZONE, {
				send: () => {
					calls++;
					return Promise.resolve(calls === 1 ? new Response("", { status }) : ok({ accounts: [] }));
				},
				pause: (ms) => {
					pauses.push(ms);
					return Promise.resolve();
				},
			});
			expect(r).toMatchObject({ ok: true });
			expect(calls).toBe(2);
			expect(pauses).toEqual([4000]);
		}
	});

	test("a retry that ends differently reports the second answer, and a server error twice keeps its number", async () => {
		const range = { from: d("2026-12-01"), to: d("2026-12-01") };
		const pause = () => Promise.resolve();
		const seq = (...statuses: number[]): Fetch => {
			let at = 0;
			return () => Promise.resolve(new Response("", { status: statuses[at++] ?? 200 }));
		};
		expect(await fetchBank(access, range, ZONE, { send: seq(302, 403), pause })).toEqual({
			ok: false,
			reason: "revoked",
		});
		expect(await fetchBank(access, range, ZONE, { send: seq(503, 502), pause })).toEqual({
			ok: false,
			reason: "bridge-error",
			detail: "HTTP 502",
			retry: true,
		});
	});

	test("a pull of several windows gets one retry in all, not one per window", async () => {
		const range = { from: d("2026-01-01"), to: d("2026-06-01") };
		const answers: (number | "ok")[] = [302, "ok", 302];
		let calls = 0;
		const pauses: number[] = [];
		const r = await fetchBank(access, range, ZONE, {
			send: () => {
				const next = answers[calls++] ?? 302;
				return Promise.resolve(next === "ok" ? ok({ accounts: [] }) : new Response("", { status: next }));
			},
			pause: (ms) => {
				pauses.push(ms);
				return Promise.resolve();
			},
		});
		// Window 1: 302, retry ok. Window 2: 302 and no second retry, so it fails at once.
		expect(r).toEqual({ ok: false, reason: "redirected", detail: "HTTP 302", retry: true });
		expect(calls).toBe(3);
		expect(pauses).toEqual([4000]);
	});

	test("a second redirect fails, and a refusal, a missing page and a timeout are never asked again", async () => {
		const range = { from: d("2026-12-01"), to: d("2026-12-01") };
		const count = async (make: () => Promise<Response>) => {
			let calls = 0;
			const r = await fetchBank(access, range, ZONE, {
				send: () => {
					calls++;
					return make();
				},
				pause: () => Promise.resolve(),
			});
			return { calls, r };
		};
		expect(await count(() => Promise.resolve(new Response("", { status: 302 })))).toEqual({
			calls: 2,
			r: { ok: false, reason: "redirected", detail: "HTTP 302", retry: true },
		});
		for (const status of [403, 402, 404, 400]) {
			expect((await count(() => Promise.resolve(new Response("", { status })))).calls).toBe(1);
		}
		expect((await count(() => Promise.reject(new DOMException("t", "TimeoutError")))).calls).toBe(1);
		expect((await count(() => Promise.resolve(new Response("<html>", { status: 200 })))).calls).toBe(1);
	});

	test("a wait that ran out is a timeout, not an unreachable bridge", async () => {
		const range = { from: d("2026-12-01"), to: d("2026-12-01") };
		const timeout = new DOMException("The operation timed out.", "TimeoutError");
		expect(await fetchBank(access, range, ZONE, { send: () => Promise.reject(timeout) })).toEqual({
			ok: false,
			reason: "timeout",
		});
		const aborted = new DOMException("aborted", "AbortError");
		expect(await fetchBank(access, range, ZONE, { send: () => Promise.reject(aborted) })).toEqual({
			ok: false,
			reason: "timeout",
		});
		expect(
			await fetchBank(access, range, ZONE, { send: () => Promise.reject(new TypeError("fetch failed")) }),
		).toEqual({ ok: false, reason: "unreachable" });
	});

	test("a household with many busy accounts still fits under the size limit", async () => {
		const lines = Array.from({ length: 500 }, (_, i) => ({
			id: `TRN-00000000-0000-0000-0000-${String(i)}`,
			posted: 1_796_300_000,
			transacted_at: 1_796_300_000,
			amount: "-123.45",
			description: "A RATHER LONG MERCHANT NAME 000 SPRINGFIELD ST",
			payee: "A Rather Long Merchant Name",
			memo: "purchase authorized on a day, with a long note from the bank",
		}));
		const accounts = Array.from({ length: 12 }, (_, i) => ({
			id: `ACT-${String(i)}`,
			name: `Account ${String(i)}`,
			balance: "1.00",
			"balance-date": 1_796_300_000,
			transactions: lines,
		}));
		const r = await fetchBank(access, { from: d("2026-12-01"), to: d("2026-12-01") }, ZONE, {
			send: () => Promise.resolve(ok({ accounts })),
		});
		expect(r).toMatchObject({ ok: true, skipped: 0 });
		if (r.ok) expect(r.accounts).toHaveLength(12);
	});

	test("a network failure, text that isn't JSON and an answer over the size limit are failures", async () => {
		const range = { from: d("2026-12-01"), to: d("2026-12-01") };
		expect(await fetchBank(access, range, ZONE, { send: () => Promise.reject(new Error("down")) })).toEqual({
			ok: false,
			reason: "unreachable",
		});
		expect(
			await fetchBank(access, range, ZONE, {
				send: () => Promise.resolve(new Response("<html>", { status: 200 })),
			}),
		).toEqual({ ok: false, reason: "bad-answer" });
		const limit = 4 * 1024 * 1024;
		const exact = `{"accounts":[]}${" ".repeat(limit - 15)}`;
		expect(exact.length).toBe(limit);
		expect(
			await fetchBank(access, range, ZONE, {
				send: () => Promise.resolve(new Response(exact, { status: 200 })),
			}),
		).toMatchObject({ ok: true });
		const big = "x".repeat(limit + 1);
		expect(
			await fetchBank(access, range, ZONE, {
				send: () => Promise.resolve(new Response(big, { status: 200 })),
			}),
		).toEqual({ ok: false, reason: "bad-answer" });
	});

	test("the first window that fails ends the fetch", async () => {
		let calls = 0;
		const r = await fetchBank(access, { from: d("2026-01-01"), to: d("2026-06-01") }, ZONE, {
			send: () => {
				calls++;
				return Promise.resolve(new Response("", { status: 403 }));
			},
		});
		expect(r).toEqual({ ok: false, reason: "revoked" });
		expect(calls).toBe(1);
	});
});
