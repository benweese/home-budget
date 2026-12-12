import { afterEach, describe, expect, test, vi } from "vitest";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { createDb } from "../../src/db/index.ts";
import { call, NOW, refused, seedApi } from "./helpers.ts";

seedApi();

// Made-up values, built from parts: nothing here is a real token or repository.
const TOKEN = ["github", "pat", "x".repeat(30)].join("_");
const REPO = "example-owner/example-repo";
const on = { BUG_REPORT_TOKEN: TOKEN, BUG_REPORT_REPO: REPO };
const HOOK = `https://discord.com/api/webhooks/${"1".repeat(18)}/${"a".repeat(30)}`;

const SentInit = z.object({
	method: z.string(),
	headers: z.record(z.string(), z.string()),
	body: z.string(),
});
const Issue = z.object({ title: z.string(), body: z.string(), labels: z.array(z.string()) });

const urlOf = (input: string | URL | Request): string =>
	typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

/** Stands in for the network: GitHub answers 201 with an issue number, Discord's webhook 204. */
function network(github: () => Response = () => Response.json({ number: 41 }, { status: 201 })) {
	return vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		return Promise.resolve(
			url.startsWith("https://api.github.com/") ? github() : new Response(null, { status: 204 }),
		);
	});
}
const githubCalls = (spy: ReturnType<typeof network>) =>
	spy.mock.calls.filter(([url]) => urlOf(url).startsWith("https://api.github.com/"));
const discordCalls = (spy: ReturnType<typeof network>) =>
	spy.mock.calls.filter(([url]) => urlOf(url).startsWith("https://discord.com/"));

const report = (
	as: "gomez" | "morticia",
	text: unknown,
	extra: Record<string, unknown> = {},
	at: string = NOW,
) =>
	call("/api/bug-report", {
		as,
		method: "POST",
		now: at,
		body: { text, ...extra },
		bindings: { ...on, DISCORD_WEBHOOK_URL: HOOK },
	});

const auditLines = async () => {
	const db = createDb(env.DB);
	return db.all<{
		action: string;
		actor_kind: string;
		actor_id: string | null;
		record_id: string;
		after: string;
	}>(
		(await import("drizzle-orm"))
			.sql`SELECT action, actor_kind, actor_id, record_id, after FROM audit_log WHERE table_name = 'bug_report' ORDER BY id`,
	);
};

afterEach(() => {
	vi.restoreAllMocks();
});

describe("GET /api/bug-report says whether it is set up", () => {
	test.each([
		["both secrets", on, true],
		["no token", { BUG_REPORT_REPO: REPO }, false],
		["no repository", { BUG_REPORT_TOKEN: TOKEN }, false],
		["neither", {}, false],
		["a blank token", { BUG_REPORT_TOKEN: "  ", BUG_REPORT_REPO: REPO }, false],
		["a repository that is not owner/name", { BUG_REPORT_TOKEN: TOKEN, BUG_REPORT_REPO: "a/b/c" }, false],
		[
			"a repository that is .. (it would climb out of the path)",
			{ BUG_REPORT_TOKEN: TOKEN, BUG_REPORT_REPO: "owner/.." },
			false,
		],
		["a repository that is .", { BUG_REPORT_TOKEN: TOKEN, BUG_REPORT_REPO: "owner/." }, false],
		[
			"a repository that starts with a dot",
			{ BUG_REPORT_TOKEN: TOKEN, BUG_REPORT_REPO: "owner/.github" },
			true,
		],
		["a token with a space", { BUG_REPORT_TOKEN: `${TOKEN} more`, BUG_REPORT_REPO: REPO }, false],
	])("%s", async (_name, bindings, expected) => {
		for (const as of ["gomez", "morticia"] as const) {
			const res = await call("/api/bug-report", { as, bindings });
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({ on: expected });
		}
	});
	test("it needs a login", async () => {
		expect((await call("/api/bug-report", { bindings: on })).status).toBe(401);
		expect(
			(await call("/api/bug-report", { method: "POST", body: { text: "x" }, bindings: on })).status,
		).toBe(401);
	});
});

describe("POST /api/bug-report files one issue", () => {
	test("a Member's report becomes one issue with the fixed facts and the two labels", async () => {
		const spy = network();
		const res = await report("morticia", "The Save button does nothing.", { page: "/ledger/search?q=milk" });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ number: 41 });
		const [call0] = githubCalls(spy);
		expect(call0?.[0]).toBe(`https://api.github.com/repos/${REPO}/issues`);
		const init = SentInit.parse(call0?.[1]);
		expect(init.method).toBe("POST");
		expect(init.headers["Authorization"]).toBe(`Bearer ${TOKEN}`);
		const issue = Issue.parse(JSON.parse(init.body));
		expect(issue.labels).toEqual(["bug", "from-app"]);
		expect(issue.title).toBe("Problem reported: The Save button does nothing.");
		expect(issue.body).toContain("- **Page:** /ledger\n");
		expect(issue.body).toContain("- **Role:** member\n");
		expect(issue.body).toMatch(/- \*\*App version:\*\* \d+\.\d+\.\d+\n/);
		expect(issue.body).toContain("- **Sent at:** 2026-12-03T15:00:00.000Z");
		expect(issue.body).toContain("```\nThe Save button does nothing.\n```");
	});

	test("an Admin's report says admin, and never a name", async () => {
		const spy = network();
		const res = await report("gomez", "The chart is empty.");
		expect(res.status).toBe(200);
		const issue = Issue.parse(JSON.parse(SentInit.parse(githubCalls(spy)[0]?.[1]).body));
		expect(issue.body).toContain("- **Role:** admin");
		expect(JSON.stringify(issue)).not.toMatch(/gomez|morticia|addams/i);
	});

	test("the words are cleaned before they leave: amounts, long numbers, emails and links", async () => {
		const spy = network();
		const long = ["123", "456", "789"].join("");
		await report(
			"morticia",
			`Paid $12.50 on card ${long}, mail a@example.test, see https://x.example.test/p?token=abc, 1,250 left`,
		);
		const sent = SentInit.parse(githubCalls(spy)[0]?.[1]).body;
		expect(sent).toContain("Paid [amount] on card [number], mail [email], see [link], [amount] left");
		for (const secret of ["12.50", long, "a@example.test", "token=abc", "1,250"]) {
			expect(sent).not.toContain(secret);
		}
	});

	test("a report is logged in the Discord channel by its number only", async () => {
		const spy = network();
		const res = await report("morticia", "A very private sentence about the pantry.");
		expect(res.status).toBe(200);
		await vi.waitFor(() => {
			expect(discordCalls(spy)).toHaveLength(1);
		});
		const hook = SentInit.parse(discordCalls(spy)[0]?.[1]);
		const posted = z
			.object({ content: z.string(), allowed_mentions: z.unknown() })
			.parse(JSON.parse(hook.body));
		expect(posted.content).toBe("ℹ️ Problem report #41 logged (from the app).");
		expect(posted.allowed_mentions).toEqual({ parse: [] });
		expect(hook.body).not.toContain("pantry");
	});

	test("a Discord outage does not fail the report", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
			const url = urlOf(input);
			return url.startsWith("https://api.github.com/")
				? Promise.resolve(Response.json({ number: 42 }, { status: 201 }))
				: Promise.reject(new Error("down"));
		});
		const res = await report("morticia", "Another problem.");
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ number: 42 });
	});

	test("the audit lines hold fixed words, the role and the number, and never the report", async () => {
		network();
		const text = "A unique sentence about zebras.";
		const before = (await auditLines()).length;
		await report("gomez", text, {}, "2026-12-04T15:00:00.000Z");
		const lines = (await auditLines()).slice(before);
		expect(lines.map((line) => line.action)).toEqual(["reserve", "logged"]);
		expect(lines.map((line) => line.actor_kind)).toEqual(["person", "person"]);
		expect(JSON.parse(lines[0]?.after ?? "")).toEqual({ source: "app", role: "admin" });
		expect(JSON.parse(lines[1]?.after ?? "")).toEqual({ number: 41 });
		expect(JSON.stringify(lines)).not.toContain("zebras");
	});
});

describe("when it can't or shouldn't file", () => {
	test("not set up: 503, nothing is sent", async () => {
		const spy = network();
		const res = await call("/api/bug-report", { as: "morticia", method: "POST", body: { text: "It broke" } });
		expect(await refused(res)).toMatchObject({ status: 503, code: "not_set_up" });
		expect(spy).not.toHaveBeenCalled();
	});

	test.each([
		["no body", undefined],
		["an empty body", {}],
		["no text", { page: "/ledger" }],
		["empty text", { text: "" }],
		["a number for text", { text: 12 }],
		["text over the limit", { text: "x".repeat(1001) }],
		["an extra key", { text: "It broke", role: "admin" }],
		["a person named", { text: "It broke", person: "gomez" }],
		["a long page", { text: "It broke", page: "/".padEnd(300, "a") }],
	])("an invalid body is a 400 and nothing is sent: %s", async (_name, body) => {
		const spy = network();
		const res = await call("/api/bug-report", {
			as: "morticia",
			method: "POST",
			...(body === undefined ? {} : { body }),
			bindings: on,
		});
		expect((await refused(res)).status).toBe(400);
		expect(spy).not.toHaveBeenCalled();
	});

	test("an invalid body is a 400 even when it is not set up", async () => {
		expect((await call("/api/bug-report", { as: "morticia", method: "POST", body: {} })).status).toBe(400);
	});

	test.each([
		["blank words", "   \n  ", "Say what went wrong first."],
		["only a number and an amount", `${["123", "456"].join("")} $12.50`, "Nothing was left"],
	])("%s: a 400 that says what to fix, nothing sent", async (_name, text, words) => {
		const spy = network();
		const res = await report("morticia", text);
		const answer = await refused(res);
		expect(answer).toMatchObject({ status: 400, code: "invalid_request" });
		expect(answer.message).toContain(words);
		expect(answer.issues?.[0]?.path).toBe("text");
		expect(githubCalls(spy)).toHaveLength(0);
	});

	test("GitHub refusing it is a 502 with nothing about why", async () => {
		network(() => Response.json({ message: "Bad credentials", token: TOKEN }, { status: 401 }));
		const res = await report("morticia", "Another one", {}, "2026-12-05T15:00:00.000Z");
		const answer = await refused(res);
		expect(answer).toMatchObject({ status: 502, code: "upstream_failed" });
		expect(JSON.stringify(answer)).not.toMatch(/credentials|github_pat/i);
	});

	test.each([
		["an odd answer", () => new Response("not json", { status: 201 })],
		["no number", () => Response.json({ id: 1 }, { status: 201 })],
		["a 200 instead of 201", () => Response.json({ number: 3 }, { status: 200 })],
		["a server error", () => new Response("oops", { status: 500 })],
	])("%s from GitHub is a 502", async (_name, github) => {
		network(github);
		const res = await report("gomez", "Yet another", {}, "2026-12-06T15:00:00.000Z");
		expect((await refused(res)).status).toBe(502);
	});

	test("the network failing is a 502", async () => {
		vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));
		const res = await report("gomez", "Yet another", {}, "2026-12-07T15:00:00.000Z");
		expect((await refused(res)).status).toBe(502);
	});
});

describe("the per-person limit", () => {
	const hour = (n: number) => new Date(Date.parse("2026-12-10T10:00:00.000Z") + n * 60_000).toISOString();

	test("five an hour for one person, then 429; the next person is not affected; an hour later it works again", async () => {
		const spy = network();
		for (let i = 0; i < 5; i += 1) {
			expect((await report("morticia", `Problem number ${String(i)}`, {}, hour(i))).status).toBe(200);
		}
		const over = await report("morticia", "One too many", {}, hour(10));
		expect(await refused(over)).toMatchObject({ status: 429, code: "report_limit" });
		expect(githubCalls(spy)).toHaveLength(5);
		// The other person has their own five.
		expect((await report("gomez", "Mine is separate", {}, hour(11))).status).toBe(200);
		// The window is 60 minutes from each report: the first has aged out an hour and a minute later.
		expect((await report("morticia", "Back again", {}, hour(61))).status).toBe(200);
		expect(githubCalls(spy)).toHaveLength(7);
	});

	test("a report GitHub didn't take still used its place", async () => {
		const day = (n: number) => new Date(Date.parse("2026-12-11T10:00:00.000Z") + n * 60_000).toISOString();
		network(() => new Response("oops", { status: 500 }));
		for (let i = 0; i < 5; i += 1) {
			expect((await report("gomez", `Failing ${String(i)}`, {}, day(i))).status).toBe(502);
		}
		expect((await report("gomez", "Sixth", {}, day(6))).status).toBe(429);
	});

	test("a refused body (blank words) does not use a place", async () => {
		const day = (n: number) => new Date(Date.parse("2026-12-12T10:00:00.000Z") + n * 60_000).toISOString();
		network();
		for (let i = 0; i < 8; i += 1) expect((await report("gomez", "  ", {}, day(i))).status).toBe(400);
		expect((await report("gomez", "A real one", {}, day(9))).status).toBe(200);
	});
});

describe("next to the general write limit (rate-limit.ts)", () => {
	const at = "2026-12-13T09:00:00.000Z";
	const ago = (ms: number) => new Date(Date.parse(at) - ms).toISOString();
	const seedWrites = async (who: string, count: number, offsetMs = 0) => {
		const rows = Array.from(
			{ length: count },
			(_, i) =>
				`('${ago(offsetMs + i * 400)}', 'person', '${who}', 'update', 'entries', 'seed-${String(i)}')`,
		);
		await env.DB.exec(
			`INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id) VALUES ${rows.join(", ")}`,
		);
	};

	test("a report's two audit lines are one moment, so the person's five reports an hour are five write requests, not ten", async () => {
		network();
		const linesBefore = (await auditLines()).filter((l) => l.actor_id === "gomez").length;
		for (let i = 0; i < 5; i += 1) {
			expect((await report("gomez", `Report ${String(i)}`, {}, ago(50_000 - i * 1000))).status).toBe(200);
		}
		const { writeWait } = await import("../../src/api/rate-limit.ts");
		const linesAfter = (await auditLines()).filter((l) => l.actor_id === "gomez").length;
		expect(linesAfter - linesBefore).toBe(10);
		// 114 more distinct moments make 119 in the minute only if the reports counted once each (5 + 114); one more reaches 120.
		await seedWrites("gomez", 114);
		expect(await writeWait(createDb(env.DB), "gomez", new Date(at))).toBeUndefined();
		await seedWrites("gomez", 1, 47_500);
		expect(await writeWait(createDb(env.DB), "gomez", new Date(at))).toBeGreaterThan(0);
	});

	test("over the general write limit it is a 429 too_many_requests (not report_limit), nothing is sent to GitHub and no place is used", async () => {
		const spy = network();
		await seedWrites("morticia", 120);
		const linesBefore = (await auditLines()).filter((l) => l.actor_id === "morticia").length;
		const res = await report("morticia", "Too fast", {}, at);
		const body = await refused(res);
		expect(body).toMatchObject({ status: 429, code: "too_many_requests" });
		expect(res.headers.get("Retry-After")).toMatch(/^\d+$/);
		expect(githubCalls(spy)).toHaveLength(0);
		expect((await auditLines()).filter((l) => l.actor_id === "morticia")).toHaveLength(linesBefore);
	});

	test("the status read is not a write: it still answers over the write limit", async () => {
		await seedWrites("morticia", 120);
		const res = await call("/api/bug-report", { as: "morticia", now: at, bindings: on });
		expect(res.status).toBe(200);
	});
});

describe("the database is only ever read through the Worker", () => {
	test("the roles list marks both routes as any", async () => {
		const { API_ROUTES } = await import("../../src/api/access.ts");
		expect(
			API_ROUTES.filter((r) => r.path === "/api/bug-report").map((r) => `${r.method} ${r.access}`),
		).toEqual(["GET any", "POST any"]);
	});
});
