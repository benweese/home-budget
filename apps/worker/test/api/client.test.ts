import { describe, expect, expectTypeOf, test } from "vitest";
import type { InferResponseType } from "hono/client";
import { client, ok, seedApi } from "./helpers.ts";

seedApi();

// The `AppType` apps/web builds its typed client from. These checks keep the exported types honest: the client is
// typed from the same route definitions the Worker runs, so a response shape can't drift from what is served.
describe("Hono RPC types (AppType)", () => {
	test("the client reaches the routes by path and the answers carry the route's own types", async () => {
		const c = client("morticia");
		const res = await c.api.entries.$get({ query: { status: "posted,pending", needsNote: "false" } });
		const body = ok(res, await res.json());
		const first = body.entries.at(0);
		expect(first?.id).toBe("entry-001");
		expectTypeOf(body.entries).items.toHaveProperty("amountCents").toBeNumber();
		expectTypeOf(body.entries).items.toHaveProperty("locked").toBeBoolean();
		expectTypeOf(body.entries).items.toHaveProperty("parts").toBeArray();
	});

	test("a role's answer type is one type: the Member's job-health line is a subset of the Admin's", () => {
		type Health = Extract<
			InferResponseType<ReturnType<typeof client>["api"]["job-health"]["$get"]>,
			{ reconcileLink: unknown }
		>;
		expectTypeOf<Health>().toHaveProperty("reconcileLink");
		expectTypeOf<Health["reconcileLink"]["enabled"]>().toBeBoolean();
	});

	test("the dashboard's widgets are a union the web app can switch on", async () => {
		const res = await client("gomez").api.dashboard.$get({ query: {} });
		const { widgets } = ok(res, await res.json());
		for (const widget of widgets) {
			if (widget.id === "mortgage") expectTypeOf(widget.data.potCents).toBeNumber();
			if (widget.id === "verdict")
				expectTypeOf(widget.data.status).toEqualTypeOf<"ok" | "tight" | "overdrawn">();
		}
		expect(widgets.length).toBeGreaterThan(0);
	});
});
