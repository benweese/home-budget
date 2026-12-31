import { expect, test } from "vitest";
import { dashboardSnapshotSchema } from "@home-budget/core/wire";
import { call, client, ok, seedApi } from "./helpers.ts";

// Its own file: each test file gets its own database, so the demo rows are certainly not in it.
seedApi();

test("without the demo rows the seeded household has no Didn't post, Drop this? or Not at bank items", async () => {
	const res = await client("gomez").api.reconcile.$get({ query: {} });
	const needs = ok(res, await res.json()).needsAdmin;
	expect(needs.didntPost).toEqual([]);
	expect(needs.dropAsks).toEqual([]);
	expect(needs.notAtBank).toEqual([]);
	const dashboard = dashboardSnapshotSchema.parse(
		await (await call("/api/snapshot/dashboard", { as: "gomez" })).json(),
	);
	expect(dashboard).not.toHaveProperty("reconcileNeeds");
});
