import { borrowPlanSchema, borrowCommitResultSchema } from "@home-budget/core/wire";
import { demoNow } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

// The mock's "Plan a borrow": the Worker's own tests (apps/worker/test/api/borrow.test.ts) run the same cases on the real routes.

const admin = () => createMockDataSource({ as: "admin", now: demoNow });
const body = (
	over: Partial<{ requestId: string; date: string; cents: number; acknowledged: boolean }> = {},
) => ({
	requestId: "borrow-request-0001",
	date: "2026-12-10",
	cents: 15_000,
	acknowledged: true,
	...over,
});

describe("the mock's Plan a borrow", () => {
	it("reads the household with the Escrow in force and the answers match the wire schemas", async () => {
		const source = admin();
		const snapshot = await source.borrowSnapshot();
		expect(snapshot.ledger.mortgageMonthly).toEqual([{ from: "2026-01-01", cents: 145_000 }]);
		const done = await source.commitBorrow(body());
		expect(borrowCommitResultSchema.safeParse(done).success).toBe(true);
		if (done.kind === "saved") expect(borrowPlanSchema.safeParse(done.plan).success).toBe(true);
	});

	it("a good plan is written once, shows in the next read, and Undo takes it out again", async () => {
		const source = admin();
		const first = await source.commitBorrow(body());
		expect(first).toMatchObject({ kind: "saved", plan: { request: { cents: 15_000 } } });
		expect(await source.commitBorrow(body())).toEqual(first);
		const after = await source.borrowSnapshot();
		expect(
			after.ledger.entries.filter((e) => e.note === "Mortgage borrow" && e.id.startsWith("borrow-")),
		).toHaveLength(1);
		if (first.kind !== "saved") throw new Error("not saved");
		expect(await source.undoBorrow(first.entryId, "undo-1")).toMatchObject({ kind: "undone" });
		const gone = await source.borrowSnapshot();
		expect(gone.ledger.entries.some((e) => e.id === first.entryId)).toBe(false);
		expect(await source.undoBorrow(first.entryId, "undo-2")).toMatchObject({ kind: "refused" });
	});

	it("a blocked plan, a bad day, or a warning not seen is refused and writes nothing", async () => {
		const source = admin();
		for (const over of [
			{ date: "2026-12-03", requestId: "r-1" },
			{ date: "soon", requestId: "r-2" },
			{ cents: 10_000_000, requestId: "r-3" },
		]) {
			expect((await source.commitBorrow(body(over))).kind).toBe("refused");
		}
		const entries = (await source.borrowSnapshot()).ledger.entries;
		expect(entries.some((e) => e.id.startsWith("borrow-"))).toBe(false);
	});

	it("a Member's calls reject 403 and the error scenario rejects", async () => {
		const member = createMockDataSource({ as: "member" });
		for (const call of [
			() => member.borrowSnapshot(),
			() => member.commitBorrow(body()),
			() => member.undoBorrow("borrow-1", "u"),
		]) {
			await expect(call()).rejects.toMatchObject({ status: 403 });
		}
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(down.borrowSnapshot()).rejects.toThrow("Can't reach the server right now.");
	});
});
