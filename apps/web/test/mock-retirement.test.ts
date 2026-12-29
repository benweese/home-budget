import { parseIsoDate } from "@home-budget/core";
import { retirementResponseSchema } from "@home-budget/core/wire";
import { describe, expect, it } from "vitest";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createMockRetirement } from "../src/data/mock-retirement.ts";

const account = {
	name: "Test IRA",
	kind: "ira",
	ownMonthlyCents: 100,
	employerMonthlyCents: 0,
	last4: "",
} as const;

describe("the mock Retirement data", () => {
	it("matches the wire shape, and a member is sent no last four", async () => {
		const admin = await createMockDataSource({ as: "admin" }).retirement();
		const member = await createMockDataSource({ as: "member" }).retirement();
		expect(retirementResponseSchema.parse(admin)).toBeDefined();
		expect(admin.snapshot.accounts.some((a) => a.last4 !== undefined)).toBe(true);
		expect(member.canEdit).toBe(false);
		expect(member.snapshot.accounts.every((a) => a.last4 === undefined)).toBe(true);
	});

	it("keeps percents and salary, clears them when blank, and drops the bank's lines with a new last 4", async () => {
		const source = createMockDataSource({ as: "admin" });
		const read = async () => {
			const answer = await source.retirement();
			const found = answer.snapshot.accounts.find((a) => a.id === "ret-001");
			return { found, basis: answer.meta.accounts["ret-001"] ?? "" };
		};
		let n = 0;
		const edit = async (last4: string, pay?: object) => {
			n += 1;
			return source.editRetirementAccount("ret-001", {
				requestId: `r-pay-${String(n)}-abcdef`,
				basis: (await read()).basis,
				account: {
					name: "Sample 401(k)",
					kind: "workplace",
					ownMonthlyCents: 90_000,
					employerMonthlyCents: 30_000,
					last4,
					...(pay === undefined ? {} : { pay }),
				},
			});
		};
		await edit("0042");
		expect((await read()).found?.pay?.ownPercentBp).toBe(600);
		expect((await read()).found?.deposits?.monthly?.cents).toBe(120_000);
		await edit("0042", {});
		expect((await read()).found).not.toHaveProperty("pay");
		await edit("7788", { salaryCents: 100 });
		const { found } = await read();
		expect(found?.pay).toEqual({ salaryCents: 100 });
		expect(found).not.toHaveProperty("deposits");
		expect(found).not.toHaveProperty("bankLines");
	});

	it("sends a member no percents, salary or bank lines", async () => {
		const member = await createMockDataSource({ as: "member" }).retirement();
		expect(member.snapshot.accounts.every((a) => a.pay === undefined && a.bankLines === undefined)).toBe(
			true,
		);
		expect(member.snapshot.accounts.some((a) => a.deposits !== undefined)).toBe(true);
	});

	it("refuses a member's write", async () => {
		const member = createMockDataSource({ as: "member" });
		await expect(
			member.addRetirementAccount({ requestId: "r-12345678", personId: "gomez", account }),
		).rejects.toMatchObject({ status: 403 });
	});

	it("writes once per request id, and a reused id for something else is a conflict", async () => {
		const source = createMockDataSource({ as: "admin" });
		const body = { requestId: "r-12345678", personId: "gomez", account };
		await source.addRetirementAccount(body);
		await source.addRetirementAccount(body);
		const { snapshot } = await source.retirement();
		expect(snapshot.accounts.filter((a) => a.name === "Test IRA")).toHaveLength(1);
		await expect(
			source.addRetirementAccount({ ...body, account: { ...account, name: "Other" } }),
		).rejects.toBeInstanceOf(DataSourceError);
	});

	it("an older balance never replaces a newer one", async () => {
		const source = createMockDataSource({ as: "admin" });
		await source.saveRetirementBalance("ret-001", {
			requestId: "r-old-12345",
			cents: 1,
			asOf: parseIsoDate("2026-01-01"),
		});
		const { snapshot } = await source.retirement();
		expect(snapshot.accounts.find((a) => a.id === "ret-001")?.balance?.cents).toBe(12_800_000);
	});

	it("a person holds at most twenty accounts", async () => {
		const source = createMockDataSource({ as: "admin" });
		for (let i = 0; i < 18; i++) {
			await source.addRetirementAccount({
				requestId: `r-add-${String(i)}-abcdef`,
				personId: "gomez",
				account,
			});
		}
		const over = await source.addRetirementAccount({
			requestId: "r-add-over-abcdef",
			personId: "gomez",
			account,
		});
		expect(over).toMatchObject({ result: "refused", first: "name" });
	});

	it("the error scenario rejects the read", async () => {
		await expect(createMockDataSource({ as: "admin", scenario: "error" }).retirement()).rejects.toThrow();
	});

	it.each([
		[27, "2026-09", "2026-11", "2026-11-30"],
		[62, "2026-11", "2027-01", "2027-01-28"],
	])(
		"%i days on, the demo's deposit months move by whole months only",
		async (days, fromMonth, toMonth, newest) => {
			const answer = await createMockRetirement({
				role: "admin",
				start: undefined,
				clock: new Date(Date.UTC(2026, 11, 2 + days, 18)),
				timeZone: "America/Chicago",
				days,
				fail: () => undefined,
			}).retirement();
			const found = answer.snapshot.accounts.find((a) => a.id === "ret-001");
			expect(found?.deposits?.monthly).toMatchObject({ fromMonth, toMonth });
			expect(found?.bankLines?.at(0)?.day).toBe(newest);
		},
	);
});
