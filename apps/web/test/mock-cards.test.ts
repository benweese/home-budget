import { cardBasis, parseIsoDate, type CardRecord } from "@home-budget/core";
import {
	cardEndResultSchema,
	cardRemoveResultSchema,
	cardSaveResultSchema,
	cardsSnapshotSchema,
} from "@home-budget/core/wire";
import { cardRecords, cardsSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

// The mock's Cards table. The API source answers the same shapes; its own tests (fake fetch) are in api-data-source.test.ts, and
// the real Worker runs the same cases in apps/worker/test/api/cards.test.ts.

const admin = (cards?: "list" | "empty" | "problems") =>
	createMockDataSource({ as: "admin", ...(cards === undefined ? {} : { cards }) });

const NEW = { last4: "2468", owner: "gomez", notes: "", requestId: "request-0001" } as const;
const rowOf = async (source: ReturnType<typeof admin>, id: string): Promise<CardRecord> => {
	const found = (await source.cardsSnapshot()).cards.find((c) => c.id === id);
	if (found === undefined) throw new Error(`no row ${id}`);
	return found;
};

describe("reading", () => {
	it("starts with the usual table, which the wire schema accepts, and a fresh copy each time", async () => {
		const source = admin();
		const snapshot = await source.cardsSnapshot();
		expect(cardsSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(snapshot).toEqual(cardsSnapshot("list"));
		expect(await source.cardsSnapshot()).toEqual(snapshot);
	});

	it.each(["list", "empty", "problems"] as const)("?cards=%s starts that table", async (name) => {
		const options = mockOptionsFromSearch(`?cards=${name}`, true);
		expect(options.cards).toBe(name);
		expect(await createMockDataSource({ as: "admin", ...options }).cardsSnapshot()).toEqual(
			cardsSnapshot(name),
		);
	});

	it("the switch is ignored when mock mode is off or the word is unknown", () => {
		expect(mockOptionsFromSearch("?cards=empty", false)).toEqual({});
		expect(mockOptionsFromSearch("?cards=nonsense", true)).toEqual({});
	});

	it("a Member's calls reject 403 and the error scenario rejects with its words", async () => {
		const member = createMockDataSource({ as: "member" });
		const body = { requestId: "request-0002", basis: "x" };
		for (const call of [
			() => member.cardsSnapshot(),
			() => member.saveCard(NEW),
			() => member.endCard("card-1", { ...body, on: null }),
			() => member.removeCard("card-1", body),
		]) {
			await expect(call()).rejects.toMatchObject({ name: "DataSourceError", status: 403 });
		}
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(down.cardsSnapshot()).rejects.toThrow("Can't reach the server right now.");
		await expect(down.saveCard(NEW)).rejects.toThrow("Can't reach the server right now.");
		await expect(down.endCard("card-1", { ...body, on: null })).rejects.toThrow(
			"Can't reach the server right now.",
		);
		await expect(down.removeCard("card-1", body)).rejects.toThrow("Can't reach the server right now.");
	});
});

describe("saving", () => {
	it("a new row gets a new id and shows on the next read; the people and words stay as seeded", async () => {
		const source = admin();
		const before = await source.cardsSnapshot();
		const result = await source.saveCard(NEW);
		expect(cardSaveResultSchema.safeParse(result).success).toBe(true);
		expect(result).toEqual({ kind: "saved", id: "card-new-1", change: "created" });
		const after = await source.cardsSnapshot();
		expect(after.cards).toHaveLength(before.cards.length + 1);
		expect(after.cards.at(-1)).toEqual({ id: "card-new-1", last4: "2468", owner: "gomez", notes: "" });
		expect(after.people).toEqual(before.people);
		expect(after.words).toEqual(before.words);
		const second = await source.saveCard({ ...NEW, last4: "3579", requestId: "request-0002" });
		expect(second).toEqual({ kind: "saved", id: "card-new-2", change: "created" });
	});

	it("the same request id answers the same and writes once", async () => {
		const source = admin();
		const first = await source.saveCard(NEW);
		expect(await source.saveCard(NEW)).toEqual(first);
		expect((await source.cardsSnapshot()).cards.filter((c) => c.last4 === "2468")).toHaveLength(1);
	});

	it("a change in place keeps the row's id; nothing different says same", async () => {
		const source = admin();
		const row = await rowOf(source, "card-1");
		const body = { id: "card-1", basis: cardBasis(row), last4: row.last4, owner: row.owner, notes: "Pinned" };
		expect(await source.saveCard({ ...body, requestId: "request-0003" })).toEqual({
			kind: "saved",
			id: "card-1",
			change: "edited",
		});
		expect((await rowOf(source, "card-1")).notes).toBe("Pinned");
		const again = { ...body, basis: cardBasis(await rowOf(source, "card-1")), requestId: "request-0004" };
		expect(await source.saveCard(again)).toEqual({ kind: "saved", id: "card-1", change: "same" });
	});

	it("a form core refuses comes back refused with core's words, and writes nothing; the same id can be pressed again", async () => {
		const source = admin();
		const bad = { ...NEW, last4: "12", owner: "" };
		const refused = await source.saveCard(bad);
		expect(refused).toMatchObject({ kind: "refused", first: "last4" });
		if (refused.kind === "refused") expect(Object.keys(refused.errors)).toEqual(["last4", "owner"]);
		expect((await source.cardsSnapshot()).cards).toEqual(cardsSnapshot("list").cards);
		expect(await source.saveCard({ ...NEW })).toMatchObject({ kind: "saved" });
	});

	it("days that overlap another row for the same card are refused on the card field", async () => {
		const source = admin();
		const result = await source.saveCard({ ...NEW, last4: "1313", requestId: "request-0005" });
		expect(result).toMatchObject({ kind: "refused", first: "last4" });
	});

	it("a row that changed since it was read is stale, and one that isn't there is gone", async () => {
		const source = admin();
		const row = await rowOf(source, "card-1");
		const body = { id: "card-1", basis: cardBasis(row), last4: row.last4, owner: row.owner, notes: "A" };
		await source.saveCard({ ...body, requestId: "request-0006" });
		const stale = await source.saveCard({ ...body, notes: "B", requestId: "request-0007" });
		expect(stale.kind).toBe("stale");
		const gone = await source.saveCard({ ...body, id: "card-99", requestId: "request-0008" });
		expect(gone.kind).toBe("gone");
		expect((await rowOf(source, "card-1")).notes).toBe("A");
	});
});

describe("ending", () => {
	it("ends a row on a day, and a second press with the same words says nothing changed", async () => {
		const source = admin();
		const row = await rowOf(source, "card-1");
		const first = await source.endCard("card-1", {
			requestId: "request-0010",
			basis: cardBasis(row),
			on: parseIsoDate("2026-12-31"),
		});
		expect(cardEndResultSchema.safeParse(first).success).toBe(true);
		expect(first).toEqual({ kind: "ended", on: parseIsoDate("2026-12-31"), same: false });
		expect((await rowOf(source, "card-1")).to).toBe("2026-12-31");
		const basis = cardBasis(await rowOf(source, "card-1"));
		expect(
			await source.endCard("card-1", { requestId: "request-0011", basis, on: parseIsoDate("2026-12-31") }),
		).toEqual({
			kind: "ended",
			on: parseIsoDate("2026-12-31"),
			same: true,
		});
	});

	it("No last day clears it, and the same request id answers the same and writes once", async () => {
		const source = admin();
		const row = await rowOf(source, "card-2");
		expect(row.to).toBe("2026-09-30");
		const body = { requestId: "request-0012", basis: cardBasis(row), on: null } as const;
		const first = await source.endCard("card-2", body);
		expect(first).toEqual({ kind: "ended", on: null, same: false });
		expect((await rowOf(source, "card-2")).to).toBeUndefined();
		expect(await source.endCard("card-2", body)).toEqual(first);
	});

	it("is refused before the first day, and when the days would overlap another row, in core's words", async () => {
		const source = admin();
		const third = await rowOf(source, "card-3");
		const before = await source.endCard("card-3", {
			requestId: "request-0013",
			basis: cardBasis(third),
			on: parseIsoDate("2026-09-01"),
		});
		expect(before).toEqual({ kind: "refused", message: "It can't end before it starts (Oct 1, 2026)." });
		// Two rows for one card that meet on a day: clearing the first one's last day would make them overlap.
		const early = await source.saveCard({
			...NEW,
			to: parseIsoDate("2026-12-09"),
			requestId: "request-0014",
		});
		await source.saveCard({ ...NEW, from: parseIsoDate("2026-12-10"), requestId: "request-0015" });
		const first = await rowOf(source, early.kind === "saved" ? early.id : "none");
		const overlap = await source.endCard(first.id, {
			requestId: "request-0018",
			basis: cardBasis(first),
			on: null,
		});
		expect(overlap).toEqual({
			kind: "refused",
			message:
				"Its days would still overlap another row for this card (From Dec 10, 2026, still in use). End or change that one first.",
		});
		expect((await rowOf(source, first.id)).to).toBe("2026-12-09");
	});

	it("a changed row is stale and a missing row is gone", async () => {
		const source = admin();
		const row = await rowOf(source, "card-1");
		const stale = await source.endCard("card-1", {
			requestId: "request-0016",
			basis: `${cardBasis(row)} `,
			on: null,
		});
		expect(stale.kind).toBe("stale");
		const gone = await source.endCard("card-99", { requestId: "request-0017", basis: "x", on: null });
		expect(gone.kind).toBe("gone");
	});
});

describe("removing", () => {
	it("archives the row: it leaves the list, nothing is deleted, and the same request id writes once", async () => {
		const source = admin();
		const row = await rowOf(source, "card-2");
		const body = { requestId: "request-0020", basis: cardBasis(row) };
		const result = await source.removeCard("card-2", body);
		expect(cardRemoveResultSchema.safeParse(result).success).toBe(true);
		expect(result).toEqual({ kind: "removed" });
		expect((await source.cardsSnapshot()).cards.map((c) => c.id)).not.toContain("card-2");
		expect(source.archivedCards().map((c) => c.id)).toEqual(["card-2"]);
		expect(await source.removeCard("card-2", body)).toEqual({ kind: "removed" });
		expect(source.archivedCards()).toHaveLength(1);
	});

	it("a changed row is stale, and one that is gone says so", async () => {
		const source = admin();
		const stale = await source.removeCard("card-1", { requestId: "request-0021", basis: "not what it was" });
		expect(stale.kind).toBe("stale");
		const gone = await source.removeCard("card-99", { requestId: "request-0022", basis: "x" });
		expect(gone.kind).toBe("gone");
		expect(source.archivedCards()).toEqual([]);
		expect((await source.cardsSnapshot()).cards).toEqual(cardRecords());
	});
});
