import { describe, expect, test } from "vitest";
import { z } from "zod";
import { call, refused, seedApi } from "./helpers.ts";

seedApi();

const bad = async (path: string, as: "gomez" | "morticia" = "gomez") => {
	const answer = await refused(await call(path, { as }));
	expect(answer).toMatchObject({
		status: 400,
		code: "invalid_request",
		message: "Some of what you sent isn't valid.",
	});
	return answer.issues ?? [];
};

describe("a request that doesn't fit is a 400 with one issue per field", () => {
	test.each([
		["/api/entries?from=2026-13-01", ["from"]],
		["/api/entries?from=2026-02-30", ["from"]],
		["/api/entries?to=tomorrow", ["to"]],
		["/api/entries?from=2026-12-01&to=2026-11-01", ["to"]],
		["/api/entries?from=2025-01-01&to=2026-12-31", ["to"]],
		["/api/entries?status=cancelled", ["status.0"]],
		["/api/entries?status=", ["status.0"]],
		["/api/entries?source=phone", ["source"]],
		["/api/entries?needsNote=maybe", ["needsNote"]],
		["/api/entries?owner=", ["owner"]],
		["/api/entries?from=bad&source=bad", ["from", "source"]],
		["/api/envelopes?date=2026-12-32", ["date"]],
		// Days past the ends of what the API answers for are a 400, not an error from date math that runs out.
		["/api/envelopes?date=9999-12-31", ["date"]],
		["/api/envelopes?date=1999-12-31", ["date"]],
		["/api/envelopes?date=0001-01-01", ["date"]],
		["/api/envelopes?date=2101-01-01", ["date"]],
		["/api/entries?from=9999-01-01&to=9999-01-02", ["from", "to"]],
		["/api/envelopes?includeClosed=1", ["includeClosed"]],
		["/api/forecast?days=0", ["days"]],
		["/api/forecast?days=91", ["days"]],
		["/api/forecast?days=ten", ["days"]],
		["/api/forecast?days=-3", ["days"]],
		["/api/dashboard?layout=other", ["layout"]],
		["/api/reconcile?run=", ["run"]],
	])("%s", async (path, fields) => {
		const issues = await bad(path);
		expect(issues.map((i) => i.path).sort()).toEqual([...fields].sort());
		for (const issue of issues) expect(issue.message.length).toBeGreaterThan(0);
	});

	test("an unknown query parameter is refused, not ignored", async () => {
		for (const path of [
			"/api/entries?limit=5",
			"/api/me?x=1",
			"/api/people?x=1",
			"/api/balances?x=1",
			"/api/mortgage?x=1",
		]) {
			expect((await bad(path)).length, path).toBeGreaterThan(0);
		}
	});

	test("the limits that are allowed work", async () => {
		const ok366 = await call("/api/entries?from=2026-01-01&to=2027-01-02", { as: "gomez" });
		expect(ok366.status).toBe(200);
		const tooMany = await call("/api/entries?from=2026-01-01&to=2027-01-03", { as: "gomez" });
		expect(tooMany.status).toBe(400);
		expect((await call("/api/forecast?days=1", { as: "gomez" })).status).toBe(200);
		expect((await call("/api/forecast?days=90", { as: "gomez" })).status).toBe(200);
		expect((await call("/api/entries?from=2026-12-01&to=2026-12-01", { as: "gomez" })).status).toBe(200);
	});

	test("the error shape is the same for every kind of failure", async () => {
		const answers = [
			await call("/api/me"),
			await call("/api/nope", { as: "gomez" }),
			await call("/api/settings", { as: "morticia" }),
			await call("/api/entries?from=x", { as: "gomez" }),
			await call("/api/me", { as: "gomez", now: "x" }),
			await call("/api/settings/cushion", { as: "gomez", method: "PUT" }),
		];
		for (const res of answers) {
			// Exactly one key, `error`, holding a code and a message.
			const body = z
				.object({ error: z.object({ code: z.string(), message: z.string() }).loose() })
				.strict()
				.parse(await res.json());
			expect(body.error.message.length).toBeGreaterThan(0);
			expect(res.headers.get("content-type")).toMatch(/^application\/json/);
		}
	});
});

describe("the ends of the allowed days", () => {
	test.each(["2000-01-01", "2100-12-31"])("%s is accepted", async (date) => {
		expect((await call(`/api/envelopes?date=${date}`, { as: "gomez" })).status).toBe(200);
	});
});

describe("a wrong method on a real path", () => {
	test("is a 405 in the error shape that names the methods that work", async () => {
		const res = await call("/api/me", { as: "gomez", method: "DELETE" });
		expect(res.headers.get("allow")).toBe("GET");
		expect(await refused(res)).toMatchObject({ status: 405, code: "method_not_allowed" });
		const several = await call("/api/simplefin", { as: "gomez", method: "PUT" });
		expect(several.headers.get("allow")).toBe("GET, DELETE");
		expect((await refused(several)).status).toBe(405);
	});

	test("works for a path with a parameter in it", async () => {
		const res = await call("/api/envelopes/groceries/weekly-amounts", { as: "gomez", method: "DELETE" });
		expect(res.headers.get("allow")).toBe("GET, PUT");
		expect((await refused(res)).status).toBe(405);
	});

	test("an unknown path stays a 404", async () => {
		expect((await refused(await call("/api/me/extra", { as: "gomez", method: "DELETE" }))).status).toBe(404);
	});
});
