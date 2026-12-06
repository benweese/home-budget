import { movementsPage } from "@home-budget/core";
import { MOVEMENT_GONE_WORDS, movementsSnapshotSchema } from "@home-budget/core/wire";
import { movementsSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

// The mock's Money movements table. The API source answers the same shapes; its own tests (fake fetch) are in
// api-data-source.test.ts, and the real Worker runs the same cases in apps/worker/test/api/money-movements.test.ts.

const admin = (movements?: "list" | "empty" | "problems") =>
	createMockDataSource({ as: "admin", ...(movements === undefined ? {} : { movements }) });

const NEW = { match: "Weekly treat", moneyOut: "savings out", requestId: "request-0001" } as const;

describe("reading", () => {
	it("starts with the usual table, which the wire schema accepts, and a fresh copy each time", async () => {
		const source = admin();
		const snapshot = await source.movementsSnapshot();
		expect(movementsSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(snapshot).toEqual(movementsSnapshot("list"));
		expect(await source.movementsSnapshot()).toEqual(snapshot);
	});

	it.each(["list", "empty", "problems"] as const)("?movements=%s starts that table", async (name) => {
		const options = mockOptionsFromSearch(`?movements=${name}`, true);
		expect(options.movements).toBe(name);
		expect(await createMockDataSource({ as: "admin", ...options }).movementsSnapshot()).toEqual(
			movementsSnapshot(name),
		);
	});

	it("the switch is ignored when mock mode is off or the word is unknown", () => {
		expect(mockOptionsFromSearch("?movements=empty", false)).toEqual({});
		expect(mockOptionsFromSearch("?movements=nonsense", true)).toEqual({});
	});

	it("a Member's calls reject 403 and the error scenario rejects with its words", async () => {
		const member = createMockDataSource({ as: "member" });
		for (const call of [
			() => member.movementsSnapshot(),
			() => member.saveMovement(NEW),
			() => member.removeMovement("movement-1", "request-0002"),
		]) {
			await expect(call()).rejects.toMatchObject({ name: "DataSourceError", status: 403 });
		}
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(down.movementsSnapshot()).rejects.toThrow("Can't reach the server right now.");
		await expect(down.saveMovement(NEW)).rejects.toThrow("Can't reach the server right now.");
		await expect(down.removeMovement("movement-1", "request-0003")).rejects.toThrow(
			"Can't reach the server right now.",
		);
	});
});

describe("saving", () => {
	it("adds a row, shows it on the next read, and answers the same to the same request id (written once)", async () => {
		const source = admin();
		const before = (await source.movementsSnapshot()).movements.length;
		const first = await source.saveMovement(NEW);
		expect(first).toEqual({ kind: "saved", id: "movement-new-1" });
		expect(await source.saveMovement(NEW)).toEqual(first);
		const after = (await source.movementsSnapshot()).movements;
		expect(after).toHaveLength(before + 1);
		expect(after.at(-1)).toEqual({ id: "movement-new-1", match: "Weekly treat", moneyOut: "savings out" });
	});

	it("changes the row named by id, keeping the others, and a missing row is gone", async () => {
		const source = admin();
		const result = await source.saveMovement({
			id: "movement-3",
			match: "to trust",
			moneyOut: "savings out",
			requestId: "request-0004",
		});
		expect(result).toEqual({ kind: "saved", id: "movement-3" });
		const rows = (await source.movementsSnapshot()).movements;
		expect(rows.find((r) => r.id === "movement-3")).toEqual({
			id: "movement-3",
			match: "to trust",
			moneyOut: "savings out",
		});
		expect(rows.find((r) => r.id === "movement-1")).toEqual({
			id: "movement-1",
			match: "borrow mortgage",
			moneyIn: "mortgage borrow",
		});
		expect(await source.saveMovement({ ...NEW, id: "movement-nope", requestId: "request-0005" })).toEqual({
			kind: "gone",
			message: MOVEMENT_GONE_WORDS,
		});
	});

	it("checks the form again on its own rows: a refusal carries core's words and writes nothing, and can be pressed again", async () => {
		const source = admin();
		const bad = { match: "TO  mortgage", moneyOut: "savings out", requestId: "request-0006" } as const;
		const refused = await source.saveMovement(bad);
		expect(refused).toMatchObject({ kind: "refused", first: "match" });
		expect(refused.kind === "refused" && refused.errors.match).toContain(
			'"to mortgage" already has these words',
		);
		expect((await source.movementsSnapshot()).movements).toHaveLength(7);
		// A refusal is not kept: the same id with a better form writes.
		expect(await source.saveMovement({ ...bad, match: "treat" })).toEqual({
			kind: "saved",
			id: "movement-new-1",
		});
	});

	it("keeps an allowance to money out and a person from the list", async () => {
		const source = admin();
		expect(
			await source.saveMovement({ match: "pocket", moneyOut: "allowance", requestId: "request-0007" }),
		).toMatchObject({ kind: "refused", first: "person" });
		expect(
			await source.saveMovement({
				match: "pocket",
				moneyIn: "allowance",
				moneyOut: "allowance",
				personId: "wednesday",
				requestId: "request-0008",
			}),
		).toMatchObject({ kind: "refused", first: "moneyIn" });
		expect(
			await source.saveMovement({
				match: "pocket",
				moneyOut: "allowance",
				personId: "wednesday",
				requestId: "request-0009",
			}),
		).toMatchObject({ kind: "saved" });
	});
});

describe("removing", () => {
	it("archives the row: it leaves the list and the matching, and is kept for a test to look at", async () => {
		const source = admin();
		expect(await source.removeMovement("movement-3", "request-0010")).toEqual({ kind: "removed" });
		expect((await source.movementsSnapshot()).movements.map((m) => m.id)).not.toContain("movement-3");
		expect(source.archivedMovements().map((m) => m.match)).toEqual(["to trust"]);
		// The words are free to use again.
		expect(
			await source.saveMovement({ match: "to trust", moneyOut: "hobby transfer", requestId: "request-0011" }),
		).toMatchObject({ kind: "saved" });
	});

	it("a repeat of the request answers the same and writes once; a row already gone, or never there, says so", async () => {
		const source = admin();
		expect(await source.removeMovement("movement-3", "request-0012")).toEqual({ kind: "removed" });
		expect(await source.removeMovement("movement-3", "request-0012")).toEqual({ kind: "removed" });
		expect(source.archivedMovements()).toHaveLength(1);
		for (const id of ["movement-3", "movement-nope"]) {
			expect(await source.removeMovement(id, `request-${id}`)).toEqual({
				kind: "gone",
				message: MOVEMENT_GONE_WORDS,
			});
		}
	});

	it("the page's list after a removal says one fewer", async () => {
		const source = admin();
		await source.removeMovement("movement-3", "request-0013");
		expect(movementsPage(await source.movementsSnapshot()).countText).toBe("6 money movements.");
	});
});
