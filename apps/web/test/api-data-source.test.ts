import { describe, expect, it } from "vitest";
import { RECONCILE_ACTIONS, parseIsoDate } from "@home-budget/core";
import type { RecurringSaveBody } from "@home-budget/core/wire";
import { aliasesSnapshot, demoNow, recurringSnapshot } from "@home-budget/mocks";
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
function fakeServer(
	answer: (call: Call) => Response | Promise<Response>,
	who: "member" | "admin" = "member",
) {
	const calls: Call[] = [];
	const send: typeof fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
		const call: Call = {
			method: init?.method ?? "GET",
			path: url.pathname,
			body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
		};
		if (call.path === "/api/me") {
			return who === "admin"
				? json({ person: { id: "gomez", name: "Gomez" }, role: "admin" })
				: json({ person: { id: "morticia", name: "Morticia" }, role: "member" });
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

describe("the Lynx Ledger (no endpoint on the Worker yet)", () => {
	it("every ledger method rejects with a DataSourceError in plain words, and sends nothing", async () => {
		const server = fakeServer(() => json({}));
		const source = await server.open();
		const asked = {
			direction: "out" as const,
			amountText: "1",
			note: "x",
			date: "2026-12-03",
			private: false,
			requestId: "press-ledger-0001",
		};
		const attempts = [
			() => source.ledgerSnapshot(),
			() => source.addTransaction(asked),
			() => source.undoTransaction("entry-x", "press-ledger-0002"),
			() =>
				source.editTransaction({
					entryId: "entry-x",
					amountText: "1",
					note: "x",
					date: "2026-12-03",
					status: "charged",
					private: false,
					requestId: "press-ledger-0003",
				}),
			() => source.setPrivate({ entryId: "entry-x", private: true, requestId: "press-ledger-0004" }),
			() => source.removeTransaction({ entryId: "entry-x", requestId: "press-ledger-0005" }),
			() => source.undoLedgerChange("undo-x", "press-ledger-0006"),
		];
		for (const attempt of attempts) {
			const error: unknown = await attempt().then(
				() => undefined,
				(e: unknown) => e,
			);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(error instanceof Error && error.message).toBe("The ledger isn't connected to the server yet.");
		}
		expect(server.calls).toEqual([]);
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

const snapshot = await createMockDataSource({ as: "admin", now: demoNow }).reconcileSnapshot();
// What the Worker sends has no `people`: the app adds them from the session.
const fromServer = { ...snapshot, people: undefined };

describe("the Reconcile page", () => {
	const admin = (answer: Parameters<typeof fakeServer>[0]) => fakeServer(answer, "admin");

	it("reads GET /api/reconcile and fills the people in from the session (names and avatars)", async () => {
		const server = admin(() => json(fromServer));
		const read = await (await server.open()).reconcileSnapshot();
		expect(server.calls).toEqual([{ method: "GET", path: "/api/reconcile", body: undefined }]);
		expect(read.people).toEqual([
			{ id: "gomez", name: "Gomez", avatar: "badge-1" },
			{ id: "morticia", name: "Morticia", avatar: null },
		]);
		expect({ ...read, people: [] }).toEqual({ ...snapshot, people: [] });
	});

	it("a Member's read is the server's 403 in its own words, with status and code", async () => {
		const source = await fakeServer(() =>
			json({ error: { code: "forbidden", message: "Only the admin can open this." } }, 403),
		).open();
		const error: unknown = await source.reconcileSnapshot().catch((e: unknown) => e);
		expect(error).toBeInstanceOf(DataSourceError);
		expect(error).toMatchObject({ status: 403, code: "forbidden", message: "Only the admin can open this." });
	});

	it("a 403 with no body gets words by status; no connection reads as unreachable", async () => {
		const bare = await fakeServer(() => new Response("", { status: 403 })).open();
		await expect(bare.reconcileSnapshot()).rejects.toMatchObject({
			status: 403,
			message: "This login can't do that.",
		});
		const down = await fakeServer(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		await expect(down.reconcileSnapshot()).rejects.toMatchObject({
			message: "Can't reach the server right now.",
		});
	});

	it("an answer that isn't a Reconcile snapshot is refused in words, quoting nothing", async () => {
		const source = await admin(() =>
			json({ ...fromServer, mode: "sometimes", secret: "do not quote" }),
		).open();
		const error: unknown = await source.reconcileSnapshot().catch((e: unknown) => e);
		expect(error).toBeInstanceOf(DataSourceError);
		expect(error).toMatchObject({
			message: "The server's answer wasn't what this page expects. Reload the page and try again.",
		});
	});

	it("a button posts the item id, action and the press's request id exactly, and reads done and refused", async () => {
		const done = { kind: "done", itemId: "didnt-post:entry-006", action: "skip", message: "Skipped." };
		const server = admin(() => json(done));
		const source = await server.open();
		const request = { itemId: "didnt-post:entry-006", action: "skip", requestId: "press-skip-0001" } as const;
		expect(await source.reconcileAction(request)).toEqual(done);
		expect(server.calls).toEqual([{ method: "POST", path: "/api/reconcile/actions", body: request }]);
		const refused = { kind: "refused", message: "That one changed. Reload the page." };
		const other = await admin(() => json(refused)).open();
		expect(await other.reconcileAction(request)).toEqual(refused);
	});

	it("each button is sent as its own action word, and each reply is read as that button's answer", async () => {
		const itemId = "didnt-post:entry-006";
		const server = admin((call) => {
			const sent = typeof call.body === "object" && call.body !== null ? call.body : {};
			const action = "action" in sent ? sent.action : undefined;
			return json({ kind: "done", itemId, action, message: `Reply for ${String(action)}.` });
		});
		const source = await server.open();
		for (const action of RECONCILE_ACTIONS) {
			const result = await source.reconcileAction({ itemId, action, requestId: "press-each-0001" });
			expect(result).toEqual({ kind: "done", itemId, action, message: `Reply for ${action}.` });
		}
		const sent = server.calls.map((c) => (typeof c.body === "object" && c.body !== null ? c.body : {}));
		expect(sent.map((b) => ("action" in b ? b.action : undefined))).toEqual([...RECONCILE_ACTIONS]);
	});

	it("a Member's press is the server's 403; a reused request id (409) reads in words; odd answers are refused", async () => {
		const request = { itemId: "didnt-post:entry-006", action: "skip", requestId: "press-skip-0002" } as const;
		const member = await fakeServer(() =>
			json({ error: { code: "forbidden", message: "Only the admin can do that." } }, 403),
		).open();
		await expect(member.reconcileAction(request)).rejects.toMatchObject({ status: 403, code: "forbidden" });
		const reused = await admin(() =>
			json(
				{ error: { code: "conflict", message: "That request id was already used. Make a new request." } },
				409,
			),
		).open();
		await expect(reused.reconcileAction(request)).rejects.toMatchObject({
			status: 409,
			code: "conflict",
			message: "That request id was already used. Make a new request.",
		});
		for (const odd of [{ kind: "done" }, { kind: "maybe", message: "x" }, "ok", null]) {
			const source = await admin(() => json(odd)).open();
			await expect(source.reconcileAction(request)).rejects.toMatchObject({
				message: "The server's answer wasn't what this page expects. Reload the page and try again.",
			});
		}
	});
});

describe("the SimpleFIN settings", () => {
	const STATUS = { connected: true, key: "ready", unreadable: false, lastTestAt: null, needsRelogin: false };

	it("reads GET /api/simplefin as the status, and sends nothing with it", async () => {
		const server = fakeServer(() => json(STATUS), "admin");
		const source = await server.open();
		expect(await source.simplefinStatus()).toEqual(STATUS);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/simplefin", body: undefined }]);
	});

	it("a status with an unknown key state, or with the wrong shape, is refused in words, quoting nothing", async () => {
		for (const body of [
			{ ...STATUS, key: "huge" },
			{ connected: "yes" },
			{ ...STATUS, connected: undefined },
			[],
		]) {
			const source = await fakeServer(() => json(body), "admin").open();
			const failure = await source.simplefinStatus().then(
				() => undefined,
				(error: unknown) => error,
			);
			expect(failure).toBeInstanceOf(DataSourceError);
			expect(String(failure)).not.toMatch(/huge|yes/);
		}
	});

	it("posts the pasted token as one field to the token route, and reads connected", async () => {
		const server = fakeServer(() => json({ kind: "connected" }), "admin");
		const source = await server.open();
		expect(await source.simplefinConnect("pasted-token-text")).toEqual({ kind: "connected" });
		expect(server.calls).toEqual([
			{ method: "POST", path: "/api/simplefin/token", body: { token: "pasted-token-text" } },
		]);
	});

	it("a refusal is an answer with the Worker's words, not an error", async () => {
		const refusal = {
			kind: "refused",
			reason: "already-used",
			message: "SimpleFIN says this token was already used.",
		};
		const source = await fakeServer(() => json(refusal), "admin").open();
		expect(await source.simplefinConnect("t")).toEqual(refusal);
	});

	it("an answer that isn't a connect result (an unknown reason, a stray field) is refused in words", async () => {
		for (const body of [{ kind: "refused", reason: "mystery", message: "x" }, { kind: "ok" }, "nope"]) {
			const source = await fakeServer(() => json(body), "admin").open();
			await expect(source.simplefinConnect("t")).rejects.toMatchObject({ name: "DataSourceError" });
		}
	});

	it("disconnect is DELETE /api/simplefin and reads disconnected", async () => {
		const server = fakeServer(() => json({ kind: "disconnected" }), "admin");
		const source = await server.open();
		expect(await source.simplefinDisconnect()).toEqual({ kind: "disconnected" });
		expect(server.calls).toEqual([{ method: "DELETE", path: "/api/simplefin", body: undefined }]);
	});

	it("a Member's calls are the server's 403 in its own words, with status and code", async () => {
		const forbidden = () =>
			json(
				{
					error: { code: "forbidden", message: "Only an Admin can see or change the SimpleFIN connection." },
				},
				403,
			);
		const source = await fakeServer(forbidden).open();
		for (const call of [
			() => source.simplefinStatus(),
			() => source.simplefinConnect("t"),
			() => source.simplefinDisconnect(),
		]) {
			await expect(call()).rejects.toMatchObject({
				message: "Only an Admin can see or change the SimpleFIN connection.",
				status: 403,
				code: "forbidden",
			});
		}
	});

	it("no connection reads as unreachable; the token is never in an error message", async () => {
		const token = "super-secret-token-text";
		const down = createApiDataSource({
			base: "http://localhost",
			fetch: (input) =>
				new URL(input instanceof Request ? input.url : String(input), "http://localhost").pathname ===
				"/api/me"
					? Promise.resolve(json({ person: { id: "gomez", name: "Gomez" }, role: "admin" }))
					: new URL(String(input instanceof Request ? input.url : input), "http://localhost").pathname ===
						  "/api/people"
						? Promise.resolve(json({ people: [{ id: "gomez", name: "Gomez", avatar: null }] }))
						: Promise.reject(new TypeError(`failed to fetch with ${token}`)),
		});
		const source = await down;
		const failure = await source.simplefinConnect(token).then(
			() => undefined,
			(error: unknown) => error,
		);
		expect(failure).toBeInstanceOf(DataSourceError);
		expect(String(failure)).toContain("Can't reach the server right now.");
		expect(String(failure)).not.toContain(token);
	});
});

describe("the Aliases page", () => {
	const admin = (answer: Parameters<typeof fakeServer>[0]) => fakeServer(answer, "admin");
	const table = aliasesSnapshot("list");
	const body = {
		requestId: "press-alias-0001",
		match: "Cobweb",
		merchant: "Cobweb Subscription Box",
		cardPayment: false,
		notes: "",
	} as const;

	it("reads GET /api/aliases/snapshot and sends nothing with it", async () => {
		const server = admin(() => json(table));
		const read = await (await server.open()).aliasesSnapshot();
		expect(read).toEqual(table);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/aliases/snapshot", body: undefined }]);
	});

	it("an answer that isn't an Aliases snapshot is refused in words, quoting nothing", async () => {
		for (const odd of [{ aliases: "none", secret: "do-not-quote" }, [], "text"]) {
			const source = await admin(() => json(odd)).open();
			const error: unknown = await source.aliasesSnapshot().catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(String(error)).toContain("wasn't what this page expects");
			expect(String(error)).not.toContain("do-not-quote");
		}
	});

	it("a save posts exactly the row's fields and the press's request id to /api/aliases, and reads saved", async () => {
		const server = admin(() => json({ kind: "saved", id: "alias-9" }));
		const source = await server.open();
		const result = await source.saveAlias({
			...body,
			id: "alias-9",
			envelopeId: "shopping",
			owner: "gomez",
			cardPayment: true,
			notes: "monthly",
		});
		expect(result).toEqual({ kind: "saved", id: "alias-9" });
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/aliases",
				body: {
					requestId: "press-alias-0001",
					id: "alias-9",
					match: "Cobweb",
					merchant: "Cobweb Subscription Box",
					envelopeId: "shopping",
					owner: "gomez",
					cardPayment: true,
					notes: "monthly",
				},
			},
		]);
	});

	it("a new row sends no id, envelope or owner, and nothing stray rides along", async () => {
		const server = admin(() => json({ kind: "saved", id: "alias-10" }));
		const source = await server.open();
		const withStray = { ...body, stray: "x" };
		await source.saveAlias(withStray);
		expect(server.calls.at(0)?.body).toEqual({
			requestId: "press-alias-0001",
			match: "Cobweb",
			merchant: "Cobweb Subscription Box",
			cardPayment: false,
			notes: "",
		});
	});

	it("a refusal and a gone row are answers with the server's words, not errors", async () => {
		const refused = {
			kind: "refused",
			errors: {
				match: "Enter the words the bank shows for this merchant.",
				owner: "Pick one of the people in the list.",
			},
			first: "match",
		};
		expect(await (await admin(() => json(refused)).open()).saveAlias(body)).toEqual(refused);
		const gone = { kind: "gone", message: "That alias is already gone. The list has been read again." };
		expect(await (await admin(() => json(gone)).open()).saveAlias({ ...body, id: "alias-9" })).toEqual(gone);
		expect(await (await admin(() => json(gone)).open()).removeAlias("alias-9", "press-alias-0002")).toEqual(
			gone,
		);
	});

	it("an odd save answer (an unknown field name, an unknown kind) is refused in words", async () => {
		for (const odd of [
			{ kind: "refused", errors: { colour: "red" }, first: "match" },
			{ kind: "refused", errors: {}, first: "colour" },
			{ kind: "maybe" },
		]) {
			const source = await admin(() => json(odd)).open();
			await expect(source.saveAlias(body)).rejects.toThrow("wasn't what this page expects");
		}
	});

	it("a removal posts the request id to the row's own route, with the id URL-encoded, and reads removed", async () => {
		const server = admin(() => json({ kind: "removed" }));
		const source = await server.open();
		expect(await source.removeAlias("alias/../me", "press-alias-0003")).toEqual({ kind: "removed" });
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/aliases/alias%2F..%2Fme/remove",
				body: { requestId: "press-alias-0003" },
			},
		]);
	});

	it("a Member's calls are the server's 403 in its own words, with status and code", async () => {
		const forbidden = () =>
			json({ error: { code: "forbidden", message: "Only an Admin can use the Aliases page." } }, 403);
		const source = await fakeServer(forbidden).open();
		for (const call of [
			() => source.aliasesSnapshot(),
			() => source.saveAlias(body),
			() => source.removeAlias("alias-1", "press-alias-0004"),
		]) {
			await expect(call()).rejects.toMatchObject({
				message: "Only an Admin can use the Aliases page.",
				status: 403,
				code: "forbidden",
			});
		}
	});

	it("a 403 with no body gets words by status; a reused request id (409) reads in its words; no connection is unreachable", async () => {
		const bare = await fakeServer(() => new Response("", { status: 403 })).open();
		await expect(bare.aliasesSnapshot()).rejects.toMatchObject({
			status: 403,
			message: "This login can't do that.",
		});
		const reused = await admin(() =>
			json({ error: { code: "request-id-reused", message: "That request id was already used." } }, 409),
		).open();
		await expect(reused.saveAlias(body)).rejects.toMatchObject({ status: 409, code: "request-id-reused" });
		const down = await admin(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		for (const call of [
			() => down.aliasesSnapshot(),
			() => down.saveAlias(body),
			() => down.removeAlias("alias-1", "press-alias-0005"),
		]) {
			await expect(call()).rejects.toMatchObject({ message: "Can't reach the server right now." });
		}
	});
});

describe("the Recurring items page", () => {
	const admin = (answer: Parameters<typeof fakeServer>[0]) => fakeServer(answer, "admin");
	const table = recurringSnapshot("history");
	const day = parseIsoDate;
	const body = {
		requestId: "press-rec-0001",
		name: "Cobweb dusting",
		amountCents: -4_500,
		kind: "flex",
		schedule: { unit: "month", every: 1, day: 12, start: day("2026-12-03"), shift: "none" },
	} as const;

	it("reads GET /api/recurring/snapshot and sends nothing with it", async () => {
		const server = admin(() => json(table));
		const read = await (await server.open()).recurringSnapshot();
		expect(read).toEqual(table);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/recurring/snapshot", body: undefined }]);
	});

	it("an answer that isn't a Recurring items snapshot is refused in words, quoting nothing", async () => {
		for (const odd of [{ items: "none", secret: "do-not-quote" }, [], "text"]) {
			const source = await admin(() => json(odd)).open();
			const error: unknown = await source.recurringSnapshot().catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(String(error)).toContain("wasn't what this page expects");
			expect(String(error)).not.toContain("do-not-quote");
		}
	});

	it("a new item posts exactly its fields and the press's request id to /api/recurring, and reads saved", async () => {
		const server = admin(() => json({ kind: "saved", id: "recurring-new-1", change: "created" }));
		const source = await server.open();
		const result = await source.saveRecurring(body);
		expect(result).toEqual({ kind: "saved", id: "recurring-new-1", change: "created" });
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/recurring",
				body: {
					requestId: "press-rec-0001",
					name: "Cobweb dusting",
					amountCents: -4_500,
					kind: "flex",
					schedule: { unit: "month", every: 1, day: 12, start: "2026-12-03", shift: "none" },
				},
			},
		]);
	});

	it("a change sends the item's id and what the page saw of it; a weekly item sends its weekday, an end day and a paycheck kind", async () => {
		const server = admin(() =>
			json({ kind: "saved", id: "recurring-9", change: "changed", endedOn: "2026-12-09" }),
		);
		const source = await server.open();
		const changed: RecurringSaveBody = {
			...body,
			id: "recurring-4",
			basis: "basis-text",
			kind: "income",
			paycheck: "paycheck",
			schedule: {
				unit: "week",
				every: 2,
				weekday: 5,
				start: day("2026-12-10"),
				end: day("2027-06-30"),
				shift: "before",
			},
		};
		const withStray = { ...changed, stray: "x" };
		await source.saveRecurring(withStray);
		expect(server.calls.at(0)?.body).toEqual({
			requestId: "press-rec-0001",
			id: "recurring-4",
			basis: "basis-text",
			name: "Cobweb dusting",
			amountCents: -4_500,
			kind: "income",
			paycheck: "paycheck",
			schedule: {
				unit: "week",
				every: 2,
				weekday: 5,
				start: "2026-12-10",
				end: "2027-06-30",
				shift: "before",
			},
		});
	});

	it("a refusal, a stale item and a gone item are answers with the server's words, not errors", async () => {
		const refused = { kind: "refused", errors: { name: "Enter a name for this item." }, first: "name" };
		expect(await (await admin(() => json(refused)).open()).saveRecurring(body)).toEqual(refused);
		const stale = { kind: "stale", message: "That item changed first. The list has been read again." };
		expect(
			await (await admin(() => json(stale)).open()).saveRecurring({ ...body, id: "recurring-9" }),
		).toEqual(stale);
		const gone = { kind: "gone", message: "That item is already gone. The list has been read again." };
		expect(
			await (await admin(() => json(gone)).open()).saveRecurring({ ...body, id: "recurring-9" }),
		).toEqual(gone);
		expect(
			await (await admin(() => json(gone)).open()).removeRecurring("recurring-9", "press-rec-0002", "b"),
		).toEqual(gone);
	});

	it("an odd save answer (an unknown field name, an unknown kind) is refused in words", async () => {
		for (const odd of [
			{ kind: "refused", errors: { colour: "red" }, first: "name" },
			{ kind: "refused", errors: {}, first: "colour" },
			{ kind: "saved", id: "recurring-9", change: "sideways" },
			{ kind: "maybe" },
		]) {
			const source = await admin(() => json(odd)).open();
			await expect(source.saveRecurring(body)).rejects.toThrow("wasn't what this page expects");
		}
	});

	it("End posts the request id, what the page saw and the day to the item's own route, with the id URL-encoded", async () => {
		const server = admin(() => json({ kind: "ended", on: "2026-12-31", same: false }));
		const source = await server.open();
		expect(await source.endRecurring("rec/../me", "press-rec-0003", "basis-text", day("2026-12-31"))).toEqual(
			{
				kind: "ended",
				on: "2026-12-31",
				same: false,
			},
		);
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/recurring/rec%2F..%2Fme/end",
				body: { requestId: "press-rec-0003", basis: "basis-text", on: "2026-12-31" },
			},
		]);
	});

	it("a removal posts the request id and what the page saw to the item's own route, and reads removed", async () => {
		const server = admin(() => json({ kind: "removed" }));
		const source = await server.open();
		expect(await source.removeRecurring("rec/../me", "press-rec-0004", "basis-text")).toEqual({
			kind: "removed",
		});
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/recurring/rec%2F..%2Fme/remove",
				body: { requestId: "press-rec-0004", basis: "basis-text" },
			},
		]);
	});

	it("a Member's calls are the server's 403 in its own words, with status and code", async () => {
		const forbidden = () =>
			json({ error: { code: "forbidden", message: "Only an Admin can use the Recurring items page." } }, 403);
		const source = await fakeServer(forbidden).open();
		for (const call of [
			() => source.recurringSnapshot(),
			() => source.saveRecurring(body),
			() => source.endRecurring("recurring-1", "press-rec-0005", "b", day("2026-12-31")),
			() => source.removeRecurring("recurring-1", "press-rec-0006", "b"),
		]) {
			await expect(call()).rejects.toMatchObject({
				message: "Only an Admin can use the Recurring items page.",
				status: 403,
				code: "forbidden",
			});
		}
	});

	it("a reused request id (409) reads in its words, and no connection is unreachable", async () => {
		const reused = await admin(() =>
			json({ error: { code: "request-id-reused", message: "That request id was already used." } }, 409),
		).open();
		await expect(reused.saveRecurring(body)).rejects.toMatchObject({
			status: 409,
			code: "request-id-reused",
		});
		const down = await admin(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		for (const call of [
			() => down.recurringSnapshot(),
			() => down.saveRecurring(body),
			() => down.endRecurring("recurring-1", "press-rec-0007", "b", day("2026-12-31")),
			() => down.removeRecurring("recurring-1", "press-rec-0008", "b"),
		]) {
			await expect(call()).rejects.toMatchObject({ message: "Can't reach the server right now." });
		}
	});
});
