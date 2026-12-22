import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { runPull } from "../../src/pull/run.ts";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { loadSettingsKey, sealText } from "../../src/simplefin/sealed.ts";
import { saveSealed, SIMPLEFIN_KEY } from "../../src/simplefin/store.ts";
import type { Fetch } from "../../src/simplefin/client.ts";
import { TEST_KEY } from "../simplefin/keys.ts";
import { call, seedApi } from "../api/helpers.ts";

// A line the bank still shows pending stays the person's (MR-499): an edited amount holds, a removed one isn't added
// again, and the bank wins once it posts. Real pulls against the seeded D1; the tests run in order on one database.
seedApi();

const db = () => createDb(env.DB);
const epoch = (iso: string): number => Date.parse(iso) / 1000;
const ACCESS = "https://user1:secret1@bridge.example.com/simplefin";

const bank = (transactions: unknown[]): Fetch => {
	const body = {
		errlist: [],
		accounts: [
			{
				id: "acct-checking",
				name: "Everyday Checking",
				balance: "1234.56",
				"balance-date": epoch("2026-12-03T13:00:00Z"),
				transactions,
			},
			{ id: "acct-savings", name: "Vault Savings 7702", balance: "5000.00", transactions: [] },
			{ id: "acct-trust", name: "Vault Savings 9903", balance: "900.00", transactions: [] },
		],
	};
	return () => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
};
const pending = (id: string, amount: string, description: string) => ({
	id,
	posted: 0,
	amount,
	description,
	pending: true,
});
const posted = (id: string, amount: string, description: string) => ({
	id,
	posted: epoch("2026-12-03T12:00:00Z"),
	amount,
	description,
	pending: false,
});

let minute = 0;
/** A live pull, each a minute after the last so it has its own run id. */
const pull = (lines: unknown[]) => {
	minute += 1;
	const at = new Date(`2026-12-03T15:${String(minute).padStart(2, "0")}:00Z`);
	return runPull(db(), "live", at, { settingsKey: TEST_KEY, send: bank(lines) });
};

const Answer = z.looseObject({
	ok: z.boolean().optional(),
	kind: z.string().optional(),
	undoId: z.string().optional(),
	message: z.string().optional(),
});
let presses = 0;
const press = async (path: string, method: string, body: Record<string, unknown> = {}) => {
	presses += 1;
	const res = await call(path, {
		as: "gomez",
		method,
		now: "2026-12-03T16:00:00Z",
		body: { ...body, requestId: `bank-link-request-${String(presses).padStart(4, "0")}` },
	});
	return Answer.parse(await res.json());
};

const byId = async (id: string) => (await db().select().from(t.entries).where(eq(t.entries.id, id))).at(0);
/** The live entries of exactly this many cents (each line here has an amount of its own). */
const ofCents = async (cents: number) =>
	(await db().select().from(t.entries).where(eq(t.entries.amountCents, cents))).filter(
		(e) => e.archivedAt === null,
	);
const links = () => db().select().from(t.bankLinks);
const edit = (id: string, note: string, amountText: string) =>
	press(`/api/ledger/transactions/${id}`, "PATCH", {
		amountText,
		note,
		date: "2026-12-03",
		envelopeId: "",
		status: "pending",
		private: false,
	});

const diner = pending("p-diner", "-41.11", "MIDNIGHT DINER");

describe("a pending line a person changed stays changed", () => {
	let id = "";

	test("the pull that adds a pending line remembers which entry it is", async () => {
		const key = await loadSettingsKey(TEST_KEY);
		if (!key.ok) throw new Error("test key");
		await saveSealed(
			db(),
			await sealText(key.key, ACCESS, SIMPLEFIN_KEY),
			"gomez",
			"2026-12-03T14:00:00.000Z",
		);
		await pull([diner]);
		const added = await ofCents(-4_111);
		expect(added).toHaveLength(1);
		id = added.at(0)?.id ?? "";
		expect((await links()).filter((l) => l.bankLineId === "p-diner")).toEqual([
			expect.objectContaining({ entryId: id, removedAt: null }),
		]);
	});

	test("an edited amount holds through the next pull, with no second line", async () => {
		const answer = await edit(id, "Dinner with the tip", "49.33");
		expect(answer.ok, JSON.stringify(answer)).toBe(true);
		await pull([diner]);
		expect(await byId(id)).toMatchObject({ amountCents: -4_933, status: "pending" });
		expect(await ofCents(-4_111)).toEqual([]);
	});

	test("when it posts, the bank's amount wins and the typed one is kept as what it was", async () => {
		await pull([posted("p-diner", "-41.11", "MIDNIGHT DINER")]);
		expect(await byId(id)).toMatchObject({
			status: "posted",
			amountCents: -4_111,
			previousAmountCents: -4_933,
			confirmed: false,
		});
	});
});

describe("a removed pending charge stays removed until it posts", () => {
	const hold = pending("p-hold", "-77.07", "GARGOYLE FUEL HOLD");
	let id = "";
	let undoId = "";

	test("Remove takes a pending line the bank sent, and the next pull does not bring it back", async () => {
		await pull([hold]);
		id = (await ofCents(-7_707)).at(0)?.id ?? "";
		const removed = await press(`/api/ledger/transactions/${id}/remove`, "POST");
		expect(removed.ok, JSON.stringify(removed)).toBe(true);
		undoId = removed.undoId ?? "";
		expect((await links()).find((l) => l.bankLineId === "p-hold")?.removedAt).toBe(
			"2026-12-03T16:00:00.000Z",
		);
		await pull([hold]);
		expect(await ofCents(-7_707)).toEqual([]);
	});

	test("Undo puts it back and the line is its own again", async () => {
		const undone = await press(`/api/ledger/undo/${undoId}`, "POST");
		expect(undone.kind, JSON.stringify(undone)).toBe("undone");
		expect((await links()).find((l) => l.bankLineId === "p-hold")?.removedAt).toBeNull();
		await pull([hold]);
		expect((await ofCents(-7_707)).map((e) => e.id)).toEqual([id]);
	});

	test("removed again, it comes in once the bank posts it", async () => {
		expect((await press(`/api/ledger/transactions/${id}/remove`, "POST")).ok).toBe(true);
		await pull([hold]);
		expect(await ofCents(-7_707)).toEqual([]);
		await pull([posted("p-hold", "-77.07", "GARGOYLE FUEL HOLD")]);
		expect(await ofCents(-7_707)).toEqual([expect.objectContaining({ status: "posted", confirmed: true })]);
	});

	test("a typed entry the bank matched as pending is remembered too", async () => {
		const added = await press("/api/ledger/transactions", "POST", {
			direction: "out",
			amountText: "63.21",
			note: "Cemetery Florist",
			date: "2026-12-03",
			envelopeId: "",
			private: false,
		});
		expect(added.ok, JSON.stringify(added)).toBe(true);
		const flowers = pending("p-flowers", "-63.21", "CEMETERY FLORIST");
		await pull([flowers]);
		const typed = (await ofCents(-6_321)).at(0);
		expect(typed).toMatchObject({ status: "pending", source: "typed" });
		expect((await press(`/api/ledger/transactions/${typed?.id ?? ""}/remove`, "POST")).ok).toBe(true);
		await pull([flowers]);
		expect(await ofCents(-6_321)).toEqual([]);
	});

	test("Undo the last reconcile forgets what that run paired on the lines it takes back", async () => {
		await pull([pending("p-ink", "-19.87", "SQUID INK CO")]);
		const run = (await db().select().from(t.reconcileRuns)).at(-1)?.id ?? "";
		const answer = await press("/api/reconcile/undo", "POST", { runId: run });
		expect(answer.kind, JSON.stringify(answer)).toBe("done");
		expect((await links()).filter((l) => l.bankLineId === "p-ink")).toEqual([]);
	});
});

const parts = async (id: string) =>
	(await db().select().from(t.entryParts).where(eq(t.entryParts.entryId, id))).map((p) => p.cents);

describe("an envelope follows the bank's amount", () => {
	test("posting at another amount moves the envelope's part with it, and Undo the last reconcile puts it back", async () => {
		const line = pending("p-wax", "-22.22", "CANDLE WAX CO");
		await pull([line]);
		const id = (await ofCents(-2_222)).at(0)?.id ?? "";
		const answer = await press(`/api/ledger/transactions/${id}`, "PATCH", {
			amountText: "25.00",
			note: "Candles",
			date: "2026-12-03",
			envelopeId: "shopping",
			status: "pending",
			private: false,
		});
		expect(answer.ok, JSON.stringify(answer)).toBe(true);
		await pull([line]);
		expect(await parts(id)).toEqual([2_500]);
		await pull([posted("p-wax", "-22.22", "CANDLE WAX CO")]);
		expect(await byId(id)).toMatchObject({ amountCents: -2_222, status: "posted" });
		expect(await parts(id)).toEqual([2_222]);
		const run =
			(await db().select().from(t.reconcileRuns).orderBy(t.reconcileRuns.startedAt)).at(-1)?.id ?? "";
		expect((await press("/api/reconcile/undo", "POST", { runId: run })).kind).toBe("done");
		expect(await byId(id)).toMatchObject({ amountCents: -2_500, status: "pending" });
		expect(await parts(id)).toEqual([2_500]);
	});
});

describe("Undo of a Remove after the bank has posted the line", () => {
	test("is refused, so the charge is not counted twice", async () => {
		const line = pending("p-bone", "-33.33", "BONEYARD SUPPLY");
		await pull([line]);
		const id = (await ofCents(-3_333)).at(0)?.id ?? "";
		const removed = await press(`/api/ledger/transactions/${id}/remove`, "POST");
		await pull([posted("p-bone", "-33.33", "BONEYARD SUPPLY")]);
		const undone = await press(`/api/ledger/undo/${removed.undoId ?? ""}`, "POST");
		expect(undone.kind, JSON.stringify(undone)).toBe("refused");
		expect((await ofCents(-3_333)).map((e) => e.status)).toEqual(["posted"]);
	});

	test("Undo keeps the roll state of the line it puts back", async () => {
		const line = pending("p-moss", "-44.44", "MOSS AND MIRE");
		await pull([line]);
		const id = (await ofCents(-4_444)).at(0)?.id ?? "";
		await db().insert(t.rollState).values({ entryId: id, origin: "2026-12-01" });
		const removed = await press(`/api/ledger/transactions/${id}/remove`, "POST");
		expect((await press(`/api/ledger/undo/${removed.undoId ?? ""}`, "POST")).kind).toBe("undone");
		expect(await db().select().from(t.rollState).where(eq(t.rollState.entryId, id))).toEqual([
			{ entryId: id, origin: "2026-12-01", vanishedOn: null },
		]);
	});
});
