import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	envelopesSnapshotSchema,
	partnerSnapshotSchema,
	weeklyAmountResultSchema,
	type WeeklyAmountResult,
} from "@home-budget/core/wire";
import { partnerHome, type EnvelopeRecord } from "@home-budget/core";
import { call, NOW, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03: this envelope week started Tue Dec 1, the next starts Tue Dec 8. Groceries holds $225.00
// from Nov 24; Shopping $90.00 and Eating out $75.00 likewise.
let made = 0;
const requestId = (): string => `weekly-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const amountsOf = async (id: string): Promise<{ from: unknown; cents: unknown }[]> =>
	(
		await rows(
			`SELECT effective_from AS "from", cents FROM envelope_weekly_amounts WHERE envelope_id = '${id}' ORDER BY effective_from`,
		)
	).map((r) => ({ from: r["from"], cents: r["cents"] }));
const auditLines = async (id: string): Promise<number> =>
	(
		await rows(`SELECT COUNT(*) AS n FROM audit_log WHERE table_name = 'envelopes' AND record_id = '${id}'`)
	).at(0)?.["n"] as number;

const record = async (as: Who, id: string): Promise<EnvelopeRecord> => {
	const res = await call("/api/envelope-editor", { as });
	const found = envelopesSnapshotSchema.parse(await res.json()).envelopes.find((e) => e.id === id);
	if (found === undefined) throw new Error(`no envelope ${id}`);
	return found;
};

const put = (as: Who, id: string, body: unknown) =>
	call(`/api/envelopes/${id}/weekly-amounts`, { as, method: "PUT", body });

const change = async (
	id: string,
	body: { cents: number; start: "this-week" | "next-week" } & Partial<{ requestId: string; version: number }>,
	as: Who = "gomez",
): Promise<WeeklyAmountResult> => {
	const version = body.version ?? (await record(as, id)).version;
	const res = await put(as, id, { requestId: requestId(), ...body, version });
	expect(res.status).toBe(200);
	return weeklyAmountResultSchema.parse(await res.json());
};

describe("PUT /api/envelopes/:id/weekly-amounts (the Admin changes Shopping, Eating out and Groceries)", () => {
	test("this week: one new row from this week's Tuesday, the weeks before keep their amount, and the page shows it", async () => {
		const before = await record("gomez", "shopping");
		expect(before).toMatchObject({ amountCents: 9_000, spentCents: 1_200, leftCents: 5_800 });
		expect(await change("shopping", { cents: 12_000, start: "this-week" })).toEqual({
			kind: "saved",
			from: "2026-12-01",
		});
		expect(await amountsOf("shopping")).toEqual([
			{ from: "2026-11-24", cents: 9_000 },
			{ from: "2026-12-01", cents: 12_000 },
		]);
		expect(await record("gomez", "shopping")).toMatchObject({
			amountCents: 12_000,
			spentCents: 1_200,
			leftCents: 8_800,
			version: before.version + 1,
		});
		expect((await record("gomez", "shopping")).later).toBeUndefined();
	});

	test("the Member sees the new amount too, but may not change it (403 before the body is read)", async () => {
		expect((await record("morticia", "shopping")).amountCents).toBe(12_000);
		const res = await put("morticia", "shopping", { nonsense: true });
		expect(await refused(res)).toMatchObject({ status: 403 });
		expect(await amountsOf("shopping")).toHaveLength(2);
	});

	test("a second change in the same week updates that week's row instead of adding one", async () => {
		expect(await change("shopping", { cents: 10_000, start: "this-week" })).toMatchObject({ kind: "saved" });
		expect(await amountsOf("shopping")).toEqual([
			{ from: "2026-11-24", cents: 9_000 },
			{ from: "2026-12-01", cents: 10_000 },
		]);
	});

	test("next week: a row from next Tuesday waits, this week is unchanged and the row says so", async () => {
		expect(await change("eatingout", { cents: 5_000, start: "next-week" })).toEqual({
			kind: "saved",
			from: "2026-12-08",
		});
		const found = await record("gomez", "eatingout");
		expect(found).toMatchObject({ amountCents: 7_500, later: { from: "2026-12-08", cents: 5_000 } });
		expect(await amountsOf("eatingout")).toEqual([
			{ from: "2026-11-24", cents: 7_500 },
			{ from: "2026-12-08", cents: 5_000 },
		]);
		// Changing it again before it starts updates the same row.
		expect(await change("eatingout", { cents: 6_000, start: "next-week" })).toMatchObject({ kind: "saved" });
		expect(await amountsOf("eatingout")).toHaveLength(2);
		expect((await record("gomez", "eatingout")).later).toEqual({ from: "2026-12-08", cents: 6_000 });
	});

	test("with two changes waiting, the page shows the earliest", async () => {
		await env.DB.prepare(
			"INSERT INTO envelope_weekly_amounts (envelope_id, effective_from, cents) VALUES ('eatingout', '2026-12-15', 4000)",
		).run();
		expect((await record("gomez", "eatingout")).later).toEqual({ from: "2026-12-08", cents: 6_000 });
	});

	test("$0.00 is a good amount; a refused form writes nothing and says why on its field", async () => {
		expect(await change("shopping", { cents: 0, start: "next-week" })).toMatchObject({ kind: "saved" });
		const lines = await auditLines("groceries");
		expect(await change("groceries", { cents: 22_500, start: "this-week" })).toEqual({
			kind: "refused",
			errors: { amount: "That is already this week's amount. Enter a different amount." },
			first: "amount",
		});
		expect(await auditLines("groceries")).toBe(lines);
		expect(await amountsOf("groceries")).toHaveLength(1);
	});

	test("one audit line says who, which day and the amount before and after, and no other envelope's history moves", async () => {
		const before = await auditLines("groceries");
		const other = await auditLines("shopping");
		await change("groceries", { cents: 25_000, start: "this-week" });
		expect(await auditLines("groceries")).toBe(before + 1);
		expect(await auditLines("shopping")).toBe(other);
		const line = (
			await rows(
				`SELECT actor_id, action, before, after FROM audit_log WHERE record_id = 'groceries' ORDER BY id DESC LIMIT 1`,
			)
		).at(0);
		expect(line).toMatchObject({ actor_id: "gomez", action: "update" });
		expect(JSON.parse(String(line?.["before"]))).toEqual({ weeklyAmountCents: 22_500, from: "2026-12-01" });
		expect(JSON.parse(String(line?.["after"]))).toMatchObject({
			weeklyAmountCents: 25_000,
			from: "2026-12-01",
		});
	});

	test("the same request id answers the same and writes once; the same id for another change is a 409", async () => {
		const id = requestId();
		const version = (await record("gomez", "groceries")).version;
		const body = { requestId: id, version, cents: 26_000, start: "this-week" } as const;
		const first = await put("gomez", "groceries", body);
		const again = await put("gomez", "groceries", body);
		expect(await first.json()).toEqual({ kind: "saved", from: "2026-12-01" });
		expect(await again.json()).toEqual({ kind: "saved", from: "2026-12-01" });
		expect(await auditLines("groceries")).toBe(version + 1);
		const other = await put("gomez", "groceries", { ...body, cents: 27_000 });
		expect(await refused(other)).toMatchObject({ status: 409, code: "conflict" });
		expect((await amountsOf("groceries")).at(-1)).toEqual({ from: "2026-12-01", cents: 26_000 });
	});

	test("a change made from an older version is stale and writes nothing", async () => {
		const stale = (await record("gomez", "groceries")).version - 1;
		const result = await change("groceries", { cents: 30_000, start: "this-week", version: stale });
		expect(result).toMatchObject({ kind: "stale" });
		expect((await amountsOf("groceries")).at(-1)).toEqual({ from: "2026-12-01", cents: 26_000 });
	});

	test("an envelope that isn't there is gone, and a custom or fund envelope is blocked", async () => {
		expect(await change("nope", { cents: 100, start: "this-week", version: 0 })).toMatchObject({
			kind: "gone",
		});
		expect(await change("fester", { cents: 100, start: "this-week", version: 0 })).toEqual({
			kind: "blocked",
			message: "Only a weekly envelope has a weekly amount.",
		});
		expect(await amountsOf("fester")).toEqual([]);
	});

	test("the body is strict: an amount over the limit, a stray field or no week is a 400", async () => {
		const base = { requestId: requestId(), version: 0, cents: 100, start: "this-week" };
		for (const bad of [
			{ ...base, cents: 10_000_001 },
			{ ...base, cents: -1 },
			{ ...base, cents: 1.5 },
			{ ...base, start: "last-week" },
			{ ...base, extra: 1 },
			{ requestId: base.requestId },
		]) {
			expect(await refused(await put("gomez", "groceries", bad))).toMatchObject({ status: 400 });
		}
	});

	test("after a save Partner's page reads the new amount: the card's total and what is left both rise by the change", async () => {
		const card = async () => {
			const res = await call("/api/snapshot/partner", { as: "morticia" });
			const home = partnerHome(partnerSnapshotSchema.parse(await res.json()), new Date(NOW));
			return [...home.envelopes.cards, ...home.envelopes.more].find((c) => c.id === "groceries");
		};
		const [before, found] = [await card(), await record("gomez", "groceries")];
		const cents = (found.amountCents ?? 0) + 3_000;
		expect(await change("groceries", { cents, start: "this-week" })).toMatchObject({ kind: "saved" });
		const after = await card();
		expect(after?.ofCents).toBe((before?.ofCents ?? 0) + 3_000);
		expect(after?.leftCents).toBe((before?.leftCents ?? 0) + 3_000);
	});

	test("two presses from the same version sent together: one is saved, the other is stale, and one row is written", async () => {
		const found = await record("gomez", "groceries");
		const send = (cents: number) =>
			put("gomez", "groceries", {
				requestId: requestId(),
				version: found.version,
				cents,
				start: "this-week",
			});
		const [a, b] = await Promise.all([send(31_000), send(32_000)]);
		const answers = [
			weeklyAmountResultSchema.parse(await a.json()),
			weeklyAmountResultSchema.parse(await b.json()),
		];
		expect(answers.map((r) => r.kind).sort()).toEqual(["saved", "stale"]);
		const saved = answers[0]?.kind === "saved" ? 31_000 : 32_000;
		expect((await amountsOf("groceries")).at(-1)).toEqual({ from: "2026-12-01", cents: saved });
		expect((await record("gomez", "groceries")).version).toBe(found.version + 1);
	});

	test("an archived envelope (Halloween, closed weeks ago) is blocked and nothing is written", async () => {
		const lines = await auditLines("halloween");
		expect(await change("halloween", { cents: 1_000, start: "this-week", version: 0 })).toMatchObject({
			kind: "blocked",
		});
		expect(await auditLines("halloween")).toBe(lines);
		expect(await amountsOf("halloween")).toEqual([]);
	});

	test("next week's amount equal to the change already waiting is refused and writes nothing", async () => {
		// Eating out has $60.00 waiting from Dec 8 (set above).
		const lines = await auditLines("eatingout");
		expect(await change("eatingout", { cents: 6_000, start: "next-week" })).toEqual({
			kind: "refused",
			errors: { amount: "That is already the amount for next week. Enter a different amount." },
			first: "amount",
		});
		expect(await auditLines("eatingout")).toBe(lines);
	});

	test("the GET list shows every row, the new ones too", async () => {
		const res = await call("/api/envelopes/shopping/weekly-amounts", { as: "gomez" });
		expect(await res.json()).toEqual({
			envelopeId: "shopping",
			amounts: [
				{ from: "2026-11-24", cents: 9_000 },
				{ from: "2026-12-01", cents: 10_000 },
				{ from: "2026-12-08", cents: 0 },
			],
		});
	});
});
