import { parseIsoDate, recurringBasis, recurringFormCheck, recurringFormFor } from "@home-budget/core";
import {
	recurringEndResultSchema,
	recurringRemoveResultSchema,
	recurringSaveResultSchema,
	recurringSnapshotSchema,
	type RecurringSaveBody,
} from "@home-budget/core/wire";
import { recurringSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch } from "../src/data/mock-options.ts";

// The mock's Recurring items table. The API source answers the same shapes; its own tests (fake fetch) are in
// api-data-source.test.ts, and the real Worker's are in the Worker's own tests.

const day = parseIsoDate;
const admin = (recurring?: "list" | "empty" | "problems" | "history") =>
	createMockDataSource({ as: "admin", ...(recurring === undefined ? {} : { recurring }) });

/** A new monthly item, as the page sends it. */
const NEW: RecurringSaveBody = {
	requestId: "request-0001",
	name: "Cobweb dusting",
	amountCents: -4_500,
	kind: "flex",
	schedule: { unit: "month", every: 1, day: 12, start: day("2026-12-03"), shift: "none" },
};

/** The body a form for `id` would send once `change` has been typed. */
async function bodyFor(
	source: ReturnType<typeof admin>,
	id: string,
	requestId: string,
	change: Partial<Record<"name" | "amount" | "effective" | "end", string>>,
): Promise<RecurringSaveBody> {
	const snapshot = await source.recurringSnapshot();
	const row = snapshot.items.find((i) => i.id === id);
	if (row === undefined) throw new Error(`no ${id}`);
	const checked = recurringFormCheck(snapshot, { ...recurringFormFor(row, snapshot.today), ...change });
	if (!checked.ok) throw new Error(`form not good: ${JSON.stringify(checked.errors)}`);
	return { ...checked.request, requestId };
}

describe("reading", () => {
	it("starts with the usual table, which the wire schema accepts, and a fresh copy each time", async () => {
		const source = admin();
		const snapshot = await source.recurringSnapshot();
		expect(recurringSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(snapshot).toEqual(recurringSnapshot("list"));
		expect(await source.recurringSnapshot()).toEqual(snapshot);
	});

	it.each(["list", "empty", "problems", "history"] as const)(
		"?recurring=%s starts that table",
		async (name) => {
			const options = mockOptionsFromSearch(`?recurring=${name}`, true);
			expect(options.recurring).toBe(name);
			expect(await createMockDataSource({ as: "admin", ...options }).recurringSnapshot()).toEqual(
				recurringSnapshot(name),
			);
		},
	);

	it("the switch is ignored when mock mode is off or the word is unknown", () => {
		expect(mockOptionsFromSearch("?recurring=empty", false)).toEqual({});
		expect(mockOptionsFromSearch("?recurring=nonsense", true)).toEqual({});
	});

	it("a Member's calls reject 403 and the error scenario rejects with its words", async () => {
		const member = createMockDataSource({ as: "member" });
		for (const call of [
			() => member.recurringSnapshot(),
			() => member.saveRecurring(NEW),
			() => member.endRecurring("recurring-002", "request-0002", "basis", day("2026-12-31")),
			() => member.endRecurring("recurring-002", "request-0003", "basis", null),
			() => member.removeRecurring("recurring-002", "request-0003", "basis"),
		]) {
			await expect(call()).rejects.toMatchObject({ name: "DataSourceError", status: 403 });
		}
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(down.recurringSnapshot()).rejects.toThrow("Can't reach the server right now.");
		await expect(down.saveRecurring(NEW)).rejects.toThrow("Can't reach the server right now.");
		await expect(down.endRecurring("recurring-002", "r", "b", day("2026-12-31"))).rejects.toThrow(
			"Can't reach the server right now.",
		);
		await expect(down.removeRecurring("recurring-002", "r", "b")).rejects.toThrow(
			"Can't reach the server right now.",
		);
	});
});

describe("saving", () => {
	it("a new item gets a new id, shows on the next read, and writes once for the same request id", async () => {
		const source = admin();
		const before = await source.recurringSnapshot();
		const result = await source.saveRecurring(NEW);
		expect(recurringSaveResultSchema.safeParse(result).success).toBe(true);
		expect(result).toEqual({ kind: "saved", id: "recurring-new-1", change: "created" });
		expect(await source.saveRecurring(NEW)).toEqual(result);
		const after = await source.recurringSnapshot();
		expect(after.items).toHaveLength(before.items.length + 1);
		expect(after.items.at(-1)).toMatchObject({
			id: "recurring-new-1",
			name: "Cobweb dusting",
			entriesAhead: 0,
		});
		expect(
			(await source.saveRecurring({ ...NEW, requestId: "request-0002", name: "Hearse wash" })).kind,
		).toBe("saved");
		expect((await source.recurringSnapshot()).items.at(-1)?.id).toBe("recurring-new-2");
	});

	it("a name-only change edits the row where it is, and keeps its entries and its set-aside mark", async () => {
		const source = admin();
		const body = await bodyFor(source, "recurring-003", "request-0003", { name: "Mortgage reserve" });
		expect(await source.saveRecurring(body)).toEqual({
			kind: "saved",
			id: "recurring-003",
			change: "edited",
		});
		const row = (await source.recurringSnapshot()).items.find((i) => i.id === "recurring-003");
		expect(row).toMatchObject({ name: "Mortgage reserve", entriesAhead: 2, setAside: true });
	});

	it("a new amount on a running item ends the old row the day before and starts a new row that day", async () => {
		const source = admin();
		const body = await bodyFor(source, "recurring-004", "request-0004", {
			amount: "250.00",
			effective: "2026-12-10",
		});
		const result = await source.saveRecurring(body);
		expect(result).toEqual({
			kind: "saved",
			id: "recurring-new-1",
			change: "changed",
			endedOn: "2026-12-09",
		});
		const items = (await source.recurringSnapshot()).items;
		expect(items.find((i) => i.id === "recurring-004")?.schedule.end).toBe("2026-12-09");
		expect(items.find((i) => i.id === "recurring-new-1")).toMatchObject({
			amountCents: -25_000,
			schedule: { start: "2026-12-10" },
		});
		expect(await source.saveRecurring(body)).toEqual(result);
		expect((await source.recurringSnapshot()).items).toHaveLength(items.length);
	});

	it("saving what is already there says same and writes nothing", async () => {
		const source = admin();
		const body = await bodyFor(source, "recurring-005", "request-0005", {});
		expect(await source.saveRecurring(body)).toEqual({ kind: "saved", id: "recurring-005", change: "same" });
		expect(await source.recurringSnapshot()).toEqual(recurringSnapshot("list"));
	});

	it("a form that isn't good comes back refused with core's words, and nothing is written", async () => {
		const source = admin();
		const result = await source.saveRecurring({ ...NEW, name: "  ", amountCents: 0 });
		expect(recurringSaveResultSchema.safeParse(result).success).toBe(true);
		expect(result).toMatchObject({ kind: "refused", first: "name" });
		expect(await source.recurringSnapshot()).toEqual(recurringSnapshot("list"));
		// A refusal is not remembered: the same request id may be sent again with a good form.
		expect((await source.saveRecurring({ ...NEW, name: "Hearse wash" })).kind).toBe("saved");
	});

	it("an item that changed since the page read it is stale, and one that isn't there is gone", async () => {
		const source = admin();
		const body = await bodyFor(source, "recurring-005", "request-0006", { name: "Crypt cover" });
		await source.saveRecurring(
			await bodyFor(source, "recurring-005", "request-0007", { name: "Crypt policy" }),
		);
		const stale = await source.saveRecurring(body);
		expect(stale).toMatchObject({ kind: "stale" });
		const gone = await source.saveRecurring({ ...body, requestId: "request-0008", id: "recurring-404" });
		expect(gone).toMatchObject({ kind: "gone" });
	});
});

describe("ending and removing", () => {
	it("End sets the last day, shows on the next read, and answers the same for the same request id", async () => {
		const source = admin();
		const row = (await source.recurringSnapshot()).items.find((i) => i.id === "recurring-007");
		if (row === undefined) throw new Error("no row");
		const basis = recurringBasis(row);
		const result = await source.endRecurring("recurring-007", "request-0010", basis, day("2026-12-31"));
		expect(recurringEndResultSchema.safeParse(result).success).toBe(true);
		expect(result).toEqual({ kind: "ended", on: "2026-12-31", same: false });
		expect(await source.endRecurring("recurring-007", "request-0010", basis, day("2026-12-31"))).toEqual(
			result,
		);
		expect((await source.recurringSnapshot()).items.find((i) => i.id === "recurring-007")?.schedule.end).toBe(
			"2026-12-31",
		);
	});

	it("End on the day it already ends says same; a day before the start is refused; a changed row is stale; a missing one is gone", async () => {
		const source = admin("history");
		const old = (await source.recurringSnapshot()).items.find((i) => i.id === "recurring-004");
		if (old === undefined) throw new Error("no row");
		const basis = recurringBasis(old);
		expect(await source.endRecurring("recurring-004", "request-0011", basis, day("2026-10-31"))).toEqual({
			kind: "ended",
			on: "2026-10-31",
			same: true,
		});
		expect(
			await source.endRecurring("recurring-004", "request-0012", basis, day("2025-12-31")),
		).toMatchObject({
			kind: "refused",
		});
		expect(
			await source.endRecurring("recurring-004", "request-0013", "old basis", day("2026-12-31")),
		).toMatchObject({
			kind: "stale",
		});
		expect(
			await source.endRecurring("recurring-404", "request-0014", basis, day("2026-12-31")),
		).toMatchObject({
			kind: "gone",
		});
	});

	it("No end clears the last day, answers the same for the same request id, and a row that is already open is no change", async () => {
		const source = admin();
		const find = async (id: string) => (await source.recurringSnapshot()).items.find((i) => i.id === id);
		const first = await find("recurring-007");
		if (first === undefined) throw new Error("no row");
		await source.endRecurring("recurring-007", "request-0020", recurringBasis(first), day("2026-12-31"));
		const ended = await find("recurring-007");
		if (ended === undefined) throw new Error("no row");
		expect(ended.schedule.end).toBe("2026-12-31");
		const basis = recurringBasis(ended);
		const result = await source.endRecurring("recurring-007", "request-0021", basis, null);
		expect(recurringEndResultSchema.safeParse(result).success).toBe(true);
		expect(result).toEqual({ kind: "ended", on: null, same: false });
		expect(await source.endRecurring("recurring-007", "request-0021", basis, null)).toEqual(result);
		const cleared = await find("recurring-007");
		expect(cleared).toEqual(first);
		expect("end" in (cleared?.schedule ?? { end: 1 })).toBe(false);
		const open = await source.endRecurring(
			"recurring-007",
			"request-0022",
			recurringBasis(cleared ?? first),
			null,
		);
		expect(open).toEqual({ kind: "ended", on: null, same: true });
	});

	it("No end is refused for a row a new rule took over from, stale for an old basis and gone for a missing row", async () => {
		const source = admin("history");
		const old = (await source.recurringSnapshot()).items.find((i) => i.id === "recurring-004");
		if (old === undefined) throw new Error("no row");
		const refused = await source.endRecurring("recurring-004", "request-0023", recurringBasis(old), null);
		expect(refused).toMatchObject({ kind: "refused" });
		expect((await source.recurringSnapshot()).items.find((i) => i.id === "recurring-004")?.schedule.end).toBe(
			"2026-10-31",
		);
		expect(await source.endRecurring("recurring-004", "request-0024", "old basis", null)).toMatchObject({
			kind: "stale",
		});
		expect(await source.endRecurring("recurring-404", "request-0025", "x", null)).toMatchObject({
			kind: "gone",
		});
	});

	it("Remove archives the row (it leaves the list, nothing is deleted), once for the same request id", async () => {
		const source = admin();
		const row = (await source.recurringSnapshot()).items.find((i) => i.id === "recurring-006");
		if (row === undefined) throw new Error("no row");
		const basis = recurringBasis(row);
		const result = await source.removeRecurring("recurring-006", "request-0015", basis);
		expect(recurringRemoveResultSchema.safeParse(result).success).toBe(true);
		expect(result).toEqual({ kind: "removed" });
		expect(await source.removeRecurring("recurring-006", "request-0015", basis)).toEqual(result);
		expect((await source.recurringSnapshot()).items.some((i) => i.id === "recurring-006")).toBe(false);
		expect(source.archivedRecurring().map((r) => r.id)).toEqual(["recurring-006"]);
		expect(await source.removeRecurring("recurring-006", "request-0016", basis)).toMatchObject({
			kind: "gone",
		});
	});

	it("Remove on a changed row is stale and leaves the row where it is", async () => {
		const source = admin();
		const result = await source.removeRecurring("recurring-006", "request-0017", "old basis");
		expect(result).toMatchObject({ kind: "stale" });
		expect(source.archivedRecurring()).toEqual([]);
		expect((await source.recurringSnapshot()).items.some((i) => i.id === "recurring-006")).toBe(true);
	});
});
