import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { dashboardSnapshotSchema, reconcileSnapshotSchema } from "@home-budget/core/wire";
import { demoReconcileSql } from "../../src/dev/demo-reconcile.ts";
import { call, client, NOW, ok, seedApi } from "./helpers.ts";

seedApi();

const apply = () => env.DB.exec(demoReconcileSql());
const ids = (items: { entryId: string }[]) => items.map((i) => i.entryId).sort();
const read = async (now: string = NOW) => {
	const res = await client("gomez", { now }).api.reconcile.$get({ query: {} });
	return ok(res, await res.json());
};

const snapshotOfDemoRows = async () => {
	const count = async (table: string, column: string) =>
		(
			await env.DB.prepare(
				`SELECT COUNT(*) AS n FROM "${table}" WHERE "${column}" LIKE 'entry-demo-%'`,
			).first<{
				n: number;
			}>()
		)?.n;
	return {
		entries: await count("entries", "id"),
		rollRows: await count("roll_state", "entry_id"),
		didntPost: ids((await read()).needsAdmin.didntPost),
	};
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

	test("with them the Admin's Reconcile page lists each group, with the buttons each one offers", async () => {
		await env.DB.exec(demoReconcileSql());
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

	test("the Admin's dashboard counts the Didn't post and Drop this? items; the Member's has no count", async () => {
		await apply();
		const needs = (await read()).needsAdmin;
		const dashboard = async (as: "gomez" | "morticia") =>
			dashboardSnapshotSchema.parse(await (await call("/api/snapshot/dashboard", { as })).json());
		expect((await dashboard("gomez")).reconcileNeeds).toBe(needs.didntPost.length + needs.dropAsks.length);
		expect(await dashboard("morticia")).not.toHaveProperty("reconcileNeeds");
	});

	test("applying them twice changes nothing (alone or in any order)", async () => {
		await apply();
		const before = await snapshotOfDemoRows();
		expect(before.entries).toBe(5);
		expect(before.rollRows).toBe(4);
		await apply();
		await apply();
		expect(await snapshotOfDemoRows()).toEqual(before);
	});

	test("a Member still can't read the page", async () => {
		expect((await call("/api/reconcile", { as: "morticia" })).status).toBe(403);
	});
});
