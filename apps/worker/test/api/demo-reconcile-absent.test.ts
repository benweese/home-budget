import { expect, test } from "vitest";
import { client, ok, seedApi } from "./helpers.ts";

// Its own file: each test file gets its own database, so the demo rows are certainly not in it.
seedApi();

test("without the demo rows the seeded household has no Didn't post, Drop this? or Not at bank items", async () => {
	const res = await client("gomez").api.reconcile.$get({ query: {} });
	const needs = ok(res, await res.json()).needsAdmin;
	expect(needs.didntPost).toEqual([]);
	expect(needs.dropAsks).toEqual([]);
	expect(needs.notAtBank).toEqual([]);
});
