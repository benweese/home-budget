import { describe, expect, it } from "vitest";
import { demoNow } from "@home-budget/mocks";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createApiDataSource } from "../src/data/api-data-source.ts";
import { DataSourceError } from "../src/data/data-source.ts";

// The API source against a fake `fetch`: what it sends, and how it reads what comes back (no Worker, no network).

const json = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

interface Call {
	readonly method: string;
	readonly path: string;
	readonly body: unknown;
}

/** A fake server: `/api/me` and `/api/people` answer for Morticia; `answer` decides everything else. */
function fakeServer(answer: (call: Call) => Response | Promise<Response>) {
	const calls: Call[] = [];
	const send: typeof fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
		const call: Call = {
			method: init?.method ?? "GET",
			path: url.pathname,
			body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
		};
		if (call.path === "/api/me") {
			return json({ person: { id: "morticia", name: "Morticia" }, role: "member" });
		}
		if (call.path === "/api/people") {
			return json({
				people: [
					{ id: "gomez", name: "Gomez", avatar: "badge-1" },
					{ id: "morticia", name: "Morticia", avatar: null },
				],
			});
		}
		calls.push(call);
		return answer(call);
	};
	return { calls, open: () => createApiDataSource({ base: "http://localhost", fetch: send }) };
}

const REQUEST = { amountCents: 1_250, note: "coffee", date: "2026-12-03", requestId: "press-add-0001" };

/** A real write answer and a real move answer, made by the mock (so the shapes are core's own). */
const mock = createMockDataSource({ as: "member", now: demoNow });
const written = await mock.addEntry({ ...REQUEST, requestId: "mock-add-0001" });
if (written.kind !== "write") throw new Error("the mock should write");
const WRITE = { kind: written.kind, plan: written.plan, message: written.message };
const moved = await mock.moveBetweenEnvelopes({
	fromEnvelopeId: "shopping",
	toEnvelopeId: "eatingout",
	cents: 100,
});
if (moved.kind !== "write") throw new Error("the mock should move");

describe("Add it", () => {
	it("passes the entry's id from the answer on, and sends the request as one add", async () => {
		const server = fakeServer(() => json({ ...WRITE, entryId: "entry-press-add-0001" }));
		const source = await server.open();
		const result = await source.addEntry(REQUEST);
		expect(result).toMatchObject({ kind: "write", entryId: "entry-press-add-0001" });
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/entries",
				body: {
					kind: "add",
					amountCents: 1_250,
					note: "coffee",
					date: "2026-12-03",
					requestId: "press-add-0001",
				},
			},
		]);
	});

	it("an answer with no entry id is still a write (an older server), and a problem has none", async () => {
		const older = await fakeServer(() => json(WRITE)).open();
		const result = await older.addEntry(REQUEST);
		expect(result.kind).toBe("write");
		expect(result).not.toHaveProperty("entryId");
		const refused = await fakeServer(() => json({ kind: "problem", problems: ["Too much."] })).open();
		expect(await refused.addEntry(REQUEST)).toEqual({ kind: "problem", problems: ["Too much."] });
	});

	it("an entry id that isn't text is refused as an odd answer", async () => {
		const source = await fakeServer(() => json({ ...WRITE, entryId: 7 })).open();
		const error: unknown = await source.addEntry(REQUEST).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(DataSourceError);
		expect(error instanceof Error ? error.message : "").toContain("wasn't what this page expects");
	});
});

describe("Undo", () => {
	const undone = { kind: "undone", entryId: "entry-a", movedBack: true, message: "Undone." };

	it("posts the press's request id to the entry's undo route, and reads the answer", async () => {
		const server = fakeServer(() => json(undone));
		const source = await server.open();
		expect(await source.undo("entry-a", "press-undo-0001")).toEqual(undone);
		expect(server.calls).toEqual([
			{ method: "POST", path: "/api/entries/entry-a/undo", body: { requestId: "press-undo-0001" } },
		]);
	});

	it("a refusal is an answer with its words, not an error, for each reason the server gives", async () => {
		for (const reason of [
			"not-found",
			"already-undone",
			"not-added-by-person",
			"not-yours",
			"locked",
			"changed",
		]) {
			const source = await fakeServer(() =>
				json({ kind: "refused", reason, message: `Words for ${reason}.` }),
			).open();
			expect(await source.undo("entry-a", "press-undo-0002")).toEqual({
				kind: "refused",
				reason,
				message: `Words for ${reason}.`,
			});
		}
	});

	it("an id with characters that need escaping stays inside the path", async () => {
		const server = fakeServer(() => json(undone));
		const source = await server.open();
		await source.undo("entry/../me", "press-undo-0003");
		expect(server.calls.at(0)?.path).toBe("/api/entries/entry%2F..%2Fme/undo");
	});

	it("the server's refusal of the request (a reused id, 409) reads in its own words with status and code", async () => {
		const source = await fakeServer(() =>
			json(
				{ error: { code: "conflict", message: "That request id was already used. Make a new request." } },
				409,
			),
		).open();
		const error: unknown = await source.undo("entry-a", "press-undo-0004").catch((e: unknown) => e);
		expect(error).toBeInstanceOf(DataSourceError);
		expect(error).toMatchObject({
			status: 409,
			code: "conflict",
			message: "That request id was already used. Make a new request.",
		});
	});

	it("an answer that isn't an undo result is refused in words, quoting nothing", async () => {
		for (const odd of [
			{ kind: "refused", reason: "because", message: "x" },
			{ kind: "undone" },
			"nope",
			null,
		]) {
			const source = await fakeServer(() => json(odd)).open();
			const error: unknown = await source.undo("entry-a", "press-undo-0005").catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(error).toMatchObject({
				message: "The server's answer wasn't what this page expects. Reload the page and try again.",
			});
		}
	});

	it("no connection reads as unreachable, with no status", async () => {
		const source = await fakeServer(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		const error: unknown = await source.undo("entry-a", "press-undo-0006").catch((e: unknown) => e);
		expect(error).toMatchObject({ message: "Can't reach the server right now." });
		expect(error).toHaveProperty("status", undefined);
	});

	it("a server error with no body gets words by its status", async () => {
		const source = await fakeServer(() => new Response("", { status: 503 })).open();
		await expect(source.undo("entry-a", "press-undo-0007")).rejects.toMatchObject({
			status: 503,
			message: "Something went wrong on the server. Try again in a moment.",
		});
	});
});

describe("Move between envelopes", () => {
	it("sends the move with the press's request id (or a fresh one), and reads the answer", async () => {
		const move = moved;
		const server = fakeServer(() => json(move));
		const source = await server.open();
		const base = { fromEnvelopeId: "shopping", toEnvelopeId: "eatingout", cents: 100 };
		await source.moveBetweenEnvelopes({ ...base, requestId: "press-move-0001" });
		await source.moveBetweenEnvelopes(base);
		expect(server.calls.map((c) => [c.method, c.path])).toEqual([
			["POST", "/api/envelope-moves"],
			["POST", "/api/envelope-moves"],
		]);
		expect(server.calls.at(0)?.body).toEqual({ ...base, requestId: "press-move-0001" });
		const fresh = server.calls.at(1)?.body;
		expect(fresh).toMatchObject(base);
		expect(JSON.stringify(fresh)).toMatch(/"requestId":"[A-Za-z0-9_-]{8,58}"/);
	});
});

describe("Needs a note", () => {
	it("patches the note on the entry's route, with the id URL-encoded and the amount and words in the body", async () => {
		const saved = { kind: "saved", entryId: "entry/../me", note: "Budget - swim lessons", message: "Saved." };
		const server = fakeServer(() => json(saved));
		const source = await server.open();
		expect(
			await source.saveNote({ entryId: "entry/../me", amountCents: -2_000, text: "swim lessons" }),
		).toEqual(saved);
		expect(server.calls).toEqual([
			{
				method: "PATCH",
				path: "/api/entries/entry%2F..%2Fme/note",
				body: { amountCents: -2_000, text: "swim lessons" },
			},
		]);
	});
});
