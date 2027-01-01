import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { retirementPage } from "@home-budget/core";
import { retirementFixture } from "@home-budget/mocks";
import {
	retirementResponseSchema,
	retirementWriteResultSchema,
	type RetirementResponse,
	type RetirementWriteResult,
} from "@home-budget/core/wire";
import { call, seedApi, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. Gomez is the Admin, Morticia the Member. The seed holds the Addams accounts ret-001 to ret-003.
const TODAY = "2026-12-03";
let made = 0;
const requestId = (): string => `ret-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string, where = "1 = 1"): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>())?.n ?? -1;
const auditCount = () => count("audit_log", "table_name LIKE 'retirement%'");

const read = async (as: Who = "gomez", now?: string): Promise<RetirementResponse> => {
	const res = await call("/api/retirement", { as, ...(now === undefined ? {} : { now }) });
	expect(res.status).toBe(200);
	return retirementResponseSchema.parse(await res.json());
};
const send = (method: string, path: string, body: unknown, as: Who = "gomez", now?: string) =>
	call(path, { as, method, body, ...(now === undefined ? {} : { now }) });
const answer = async (res: Response): Promise<RetirementWriteResult> => {
	expect(res.status).toBe(200);
	return retirementWriteResultSchema.parse(await res.json());
};

const basisOfAccount = async (id: string): Promise<string> => {
	const basis = (await read()).meta.accounts[id];
	if (basis === undefined) throw new Error(`no account ${id}`);
	return basis;
};
const accountOf = async (id: string) => {
	const found = (await read()).snapshot.accounts.find((a) => a.id === id);
	if (found === undefined) throw new Error(`no account ${id}`);
	return found;
};

const DRAFT = {
	name: "Sample Rollover IRA",
	kind: "ira" as const,
	ownMonthlyCents: 10_000,
	employerMonthlyCents: 0,
	last4: "",
};
const addAccount = (account: object = DRAFT, extra: object = {}, id = requestId()) =>
	send("POST", "/api/retirement/accounts", { requestId: id, personId: "morticia", account, ...extra });

describe("reading", () => {
	test("gives both people the household's figures, worked out the same way as the demo", async () => {
		const gomez = await read();
		expect(gomez.canEdit).toBe(true);
		expect(retirementPage(gomez.snapshot, "admin").household.income).toEqual(
			retirementPage(retirementFixture(), "admin").household.income,
		);
		expect(gomez.meta.estimates.gomez).toBe("ret-est-gomez");
		const morticia = await read("morticia");
		expect(morticia.canEdit).toBe(false);
		expect(morticia.snapshot.accounts.map((a) => a.id)).toEqual(gomez.snapshot.accounts.map((a) => a.id));
	});

	test("never sends a member the last 4", async () => {
		expect((await read()).snapshot.accounts.find((a) => a.id === "ret-001")?.last4).toBe("0042");
		const text = await (await call("/api/retirement", { as: "morticia" })).text();
		expect(text).not.toContain("0042");
		expect(text).not.toContain("last4");
	});

	test("refuses a stranger", async () => {
		expect((await call("/api/retirement")).status).toBe(401);
	});

	test("asks for this year's estimate again in the new year", async () => {
		const january = await read("gomez", "2027-01-02T15:00:00Z");
		expect(retirementPage(january.snapshot, "admin").reminder?.text).toContain("Gomez and Morticia");
		expect(january.meta.estimates.gomez).toBe("");
		expect(january.snapshot.estimates).toHaveLength(2);
	});
});

describe("who may change it", () => {
	test("turns a member away from every write before reading the body", async () => {
		const before = await auditCount();
		for (const [method, path] of [
			["PUT", "/api/retirement/people/gomez"],
			["POST", "/api/retirement/accounts"],
			["PATCH", "/api/retirement/accounts/ret-001"],
			["POST", "/api/retirement/accounts/ret-001/archive"],
			["POST", "/api/retirement/accounts/ret-001/balance"],
			["POST", "/api/retirement/estimates"],
			["PUT", "/api/retirement/assumptions"],
		] as const) {
			expect((await send(method, path, { nonsense: true }, "morticia")).status, path).toBe(403);
		}
		expect(await auditCount()).toBe(before);
	});
});

describe("accounts and balances", () => {
	test("adds an account with its first balance, once however often the press is sent", async () => {
		const id = requestId();
		const body = { balance: { cents: 1_234_500, asOf: TODAY } };
		expect((await answer(await addAccount(DRAFT, body, id))).result).toBe("saved");
		expect((await answer(await addAccount(DRAFT, body, id))).result).toBe("saved");
		expect(await count("retirement_accounts", `id = 'ret-${id}'`)).toBe(1);
		expect(await count("retirement_balances", `account_id = 'ret-${id}'`)).toBe(1);
		expect((await accountOf(`ret-${id}`)).balance).toEqual({
			asOf: TODAY,
			cents: 1_234_500,
			source: "manual",
		});
		const other = await send("POST", "/api/retirement/accounts", {
			requestId: id,
			personId: "gomez",
			account: DRAFT,
		});
		expect(other.status).toBe(409);
	});

	test("refuses what the rules don't allow, naming the field, and writes nothing", async () => {
		const before = await count("retirement_accounts");
		const bad = await answer(await addAccount({ ...DRAFT, employerMonthlyCents: 5 }));
		expect(bad).toMatchObject({ result: "refused", first: "employer" });
		const future = await answer(await addAccount(DRAFT, { balance: { cents: 1, asOf: "2026-12-04" } }));
		expect(future).toMatchObject({ result: "refused", first: "asOf" });
		expect(await count("retirement_accounts")).toBe(before);
	});

	test("changes an account only from a page that is current", async () => {
		const basis = await basisOfAccount("ret-002");
		const change = { ...DRAFT, name: "Example IRA", ownMonthlyCents: 55_000 };
		const edit = (b: string) =>
			send("PATCH", "/api/retirement/accounts/ret-002", {
				requestId: requestId(),
				basis: b,
				account: change,
			});
		expect((await answer(await edit("2000-01-01T00:00:00.000Z"))).result).toBe("stale");
		expect((await answer(await edit(basis))).result).toBe("saved");
		expect((await accountOf("ret-002")).ownMonthlyCents).toBe(55_000);
		expect((await answer(await edit(basis))).result).toBe("stale");
	});

	test("forgets the bank account when the last 4 change", async () => {
		await env.DB.prepare(
			"UPDATE retirement_accounts SET bank_account_id = 'bank-1' WHERE id = 'ret-001'",
		).run();
		const same = {
			name: "Sample 401(k)",
			kind: "workplace",
			ownMonthlyCents: 90_000,
			employerMonthlyCents: 30_000,
		};
		const save = async (last4: string) =>
			answer(
				await send("PATCH", "/api/retirement/accounts/ret-001", {
					requestId: requestId(),
					basis: await basisOfAccount("ret-001"),
					account: { ...same, last4 },
				}),
			);
		await save("0042");
		expect((await accountOf("ret-001")).linked).toBe(true);
		await save("7788");
		expect((await accountOf("ret-001")).linked).toBe(false);
	});

	test("keeps one balance a day, the newest write, and uses the newest day", async () => {
		const type = async (cents: number, asOf: string) =>
			answer(
				await send("POST", "/api/retirement/accounts/ret-003/balance", {
					requestId: requestId(),
					cents,
					asOf,
				}),
			);
		await type(100, "2026-12-02");
		await type(200, "2026-12-02");
		await type(50, "2026-11-01");
		expect(await count("retirement_balances", "account_id = 'ret-003' AND as_of = '2026-12-02'")).toBe(1);
		expect((await accountOf("ret-003")).balance).toEqual({
			asOf: "2026-12-02",
			cents: 200,
			source: "manual",
		});
		expect(await count("retirement_balances", "account_id = 'ret-003'")).toBe(3);
	});

	test("removes by archiving, and then says it is gone", async () => {
		const id = requestId();
		await addAccount(DRAFT, {}, id);
		const basis = await basisOfAccount(`ret-${id}`);
		const remove = () =>
			send("POST", `/api/retirement/accounts/ret-${id}/archive`, { requestId: requestId(), basis });
		expect(await answer(await remove())).toEqual({ result: "saved", message: "Removed." });
		expect(await count("retirement_accounts", `id = 'ret-${id}' AND archived_at IS NOT NULL`)).toBe(1);
		expect((await answer(await remove())).result).toBe("gone");
		const balance = await send("POST", `/api/retirement/accounts/ret-${id}/balance`, {
			requestId: requestId(),
			cents: 1,
			asOf: TODAY,
		});
		expect((await answer(balance)).result).toBe("gone");
	});

	test("stops at 20 accounts for one person", async () => {
		const held = await count("retirement_accounts", "person_id = 'morticia' AND archived_at IS NULL");
		for (let i = held; i < 20; i++) expect((await answer(await addAccount())).result).toBe("saved");
		expect(await answer(await addAccount())).toMatchObject({
			result: "refused",
			errors: { name: "A person can have at most 20 accounts." },
		});
	});
});

describe("birth month, estimates and assumptions", () => {
	test("saves a birth month and a target age from a current page only", async () => {
		const basis = (await read()).meta.people.gomez ?? "";
		const save = (b: string, birthMonth: string | null = "1979-05", targetAge = 67) =>
			send("PUT", "/api/retirement/people/gomez", {
				requestId: requestId(),
				basis: b,
				birthMonth,
				targetAge,
			});
		expect((await answer(await save("old"))).result).toBe("stale");
		expect(await answer(await save(basis, "2020-01"))).toMatchObject({ first: "birthMonth" });
		expect((await answer(await save(basis))).result).toBe("saved");
		const person = (await read()).snapshot.people.find((p) => p.id === "gomez");
		expect(person).toMatchObject({ birthMonth: "1979-05", targetAge: 67 });
		const gone = await send("PUT", "/api/retirement/people/wednesday", {
			requestId: requestId(),
			basis: "",
			birthMonth: null,
			targetAge: 65,
		});
		expect((await answer(gone)).result).toBe("gone");
	});

	test("keeps the old estimate when this year's is entered again", async () => {
		const enter = async (basis: string, at62Cents: number) =>
			answer(
				await send("POST", "/api/retirement/estimates", {
					requestId: requestId(),
					personId: "gomez",
					basis,
					at62Cents,
					at67Cents: 300_000,
					at70Cents: 340_000,
				}),
			);
		const before = await count("retirement_estimates", "person_id = 'gomez'");
		expect((await enter("", 1)).result).toBe("stale");
		expect((await enter("ret-est-gomez", 200_000)).result).toBe("saved");
		expect(await count("retirement_estimates", "person_id = 'gomez'")).toBe(before + 1);
		expect(await count("retirement_estimates", "id = 'ret-est-gomez' AND archived_at IS NOT NULL")).toBe(1);
		expect((await read()).snapshot.estimates.find((e) => e.personId === "gomez")?.at62Cents).toBe(200_000);
		expect((await enter("ret-est-gomez", 2)).result).toBe("stale");
	});

	test("corrects an estimate saved with a full-length request id", async () => {
		const enter = async (basis: string, requestId: string) =>
			send("POST", "/api/retirement/estimates", {
				requestId,
				personId: "gomez",
				basis,
				at62Cents: 210_000,
				at67Cents: 300_000,
				at70Cents: 340_000,
			});
		const basis = (await read()).meta.estimates.gomez ?? "";
		expect((await answer(await enter(basis, crypto.randomUUID()))).result).toBe("saved");
		const next = (await read()).meta.estimates.gomez ?? "";
		expect((await answer(await enter(next, crypto.randomUUID()))).result).toBe("saved");
	});

	test("files an estimate under the server's year", async () => {
		const res = await send(
			"POST",
			"/api/retirement/estimates",
			{ requestId: requestId(), personId: "morticia", basis: "", at62Cents: 1, at67Cents: 2, at70Cents: 3 },
			"gomez",
			"2027-01-02T15:00:00Z",
		);
		expect((await answer(res)).result).toBe("saved");
		expect(await count("retirement_estimates", "person_id = 'morticia' AND entered_year = 2027")).toBe(1);
	});

	test("changes the assumptions within their limits", async () => {
		const basis = (await read()).meta.assumptions;
		const save = (growthBp: number, b = basis) =>
			send("PUT", "/api/retirement/assumptions", {
				requestId: requestId(),
				basis: b,
				growthBp,
				spreadBp: 100,
				withdrawalBp: 350,
				ssLowPercent: 80,
			});
		expect(await answer(await save(1_300))).toMatchObject({ result: "refused", first: "growth" });
		expect((await answer(await save(400))).result).toBe("saved");
		expect((await read()).snapshot.assumptions).toEqual({
			growthBp: 400,
			spreadBp: 100,
			withdrawalBp: 350,
			ssLowPercent: 80,
		});
		expect((await answer(await save(500))).result).toBe("stale");
	});
});

describe("the change history", () => {
	test("holds ids, kinds and days, never a figure, a name or a birth month", async () => {
		const lines = await rows(
			"SELECT after FROM audit_log WHERE table_name LIKE 'retirement%' AND actor_id = 'gomez'",
		);
		expect(lines.length).toBeGreaterThan(5);
		for (const line of lines) {
			const after: unknown = JSON.parse(typeof line.after === "string" ? line.after : "null");
			const keys = typeof after === "object" && after !== null ? Object.keys(after) : [];
			for (const key of keys)
				expect(["personId", "kind", "asOf", "requestId", "request", "answer"]).toContain(key);
		}
		// The request's id and hash are left out: a random id or a hex hash can hold any four digits, "7788" among them.
		const all = lines
			.map((line) =>
				JSON.stringify(JSON.parse(String(line.after)), (key, value: unknown) =>
					key === "requestId" || key === "request" ? undefined : value,
				),
			)
			.join("\n");
		for (const secret of ["Sample Rollover IRA", "1979-05", "1234500", "200000", "7788"]) {
			expect(all).not.toContain(secret);
		}
	});
});

describe("percents, salary and bank deposits (MR-590 to MR-593)", () => {
	const account = {
		name: "Sample 403(b)",
		kind: "workplace" as const,
		ownMonthlyCents: 60_000,
		employerMonthlyCents: 20_000,
		last4: "",
	};
	const save = async (pay: object | undefined) =>
		answer(
			await send("PATCH", "/api/retirement/accounts/ret-003", {
				requestId: requestId(),
				basis: await basisOfAccount("ret-003"),
				account: { ...account, ...(pay === undefined ? {} : { pay }) },
			}),
		);

	test("saves the percents and salary, keeps them when none are sent, and clears them when blank", async () => {
		const pay = { ownPercentBp: 500, employerPercentBp: 300, salaryCents: 5_000_000 };
		expect((await save(pay)).result).toBe("saved");
		expect((await accountOf("ret-003")).pay).toEqual(pay);
		await save(undefined);
		expect((await accountOf("ret-003")).pay).toEqual(pay);
		await save({ ownPercentBp: 600 });
		expect((await accountOf("ret-003")).pay).toEqual({ ownPercentBp: 600 });
		await save({});
		expect((await accountOf("ret-003")).pay).toEqual({});
	});

	test("works a workplace plan's month out of them for both people, and stores no typed amount", async () => {
		await save({ ownPercentBp: 900, employerPercentBp: 300, salaryCents: 10_000_000 });
		expect(await count("retirement_accounts", "id = 'ret-003' AND own_monthly_cents = 0")).toBe(1);
		for (const as of ["gomez", "morticia"] as const) {
			const text = await (await call("/api/retirement", { as })).text();
			expect(text).toContain('"ownMonthlyCents":75000,"employerMonthlyCents":25000');
		}
		await save({ ownPercentBp: 900 });
		expect(await accountOf("ret-003")).toMatchObject({ ownMonthlyCents: 0, missingPay: "salary" });
	});

	test("never writes them to the history, and never sends them or a bank line to a member", async () => {
		const audits = await env.DB.prepare("SELECT after FROM audit_log").all<{ after: string | null }>();
		expect(audits.results.map((r) => r.after).join()).not.toContain("5000000");
		await env.DB.prepare(
			"UPDATE retirement_accounts SET bank_account_id = 'bank-ret' WHERE id = 'ret-002'",
		).run();
		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO deposit_feeds VALUES ('ret-002', 'bank-ret', '2026-09-01', '2026-12-03', '2026-12-03T00:00:00.000Z', '2026-12-03T00:00:00.000Z')",
			),
			...["2026-09-15", "2026-10-15", "2026-11-15"].map((day, i) =>
				env.DB.prepare(
					`INSERT INTO deposit_lines VALUES ('ret-002', 'l${String(i)}', 'bank-ret', '${day}', 25000, 'Private bank words contribution', '2026-12-03T00:00:00.000Z')`,
				),
			),
		]);
		const admin = await accountOf("ret-002");
		expect(admin.deposits?.monthly).toEqual({ cents: 25_000, fromMonth: "2026-09", toMonth: "2026-11" });
		expect(admin.bankLines?.[0]).toEqual({
			day: "2026-11-15",
			cents: 25_000,
			text: "Private bank words contribution",
			counted: true,
		});
		const text = await (await call("/api/retirement", { as: "morticia" })).text();
		expect(text).toContain("deposits");
		for (const hidden of ["bankLines", "Private bank words", '"pay"', "salaryCents"])
			expect(text).not.toContain(hidden);
	});

	test("reads only the lines of the account it is linked to now", async () => {
		await env.DB.prepare(
			"UPDATE retirement_accounts SET bank_account_id = 'bank-other' WHERE id = 'ret-002'",
		).run();
		const moved = await accountOf("ret-002");
		expect(moved.deposits).toBeUndefined();
		expect(moved.bankLines).toBeUndefined();
	});
});
