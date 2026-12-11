import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { dashboardSnapshotSchema } from "@home-budget/core/wire";
import { call, seedApi, type Who } from "./helpers.ts";

seedApi();

const put = (as: Who, body: unknown) => call("/api/dashboard/layout", { as, method: "PUT", body });
const snapshot = async (as: Who) =>
	dashboardSnapshotSchema.parse(await (await call("/api/snapshot/dashboard", { as })).json());
const stored = async (id: string): Promise<unknown> =>
	(await env.DB.prepare("SELECT dashboard_layout AS l FROM people WHERE id = ?").bind(id).first())?.l;

const WIDE = [
	{ id: "chart", span: 2 },
	{ id: "verdict" },
	{ id: "tiles", tiles: ["checking", "mortgage"] },
	{ id: "savings", hidden: true },
];
const PHONE = [{ id: "verdict" }, { id: "owed-to-family" }, { id: "chart", chartDays: 30 }];

describe("PUT /api/dashboard/layout: each person's own layouts of the dashboard, one per screen", () => {
	test("starts with none: the snapshot has no layout and the column is empty", async () => {
		expect((await snapshot("gomez")).dashboardLayout).toBeUndefined();
		expect(await stored("gomez")).toBeNull();
	});

	test("saves the wide layout for the person who sent it, and gives it back in their snapshot only", async () => {
		const res = await put("gomez", { mode: "wide", entries: WIDE });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ kind: "saved", mode: "wide", entries: WIDE });
		expect((await snapshot("gomez")).dashboardLayout).toEqual({ wide: WIDE });
		expect((await snapshot("morticia")).dashboardLayout).toBeUndefined();
		expect(await stored("morticia")).toBeNull();
	});

	test("saving the phone layout leaves the wide one alone, and the other way round", async () => {
		expect((await put("gomez", { mode: "phone", entries: PHONE })).status).toBe(200);
		expect((await snapshot("gomez")).dashboardLayout).toEqual({ wide: WIDE, phone: PHONE });
		const wide = [{ id: "envelopes" }];
		expect((await put("gomez", { mode: "wide", entries: wide })).status).toBe(200);
		expect((await snapshot("gomez")).dashboardLayout).toEqual({ wide, phone: PHONE });
	});

	test("saving the same layout again writes the same thing", async () => {
		const before = await stored("gomez");
		expect((await put("gomez", { mode: "phone", entries: PHONE })).status).toBe(200);
		expect(await stored("gomez")).toBe(before);
	});

	test("a member saves her own, which the admin never sees", async () => {
		const mine = [{ id: "add-charge" }, { id: "verdict", span: 3 }];
		expect((await put("morticia", { mode: "wide", entries: mine })).status).toBe(200);
		expect((await snapshot("morticia")).dashboardLayout).toEqual({ wide: mine });
		expect((await snapshot("gomez")).dashboardLayout?.phone).toEqual(PHONE);
	});

	test("null puts the app's own layout back for that screen only; none left empties the column", async () => {
		expect((await put("gomez", { mode: "wide", entries: null })).status).toBe(200);
		expect((await snapshot("gomez")).dashboardLayout).toEqual({ phone: PHONE });
		expect((await put("gomez", { mode: "phone", entries: null })).status).toBe(200);
		expect((await snapshot("gomez")).dashboardLayout).toBeUndefined();
		expect(await stored("gomez")).toBeNull();
	});

	test("keeps the grid's places and heights additively: the same JSON column, nothing else changes", async () => {
		const placed = [
			{ id: "verdict", x: 0, y: 0 },
			{ id: "savings", x: 1, y: 4, h: 6 },
			{ id: "chart", span: 2, x: 0, y: 10, h: 20 },
			{ id: "owed-to-family", hidden: true },
		];
		const res = await put("gomez", { mode: "wide", entries: placed });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ kind: "saved", mode: "wide", entries: placed });
		expect((await snapshot("gomez")).dashboardLayout).toEqual({ wide: placed });
		expect(JSON.parse(String(await stored("gomez")))).toEqual({ wide: placed });
		// A list saved before the grid is still accepted and read back as it was.
		expect((await put("gomez", { mode: "wide", entries: WIDE })).status).toBe(200);
		expect((await snapshot("gomez")).dashboardLayout).toEqual({ wide: WIDE });
		expect((await put("gomez", { mode: "wide", entries: null })).status).toBe(200);
	});

	test("refuses a place or height that can't be a layout: off the grid, half a place, too tall or short, too wide a card", async () => {
		for (const entries of [
			[{ id: "savings", x: 3, y: 0 }],
			[{ id: "savings", x: 0 }],
			[{ id: "savings", y: 2 }],
			[{ id: "savings", x: -1, y: 0 }],
			[{ id: "savings", x: 0, y: 401 }],
			[{ id: "savings", x: 0.5, y: 0 }],
			[{ id: "savings", x: 2, y: 0, span: 2 }],
			[{ id: "chart", x: 2, y: 0 }],
			[{ id: "savings", h: 2 }],
			[{ id: "savings", h: 13 }],
			[{ id: "savings", h: 4.5 }],
		]) {
			expect((await put("gomez", { mode: "wide", entries })).status, JSON.stringify(entries)).toBe(400);
		}
		expect(await stored("gomez")).toBeNull();
	});

	test("refuses a card that doesn't move, an unknown one, a repeat, a width the card can't take, a bad tile or day count, an empty list, a body with more in it, and what isn't a list", async () => {
		for (const entries of [
			[{ id: "ask-bob" }],
			[{ id: "needs-note" }],
			[{ id: "nope" }],
			[{ id: "chart" }, { id: "chart" }],
			[{ id: "chart", span: 1 }],
			[{ id: "chart", span: 4 }],
			[{ id: "tiles", tiles: [] }],
			[{ id: "tiles", tiles: ["nope"] }],
			[{ id: "chart", chartDays: 45 }],
			[{ id: "chart", hidden: false }],
			[{ id: "chart", colour: "red" }],
			[],
			"chart",
			[1],
		]) {
			expect((await put("gomez", { mode: "wide", entries })).status, JSON.stringify(entries)).toBe(400);
		}
		for (const body of [
			{ entries: WIDE },
			{ mode: "tablet", entries: WIDE },
			{ mode: "wide" },
			{ mode: "wide", entries: WIDE, person: "morticia" },
			{},
		]) {
			expect((await put("gomez", body)).status, JSON.stringify(body)).toBe(400);
		}
		expect(await stored("gomez")).toBeNull();
	});

	test("takes no one who isn't signed in, and nothing is read from the body about who it is for", async () => {
		expect((await put("nobody", { mode: "wide", entries: WIDE })).status).toBe(401);
		expect((await put("morticia", { mode: "wide", entries: WIDE, id: "gomez" })).status).toBe(400);
		expect(await stored("gomez")).toBeNull();
	});

	test("two screens saved at the same moment both land (one statement each, neither overwrites the other)", async () => {
		const [a, b] = await Promise.all([
			put("gomez", { mode: "wide", entries: WIDE }),
			put("gomez", { mode: "phone", entries: PHONE }),
		]);
		expect([a.status, b.status]).toEqual([200, 200]);
		expect((await snapshot("gomez")).dashboardLayout).toEqual({ wide: WIDE, phone: PHONE });
		await Promise.all([
			put("gomez", { mode: "wide", entries: null }),
			put("gomez", { mode: "phone", entries: null }),
		]);
		expect((await snapshot("gomez")).dashboardLayout).toBeUndefined();
		expect(await stored("gomez")).toBeNull();
	});

	test("a tile listed twice is refused", async () => {
		const entries = [{ id: "tiles", tiles: ["checking", "checking"] }];
		expect((await put("gomez", { mode: "wide", entries })).status).toBe(400);
	});

	test("saving either screen retires the older single order, so Back to the usual layout can clear it", async () => {
		const oldOrder = ["chart", "verdict"];
		await env.DB.prepare("UPDATE people SET dashboard_order = ? WHERE id = 'gomez'")
			.bind(JSON.stringify(oldOrder))
			.run();
		expect((await snapshot("gomez")).dashboardOrder).toEqual(oldOrder);
		expect((await put("gomez", { mode: "wide", entries: null })).status).toBe(200);
		expect((await snapshot("gomez")).dashboardOrder).toBeUndefined();
		const row = await env.DB.prepare("SELECT dashboard_order AS o FROM people WHERE id = 'gomez'").first();
		expect(row?.o).toBeNull();
		// Another person's old order is theirs and stays.
		await env.DB.prepare("UPDATE people SET dashboard_order = ? WHERE id = 'morticia'")
			.bind(JSON.stringify(oldOrder))
			.run();
		expect((await put("gomez", { mode: "phone", entries: PHONE })).status).toBe(200);
		expect((await snapshot("morticia")).dashboardOrder).toEqual(oldOrder);
		await env.DB.prepare("UPDATE people SET dashboard_order = NULL, dashboard_layout = NULL").run();
	});

	test("a stored value that isn't JSON or isn't an object starts over on the next save", async () => {
		for (const value of ["not json", "[1,2]", '"text"', "7"]) {
			await env.DB.prepare("UPDATE people SET dashboard_layout = ? WHERE id = 'gomez'").bind(value).run();
			expect((await snapshot("gomez")).dashboardLayout).toBeUndefined();
			expect((await put("gomez", { mode: "phone", entries: PHONE })).status).toBe(200);
			expect((await snapshot("gomez")).dashboardLayout).toEqual({ phone: PHONE });
		}
		await env.DB.prepare("UPDATE people SET dashboard_layout = NULL WHERE id = 'gomez'").run();
	});

	test("reads a stored layout with parts the app doesn't know as what it does know", async () => {
		await env.DB.prepare("UPDATE people SET dashboard_layout = ? WHERE id = 'gomez'")
			.bind(
				JSON.stringify({
					wide: [{ id: "nope" }, { id: "chart", span: 1 }, { id: "savings", span: 2 }],
					phone: "no",
					other: 1,
				}),
			)
			.run();
		expect((await snapshot("gomez")).dashboardLayout).toEqual({
			wide: [{ id: "chart" }, { id: "savings", span: 2 }],
		});
		await env.DB.prepare("UPDATE people SET dashboard_layout = NULL WHERE id = 'gomez'").run();
	});
});
