import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { dashboardSnapshotSchema } from "@home-budget/core/wire";
import { call, seedApi, type Who } from "./helpers.ts";

seedApi();

const put = (as: Who, body: unknown) => call("/api/dashboard/layout", { as, method: "PUT", body });
const snapshot = async (as: Who) =>
	dashboardSnapshotSchema.parse(await (await call("/api/snapshot/dashboard", { as })).json());
const stored = async (id: string): Promise<unknown> =>
	(await env.DB.prepare("SELECT dashboard_order AS o FROM people WHERE id = ?").bind(id).first())?.o;

const ORDER = [
	"chart",
	"verdict",
	"job-health",
	"tiles",
	"savings",
	"owed-to-family",
	"envelopes",
	"add-charge",
];

describe("PUT /api/dashboard/layout: each person's own order of the dashboard's cards", () => {
	test("starts with none: the snapshot has no order and the column is empty", async () => {
		expect((await snapshot("gomez")).dashboardOrder).toBeUndefined();
		expect(await stored("gomez")).toBeNull();
	});

	test("saves the order for the person who sent it, and gives it back in their snapshot only", async () => {
		const res = await put("gomez", { order: ORDER });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ kind: "saved", order: ORDER });
		expect((await snapshot("gomez")).dashboardOrder).toEqual(ORDER);
		// Morticia sees the app's own order, and her row is untouched.
		expect((await snapshot("morticia")).dashboardOrder).toBeUndefined();
		expect(await stored("morticia")).toBeNull();
	});

	test("a member saves her own, which the admin never sees", async () => {
		const mine = ["add-charge", "verdict"];
		expect((await put("morticia", { order: mine })).status).toBe(200);
		expect((await snapshot("morticia")).dashboardOrder).toEqual(mine);
		expect((await snapshot("gomez")).dashboardOrder).toEqual(ORDER);
	});

	test("saving the same order again writes the same thing", async () => {
		expect((await put("gomez", { order: ORDER })).status).toBe(200);
		expect(await stored("gomez")).toBe(JSON.stringify(ORDER));
	});

	test("an empty list puts the app's own order back", async () => {
		expect((await put("gomez", { order: [] })).status).toBe(200);
		expect(await stored("gomez")).toBeNull();
		expect((await snapshot("gomez")).dashboardOrder).toBeUndefined();
	});

	test("refuses a card that doesn't move, an unknown one, a repeat, a body with more in it, and what isn't a list", async () => {
		for (const body of [
			{ order: ["flags"] },
			{ order: ["needs-note"] },
			{ order: ["nope"] },
			{ order: ["chart", "chart"] },
			{ order: ["chart"], person: "morticia" },
			{ order: "chart" },
			{},
			{ order: [1] },
		]) {
			expect((await put("gomez", body)).status, JSON.stringify(body)).toBe(400);
		}
		expect(await stored("gomez")).toBeNull();
	});

	test("takes no one who isn't signed in, and nothing is read from the body about who it is for", async () => {
		expect((await put("nobody", { order: ORDER })).status).toBe(401);
		expect((await put("morticia", { order: ["tiles"], id: "gomez" })).status).toBe(400);
		expect(await stored("gomez")).toBeNull();
	});

	test("reads a stored value that isn't usable as no order, never as an error", async () => {
		for (const value of ["not json", '{"a":1}', '["nope","chart","chart"]']) {
			await env.DB.prepare("UPDATE people SET dashboard_order = ? WHERE id = 'gomez'").bind(value).run();
			const order = (await snapshot("gomez")).dashboardOrder;
			expect(order === undefined || order.join() === "chart").toBe(true);
		}
		await env.DB.prepare("UPDATE people SET dashboard_order = NULL WHERE id = 'gomez'").run();
	});
});
