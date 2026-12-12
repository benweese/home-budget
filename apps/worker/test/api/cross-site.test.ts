import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import app from "../../src/index.ts";
import { DEV_LOGINS } from "../../src/dev/logins.ts";
import { stubToken } from "../../src/dev/stub-token.ts";
import { call, localBindings, NOW, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

const entry = (id: string) => ({
	kind: "add",
	amountCents: 1_500,
	note: "socks",
	date: "2026-12-03",
	envelopeId: "shopping",
	requestId: id,
});
const post = (id: string, from: string | undefined, as: Who = "morticia") =>
	call("/api/entries", {
		as,
		method: "POST",
		body: entry(id),
		...(from === undefined ? {} : { headers: { "Sec-Fetch-Site": from } }),
	});
const stored = async (id: string): Promise<number> =>
	(await env.DB.prepare("SELECT id FROM entries WHERE id = ?").bind(`entry-${id}`).all()).results.length;

describe("a write that another site started is refused", () => {
	test.each(["cross-site", "same-site", "Cross-Site", "something-new"])(
		"Sec-Fetch-Site: %s is a 403 and nothing is written",
		async (from) => {
			const id = `xs-refused-${from.toLowerCase()}`;
			const res = await post(id, from);
			expect(await refused(res)).toMatchObject({
				status: 403,
				code: "forbidden",
				message: "That request was started by another site, so it was refused.",
			});
			expect(await stored(id)).toBe(0);
		},
	);

	test("every write method is refused, before the login is read", async () => {
		for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
			const res = await call("/api/entries", { method, headers: { "Sec-Fetch-Site": "cross-site" } });
			expect(res.status, method).toBe(403);
		}
	});
});

describe("the app's own writes and everything else still go through", () => {
	test.each(["same-origin", "none", "Same-Origin"])("Sec-Fetch-Site: %s lands the write", async (from) => {
		const id = `xs-own-${from.toLowerCase()}`;
		expect((await post(id, from)).status).toBe(200);
		expect(await stored(id)).toBe(1);
	});

	test("a request with no Sec-Fetch-Site (a script, curl, an old browser) lands the write", async () => {
		expect((await post("xs-none-header", undefined)).status).toBe(200);
	});

	test("a cross-site read is not blocked here (the answer is unreadable to that site: no CORS header)", async () => {
		const res = await call("/api/me", { as: "gomez", headers: { "Sec-Fetch-Site": "cross-site" } });
		expect(res.status).toBe(200);
		expect(res.headers.get("access-control-allow-origin")).toBeNull();
	});

	test("Discord's route is not behind it: its own signature check answers", async () => {
		const res = await call("/api/discord/interactions", {
			method: "POST",
			headers: { "Sec-Fetch-Site": "cross-site" },
			body: {},
		});
		expect(res.status).not.toBe(403);
	});
});

describe("a body that is not declared as JSON is not read as one", () => {
	test("text/plain (what a cross-site form can send) is not a write", async () => {
		const id = "xs-plain-text";
		for (const type of [
			"text/plain",
			"application/x-www-form-urlencoded",
			"multipart/form-data; boundary=x",
		]) {
			const res = await app.request(
				"/api/entries",
				{
					method: "POST",
					headers: {
						"Content-Type": type,
						"Cf-Access-Jwt-Assertion": stubToken(DEV_LOGINS.morticia),
						"X-Now": NOW,
					},
					body: JSON.stringify(entry(id)),
				},
				localBindings(),
			);
			expect(res.status, type).toBe(400);
		}
		expect(await stored(id)).toBe(0);
	});
});
