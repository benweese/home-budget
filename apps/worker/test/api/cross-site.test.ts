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

/** A request with the body and `Content-Type` exactly as given (the `call` helper always sends JSON), signed in as `as`. */
const raw = (
	path: string,
	options: {
		as?: keyof typeof DEV_LOGINS;
		method?: string;
		type?: string;
		body?: string | Uint8Array;
		headers?: Record<string, string>;
	},
) =>
	app.request(
		path,
		{
			method: options.method ?? "POST",
			headers: {
				...(options.type === undefined ? {} : { "Content-Type": options.type }),
				...(options.as === undefined ? {} : { "Cf-Access-Jwt-Assertion": stubToken(DEV_LOGINS[options.as]) }),
				"X-Now": NOW,
				...options.headers,
			},
			...(options.body === undefined ? {} : { body: options.body }),
		},
		localBindings(),
	);
const auditLines = async (): Promise<number> =>
	(await env.DB.prepare("SELECT id FROM audit_log").all()).results.length;
const bobLines = async (): Promise<number> =>
	(await env.DB.prepare("SELECT id FROM bob_asks").all()).results.length;
const UNSUPPORTED = {
	status: 415,
	code: "unsupported_media_type",
	message: "That request's body has to be JSON, so it was refused.",
};

describe("a body that is not declared as JSON is not read as one", () => {
	const NOT_JSON = [
		"text/plain",
		"text/plain;charset=UTF-8",
		"application/x-www-form-urlencoded",
		"multipart/form-data; boundary=x",
		"application/jsonp",
		"text/json",
		"application/ld+json",
		"",
	];

	test.each(NOT_JSON)(
		"on a route that checks its fields (%j): a 415 and nothing is written",
		async (type) => {
			const id = `xs-plain-${type.replaceAll(/[^a-z]/g, "")}`;
			const res = await raw("/api/entries", {
				as: "morticia",
				...(type === "" ? {} : { type }),
				body: JSON.stringify(entry(id)),
			});
			expect(await refused(res)).toMatchObject(UNSUPPORTED);
			expect(await stored(id)).toBe(0);
		},
	);

	// Hono's json validator reads a body that is not declared as JSON as `{}`, and this route's body is all optional.
	test.each(NOT_JSON)(
		"on the route whose body is all optional (%j): a 415, no model call and no line booked",
		async (type) => {
			const audit = await auditLines();
			const bob = await bobLines();
			const res = await raw("/api/aliases/cleanup-proposal", {
				as: "gomez",
				...(type === "" ? {} : { type }),
				body: "{}",
			});
			expect(await refused(res)).toMatchObject(UNSUPPORTED);
			expect(await auditLines()).toBe(audit);
			expect(await bobLines()).toBe(bob);
		},
	);

	test.each(["PUT", "PATCH", "DELETE"])("%s is checked too", async (method) => {
		const res = await raw("/api/entries/anything/note", {
			as: "morticia",
			method,
			type: "text/plain",
			body: "x",
		});
		expect(res.status).toBe(415);
	});

	test("it is answered before the login is looked at, like the cross-site check", async () => {
		const res = await raw("/api/entries", { type: "text/plain", body: "x" });
		expect(res.status).toBe(415);
	});

	test("JSON still goes through, however its type is written", async () => {
		for (const type of ["application/json", "application/json; charset=utf-8", "Application/JSON"]) {
			const res = await raw("/api/aliases/cleanup-proposal", { as: "gomez", type, body: "{}" });
			expect(res.status, type).toBe(200);
		}
	});

	test("the routes that read no body are not refused, whatever Content-Type they carry", async () => {
		for (const type of [undefined, "text/plain", "application/json"]) {
			for (const [method, path] of [
				["POST", "/api/bob/proposals/none/confirm"],
				["POST", "/api/bob/proposals/none/cancel"],
				["POST", "/api/reconcile/pull"],
				["DELETE", "/api/simplefin"],
			] as const) {
				const res = await raw(path, { as: "gomez", method, ...(type === undefined ? {} : { type }) });
				expect(res.status, `${method} ${path} ${String(type)}`).not.toBe(415);
			}
		}
	});

	// A string body makes the runtime add `Content-Type: text/plain` itself; bytes leave the header out, the way a bare client does.
	test("a body with no Content-Type at all is refused too", async () => {
		const res = await raw("/api/aliases/cleanup-proposal", {
			as: "gomez",
			body: new TextEncoder().encode("{}"),
		});
		expect(await refused(res)).toMatchObject(UNSUPPORTED);
	});

	test("a Content-Length above zero, however small, means there is a body to check", async () => {
		for (const length of ["1", "2", "6"]) {
			const res = await raw("/api/aliases/cleanup-proposal", {
				as: "gomez",
				type: "text/plain",
				body: "x".repeat(Number(length)),
				headers: { "Content-Length": length },
			});
			expect(res.status, length).toBe(415);
		}
	});

	test("a request that says its body is empty is not refused for its type", async () => {
		const res = await raw("/api/bob/proposals/none/confirm", {
			as: "gomez",
			type: "text/plain",
			body: "",
			headers: { "Content-Length": "0" },
		});
		expect(res.status).not.toBe(415);
	});

	test("a streamed body (Transfer-Encoding, no Content-Length) is checked", async () => {
		const res = await raw("/api/aliases/cleanup-proposal", {
			as: "gomez",
			type: "text/plain",
			headers: { "Transfer-Encoding": "chunked" },
		});
		expect(res.status).toBe(415);
	});

	test("a read with any Content-Type is not checked, even one that says it has a body", async () => {
		for (const headers of [{}, { "Content-Length": "5" }, { "Transfer-Encoding": "chunked" }]) {
			const res = await raw("/api/me", { as: "gomez", method: "GET", type: "text/plain", headers });
			expect(res.status, JSON.stringify(headers)).toBe(200);
		}
	});

	test("Discord's route is not behind it: its own signature check answers", async () => {
		for (const type of ["text/plain", undefined]) {
			const res = await raw("/api/discord/interactions", {
				...(type === undefined ? {} : { type }),
				body: "{}",
			});
			expect(res.status, String(type)).not.toBe(415);
		}
	});
});
