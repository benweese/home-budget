import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import {
	christmasBasis,
	christmasEntryBasis,
	christmasPage,
	christmasTickRequest,
	parseIsoDate,
	type ChristmasData,
	type ChristmasEntry,
	type ChristmasGift,
} from "@home-budget/core";
import {
	christmasBudgetResultSchema,
	christmasBuyerResultSchema,
	christmasCloseResultSchema,
	christmasDataSchema,
	christmasEntryRemoveResultSchema,
	christmasEntryResultSchema,
	christmasRemoveResultSchema,
	christmasSaveResultSchema,
} from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import { persistNewBuyer, persistNewGift } from "../../src/api/christmas-writes.ts";
import { call, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03 (15:00 UTC): the next Christmas is 2026.
let made = 0;
const requestId = (): string => `xmas-request-${String(++made).padStart(4, "0")}`;

const count = async (table: string): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;

const data = async (as: Who = "gomez", year?: number): Promise<ChristmasData> => {
	const res = await call(`/api/christmas${year === undefined ? "" : `?year=${String(year)}`}`, { as });
	expect(res.status).toBe(200);
	return christmasDataSchema.parse(await res.json());
};
const giftOf = async (id: string, as: Who = "gomez", year?: number): Promise<ChristmasGift | undefined> =>
	(await data(as, year)).gifts.find((g) => g.id === id);

const post = (as: Who, body: unknown) => call("/api/christmas/gifts", { as, method: "POST", body });
const remove = (as: Who, id: string, body: unknown) =>
	call(`/api/christmas/gifts/${id}/remove`, { as, method: "POST", body });

const body = (over: object = {}) => ({
	requestId: requestId(),
	year: 2026,
	recipient: "Wednesday",
	item: "Crossbow kit",
	links: [],
	plannedCents: 8_000,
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

const saved = async (as: Who, over: object = {}) => {
	const res = await post(as, body(over));
	expect(res.status).toBe(200);
	return christmasSaveResultSchema.parse(await res.json());
};
const made1 = async (
	as: Who,
	over: { readonly year?: number; readonly [key: string]: unknown } = {},
): Promise<ChristmasGift> => {
	const answer = await saved(as, over);
	if (answer.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(answer)}`);
	const found = await giftOf(answer.id, as, over.year ?? 2026);
	if (found === undefined) throw new Error("not listed");
	return found;
};

describe("reading the season", () => {
	test("starts empty, for both people, on the next Christmas, and never for a stranger", async () => {
		for (const who of ["gomez", "morticia"] as const) {
			const d = await data(who);
			expect(d).toMatchObject({
				year: 2026,
				gifts: [],
				budgets: [],
				viewerRole: who === "gomez" ? "admin" : "member",
			});
			expect(d.years).toEqual([2026]);
			expect(d.funds).toContainEqual({ id: "fester", name: "Uncle Fester's gift" });
			expect(d.closedOn).toBeUndefined();
		}
		expect((await call("/api/christmas")).status).toBe(401);
		expect((await call("/api/christmas/gifts", { method: "POST", body: body() })).status).toBe(401);
		expect((await call("/api/christmas?year=1999", { as: "gomez" })).status).toBe(400);
	});
});

describe("saving a gift", () => {
	test("a person adds one: stored with who added it, an audit line without its words, read back by both", async () => {
		const before = { rows: await count("christmas_gifts"), audit: await count("audit_log") };
		const gift = await made1("morticia", { item: "Black velvet cloak", recipient: "Pugsley" });
		expect(gift).toMatchObject({
			recipient: "Pugsley",
			item: "Black velvet cloak",
			plannedCents: 8_000,
			archived: false,
		});
		expect(await giftOf(gift.id, "gomez")).toEqual(gift);
		expect(await count("christmas_gifts")).toBe(before.rows + 1);
		expect(await count("audit_log")).toBe(before.audit + 1);
		const row = await env.DB.prepare("SELECT created_by FROM christmas_gifts WHERE id = ?")
			.bind(gift.id)
			.first<{ created_by: string }>();
		expect(row?.created_by).toBe("morticia");
		const line = await env.DB.prepare("SELECT before, after, actor_id FROM audit_log WHERE record_id = ?")
			.bind(gift.id)
			.first<{ before: string | null; after: string; actor_id: string }>();
		expect(line?.actor_id).toBe("morticia");
		expect(line?.before).toBeNull();
		const after: unknown = JSON.parse(line?.after ?? "{}");
		expect(after).toMatchObject({ buyer: "santa" });
		expect(Object.keys(z.record(z.string(), z.unknown()).parse(after)).sort()).toEqual([
			"answer",
			"buyer",
			"request",
			"requestId",
		]);
	});

	test("a repeat of one press writes once; the same id for another request, or by another person, is a 409", async () => {
		const first = body({ item: "Repeat gift" });
		const a = await post("gomez", first);
		const rows = await count("christmas_gifts");
		const b = await post("gomez", first);
		expect(await b.json()).toEqual(await a.json());
		expect(await count("christmas_gifts")).toBe(rows);
		expect((await refused(await post("gomez", { ...first, item: "Another" }))).status).toBe(409);
		expect((await refused(await post("morticia", first))).status).toBe(409);
	});

	test("refuses a bad field with core's words, and writes nothing", async () => {
		const rows = await count("christmas_gifts");
		const answer = await saved("gomez", { recipient: "  ", plannedCents: 0 });
		expect(answer).toMatchObject({
			kind: "refused",
			first: "recipient",
			errors: { recipient: "Enter who the gift is for." },
		});
		expect(await count("christmas_gifts")).toBe(rows);
		// A buyer that isn't on the list is refused in words.
		expect(await saved("gomez", { buyer: "elf" })).toMatchObject({ kind: "refused", first: "buyer" });
		expect((await post("gomez", { ...body(), buyer: "" })).status).toBe(400);
		expect((await post("gomez", { ...body(), extra: 1 })).status).toBe(400);
	});

	test("edits in place, says same for no change, and refuses a stale page", async () => {
		const gift = await made1("gomez", { item: "Edit me" });
		const edit = (over: object) =>
			saved("morticia", { id: gift.id, basis: christmasBasis(gift), item: "Edit me", ...over });
		expect(await edit({})).toMatchObject({ kind: "saved", change: "same" });
		const audit = await count("audit_log");
		expect(await edit({ plannedCents: 9_500 })).toMatchObject({
			kind: "saved",
			id: gift.id,
			change: "edited",
		});
		expect(await count("audit_log")).toBe(audit + 1);
		expect((await giftOf(gift.id))?.plannedCents).toBe(9_500);
		// The page that still has the old basis is refused.
		expect(await edit({ plannedCents: 100 })).toMatchObject({ kind: "stale" });
		expect((await giftOf(gift.id))?.plannedCents).toBe(9_500);
		expect(await saved("gomez", { id: "xmas-nope", basis: "x" })).toMatchObject({ kind: "gone" });
	});

	test("marks a gift bought and back, keeping the price only while bought", async () => {
		const gift = await made1("gomez", { item: "Buy me" });
		const bought = await saved("gomez", {
			id: gift.id,
			basis: christmasBasis(gift),
			item: "Buy me",
			purchasedOn: "2026-12-02",
			actualCents: 7_000,
		});
		expect(bought).toMatchObject({ change: "edited" });
		const now = await giftOf(gift.id);
		expect(now).toMatchObject({ purchasedOn: "2026-12-02", actualCents: 7_000 });
		if (now === undefined) throw new Error("gone");
		expect(
			await saved("gomez", {
				id: now.id,
				basis: christmasBasis(now),
				item: "Buy me",
				purchasedOn: null,
				actualCents: null,
			}),
		).toMatchObject({ change: "edited" });
		expect((await giftOf(gift.id))?.purchasedOn).toBeUndefined();
		// A day after today is refused.
		expect(await saved("gomez", { item: "Future", purchasedOn: "2026-12-04" })).toMatchObject({
			kind: "refused",
			first: "date",
		});
	});

	test("a Fund gift may use a fund the viewer can see; another person's private fund reads Private and is kept", async () => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('secret-fund', 'Fester surprise fund', 'secretfund', 'fund', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`,
		);
		expect((await data("gomez")).funds.map((f) => f.id)).not.toContain("secret-fund");
		expect((await data("morticia")).funds.map((f) => f.id)).toContain("secret-fund");
		const fund = await made1("gomez", { item: "From the fund", buyer: "fund", fundId: "fester" });
		expect(fund).toMatchObject({ fundId: "fester", fundName: "Uncle Fester's gift" });
		// Gomez may not pick Morticia's private fund, by its real id or any other.
		expect(await saved("gomez", { buyer: "fund", fundId: "secret-fund" })).toMatchObject({
			kind: "refused",
			first: "fund",
		});
		expect(await saved("gomez", { buyer: "fund", fundId: "no-such" })).toMatchObject({
			kind: "refused",
			first: "fund",
		});
		expect(await saved("gomez", { buyer: "santa", fundId: "fester" })).toMatchObject({
			kind: "refused",
			first: "fund",
		});
		const mine = await made1("morticia", { item: "Her fund gift", buyer: "fund", fundId: "secret-fund" });
		expect(mine).toMatchObject({ fundId: "secret-fund", fundName: "Fester surprise fund" });
		const seen = await giftOf(mine.id, "gomez");
		expect(seen).toMatchObject({ fundId: "private-1", fundName: "Private" });
		// Gomez changes the price and sends the opaque id back: the fund is kept.
		if (seen === undefined) throw new Error("gone");
		expect(
			await saved("gomez", {
				id: seen.id,
				basis: christmasBasis(seen),
				item: "Her fund gift",
				buyer: "fund",
				fundId: seen.fundId,
				plannedCents: 1_234,
			}),
		).toMatchObject({ kind: "saved", change: "edited" });
		const row = await env.DB.prepare("SELECT fund_id FROM christmas_gifts WHERE id = ?")
			.bind(seen.id)
			.first<{ fund_id: string }>();
		expect(row?.fund_id).toBe("secret-fund");
		expect(JSON.stringify(await data("gomez"))).not.toContain("Fester surprise fund");
	});

	/** Morticia's gift from her private fund, as Gomez reads it (an opaque fund id). */
	const hiddenFundGift = async (item: string): Promise<ChristmasGift> => {
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 SELECT 'secret-fund', 'Fester surprise fund', 'secretfund', 'fund', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z'
			 WHERE NOT EXISTS (SELECT 1 FROM envelopes WHERE id = 'secret-fund')`,
		);
		const mine = await made1("morticia", { item, buyer: "fund", fundId: "secret-fund" });
		const seen = await giftOf(mine.id, "gomez");
		if (seen === undefined) throw new Error("gone");
		expect(seen.fundId).toBe("private-1");
		return seen;
	};
	const fundOf = async (id: string) =>
		(
			await env.DB.prepare("SELECT fund_id FROM christmas_gifts WHERE id = ?")
				.bind(id)
				.first<{ fund_id: string | null }>()
		)?.fund_id;

	test.each([
		["changes", "Change the fund", { buyer: "fund", fundId: "fester" }, "fester"],
		["clears", "Clear the fund", { buyer: "santa", fundId: null }, null],
	])("another person %s the private fund of a gift", async (_verb, item, over, stored) => {
		const seen = await hiddenFundGift(item);
		expect(await saved("gomez", { id: seen.id, basis: christmasBasis(seen), item, ...over })).toMatchObject({
			kind: "saved",
			change: "edited",
		});
		expect(await fundOf(seen.id)).toBe(stored);
	});

	test("another person removes a gift that has a private fund", async () => {
		const seen = await hiddenFundGift("Remove the hidden one");
		const res = await remove("gomez", seen.id, {
			requestId: requestId(),
			year: 2026,
			basis: christmasBasis(seen),
		});
		expect(await res.json()).toEqual({ kind: "removed" });
		expect(await giftOf(seen.id)).toMatchObject({ archived: true });
	});

	test("no audit line keeps the words of a gift, new, edited or removed", async () => {
		const words = { recipient: "Grandmama", item: "Cauldron", note: "Behind the iron maiden" };
		const gift = await made1("gomez", words);
		const rid = requestId();
		const change = body({
			...words,
			requestId: rid,
			id: gift.id,
			basis: christmasBasis(gift),
			plannedCents: 1,
		});
		const first = await (await post("gomez", change)).json();
		expect(await (await post("gomez", change)).json()).toEqual(first);
		const now = await giftOf(gift.id);
		if (now === undefined) throw new Error("gone");
		await remove("gomez", gift.id, { requestId: requestId(), year: 2026, basis: christmasBasis(now) });
		const lines = await env.DB.prepare("SELECT before, after FROM audit_log WHERE record_id = ?")
			.bind(gift.id)
			.all<{ before: string | null; after: string }>();
		expect(lines.results).toHaveLength(3);
		for (const word of Object.values(words)) expect(JSON.stringify(lines.results)).not.toContain(word);
	});

	test("a full season and a race past the limit write nothing", async () => {
		const rows = await count("christmas_gifts");
		const db = createDb(env.DB);
		const fields = {
			year: 2031,
			recipient: "Cousin Itt",
			item: "Hat",
			links: [],
			plannedCents: 100,
			actualCents: null,
			buyer: "santa" as const,
			store: null,
			wrapped: false,
			sent: false,
			purchasedOn: null,
			note: null,
			fundId: null,
		};
		const clock = {
			now: new Date("2026-12-03T15:00:00Z"),
			today: parseIsoDate("2026-12-03"),
			timeZone: "America/Chicago",
			overridden: true,
		};
		const viewer = { id: "gomez", name: "Gomez", role: "admin" as const };
		for (let i = 0; i < 300; i += 1) {
			await sql(
				`INSERT INTO christmas_gifts (id, year, recipient, item, planned_cents, buyer, created_by, created_at) VALUES ('fill-${String(i)}', 2031, 'x', 'y', 100, 'santa', 'gomez', '2026-12-01T00:00:00Z')`,
			);
		}
		const rid = requestId();
		expect(
			await persistNewGift(db, { requestId: rid, request: "r", viewer, clock, fields, answer: {} }),
		).toBeUndefined();
		expect(await count("christmas_gifts")).toBe(rows + 300);
		expect(await saved("gomez", { year: 2031 })).toMatchObject({ kind: "full" });
	});
});

describe("removing a gift", () => {
	test("archives it: it stays in the table and reads as archived, by either person", async () => {
		const gift = await made1("morticia", { item: "Remove me" });
		const rid = requestId();
		const res = await remove("gomez", gift.id, { requestId: rid, year: 2026, basis: christmasBasis(gift) });
		expect(christmasRemoveResultSchema.parse(await res.json())).toEqual({ kind: "removed" });
		expect(await giftOf(gift.id)).toMatchObject({ archived: true });
		const row = await env.DB.prepare("SELECT archived_at FROM christmas_gifts WHERE id = ?")
			.bind(gift.id)
			.first<{ archived_at: string | null }>();
		expect(row?.archived_at).toBe("2026-12-03T15:00:00.000Z");
		// A repeat answers the same; another press says gone.
		const again = await remove("gomez", gift.id, { requestId: rid, year: 2026, basis: christmasBasis(gift) });
		expect(await again.json()).toEqual({ kind: "removed" });
		const other = await remove("gomez", gift.id, {
			requestId: requestId(),
			year: 2026,
			basis: christmasBasis(gift),
		});
		expect(await other.json()).toMatchObject({ kind: "gone" });
	});

	test("refuses a stale page", async () => {
		const gift = await made1("gomez", { item: "Stale remove" });
		const res = await remove("gomez", gift.id, { requestId: requestId(), year: 2026, basis: "old" });
		expect(await res.json()).toMatchObject({ kind: "stale" });
		expect((await giftOf(gift.id))?.archived).toBe(false);
	});
});

describe("budgets", () => {
	const put = (as: Who, over: object = {}) =>
		call("/api/christmas/budgets", {
			as,
			method: "PUT",
			body: { requestId: requestId(), year: 2026, buyer: "santa", cents: 25_000, ...over },
		});

	test("both people set one; the same amount says so and writes nothing; a new amount changes it in place", async () => {
		const res = await put("morticia");
		expect(christmasBudgetResultSchema.parse(await res.json())).toEqual({ kind: "saved", same: false });
		expect((await data()).budgets).toEqual([{ buyer: "santa", cents: 25_000 }]);
		const audit = await count("audit_log");
		expect(await (await put("gomez")).json()).toEqual({ kind: "saved", same: true });
		expect(await count("audit_log")).toBe(audit);
		expect(await (await put("gomez", { cents: 0 })).json()).toEqual({ kind: "saved", same: false });
		expect((await data()).budgets).toEqual([{ buyer: "santa", cents: 0 }]);
		expect(await count("christmas_budgets")).toBe(1);
		const rid = requestId();
		const first = await put("gomez", { requestId: rid, buyer: "family", cents: 10_000 });
		const repeat = await put("gomez", { requestId: rid, buyer: "family", cents: 10_000 });
		expect(await repeat.json()).toEqual(await first.json());
		expect(await count("christmas_budgets")).toBe(2);
		expect(await (await put("gomez", { cents: 100_000_001 })).json()).toMatchObject({ kind: "refused" });
		expect((await put("gomez", { cents: 1_000_000_001 })).status).toBe(400);
		expect(await (await put("gomez", { buyer: "elf" })).json()).toMatchObject({ kind: "refused" });
		expect(await count("christmas_budgets")).toBe(2);
		expect((await put("nobody")).status).toBe(401);
	});
});

describe("closing a season", () => {
	const close = (as: Who, over: object = {}) =>
		call("/api/christmas/close", {
			as,
			method: "POST",
			body: { requestId: requestId(), year: 2027, ...over },
		});

	test("a member is refused before the body is read", async () => {
		expect(
			(await call("/api/christmas/close", { as: "morticia", method: "POST", body: "nonsense" })).status,
		).toBe(403);
		expect((await close("nobody")).status).toBe(401);
	});

	test("the admin closes: bought gifts stay, the rest are archived, and the year turns read-only", async () => {
		const bought = await made1("gomez", { year: 2027, item: "Bought", purchasedOn: "2026-12-01" });
		const waiting = await made1("gomez", { year: 2027, item: "Waiting" });
		const rid = requestId();
		const res = await close("gomez", { requestId: rid });
		const answer = christmasCloseResultSchema.parse(await res.json());
		expect(answer).toEqual({
			kind: "closed",
			keptCount: 1,
			archivedCount: 1,
			words: "2027 is wrapped up. 1 gift bought kept, 1 gift not bought archived.",
		});
		const d = await data("morticia", 2027);
		expect(d.closedOn).toBe("2026-12-03");
		expect(d.gifts.find((g) => g.id === bought.id)?.archived).toBe(false);
		expect(d.gifts.find((g) => g.id === waiting.id)?.archived).toBe(true);
		expect(d.years).toEqual([2031, 2027, 2026]);
		// Nothing is deleted.
		expect(await count("christmas_seasons")).toBe(1);
		// A repeat of the press answers the same; closing again says so.
		expect(await (await close("gomez", { requestId: rid })).json()).toEqual(answer);
		expect(await (await close("gomez")).json()).toMatchObject({ kind: "already" });
		// The audit line keeps counts, not words.
		const line = await env.DB.prepare(
			"SELECT after FROM audit_log WHERE table_name = 'christmas_seasons'",
		).first<{ after: string }>();
		expect(JSON.parse(line?.after ?? "{}")).toMatchObject({ keptCount: 1, archivedCount: 1 });
		expect(line?.after).not.toContain("Waiting");

		// Read-only now: a save, an edit, a remove and a budget are all answers with nothing written.
		const rows = await count("christmas_gifts");
		expect(await saved("morticia", { year: 2027 })).toMatchObject({ kind: "closed" });
		expect(
			await saved("morticia", {
				year: 2027,
				id: bought.id,
				basis: christmasBasis(bought),
				item: "Bought",
				purchasedOn: "2026-12-01",
				plannedCents: 1,
			}),
		).toMatchObject({ kind: "closed" });
		const removed = await remove("morticia", bought.id, {
			requestId: requestId(),
			year: 2027,
			basis: christmasBasis(bought),
		});
		expect(await removed.json()).toMatchObject({ kind: "closed" });
		const budget = await call("/api/christmas/budgets", {
			as: "gomez",
			method: "PUT",
			body: { requestId: requestId(), year: 2027, buyer: "santa", cents: 1 },
		});
		expect(await budget.json()).toMatchObject({ kind: "closed" });
		expect(await count("christmas_gifts")).toBe(rows);
	});
});

describe("links, ticks and what a gift need not have (MR-491, MR-496)", () => {
	test("saves links made full addresses, with no price or buyer, and the ticks", async () => {
		const g = await made1("morticia", {
			item: "Links gift",
			links: ["example.com/toy", "https://example.org/toy"],
			plannedCents: null,
			buyer: null,
			store: " Bulb   Barn ",
			wrapped: true,
		});
		expect(g).toMatchObject({
			links: ["https://example.com/toy", "https://example.org/toy"],
			store: "Bulb Barn",
			wrapped: true,
			sent: false,
		});
		expect(g.plannedCents).toBeUndefined();
		expect(g.buyer).toBeUndefined();
	});

	test("the server refuses anything that isn't a web address, and writes nothing", async () => {
		const rows = await count("christmas_gifts");
		for (const link of ["javascript:alert(1)", "data:text/html,x", "https://a@example.com", "not a link"]) {
			expect(await saved("gomez", { links: [link] }), link).toMatchObject({
				kind: "refused",
				first: "links",
			});
		}
		expect(await count("christmas_gifts")).toBe(rows);
	});

	test("ten long links can be saved and changed again", async () => {
		const links = Array.from({ length: 10 }, (_, i) => `https://example.com/${String(i)}${"a".repeat(970)}`);
		const g = await made1("gomez", { item: "Many links", links });
		const res = await post(
			"gomez",
			body({ id: g.id, basis: christmasBasis(g), item: "Many links", links, sent: true }),
		);
		expect(christmasSaveResultSchema.parse(await res.json())).toMatchObject({ change: "edited" });
	});
});

describe("people (MR-498)", () => {
	const add = async (name: string, over: object = {}, as: Who = "morticia") => {
		const res = await call("/api/christmas/entries", {
			as,
			method: "POST",
			body: { requestId: requestId(), year: 2026, entry: { list: "person", name }, ...over },
		});
		expect(res.status).toBe(200);
		return christmasEntryResultSchema.parse(await res.json());
	};
	const removePerson = async (id: string, name: string, over: object = {}) => {
		const res = await call(`/api/christmas/entries/${id}/remove`, {
			as: "gomez",
			method: "POST",
			body: {
				requestId: requestId(),
				year: 2026,
				list: "person",
				basis: christmasEntryBasis({ list: "person", name }),
				...over,
			},
		});
		return christmasEntryRemoveResultSchema.parse(await res.json());
	};

	test("adds once per request, refuses a repeat of a name, and removes only without gifts", async () => {
		const request = { requestId: requestId(), year: 2026, entry: { list: "person", name: "Cousin Itt" } };
		const send = async () =>
			christmasEntryResultSchema.parse(
				await (
					await call("/api/christmas/entries", { as: "morticia", method: "POST", body: request })
				).json(),
			);
		const first = await send();
		expect(first).toMatchObject({ kind: "saved", change: "created" });
		expect(await send()).toEqual(first);
		if (first.kind !== "saved") throw new Error("not saved");
		expect((await data()).people).toContainEqual({ id: first.id, year: 2026, name: "Cousin Itt" });
		expect(await add("cousin itt")).toMatchObject({ kind: "refused", first: "name" });

		const gift = await made1("gomez", { recipient: "Cousin Itt", item: "Comb" });
		expect(await removePerson(first.id, "Cousin Itt")).toMatchObject({ kind: "refused" });
		await remove("gomez", gift.id, { requestId: requestId(), year: 2026, basis: christmasBasis(gift) });
		expect(await removePerson(first.id, "Cousin Itt", { basis: "x" })).toMatchObject({ kind: "stale" });
		expect(await removePerson(first.id, "Cousin Itt")).toEqual({ kind: "removed" });
		expect((await data()).people.map((p) => p.id)).not.toContain(first.id);
		expect(await removePerson(first.id, "Cousin Itt")).toMatchObject({ kind: "gone" });
	});

	test("an audit line keeps no name", async () => {
		await add("Secretive Name");
		const lines = await sql(`SELECT before, after FROM audit_log WHERE table_name = 'christmas_people'`);
		expect(JSON.stringify(lines)).not.toContain("Secretive");
	});
});

describe("cards and plans (MR-520, MR-521)", () => {
	const save = async (entry: ChristmasEntry, over: object = {}, as: Who = "morticia") => {
		const res = await call("/api/christmas/entries", {
			as,
			method: "POST",
			body: { requestId: requestId(), year: 2026, entry, ...over },
		});
		expect(res.status).toBe(200);
		return christmasEntryResultSchema.parse(await res.json());
	};
	const made = async (entry: ChristmasEntry, over: object = {}): Promise<string> => {
		const answer = await save(entry, over);
		if (answer.kind !== "saved") throw new Error(`not saved: ${JSON.stringify(answer)}`);
		return answer.id;
	};
	const removeEntry = async (id: string, entry: ChristmasEntry, over: object = {}) => {
		const res = await call(`/api/christmas/entries/${id}/remove`, {
			as: "gomez",
			method: "POST",
			body: {
				requestId: requestId(),
				year: 2026,
				list: entry.list,
				basis: christmasEntryBasis(entry),
				...over,
			},
		});
		return christmasEntryRemoveResultSchema.parse(await res.json());
	};

	const card: ChristmasEntry = {
		list: "card",
		name: "Cousin Itt",
		delivery: "shipping",
		address: "1 Secretive Lane",
		fromBuyer: "family",
		note: null,
		sent: true,
	};
	const plan: ChristmasEntry = { list: "plan", day: 19, time: "18:00", what: "See the lights", done: false };

	test("each is added, read back, changed and removed", async () => {
		const cardId = await made(card);
		const planId = await made(plan);
		let page = await data();
		expect(page.cards).toContainEqual({
			id: cardId,
			name: "Cousin Itt",
			delivery: "shipping",
			address: "1 Secretive Lane",
			fromBuyer: "family",
			sentYear: 2026,
		});
		expect(page.plans).toContainEqual({
			id: planId,
			year: 2026,
			day: 19,
			time: "18:00",
			what: "See the lights",
			done: false,
		});

		const changes: [string, ChristmasEntry, ChristmasEntry][] = [
			[cardId, card, { ...card, sent: false, address: null }],
			[planId, plan, { ...plan, done: true, time: null }],
		];
		for (const [id, before, after] of changes) {
			const basis = christmasEntryBasis(before);
			expect(await save(after, { id, basis }), before.list).toMatchObject({ change: "edited" });
			expect(await save(after, { id, basis }), before.list).toMatchObject({ kind: "stale" });
			expect(await save(after, { id, basis: christmasEntryBasis(after) })).toMatchObject({ change: "same" });
		}
		page = await data();
		const kept = page.cards.find((c) => c.id === cardId);
		expect(kept).toEqual({ id: cardId, name: "Cousin Itt", delivery: "shipping", fromBuyer: "family" });
		expect(page.plans.find((p) => p.id === planId)).toMatchObject({ done: true });

		for (const [id, , after] of changes) {
			expect(await removeEntry(id, after), after.list).toEqual({ kind: "removed" });
			expect(await removeEntry(id, after), after.list).toMatchObject({ kind: "gone" });
		}
		page = await data();
		expect([...page.cards, ...page.plans].map((row) => row.id)).not.toContain(cardId);
		const actions = await sql(`SELECT action FROM audit_log WHERE record_id IN ('${cardId}', '${planId}')`);
		expect(actions.results).toHaveLength(6);
	});

	test("a repeat of a change answers the same and writes once", async () => {
		const id = await made({ ...plan, what: "Repeat me" });
		const request = {
			requestId: requestId(),
			year: 2026,
			id,
			basis: christmasEntryBasis({ ...plan, what: "Repeat me" }),
			entry: { ...plan, what: "Repeated" },
		};
		const send = async () =>
			christmasEntryResultSchema.parse(
				await (
					await call("/api/christmas/entries", { as: "morticia", method: "POST", body: request })
				).json(),
			);
		expect(await send()).toEqual(await send());
		const lines = await sql(`SELECT action FROM audit_log WHERE record_id = '${id}' AND action = 'update'`);
		expect(lines.results).toHaveLength(1);
	});

	test("a card's address and words are never in the audit log", async () => {
		const id = await made(card);
		await save({ ...card, note: "Very private note" }, { id, basis: christmasEntryBasis(card) });
		await removeEntry(id, { ...card, note: "Very private note" });
		const lines = await sql(`SELECT before, after FROM audit_log WHERE table_name = 'christmas_cards'`);
		expect(JSON.stringify(lines)).not.toMatch(/Secretive|Cousin|private note/);
	});

	test("a year with only a plan or a person is still offered in the year picker", async () => {
		await made(plan, { year: 2042 });
		await made({ list: "person", name: "Lurch" }, { year: 2043 });
		expect((await data()).years).toEqual(expect.arrayContaining([2042, 2043]));
	});

	test("a closed year's plans are read-only; the card list is not", async () => {
		const closed = await call("/api/christmas/close", {
			as: "gomez",
			method: "POST",
			body: { requestId: requestId(), year: 2030 },
		});
		expect(closed.status).toBe(200);
		expect(await save(plan, { year: 2030 })).toMatchObject({ kind: "closed" });
		expect(await save(card, { year: 2030 })).toMatchObject({ kind: "saved" });
	});

	test("a plan of a year closed since it was read can't be changed or removed", async () => {
		const stored = { ...plan, what: "Closing soon" };
		const id = await made(stored, { year: 2031 });
		const closed = await call("/api/christmas/close", {
			as: "gomez",
			method: "POST",
			body: { requestId: requestId(), year: 2031 },
		});
		expect(closed.status).toBe(200);
		const basis = christmasEntryBasis(stored);
		expect(await save({ ...stored, done: true }, { year: 2031, id, basis })).toMatchObject({
			kind: "closed",
		});
		expect(await removeEntry(id, stored, { year: 2031 })).toMatchObject({ kind: "closed" });
	});
});

describe("the buyer list (MR-580, MR-581)", () => {
	const save = (as: Who, over: object = {}) =>
		call("/api/christmas/buyers", {
			as,
			method: "POST",
			body: { requestId: requestId(), name: "Uncle Fester", tag: null, ...over },
		});
	const answerOf = async (res: Response) => christmasBuyerResultSchema.parse(await res.json());
	const archive = (as: Who, id: string, body: object) =>
		call(`/api/christmas/buyers/${id}/archive`, {
			as,
			method: "POST",
			body: { requestId: requestId(), ...body },
		});
	const basisOf = async (id: string) =>
		christmasPage(await data("gomez")).buyers.find((b) => b.id === id)?.basis ?? "";

	test("only the admin may change it: a Member gets 403 before the body is read, and reads names only", async () => {
		expect(await refused(await save("morticia"))).toMatchObject({ status: 403 });
		expect(await refused(await save("morticia", { nonsense: true }))).toMatchObject({ status: 403 });
		expect(await refused(await archive("morticia", "santa", { basis: "x", archived: true }))).toMatchObject({
			status: 403,
		});
		expect((await data("morticia")).buyers.map((b) => b.name)).toEqual([
			"Santa",
			"Family",
			"Fund",
			"Secret Santa",
		]);
	});

	test("one press adds once, with an audit line that keeps no name or tag", async () => {
		const id = requestId();
		const press = () => save("gomez", { requestId: id, name: "Cousin Itt", tag: "hairball" });
		const first = await answerOf(await press());
		expect(first).toMatchObject({ kind: "saved", change: "created" });
		expect(await answerOf(await press())).toEqual(first);
		expect((await data("gomez")).buyers.filter((b) => b.name === "Cousin Itt")).toHaveLength(1);
		const lines = await env.DB.prepare(
			"SELECT before, after FROM audit_log WHERE table_name = 'christmas_buyers'",
		).all();
		expect(lines.results).toHaveLength(1);
		expect(JSON.stringify(lines.results)).not.toMatch(/hairball","|Cousin Itt/);
		expect(await refused(await save("gomez", { requestId: id, name: "Lurch" }))).toMatchObject({
			status: 409,
		});
	});

	test("two presses at once can't give two buyers one name or one tag", async () => {
		const write = (request: string, name: string, tag: string | null) =>
			persistNewBuyer(createDb(env.DB), {
				requestId: request,
				request,
				viewer: { id: "gomez", role: "admin" } as never,
				clock: { now: new Date("2026-12-03T15:00:00.000Z"), today: parseIsoDate("2026-12-03") } as never,
				name,
				tag,
				answer: {},
			});
		expect(await write(requestId(), "Thing", "thing")).toBe(true);
		expect(await write(requestId(), "THING", null)).toBe(false);
		expect(await write(requestId(), "Other", "thing")).toBe(false);
	});

	test("a removed buyer keeps its gifts and budget, leaves writes, and comes back", async () => {
		const added = await answerOf(await save("gomez", { name: "Grandmama" }));
		if (added.kind !== "saved") throw new Error(added.kind);
		const gift = await made1("morticia", { buyer: added.id, recipient: "Lurch", item: "Spice rack" });
		const budget = await call("/api/christmas/budgets", {
			as: "morticia",
			method: "PUT",
			body: { requestId: requestId(), year: 2026, buyer: added.id, cents: 500 },
		});
		expect(await budget.json()).toMatchObject({ kind: "saved" });
		const basis = await basisOf(added.id);
		expect(await (await archive("gomez", added.id, { basis: "old", archived: true })).json()).toMatchObject({
			kind: "stale",
		});
		expect(await (await archive("gomez", added.id, { basis, archived: true })).json()).toEqual({
			kind: "saved",
		});
		const after = christmasPage(await data("morticia"));
		expect(after.categories.find((c) => c.buyer === added.id)).toMatchObject({
			removed: true,
			giftCount: 1,
			budgetCents: 500,
		});
		expect(await saved("morticia", { buyer: added.id, item: "Broom" })).toMatchObject({
			kind: "refused",
			first: "buyer",
		});
		// The gift that has it can still be ticked.
		expect(
			await saved("morticia", {
				...christmasTickRequest(gift, "wrapped", true, parseIsoDate("2026-12-03")),
			}),
		).toMatchObject({ kind: "saved", change: "edited" });
		expect(
			await (await archive("gomez", added.id, { basis: await basisOf(added.id), archived: false })).json(),
		).toEqual({ kind: "saved" });
	});

	test("a renamed or unknown buyer on a card is checked too", async () => {
		const res = await call("/api/christmas/entries", {
			as: "gomez",
			method: "POST",
			body: {
				requestId: requestId(),
				year: 2026,
				entry: {
					list: "card",
					name: "Cousins",
					delivery: "email",
					address: null,
					fromBuyer: "nobody",
					note: null,
					sent: false,
				},
			},
		});
		expect(await res.json()).toMatchObject({ kind: "refused", first: "from" });
	});

	test("tagged Ledger lines count for a buyer's tag, and a Private line only for its owner", async () => {
		const added = await answerOf(await save("gomez", { name: "Pugsley", tag: "#kringle" }));
		if (added.kind !== "saved") throw new Error(added.kind);
		const entry = (id: string, date: string, cents: number, note: string, privateBy?: string) =>
			sql(
				`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, private_by, created_at, updated_at)
				 VALUES ('${id}', '${date}', ${String(cents)}, 'charged', 'typed', 0, '${note}', 'household', ${
						privateBy === undefined ? "NULL" : `'${privateBy}'`
					}, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
			);
		await entry("xm-1", "2026-03-04", -2_000, "Bows #kringle");
		await entry("xm-2", "2026-11-30", -900, "Surprise #kringle", "gomez");
		await entry("xm-3", "2025-12-20", -5_000, "Last year #kringle");
		expect((await data("gomez")).tagged?.[added.id]).toBe(2_900);
		expect((await data("morticia")).tagged?.[added.id]).toBe(2_000);
		expect((await data("morticia", 2025)).tagged?.[added.id]).toBe(5_000);
	});
});
