import { describe, expect, test } from "vitest";
import app from "../../src/index.ts";
import { ADMIN_ACTION_NAMES, ADMIN_ACTIONS, API_ROUTES, permissionsFor } from "../../src/api/access.ts";
import { call, client, ok, refused, seedApi } from "./helpers.ts";

seedApi();

const fill = (path: string): string =>
	path.replace(":id", "groceries").replace(":key", "cushion").replace(":date", "2026-12-03");

const adminRoutes = API_ROUTES.flatMap((route) => (route.access === "admin" ? [route] : []));
// A read that names one row has no row here: its test seeds one and calls it as both roles (receipts.test.ts).
const anyRoutes = API_ROUTES.flatMap((route) =>
	route.access === "any" && route.method === "GET" && !route.path.includes(":") ? [route] : [],
);
// The writes the two pages need: any signed-in person, with a body (see pages-write.test.ts).
const pageWrites = API_ROUTES.flatMap((route) =>
	route.access === "any" && route.method !== "GET" ? [route] : [],
);

describe("the route table lists every route, and only real ones", () => {
	test("every registered route is in API_ROUTES and every row has a route", () => {
		// A route with guards or validators is one entry per handler.
		const registered = [
			...new Set(app.routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path}`)),
		].sort();
		const listed = API_ROUTES.map((r) => `${r.method} ${r.path}`).sort();
		expect(registered).toEqual(listed);
	});

	test("no route hides behind an app.all(): the ALL entries are middleware on wildcards only", () => {
		const wildcards = app.routes.filter((r) => r.method === "ALL").map((r) => r.path);
		expect(wildcards.length).toBeGreaterThan(0);
		for (const path of wildcards) expect(path, path).toMatch(/\*$/);
	});

	test("every admin action is guarded by at least one read route or write stub", () => {
		for (const action of ADMIN_ACTION_NAMES) {
			expect(
				adminRoutes.some((r) => r.action === action),
				action,
			).toBe(true);
		}
		// The things the plan names that are still stubs, each with a guarded write path too (aliases is built: see aliases.test.ts; so is the weekly amount write: see weekly-amount.test.ts; so are Cards, Settings and Recurring: see cards.test.ts, settings.test.ts and recurring.test.ts).
		for (const action of ["simplefin", "unlock"] as const) {
			expect(
				adminRoutes.some((r) => r.action === action && r.stub === true),
				action,
			).toBe(true);
		}
	});

	test("permissionsFor: an Admin may do everything, a Member nothing on the list", () => {
		for (const action of ADMIN_ACTION_NAMES) {
			expect(permissionsFor("admin")[action]).toBe(true);
			expect(permissionsFor("member")[action]).toBe(false);
		}
	});
});

describe("a Member is refused (403) on every Admin-only route", () => {
	test.each(adminRoutes.map((r) => [`${r.method} ${r.path}`, r] as const))("%s", async (_name, route) => {
		const res = await call(fill(route.path), { as: "morticia", method: route.method });
		const answer = await refused(res);
		expect(answer).toMatchObject({ status: 403, code: "forbidden" });
		expect(answer.message).toBe(`Only an Admin can ${ADMIN_ACTIONS[route.action]}.`);
	});

	test("the refusal says nothing about the request's inputs: a bad parameter is still 403", async () => {
		const res = await call("/api/days/not-a-date/unlock", { as: "morticia", method: "POST" });
		expect((await refused(res)).status).toBe(403);
		const admin = await call("/api/days/not-a-date/unlock", { as: "gomez", method: "POST" });
		expect(await refused(admin)).toMatchObject({ status: 400, code: "invalid_request" });
	});

	test("a refused read returns no data at all", async () => {
		const res = await call("/api/settings", { as: "morticia" });
		expect(Object.keys(await res.json())).toEqual(["error"]);
	});
});

describe("the refusals the plan names, one by one", () => {
	const member = async (method: string, path: string) =>
		refused(await call(path, { as: "morticia", method }));

	test("Settings", async () => {
		expect((await member("GET", "/api/settings")).message).toBe("Only an Admin can see or change Settings.");
		expect((await member("PUT", "/api/settings/cushion")).status).toBe(403);
	});

	test("the Reconcile page", async () => {
		expect((await member("GET", "/api/reconcile")).message).toBe(
			"Only an Admin can open the Reconcile page.",
		);
		expect((await member("GET", "/api/reconcile?run=run-001")).status).toBe(403);
	});

	test("changing an envelope is open to a Member (MR-132), and opens no other envelope route", async () => {
		// The Envelopes page's data and its three writes are `any`: an empty body is a 400, never a 403.
		expect((await call("/api/envelope-editor", { as: "morticia" })).status).toBe(200);
		for (const path of [
			"/api/envelope-editor",
			"/api/envelope-editor/fester/close",
			"/api/envelope-editor/fester/reopen",
		]) {
			const res = await call(path, { as: "morticia", method: "POST", body: {} });
			expect(res.status, path).toBe(400);
		}
		// A fund's money (back from savings, a check back, a correction and its Undo) stays the Admin's (MR-135, MR-138): refused
		// before the body is read.
		for (const path of [
			"/api/envelope-editor/fester/fund-money",
			"/api/envelope-editor/fester/fund-correction",
			"/api/envelope-editor/fester/fund-correction/fcor-none/undo",
		]) {
			const answer = await member("POST", path);
			expect(answer.status, path).toBe(403);
			expect(answer.message).toBe(
				"Only an Admin can change a fund's money: money back from savings, giving money back, or correcting what it has left.",
			);
		}
		// Everything else about envelopes is still the Admin's: the weekly amounts' read and write, and closing a weekly envelope for the week.
		const others = API_ROUTES.filter(
			(r) => r.path.startsWith("/api/envelope") && !r.path.startsWith("/api/envelope-editor"),
		);
		expect(others.map((r) => `${r.method} ${r.path} ${r.access}`).sort()).toEqual([
			"GET /api/envelopes any",
			"GET /api/envelopes/:id/weekly-amounts admin",
			"POST /api/envelope-moves any",
			"POST /api/envelopes/:id/close-week admin",
			"POST /api/envelopes/:id/reopen-week admin",
			"PUT /api/envelopes/:id/weekly-amounts admin",
		]);
	});

	test("the recurring, alias, card and money-movement editors", async () => {
		for (const path of ["/api/recurring", "/api/aliases", "/api/cards", "/api/money-movements"]) {
			expect((await member("GET", path)).status, `GET ${path}`).toBe(403);
			expect((await member("POST", path)).status, `POST ${path}`).toBe(403);
		}
	});

	test("Pull now", async () => {
		expect((await member("POST", "/api/reconcile/pull")).status).toBe(403);
	});

	test("SimpleFIN", async () => {
		expect((await member("GET", "/api/simplefin")).status).toBe(403);
		expect((await member("POST", "/api/simplefin/token")).status).toBe(403);
		expect((await member("POST", "/api/simplefin/test")).status).toBe(403);
		expect((await member("DELETE", "/api/simplefin")).status).toBe(403);
	});

	test("unlocking an entry or a day, and locking an entry again", async () => {
		expect((await member("POST", "/api/entries/entry-001/unlock")).status).toBe(403);
		expect((await member("POST", "/api/entries/entry-001/relock")).status).toBe(403);
		expect((await member("POST", "/api/days/2026-12-01/unlock")).status).toBe(403);
	});

	test("weekly envelope amounts", async () => {
		expect((await member("GET", "/api/envelopes/groceries/weekly-amounts")).status).toBe(403);
		expect((await member("PUT", "/api/envelopes/groceries/weekly-amounts")).status).toBe(403);
		expect((await member("POST", "/api/envelopes/groceries/close-week")).status).toBe(403);
		expect((await member("POST", "/api/envelopes/groceries/reopen-week")).status).toBe(403);
	});
});

describe("an Admin passes the same routes", () => {
	test.each(adminRoutes.map((r) => [`${r.method} ${r.path}`, r] as const))("%s", async (_name, route) => {
		// The dev tick only takes a moment near the real time (see routes/dev-jobs.ts).
		const isTick = route.path === "/api/dev/run-jobs";
		const now = isTick ? new Date().toISOString() : undefined;
		const res = await call(fill(route.path), {
			as: "gomez",
			method: route.method,
			...(now === undefined ? {} : { now }),
		});
		// Reads answer; a write that isn't built yet says so (501) and writes nothing; a built write reads its body (400 when empty); the dev tick needs no body.
		// (Disconnecting SimpleFIN takes no body and answers 200 whether or not anything was stored.)
		const takesNoBody =
			isTick ||
			route.path === "/api/reconcile/pull" ||
			// Its body is only an optional cursor: with none it is the first batch (no model is bound in this test: "unavailable").
			route.path === "/api/aliases/cleanup-proposal" ||
			(route.method === "DELETE" && route.path === "/api/simplefin");
		expect(res.status).toBe(route.stub === true ? 501 : route.method === "GET" || takesNoBody ? 200 : 400);
		if (route.stub === true) {
			expect(await refused(res)).toMatchObject({ code: "not_implemented", message: "This isn't built yet." });
		}
	});

	test("nobody signed in gets 401 on all of them", async () => {
		for (const route of adminRoutes) {
			const res = await call(fill(route.path), { method: route.method });
			expect(res.status, `${route.method} ${route.path}`).toBe(401);
		}
	});
});

describe("routes any signed-in person may call", () => {
	test.each(anyRoutes.map((r) => [`${r.method} ${r.path}`, r] as const))(
		"%s: both roles get 200",
		async (_name, route) => {
			for (const as of ["gomez", "morticia"] as const) {
				const res = await call(route.path, { as });
				expect(res.status, `${as} ${route.path}`).toBe(200);
			}
		},
	);

	test("the page writes are open to both roles, and to nobody signed out (401 before the body is read)", async () => {
		expect(pageWrites.map((r) => `${r.method} ${r.path}`).sort()).toEqual([
			"PATCH /api/entries/:id/note",
			"PATCH /api/ledger/transactions/:id",
			"PATCH /api/ledger/transactions/:id/private",
			"POST /api/account/cards",
			"POST /api/account/cards/remove",
			"POST /api/bob",
			"POST /api/bob/proposals/:id/cancel",
			"POST /api/bob/proposals/:id/confirm",
			"POST /api/bug-report",
			"POST /api/christmas/entries",
			"POST /api/christmas/entries/:id/remove",
			"POST /api/christmas/gifts",
			"POST /api/christmas/gifts/:id/remove",
			"POST /api/entries",
			"POST /api/entries/:id/undo",
			"POST /api/envelope-editor",
			"POST /api/envelope-editor/:id/close",
			"POST /api/envelope-editor/:id/goal",
			"POST /api/envelope-editor/:id/reopen",
			"POST /api/envelope-moves",
			"POST /api/flags/ask",
			"POST /api/flags/dismiss",
			"POST /api/flags/marks",
			"POST /api/flags/undo",
			"POST /api/ledger/days/:date/order",
			"POST /api/ledger/occurrences/edit",
			"POST /api/ledger/occurrences/restore",
			"POST /api/ledger/occurrences/skip",
			"POST /api/ledger/transactions",
			"POST /api/ledger/transactions/:id/note",
			"POST /api/ledger/transactions/:id/remove",
			"POST /api/ledger/transactions/:id/undo-add",
			"POST /api/ledger/undo/:id",
			"POST /api/planned-costs",
			"POST /api/planned-costs/:id/remove",
			"POST /api/plans",
			"POST /api/receipts",
			"POST /api/receipts/:id/gifts",
			"POST /api/receipts/:id/read",
			"POST /api/receipts/:id/remove",
			"POST /api/receipts/upload",
			"POST /api/reminders",
			"POST /api/reminders/:id/done",
			"POST /api/reminders/:id/remove",
			"PUT /api/account",
			"PUT /api/christmas/budgets",
			"PUT /api/dashboard/layout",
		]);
		for (const route of pageWrites) {
			const res = await call(fill(route.path), { method: route.method, body: {} });
			expect(res.status, `${route.method} ${route.path}`).toBe(401);
			for (const as of ["gomez", "morticia"] as const) {
				// An empty body is a 400 (the route is open to the role and reads its input), never a 401 or 403.
				const open = await call(fill(route.path), { as, method: route.method, body: {} });
				expect(open.status, `${as} ${route.method} ${route.path}`).toBe(400);
			}
		}
	});

	test("/api/me tells each role what it may open", async () => {
		const admin = await client("gomez").api.me.$get({ query: {} });
		expect(ok(admin, await admin.json()).can).toEqual(permissionsFor("admin"));
		const member = await client("morticia").api.me.$get({ query: {} });
		expect(ok(member, await member.json()).can).toEqual(permissionsFor("member"));
	});
});
