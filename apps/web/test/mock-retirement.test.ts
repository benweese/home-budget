import { parseIsoDate } from "@home-budget/core";
import { retirementResponseSchema } from "@home-budget/core/wire";
import { describe, expect, it } from "vitest";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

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
});
