import {
	WEEKLY_ONLY_WORDS,
	weeklyAmountResultSchema,
	ENVELOPE_GONE_WORDS,
	ENVELOPE_STALE_WORDS,
} from "@home-budget/core/wire";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { WEEKLY_NOT_FOR_MEMBER } from "../src/data/mock-weekly-amount.ts";

// The mock's Change amount for a weekly envelope (MR-183). The Worker runs the same cases through its own tests.

const as = (who: "admin" | "member") => createMockDataSource({ as: who });
const record = async (source: ReturnType<typeof as>, id: string) => {
	const found = (await source.envelopesEditorSnapshot()).envelopes.find((e) => e.id === id);
	if (found === undefined) throw new Error(`no envelope ${id}`);
	return found;
};
let n = 0;
const rid = (): string => `weekly-mock-${String(++n).padStart(4, "0")}`;

describe("saveWeeklyAmount in the mock", () => {
	it("a change that starts this week changes the amount and what is left, and the history moves on", async () => {
		const source = as("admin");
		const before = await record(source, "shopping");
		const result = await source.saveWeeklyAmount("shopping", {
			requestId: rid(),
			version: before.version,
			cents: 12_000,
			start: "this-week",
		});
		expect(weeklyAmountResultSchema.parse(result)).toMatchObject({ kind: "saved" });
		const after = await record(source, "shopping");
		expect(after.amountCents).toBe(12_000);
		// What was moved or spent this week stays: left moves by exactly what the amount moved.
		expect(after.leftCents).toBe((before.leftCents ?? 0) + 12_000 - (before.amountCents ?? 0));
		expect(after.spentCents).toBe(before.spentCents);
		expect(after.version).toBe(before.version + 1);
		expect(after.later).toBeUndefined();
	});

	it("a change that starts next week waits: this week is unchanged and the row carries it as `later`", async () => {
		const source = as("admin");
		const before = await record(source, "eatingout");
		const result = await source.saveWeeklyAmount("eatingout", {
			requestId: rid(),
			version: before.version,
			cents: 5_000,
			start: "next-week",
		});
		expect(result).toEqual({ kind: "saved", from: "2026-12-08" });
		const after = await record(source, "eatingout");
		expect(after).toMatchObject({ amountCents: before.amountCents, leftCents: before.leftCents });
		expect(after.later).toEqual({ from: "2026-12-08", cents: 5_000 });
	});

	it("checks the form with core's words and writes nothing for a refused one", async () => {
		const source = as("admin");
		const before = await record(source, "groceries");
		expect(
			await source.saveWeeklyAmount("groceries", {
				requestId: rid(),
				version: before.version,
				cents: before.amountCents ?? 0,
				start: "this-week",
			}),
		).toEqual({
			kind: "refused",
			errors: { amount: "That is already this week's amount. Enter a different amount." },
			first: "amount",
		});
		expect(await record(source, "groceries")).toEqual(before);
	});

	it("answers gone, blocked and stale, and writes nothing", async () => {
		const source = as("admin");
		const groceries = await record(source, "groceries");
		const body = { requestId: rid(), version: groceries.version, cents: 100, start: "this-week" } as const;
		expect(await source.saveWeeklyAmount("nothing", { ...body, requestId: rid() })).toEqual({
			kind: "gone",
			message: ENVELOPE_GONE_WORDS,
		});
		expect(await source.saveWeeklyAmount("fester", { ...body, requestId: rid() })).toEqual({
			kind: "blocked",
			message: WEEKLY_ONLY_WORDS,
		});
		expect(await source.saveWeeklyAmount("groceries", { ...body, requestId: rid(), version: 99 })).toEqual({
			kind: "stale",
			message: ENVELOPE_STALE_WORDS,
		});
		expect(await record(source, "groceries")).toEqual(groceries);
	});

	it("one request id answers the same and writes once; the same id for another change is a 409", async () => {
		const source = as("admin");
		const before = await record(source, "groceries");
		const body = { requestId: rid(), version: before.version, cents: 26_000, start: "this-week" } as const;
		const first = await source.saveWeeklyAmount("groceries", body);
		expect(await source.saveWeeklyAmount("groceries", body)).toEqual(first);
		expect((await record(source, "groceries")).version).toBe(before.version + 1);
		await expect(source.saveWeeklyAmount("groceries", { ...body, cents: 27_000 })).rejects.toMatchObject({
			status: 409,
		});
		expect(source.envelopeAudit().filter((line) => line.includes("weekly amount"))).toEqual([
			"gomez: weekly amount groceries",
		]);
	});

	it("a Member's call rejects 403 with the Worker's words, before anything else", async () => {
		const source = as("member");
		const before = await record(source, "groceries");
		await expect(
			source.saveWeeklyAmount("groceries", {
				requestId: rid(),
				version: before.version,
				cents: 1,
				start: "this-week",
			}),
		).rejects.toMatchObject({ status: 403, message: WEEKLY_NOT_FOR_MEMBER });
		expect(await record(source, "groceries")).toEqual(before);
	});

	it("the error scenario rejects with its words", async () => {
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(
			down.saveWeeklyAmount("groceries", { requestId: rid(), version: 0, cents: 1, start: "this-week" }),
		).rejects.toThrow("Can't reach the server right now.");
	});
});
