import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import { client, ok, seedApi } from "./helpers.ts";

seedApi();

const archivedAt = "2026-12-03T09:00:00Z";

describe("archived rows are hidden", () => {
	beforeAll(async () => {
		await env.DB.prepare(`UPDATE entries SET archived_at = ? WHERE id IN ('entry-006', 'entry-004')`)
			.bind(archivedAt)
			.run();
		await env.DB.prepare(`UPDATE envelopes SET archived_at = ? WHERE id = 'fester'`).bind(archivedAt).run();
		await env.DB.prepare(`UPDATE envelope_moves SET archived_at = ? WHERE id = 'move-001'`)
			.bind(archivedAt)
			.run();
		await env.DB.prepare(`UPDATE people SET archived_at = ? WHERE id = 'pugsley'`).bind(archivedAt).run();
	});

	test("entries", async () => {
		const res = await client("gomez").api.entries.$get({ query: {} });
		const ids = ok(res, await res.json()).entries.map((e) => e.id);
		expect(ids).not.toContain("entry-006");
		expect(ids).not.toContain("entry-004");
		expect(ids).toContain("entry-005");
	});

	test("envelopes and their moves", async () => {
		const res = await client("gomez").api.envelopes.$get({ query: {} });
		const body = ok(res, await res.json());
		expect(body.envelopes.map((e) => e.id)).not.toContain("fester");
		expect(body.moves).toEqual([]);
		// With the move archived, Groceries and Shopping are back to what was spent.
		expect(body.envelopes.find((e) => e.id === "groceries")).toMatchObject({
			movedCents: 0,
			leftCents: 22_500 - 11_740,
		});
	});

	test("people", async () => {
		const res = await client("gomez").api.people.$get({ query: {} });
		expect(ok(res, await res.json()).people.map((p) => p.id)).toEqual(["gomez", "morticia", "wednesday"]);
	});

	test("the forecast leaves them out: an archived entry costs nothing, an archived envelope holds nothing back", async () => {
		const res = await client("gomez").api.forecast.$get({ query: { days: "2" } });
		const [today, next] = ok(res, await res.json()).days;
		expect(today?.lines.map((l) => l.refId)).not.toContain("entry-004");
		expect(today?.lines.map((l) => l.refId)).not.toContain("fester");
		// Dec 5's manicure entry is archived, so the schedule places it again (Saturday every 3 weeks from Jan 3).
		expect(next?.date).toBe("2026-12-04");
	});
});
