import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, test } from "vitest";
import { christmasBasis, christmasFieldsOf, parseIsoDate, type ChristmasGift } from "@home-budget/core";
import {
	christmasDataSchema,
	christmasSaveResultSchema,
	receiptGiftsResultSchema,
	receiptGiftsSaveResultSchema,
	type ReceiptGiftsResult,
} from "@home-budget/core/wire";
import { persistReceiptGifts, type ReceiptGiftsWrite } from "../../src/api/receipt-gifts-data.ts";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import { call, json, seedApi, sql, type Who } from "./helpers.ts";

seedApi();
const db = createDb(env.DB);

// The seed's "today" is Thu 2026-12-03: the next Christmas is 2026.
let serial = 0;
const requestId = (): string => `gifts-request-${String(++serial).padStart(4, "0")}`;

const post = (path: string, body: unknown, as: Who = "morticia") => json(path, { as, method: "POST", body });

const receipt = async (over: Record<string, unknown> = {}, as: Who = "morticia"): Promise<string> => {
	const { body } = await post(
		"/api/receipts",
		{
			requestId: requestId(),
			store: "Spooky Toys",
			receiptNumber: null,
			boughtOn: "2026-12-01",
			totalCents: 6_600,
			taxCents: 600,
			lines: [
				{ description: "Crossbow", cents: 4_000 },
				{ description: "Cloak", cents: 2_000 },
			],
			entryId: null,
			acceptGap: true,
			...over,
		},
		as,
	);
	expect(body).toMatchObject({ kind: "saved" });
	return (body as { id: string }).id;
};

const addGift = async (item: string, over: Record<string, unknown> = {}): Promise<string> => {
	const { body } = await post("/api/christmas/gifts", {
		requestId: requestId(),
		year: 2026,
		recipient: "Wednesday",
		item,
		links: [],
		plannedCents: 5_000,
		actualCents: null,
		buyer: "santa",
		store: null,
		wrapped: false,
		sent: false,
		purchasedOn: null,
		note: null,
		fundId: null,
		...over,
	});
	const answer = christmasSaveResultSchema.parse(body);
	if (answer.kind !== "saved") throw new Error(JSON.stringify(answer));
	return answer.id;
};

const christmas = async (year = 2026) =>
	christmasDataSchema.parse(
		await (await call(`/api/christmas?year=${String(year)}`, { as: "gomez" })).json(),
	);
const giftOf = async (id: string): Promise<ChristmasGift> => {
	const gift = (await christmas()).gifts.find((g) => g.id === id);
	if (gift === undefined) throw new Error(`no gift ${id}`);
	return gift;
};

const offer = async (receiptId: string, as: Who = "morticia"): Promise<ReceiptGiftsResult> =>
	receiptGiftsResultSchema.parse((await json(`/api/receipts/${receiptId}/gifts`, { as })).body);
const ready = async (receiptId: string) => {
	const answer = await offer(receiptId);
	if (answer.kind !== "ready") throw new Error(answer.message);
	return answer.data;
};

/** A press that marks each `[line, gift id, cents]`, from what the page reads now. */
const pressFor = async (receiptId: string, picks: readonly (readonly [number, string, number])[]) => {
	const data = await ready(receiptId);
	return {
		requestId: requestId(),
		basis: data.basis,
		picks: picks.map(([line, giftId, cents]) => ({
			line,
			giftId,
			basis: data.gifts.find((g) => g.id === giftId)?.basis ?? "missing",
			cents,
		})),
	};
};
const press = async (receiptId: string, body: unknown, as: Who = "morticia") =>
	receiptGiftsSaveResultSchema.parse((await post(`/api/receipts/${receiptId}/gifts`, body, as)).body);

const row = async (id: string) => db.select().from(t.christmasGifts).where(eq(t.christmasGifts.id, id)).get();
const linesFor = async (id: string) => db.select().from(t.auditLog).where(eq(t.auditLog.recordId, id));

beforeAll(async () => {
	await db.insert(t.entries).values({
		id: "charge-secret-gift",
		date: "2026-12-01",
		amountCents: -6_600,
		status: "posted",
		source: "typed",
		note: "Surprise for you",
		owner: "household",
		privateBy: "gomez",
		createdBy: "gomez",
		createdAt: "2026-12-01T12:00:00.000Z",
		updatedAt: "2026-12-01T12:00:00.000Z",
	});
});

describe("what a receipt can mark", () => {
	test("needs a login", async () => {
		expect((await call("/api/receipts/receipt-x/gifts")).status).toBe(401);
		expect((await call("/api/receipts/receipt-x/gifts", { method: "POST", body: {} })).status).toBe(401);
	});

	test("lists the lines with their share of what was paid, and the gifts", async () => {
		const gift = await addGift("Crossbow kit");
		const data = await ready(await receipt());
		expect(data.year).toBe(2026);
		expect(data.lines.map((l) => [l.index, l.paidCents])).toEqual([
			[0, 4_400],
			[1, 2_200],
		]);
		expect(data.lines.at(0)?.suggested).toContain(gift);
		expect(data.gifts.map((g) => g.id)).toContain(gift);
	});

	test("says why when it can't, and when the receipt isn't there", async () => {
		expect(await offer(await receipt({ lines: [], taxCents: null }))).toMatchObject({ kind: "refused" });
		expect(await offer("receipt-nope")).toMatchObject({ kind: "gone" });
	});

	test("holds back a receipt on another person's private charge", async () => {
		const id = await receipt({ entryId: "charge-secret-gift" }, "gomez");
		expect(await offer(id, "morticia")).toMatchObject({ kind: "gone" });
		expect(await offer(id, "gomez")).toMatchObject({ kind: "ready" });
		const gift = await addGift("Secret thing");
		const answer = await press(
			id,
			{ requestId: requestId(), basis: "x", picks: [{ line: 0, giftId: gift, basis: "x", cents: 1 }] },
			"morticia",
		);
		expect(answer).toMatchObject({ kind: "gone" });
	});
});

describe("marking", () => {
	test("marks every picked gift bought, links the receipt, and keeps no gift words in the history", async () => {
		const a = await addGift("Poison garden kit");
		const b = await addGift("Black cloak", { note: "Hush words" });
		const id = await receipt();
		const body = await pressFor(id, [
			[0, a, 4_400],
			[1, b, 2_150],
		]);
		expect(await press(id, body)).toEqual({ kind: "marked", count: 2 });
		expect(await giftOf(a)).toMatchObject({
			purchasedOn: "2026-12-01",
			actualCents: 4_400,
			store: "Spooky Toys",
			plannedCents: 5_000,
			wrapped: false,
		});
		expect(await giftOf(b)).toMatchObject({ actualCents: 2_150, note: "Hush words" });
		expect((await row(a))?.receiptId).toBe(id);
		expect((await row(b))?.receiptId).toBe(id);
		for (const gift of [a, b]) {
			const lines = (await linesFor(gift)).filter((l) => l.action === "update");
			expect(lines).toHaveLength(1);
			expect(lines.at(0)).toMatchObject({ actorId: "morticia", tableName: "christmas_gifts" });
			expect(JSON.parse(lines.at(0)?.after ?? "{}")).toMatchObject({ receiptId: id, purchasedChanged: true });
			expect(JSON.stringify(lines)).not.toMatch(/Poison|Hush|cloak|Spooky/i);
		}
		const after = await ready(id);
		expect(after.marked).toEqual(["Wednesday: Black cloak, $21.50", "Wednesday: Poison garden kit, $44.00"]);
		expect(after.gifts.map((g) => g.id)).not.toContain(a);

		// The same press again gets the same answer and writes nothing more.
		expect(await press(id, body)).toEqual({ kind: "marked", count: 2 });
		expect((await linesFor(a)).filter((l) => l.action === "update")).toHaveLength(1);
		// The same id for something else, or from someone else, is refused.
		const other = { ...body, picks: body.picks.slice(0, 1) };
		expect((await post(`/api/receipts/${id}/gifts`, other)).status).toBe(409);
		expect((await post(`/api/receipts/${id}/gifts`, body, "gomez")).status).toBe(409);
	});

	test("does not offer an item that has its gift, until the gift or the receipt lets go of it", async () => {
		const a = await addGift("Holds on");
		const id = await receipt();
		await press(id, await pressFor(id, [[0, a, 4_400]]));
		expect((await row(a))?.receiptLine).toBe('["Crossbow",4000]');
		expect((await ready(id)).lines.map((l) => l.index)).toEqual([1]);
		// A removed receipt lets go: its gift can be marked from the copy added again.
		const again = await receipt();
		expect((await ready(again)).gifts.map((g) => g.id)).not.toContain(a);
		await post(`/api/receipts/${id}/remove`, { requestId: requestId() });
		expect((await ready(again)).gifts.map((g) => g.id)).toContain(a);
		expect(await press(again, await pressFor(again, [[0, a, 4_400]]))).toEqual({ kind: "marked", count: 1 });
		expect((await row(a))?.receiptId).toBe(again);
	});

	test("writes nothing when a gift changed since the page read it", async () => {
		const a = await addGift("Stale one");
		const b = await addGift("Stale two");
		const id = await receipt();
		const body = await pressFor(id, [
			[0, a, 100],
			[1, b, 200],
		]);
		await sql(`UPDATE christmas_gifts SET note = 'changed' WHERE id = '${b}'`);
		expect(await press(id, body)).toMatchObject({ kind: "stale" });
		expect((await giftOf(a)).purchasedOn).toBeUndefined();
		expect((await giftOf(b)).purchasedOn).toBeUndefined();
	});

	test("writes nothing from a closed season", async () => {
		const id = await receipt({ boughtOn: "2025-12-01" });
		await sql(
			`INSERT INTO christmas_seasons (year, closed_on, closed_by, closed_at) VALUES (2025, '2025-12-26', 'gomez', '2025-12-26T12:00:00.000Z')`,
		);
		expect(await offer(id)).toEqual({
			kind: "refused",
			message: "Christmas 2025 is closed, so its gifts can't change.",
		});
		const answer = await press(id, {
			requestId: requestId(),
			basis: "x",
			picks: [{ line: 0, giftId: "xmas-none", basis: "x", cents: 1 }],
		});
		expect(answer).toMatchObject({ kind: "refused" });
	});

	test("forgets the receipt when the gift is un-ticked, so it can be marked again", async () => {
		const a = await addGift("Twice over");
		const id = await receipt();
		await press(id, await pressFor(id, [[0, a, 4_400]]));
		const bought = await giftOf(a);
		const { body } = await post("/api/christmas/gifts", {
			requestId: requestId(),
			id: a,
			basis: christmasBasis(bought),
			...christmasFieldsOf(bought),
			purchasedOn: null,
			actualCents: null,
		});
		expect(body).toMatchObject({ kind: "saved" });
		expect(await row(a)).toMatchObject({ receiptId: null, receiptLine: null });
		expect((await ready(id)).gifts.map((g) => g.id)).toContain(a);
	});

	test("keeps the receipt when a bought gift is edited", async () => {
		const a = await addGift("Wrap me");
		const id = await receipt();
		await press(id, await pressFor(id, [[0, a, 4_400]]));
		const bought = await giftOf(a);
		await post("/api/christmas/gifts", {
			requestId: requestId(),
			id: a,
			basis: christmasBasis(bought),
			...christmasFieldsOf(bought),
			wrapped: true,
		});
		expect((await row(a))?.receiptId).toBe(id);
	});

	test("marks forty lines in one press", async () => {
		const gifts: string[] = [];
		for (let i = 0; i < 40; i += 1) gifts.push(await addGift(`Bulk ${String(i)}`));
		const id = await receipt({
			totalCents: 4_000,
			taxCents: null,
			lines: gifts.map((_, i) => ({ description: `Thing ${String(i)}`, cents: 100 })),
		});
		const body = await pressFor(
			id,
			gifts.map((g, i) => [i, g, 100] as const),
		);
		expect(await press(id, body)).toEqual({ kind: "marked", count: 40 });
		expect((await row(gifts.at(39) ?? ""))?.receiptId).toBe(id);
	});
});

describe("the write's own guard", () => {
	// Core checks first; these call the writer as two presses at once would, with something moved after that check.
	const writeFor = async (): Promise<{ write: ReceiptGiftsWrite; ids: readonly [string, string] }> => {
		const ids = [await addGift("Guard one"), await addGift("Guard two")] as const;
		const receiptId = await receipt();
		const data = await ready(receiptId);
		const changes = await Promise.all(
			ids.map(async (id, i) => {
				const before = christmasFieldsOf(await giftOf(id));
				return {
					id,
					lineKey: `item-${String(i)}`,
					lineUsed: 0,
					before,
					after: { ...before, purchasedOn: parseIsoDate("2026-12-01"), actualCents: 100, store: "Here" },
				};
			}),
		);
		return {
			ids,
			write: {
				requestId: requestId(),
				request: "hash",
				answer: {},
				viewer: { id: "morticia", name: "Morticia", role: "member" },
				clock: {
					now: new Date("2026-12-03T15:00:00Z"),
					today: parseIsoDate("2026-12-03"),
					timeZone: "America/New_York",
					overridden: true,
				},
				receiptId,
				receiptBasis: data.basis,
				year: 2026,
				changes,
			},
		};
	};
	const untouched = async (ids: readonly string[]) => {
		for (const id of ids) {
			expect(await row(id)).toMatchObject({ purchasedOn: null, actualCents: null, receiptId: null });
			expect((await linesFor(id)).filter((l) => l.action === "update")).toEqual([]);
		}
	};

	test("writes when nothing moved, once", async () => {
		const { write, ids } = await writeFor();
		expect(await persistReceiptGifts(db, write)).toBe(true);
		// A second copy of the press lands a moment later.
		const later = { ...write.clock, now: new Date(write.clock.now.getTime() + 1) };
		expect(await persistReceiptGifts(db, { ...write, clock: later })).toBe(false);
		for (const id of ids) {
			expect((await linesFor(id)).filter((l) => l.action === "update")).toHaveLength(1);
		}
	});

	test.each([
		["a gift's recipient", "recipient = 'Pugsley'"],
		["its words", "item = 'Other'"],
		["its links", "links = '[\"https://example.com/x\"]'"],
		["its planned price", "planned_cents = 1"],
		["its price", "actual_cents = 1, purchased_on = '2026-12-01'"],
		["its buyer", "buyer = 'family'"],
		["its store", "store = 'Else'"],
		["its day", "purchased_on = '2026-12-02'"],
		["a tick", "wrapped = 1"],
		["the other tick", "sent = 1"],
		["its note", "note = 'new'"],
		["being removed", "archived_at = '2026-12-02T00:00:00.000Z'"],
	])("writes neither gift when %s changed", async (_name, change) => {
		const { write, ids } = await writeFor();
		await sql(`UPDATE christmas_gifts SET ${change} WHERE id = '${ids[1]}'`);
		expect(await persistReceiptGifts(db, write)).toBe(false);
		await untouched([ids[0]]);
		expect((await row(ids[1]))?.receiptId).toBeNull();
	});

	test("writes nothing when the receipt changed or was removed", async () => {
		const changed = await writeFor();
		expect(await persistReceiptGifts(db, { ...changed.write, receiptBasis: "older" })).toBe(false);
		await untouched(changed.ids);
		await sql(
			`UPDATE receipts SET archived_at = '2026-12-02T00:00:00.000Z' WHERE id = '${changed.write.receiptId}'`,
		);
		expect(await persistReceiptGifts(db, changed.write)).toBe(false);
		await untouched(changed.ids);
	});

	test("never takes a gift another receipt already marked", async () => {
		const first = await writeFor();
		expect(await persistReceiptGifts(db, first.write)).toBe(true);
		// Another receipt with the same day and price: the gift's fields would not move, only its link.
		const second = await receipt();
		const data = await ready(second);
		const changes = await Promise.all(
			first.ids.map(async (id) => {
				const before = christmasFieldsOf(await giftOf(id));
				return { id, lineKey: "other", lineUsed: 0, before, after: before };
			}),
		);
		expect(
			await persistReceiptGifts(db, {
				...first.write,
				requestId: requestId(),
				receiptId: second,
				receiptBasis: data.basis,
				changes,
			}),
		).toBe(false);
		expect((await row(first.ids[0]))?.receiptId).toBe(first.write.receiptId);
	});

	test("never gives one item two gifts, even when two presses both passed the check", async () => {
		const first = await writeFor();
		expect(await persistReceiptGifts(db, first.write)).toBe(true);
		// The second press read the receipt before the first one landed: same items, other gifts.
		const other = await addGift("Guard three");
		const before = christmasFieldsOf(await giftOf(other));
		const change = {
			id: other,
			lineKey: "item-0",
			lineUsed: 0,
			before,
			after: first.write.changes.at(0)?.after ?? before,
		};
		const later = { ...first.write, requestId: requestId(), changes: [change] };
		expect(await persistReceiptGifts(db, later)).toBe(false);
		await untouched([other]);
		// Told how many the item has, the write goes (a receipt can list the same thing twice).
		expect(await persistReceiptGifts(db, { ...later, changes: [{ ...change, lineUsed: 1 }] })).toBe(true);
	});

	test("writes nothing once the season is closed", async () => {
		const { write, ids } = await writeFor();
		await sql(
			`INSERT INTO christmas_seasons (year, closed_on, closed_by, closed_at) VALUES (2026, '2026-12-03', 'gomez', '2026-12-03T12:00:00.000Z')`,
		);
		expect(await persistReceiptGifts(db, write)).toBe(false);
		await untouched(ids);
	});
});
