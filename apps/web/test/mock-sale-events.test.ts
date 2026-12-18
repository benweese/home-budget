import { saleEventBasis } from "@home-budget/core";
import { saleEventSaveResultSchema, saleEventsPageSchema } from "@home-budget/core/wire";
import { describe, expect, it } from "vitest";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

// The mock's Sale events (MR-380 to MR-383). The Worker runs the same cases through its own tests.

let n = 0;
const rid = (): string => `sale-mock-${String(++n).padStart(4, "0")}`;
const NEW = {
	name: "Spider Silk Sale",
	tag: "silk-sale",
	start: "2026-12-04",
	end: "2026-12-06",
	budgetCents: 9000,
};

describe("the mock's sale events", () => {
	it("reads in every state: the usual list, nothing yet, and a member without the form's data", async () => {
		const list = saleEventsPageSchema.parse(await createMockDataSource({ as: "admin" }).saleEvents());
		expect(list.view.rows.map((r) => [r.name, r.status])).toEqual([
			["Cobweb Clearance", "active"],
			["Cyber Week", "active"],
			["Gnome Garden Sale", "upcoming"],
			["Black Friday", "closed"],
		]);
		expect(list.form?.events).toHaveLength(4);
		const empty = await createMockDataSource({ as: "admin", sales: "empty" }).saleEvents();
		expect(empty.view.state).toBe("empty");
		const member = await createMockDataSource({ as: "member" }).saleEvents();
		expect(member.form).toBeUndefined();
		expect(member.view.canEdit).toBe(false);
	});

	it("tells what is left, over and left over, from the tagged lines", async () => {
		const rows = (await createMockDataSource({ as: "admin" }).saleEvents()).view.rows;
		const by = (name: string) => rows.find((r) => r.name === name);
		expect(by("Cyber Week")?.figuresText).toBe("$75.00 left of $150.00");
		expect(by("Cobweb Clearance")?.warningText).toBe(
			"Over budget by $15.00. Nothing is stopped; this is only a heads-up.",
		);
		expect(by("Black Friday")?.leftoverText).toBe("Closed with $132.00 left over.");
		expect(by("Gnome Garden Sale")?.spentText).toBe("Nothing spent yet");
	});

	it("saves a new event once per request id and shows it", async () => {
		const source = createMockDataSource({ as: "admin" });
		const body = { requestId: rid(), ...NEW };
		const first = saleEventSaveResultSchema.parse(await source.saveSaleEvent(body));
		expect(first).toMatchObject({ kind: "saved", change: "created" });
		expect(await source.saveSaleEvent(body)).toEqual(first);
		expect(source.allSaleEvents()).toHaveLength(5);
		expect((await source.saleEvents()).view.rows.map((r) => r.name)).toContain("Spider Silk Sale");
	});

	it("refuses with core's words and keeps nothing", async () => {
		const source = createMockDataSource({ as: "admin" });
		const result = await source.saveSaleEvent({ requestId: rid(), ...NEW, tag: "groceries" });
		expect(result).toMatchObject({ kind: "refused", first: "tag" });
		expect(source.allSaleEvents()).toHaveLength(4);
		// A refusal can be pressed again: it wasn't kept.
		const again = await source.saveSaleEvent({ requestId: rid(), ...NEW });
		expect(again).toMatchObject({ kind: "saved" });
	});

	it("edits in place with the basis, and says stale or gone otherwise", async () => {
		const source = createMockDataSource({ as: "admin" });
		const row = (await source.saleEvents()).view.rows.find((r) => r.name === "Cyber Week");
		if (row === undefined) throw new Error("no row");
		const edit = {
			requestId: rid(),
			id: row.id,
			basis: row.basis,
			...row.fields,
			budgetCents: 20000,
		};
		expect(await source.saveSaleEvent(edit)).toEqual({ kind: "saved", id: row.id, change: "edited" });
		expect(source.allSaleEvents().find((e) => e.id === row.id)?.budgetCents).toBe(20000);
		expect(await source.saveSaleEvent({ ...edit, requestId: rid() })).toMatchObject({ kind: "stale" });
		expect(await source.saveSaleEvent({ ...edit, requestId: rid(), id: "sale-nope" })).toMatchObject({
			kind: "gone",
		});
		const fresh = source.allSaleEvents().find((e) => e.id === row.id);
		expect(fresh === undefined ? "" : saleEventBasis(fresh)).not.toBe(row.basis);
	});

	it("offers the events on now or coming to the tag pickers, once", async () => {
		const tags = (await createMockDataSource({ as: "admin" }).definedTags()).tags.map((t) => t.name);
		expect(tags).toEqual(expect.arrayContaining(["cyber-week", "cobweb-clearance", "gnome-sale"]));
		expect(tags).not.toContain("black-friday");
		expect(new Set(tags).size).toBe(tags.length);
	});

	it("rejects a member's save with 403, and every call when the server is down", async () => {
		const member = createMockDataSource({ as: "member" });
		await expect(member.saveSaleEvent({ requestId: rid(), ...NEW })).rejects.toMatchObject({ status: 403 });
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(down.saleEvents()).rejects.toBeInstanceOf(DataSourceError);
		await expect(down.saveSaleEvent({ requestId: rid(), ...NEW })).rejects.toBeInstanceOf(DataSourceError);
	});
});
