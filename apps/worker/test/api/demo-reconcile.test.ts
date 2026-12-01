import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { reconcileSnapshotSchema } from "@home-budget/core/wire";
import { demoReconcileSql } from "../../src/dev/demo-reconcile.ts";
import { call, client, NOW, ok, seedApi } from "./helpers.ts";

seedApi();

const apply = () => env.DB.exec(demoReconcileSql());
const ids = (items: { entryId: string }[]) => items.map((i) => i.entryId).sort();
const read = async (now: string = NOW) => {
	const res = await client("gomez", { now }).api.reconcile.$get({ query: {} });
	return ok(res, await res.json());
};

describe("the local Reconcile demo rows (never part of the ordinary seed)", () => {
	test("is one statement per line and writes only inserts, each guarded by a check that the row is not there yet", () => {
		const lines = demoReconcileSql()
			.split("\n")
			.filter((l) => !l.startsWith("--") && l !== "");
		expect(lines.length).toBeGreaterThan(4);
		for (const line of lines)
			expect(line).toMatch(
				/^INSERT INTO "([a-z_]+)" \(.+\) SELECT .+ WHERE NOT EXISTS \(SELECT 1 FROM "\1" WHERE "[a-z_]+" = .+\);$/,
			);
		expect(demoReconcileSql()).not.toMatch(/\b(DELETE|DROP|UPDATE|ALTER|REPLACE)\b/);
	});

	test("without them the seeded household has no Didn't post, Drop this? or Not at bank items", async () => {
		const needs = (await read()).needsAdmin;
		expect(needs.didntPost).toEqual([]);
		expect(needs.dropAsks).toEqual([]);
		expect(needs.notAtBank).toEqual([]);
	});

	test("with them the Admin's Reconcile page lists each group, with the buttons each one offers", async () => {
		await apply();
		const body = await read();
		const needs = body.needsAdmin;
		expect(needs.didntPost.length).toBeGreaterThanOrEqual(3);
		expect(needs.dropAsks).toHaveLength(1);
		expect(needs.notAtBank).toHaveLength(1);
		expect(needs.amountDiffers.length).toBeGreaterThanOrEqual(1);
		for (const item of needs.didntPost) expect(item.actions).toEqual(["still-coming", "skip", "ended"]);
		expect(needs.dropAsks.map((i) => i.actions)).toEqual([["drop"]]);
		expect(needs.notAtBank.map((i) => i.actions)).toEqual([[]]);
		// One of the Didn't post items is a scheduled one, so Ended has a schedule to end.
		expect(needs.didntPost.some((i) => i.entry.recurringId !== null)).toBe(true);
		// The page's own wire shape accepts it (people come from the session in the app).
		const people = [{ id: "gomez", name: "Gomez", avatar: null }];
		expect(reconcileSnapshotSchema.safeParse({ ...body, people }).success).toBe(true);
	});

	test("applying them twice changes nothing", async () => {
		const before = ids((await read()).needsAdmin.didntPost);
		await apply();
		await apply();
		const after = ids((await read()).needsAdmin.didntPost);
		expect(after).toEqual(before);
		const count = await env.DB.prepare(
			"SELECT COUNT(*) AS n FROM entries WHERE id LIKE 'entry-demo-%'",
		).first<{
			n: number;
		}>();
		expect(count?.n).toBe(5);
	});

	test("a Member still can't read the page", async () => {
		expect((await call("/api/reconcile", { as: "morticia" })).status).toBe(403);
	});
});
