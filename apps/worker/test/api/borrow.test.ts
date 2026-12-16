import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { call, NOW, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// A day with money in the pot: the Dec 4 set-aside is planned in the seed, so the pot is $725.00 by Dec 10.
const DAY = "2026-12-10";

const Result = z.looseObject({
	kind: z.string().optional(),
	entryId: z.string().optional(),
	plan: z
		.looseObject({ status: z.string(), issues: z.array(z.looseObject({ code: z.string() })) })
		.optional(),
	message: z.string().optional(),
});

let counter = 0;
const rid = (): string => `borrow-request-${String((counter += 1)).padStart(4, "0")}`;

const borrow = (as: Who, body: Record<string, unknown>) =>
	call("/api/ledger/borrow", {
		as,
		method: "POST",
		body: { requestId: rid(), date: "2026-12-03", cents: 15_000, acknowledged: false, ...body },
		now: NOW,
	});
const read = async (res: Response) => Result.parse(await res.json());
const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
// The seed has its own borrow (no creator): only the ones this file writes.
const borrows = () => rows("SELECT * FROM entries WHERE note = 'Mortgage borrow' AND created_by IS NOT NULL");

describe("POST /api/ledger/borrow (MR-285)", () => {
	test("a Member is refused before anything is read", async () => {
		const res = await borrow("morticia", {});
		expect(await refused(res)).toMatchObject({ status: 403 });
		expect(await borrows()).toEqual([]);
	});

	test("with nothing in the pot the plan is blocked: an answer, nothing written", async () => {
		const answer = await read(await borrow("gomez", {}));
		expect(answer).toMatchObject({ kind: "refused", plan: { status: "blocked" } });
		expect(answer.plan?.issues.map((i) => i.code)).toContain("pot-too-small");
		expect(await borrows()).toEqual([]);
	});

	test("a bad day or amount is a blocked plan too, never a write", async () => {
		const late = await read(await borrow("gomez", { date: "2026-12-02" }));
		expect(late.plan?.issues.map((i) => i.code)).toEqual(["date"]);
		const notDay = await read(await borrow("gomez", { date: "soon" }));
		expect(notDay.kind).toBe("refused");
		expect(await borrows()).toEqual([]);
	});

	// The seed household has no paycheck of $2,000.00 or more to put it back, so the plan warns and the form says it was seen.
	test("with money in the pot it writes one planned borrow, audited, and a repeat writes once", async () => {
		const requestId = rid();
		const first = await read(await borrow("gomez", { requestId, date: DAY, acknowledged: true }));
		expect(first, JSON.stringify(first.plan)).toMatchObject({ kind: "saved", plan: { status: "warn" } });
		const [row] = await borrows();
		expect(row).toMatchObject({
			id: first.entryId,
			date: DAY,
			amount_cents: 15_000,
			status: "planned",
			owner: "household",
			created_by: "gomez",
			movement_kind: "mortgage borrow",
		});
		const audit = await rows(
			`SELECT action, actor_id, after FROM audit_log WHERE record_id = '${String(first.entryId)}'`,
		);
		expect(audit).toEqual([
			{
				action: "create",
				actor_id: "gomez",
				after: JSON.stringify({ what: "Planned a mortgage borrow on the Money movements page." }),
			},
		]);

		const again = await read(await borrow("gomez", { requestId, date: DAY, acknowledged: true }));
		expect(again).toEqual(first);
		expect(await borrows()).toHaveLength(1);

		// Undo takes it back like any added line.
		const undo = await call(`/api/ledger/transactions/${String(first.entryId)}/undo-add`, {
			as: "gomez",
			method: "POST",
			body: { requestId: rid() },
			now: NOW,
		});
		expect(await undo.json()).toMatchObject({ kind: "undone" });
		expect(await borrows()).toEqual([]);
	});

	test("a day that isn't one is refused, even on a day the pot could cover it", async () => {
		// On Dec 10 the pot has $725.00 today, so a borrow dated "today" would be written if the bad day were read as today.
		const res = await call("/api/ledger/borrow", {
			as: "gomez",
			method: "POST",
			body: { requestId: rid(), date: "soon", cents: 100, acknowledged: true },
			now: "2026-12-10T15:00:00Z",
		});
		expect(await read(res)).toMatchObject({ kind: "refused" });
		expect(await borrows()).toEqual([]);
	});

	test("a request id used for another change is a 409", async () => {
		const requestId = rid();
		expect(
			(await read(await borrow("gomez", { requestId, date: DAY, cents: 10, acknowledged: true }))).kind,
		).toBe("saved");
		const other = await call("/api/ledger/transactions", {
			as: "gomez",
			method: "POST",
			body: {
				requestId,
				direction: "out",
				amountText: "1.00",
				note: "x",
				date: "2026-12-03",
				envelopeId: "shopping",
				private: false,
			},
			now: NOW,
		});
		expect(await refused(other)).toMatchObject({ status: 409 });
		await sql("DELETE FROM entries WHERE note = 'Mortgage borrow' AND created_by IS NOT NULL");
	});

	test("a warning is written only when the form said it was seen", async () => {
		const unseen = await read(await borrow("gomez", { date: DAY }));
		expect(unseen).toMatchObject({ kind: "refused", plan: { status: "warn" } });
		expect(await borrows()).toEqual([]);
		const seen = await read(await borrow("gomez", { date: DAY, acknowledged: true }));
		expect(seen).toMatchObject({ kind: "saved", plan: { status: "warn" } });
		expect(await borrows()).toHaveLength(1);
	});
});
