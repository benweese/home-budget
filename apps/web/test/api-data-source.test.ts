import { describe, expect, it } from "vitest";
import { RECONCILE_ACTIONS, bobChipsFor, cleanupWizardSnapshot, parseIsoDate } from "@home-budget/core";
import type { RecurringSaveBody } from "@home-budget/core/wire";
import { PICTURE_JPEG, PICTURE_PNG } from "@home-budget/mocks";
import {
	aliasesSnapshot,
	cleanupWizardLines,
	cleanupWizardRead,
	cardsSnapshot,
	demoNow,
	envelopesSnapshot,
	recurringSnapshot,
	saleEventContext,
	saleEventsPageView,
	movementsSnapshot,
	settingsSnapshot,
	tagsSnapshot,
} from "@home-budget/mocks";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { createApiDataSource } from "../src/data/api-data-source.ts";
import { DataSourceError } from "../src/data/data-source.ts";

const day = parseIsoDate;
const THIS_WEEK = day("2026-12-01");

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
	people: readonly unknown[] = [
		{ id: "gomez", name: "Gomez", avatar: "badge-1" },
		{ id: "morticia", name: "Morticia", avatar: null },
	],
) {
	const calls: Call[] = [];
	/** The query string of each call in `calls`, in the same order. */
	const searches: string[] = [];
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
			return json({ people });
		}
		calls.push(call);
		searches.push(url.search);
		return answer(call);
	};
	return {
		calls,
		searches,
		open: (extra: { readonly token?: string } = {}) =>
			createApiDataSource({ base: "http://localhost", fetch: send, ...extra }),
	};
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

describe("Log out", () => {
	it("carries Access's logout address in the session on the real app", async () => {
		const source = await fakeServer(() => json({})).open();
		expect((await source.session()).signOutUrl).toBe("/cdn-cgi/access/logout");
	});

	it("leaves it out when a local stub login is in use (no Access to log out of)", async () => {
		const source = await fakeServer(() => json({})).open({ token: "a.b.c" });
		expect((await source.session()).signOutUrl).toBeUndefined();
	});
});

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

// Real answers, made by the mock (so the shapes are core's own): one add, one edit, one Private change, one remove.
const ledgerMock = createMockDataSource({ as: "member", now: demoNow });
const asked = {
	direction: "out" as const,
	amountText: "3.50",
	note: "Gloom Coffee",
	date: "2026-12-03",
	envelopeId: "eatingout",
	private: false,
	requestId: "press-ledger-0001",
};
const added = await ledgerMock.addTransaction(asked);
if (!added.ok) throw new Error("the mock should add");
const editAsked = {
	entryId: added.entryId,
	amountText: "4.00",
	note: "Gloom Coffee",
	date: "2026-12-03",
	envelopeId: "eatingout",
	status: "charged" as const,
	private: false,
	requestId: "press-ledger-0002",
};
const edited = await ledgerMock.editTransaction(editAsked);
if (!edited.ok) throw new Error("the mock should edit");
const ticked = await ledgerMock.setPrivate({
	entryId: added.entryId,
	private: true,
	requestId: "press-ledger-0003",
});
if (!ticked.ok) throw new Error("the mock should tick Private");
const removed = await ledgerMock.removeTransaction({
	entryId: added.entryId,
	requestId: "press-ledger-0004",
});
if (!removed.ok) throw new Error("the mock should remove");
const id = encodeURIComponent(added.entryId);

describe("the Lynx Ledger", () => {
	it("reads the snapshot from its own address", async () => {
		const server = fakeServer(async () => json(await ledgerMock.ledgerSnapshot()));
		const source = await server.open();
		const snapshot = await source.ledgerSnapshot();
		expect(server.calls.map((c) => [c.method, c.path])).toEqual([["GET", "/api/snapshot/ledger"]]);
		expect(snapshot.entryFacts.some((f) => f.entryId === added.entryId)).toBe(false);
		expect(snapshot.ledger.entries.length).toBeGreaterThan(0);
	});

	it("sends an add as one request, and reads core's answer, a refusal in words included", async () => {
		const server = fakeServer(() => json(added));
		const source = await server.open();
		expect(await source.addTransaction(asked)).toMatchObject({ ok: true, entryId: added.entryId });
		const { requestId, ...fields } = asked;
		expect(server.calls).toEqual([
			{ method: "POST", path: "/api/ledger/transactions", body: { ...fields, requestId } },
		]);
		const problems = {
			ok: false,
			problems: [{ field: "amount", message: "Enter an amount." }],
			firstField: "amount",
			summary: "Nothing was added. Fix the 1 marked field and try again.",
		};
		const refused = await fakeServer(() => json(problems)).open();
		expect(await refused.addTransaction({ ...asked, amountText: "" })).toEqual(problems);
	});

	it("an edit and a Private change go to the entry's own address, encoded, with their request ids", async () => {
		const server = fakeServer((call) => json(call.path.endsWith("/private") ? ticked : edited));
		const source = await server.open();
		expect(await source.editTransaction(editAsked)).toMatchObject({ ok: true });
		expect(
			await source.setPrivate({ entryId: added.entryId, private: true, requestId: "press-ledger-0003" }),
		).toMatchObject({ ok: true });
		const { entryId, requestId, ...fields } = editAsked;
		expect(entryId).toBe(added.entryId);
		expect(server.calls).toEqual([
			{ method: "PATCH", path: `/api/ledger/transactions/${id}`, body: { ...fields, requestId } },
			{
				method: "PATCH",
				path: `/api/ledger/transactions/${id}/private`,
				body: { private: true, requestId: "press-ledger-0003" },
			},
		]);
	});

	it("a Private change sends the note only when there is one", async () => {
		const server = fakeServer(() => json(ticked));
		const source = await server.open();
		await source.setPrivate({
			entryId: added.entryId,
			private: false,
			note: "Venmo - dinner",
			requestId: "press-ledger-0005",
		});
		expect(server.calls.at(0)?.body).toEqual({
			private: false,
			note: "Venmo - dinner",
			requestId: "press-ledger-0005",
		});
	});

	it("Remove, Undo of an add and Undo of a change each have their own address", async () => {
		const server = fakeServer((call) =>
			json(
				call.path.endsWith("/remove")
					? removed
					: call.path.endsWith("/undo-add")
						? { kind: "undone", entryId: added.entryId, movedBack: false, message: "Undone." }
						: { kind: "undone", message: "Undone. Gloom Coffee is back." },
			),
		);
		const source = await server.open();
		expect(
			await source.removeTransaction({ entryId: added.entryId, requestId: "press-ledger-0004" }),
		).toMatchObject({ ok: true });
		expect(await source.undoTransaction(added.entryId, "press-ledger-0006")).toMatchObject({
			kind: "undone",
		});
		expect(await source.undoLedgerChange("undo-press-ledger-0004", "press-ledger-0007")).toMatchObject({
			kind: "undone",
		});
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: `/api/ledger/transactions/${id}/remove`,
				body: { requestId: "press-ledger-0004" },
			},
			{
				method: "POST",
				path: `/api/ledger/transactions/${id}/undo-add`,
				body: { requestId: "press-ledger-0006" },
			},
			{
				method: "POST",
				path: "/api/ledger/undo/undo-press-ledger-0004",
				body: { requestId: "press-ledger-0007" },
			},
		]);
	});

	it("sends an unlock and a lock again to the entry's own addresses, and reads core's answer", async () => {
		const admin = createMockDataSource({ as: "admin", now: demoNow });
		const grocer = (await admin.ledgerSnapshot()).ledger.entries.find((e) => e.note === "Graveside Grocer");
		if (grocer === undefined) throw new Error("the mock has no Graveside Grocer");
		const opened = await admin.unlockTransaction({ entryId: grocer.id, requestId: "press-lock-0001" });
		if (!opened.ok) throw new Error("the mock should unlock");
		const locked = await admin.relockTransaction({ entryId: grocer.id, requestId: "press-lock-0002" });
		if (!locked.ok) throw new Error("the mock should lock again");
		const server = fakeServer((call) => json(call.path.endsWith("/relock") ? locked : opened));
		const source = await server.open();
		const lockId = encodeURIComponent(grocer.id);
		expect(await source.unlockTransaction({ entryId: grocer.id, requestId: "press-lock-0001" })).toEqual(
			opened,
		);
		expect(await source.relockTransaction({ entryId: grocer.id, requestId: "press-lock-0002" })).toEqual(
			locked,
		);
		expect(server.calls).toEqual([
			{ method: "POST", path: `/api/entries/${lockId}/unlock`, body: { requestId: "press-lock-0001" } },
			{ method: "POST", path: `/api/entries/${lockId}/relock`, body: { requestId: "press-lock-0002" } },
		]);
		// A refusal in words is an answer, and a Member's 403 is an error with its status.
		const said = await fakeServer(() =>
			json({ ok: false, message: "That line is already unlocked." }),
		).open();
		expect(await said.unlockTransaction({ entryId: grocer.id, requestId: "press-lock-0003" })).toEqual({
			ok: false,
			message: "That line is already unlocked.",
		});
		const forbidden = await fakeServer(() =>
			json({ error: { code: "forbidden", message: "Only the admin can do that." } }, 403),
		).open();
		await expect(
			forbidden.relockTransaction({ entryId: grocer.id, requestId: "press-lock-0004" }),
		).rejects.toMatchObject({ status: 403 });
	});

	it("a reorder posts the day, what the page drew and the new order, and reads every kind of answer", async () => {
		const answers = [
			{ ok: true, day: "2026-12-04", usual: false, confirmation: "Reordered Fri Dec 4." },
			{ ok: false, kind: "same" },
			{
				ok: false,
				kind: "stale",
				message: "That day changed while you were moving a line. It has been read again.",
			},
			{ ok: false, kind: "refused", message: "Not reordered. That day isn't on the ledger." },
		];
		const server = fakeServer(() => json(answers.shift()));
		const source = await server.open();
		const base = { day: "2026-12-04", expected: ["a", "b"], requestId: "press-order-0001" };
		// The day is in the address; the body holds the rest.
		const body = { expected: ["a", "b"], requestId: "press-order-0001" };
		expect(await source.reorderLedgerDay({ ...base, order: ["b", "a"] })).toMatchObject({
			ok: true,
			usual: false,
		});
		expect(await source.reorderLedgerDay(base)).toEqual({ ok: false, kind: "same" });
		expect(await source.reorderLedgerDay({ ...base, order: ["b", "a"] })).toMatchObject({ kind: "stale" });
		expect(await source.reorderLedgerDay({ ...base, order: undefined })).toMatchObject({ kind: "refused" });
		expect(server.calls.map((c) => [c.method, c.path, c.body])).toEqual([
			["POST", "/api/ledger/days/2026-12-04/order", { ...body, order: ["b", "a"] }],
			["POST", "/api/ledger/days/2026-12-04/order", body],
			["POST", "/api/ledger/days/2026-12-04/order", { ...body, order: ["b", "a"] }],
			// No order is sent as none (the usual order), never as an empty list.
			["POST", "/api/ledger/days/2026-12-04/order", body],
		]);
		const odd = await fakeServer(() => json({ ok: true })).open();
		await expect(odd.reorderLedgerDay(base)).rejects.toBeInstanceOf(DataSourceError);
	});

	it("an odd answer, a reused request id and no connection are DataSourceErrors in words", async () => {
		const odd = await fakeServer(() => json({ ok: true })).open();
		await expect(odd.addTransaction(asked)).rejects.toMatchObject({
			message: "The server's answer wasn't what this page expects. Reload the page and try again.",
		});
		const used = await fakeServer(() =>
			json(
				{ error: { code: "conflict", message: "That request id was already used. Make a new request." } },
				409,
			),
		).open();
		await expect(used.editTransaction(editAsked)).rejects.toMatchObject({ status: 409, code: "conflict" });
		const down = await fakeServer(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		for (const attempt of [
			() => down.ledgerSnapshot(),
			() => down.removeTransaction({ entryId: "a", requestId: "press-ledger-0008" }),
			() => down.unlockTransaction({ entryId: "a", requestId: "press-ledger-0009" }),
			() => down.relockTransaction({ entryId: "a", requestId: "press-ledger-0010" }),
		]) {
			const error: unknown = await attempt().catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(error).toMatchObject({ message: "Can't reach the server right now." });
		}
	});
});

describe("Find and fix", () => {
	const row = {
		id: "led-1",
		date: "2026-03-04",
		dayText: "Wed, Mar 4, 2026",
		name: "Cake #bfund",
		amountCents: -4_218,
		stateText: "Posted, locked",
		envelopeId: "",
		envelopeLabel: "No envelope",
		updatedAt: "v1",
		fix: { ok: true, envelopeIds: ["", "gifts"] },
	};
	const found = {
		rows: [row],
		total: 1,
		offset: 0,
		limit: 50,
		envelopes: [{ value: "gifts", label: "Gifts" }],
	};
	const done = {
		ok: true,
		batchId: "press-bulk-0001",
		envelopeLabel: "Gifts",
		fixed: 1,
		same: 0,
		stale: 0,
		gone: 0,
		refused: 0,
		summary: "1 fixed.",
		skipped: [],
	};

	it("a search sends only what is set, as the query string, and reads the page", async () => {
		const server = fakeServer(() => json(found), "admin");
		const api = await server.open();
		const page = await api.searchLedger({
			q: "cake",
			tag: "#bfund",
			from: day("2026-01-01"),
			envelope: "none",
			direction: "out",
			offset: 50,
			limit: 50,
		});
		expect(page.rows.at(0)?.name).toBe("Cake #bfund");
		const call = server.calls.at(-1);
		expect(call?.method).toBe("GET");
		expect(call?.path).toBe("/api/ledger/search");
		await api.searchLedger({ q: "", tag: "", envelope: "", direction: "any", offset: 0, limit: 50 });
		expect(server.calls.length).toBe(2);
	});

	it("the query string carries the fields and leaves the empty ones out", async () => {
		let seen = "";
		const send: typeof fetch = (input) => {
			const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
			if (url.pathname === "/api/me")
				return Promise.resolve(json({ person: { id: "gomez", name: "Gomez" }, role: "admin" }));
			if (url.pathname === "/api/people")
				return Promise.resolve(json({ people: [{ id: "gomez", name: "Gomez", avatar: null }] }));
			seen = url.search;
			return Promise.resolve(json(found));
		};
		const api = await createApiDataSource({ base: "http://localhost", fetch: send });
		await api.searchLedger({ q: "cake", tag: "", envelope: "none", direction: "out", offset: 0, limit: 50 });
		expect(new URLSearchParams(seen).get("q")).toBe("cake");
		expect(new URLSearchParams(seen).get("envelope")).toBe("none");
		expect(new URLSearchParams(seen).get("direction")).toBe("out");
		expect(new URLSearchParams(seen).has("tag")).toBe(false);
		expect(new URLSearchParams(seen).has("from")).toBe(false);
	});

	it("a Ledger search sends only what is set, as the query string, and reads the page", async () => {
		const answer = {
			count: 1,
			outCents: 4_218,
			inCents: 0,
			days: [
				{
					date: "2026-03-04",
					dayText: "Wed, Mar 4, 2026",
					lines: [
						{
							id: "led-1",
							date: "2026-03-04",
							name: "Cake #bfund",
							withheld: false,
							amountCents: -4_218,
							status: "posted",
							statusWord: "Posted",
							envelope: "No envelope",
							owner: { id: "gomez", name: "Gomez", avatar: null },
							recurring: false,
						},
					],
				},
			],
			shown: 1,
			countParts: [
				"1 match",
				", ",
				{ cents: 4_218, plain: true },
				" out, ",
				{ cents: 0, plain: true },
				" in",
			],
			countText: "1 match, $42.18 out, $0.00 in",
		};
		let seen = "";
		const send: typeof fetch = (input) => {
			const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
			if (url.pathname === "/api/me")
				return Promise.resolve(json({ person: { id: "gomez", name: "Gomez" }, role: "admin" }));
			if (url.pathname === "/api/people")
				return Promise.resolve(json({ people: [{ id: "gomez", name: "Gomez", avatar: null }] }));
			seen = `${url.pathname}${url.search}`;
			return Promise.resolve(json(answer));
		};
		const api = await createApiDataSource({ base: "http://localhost", fetch: send });
		const found = await api.findLedgerLines({
			text: "cake",
			tag: "",
			from: day("2026-01-01"),
			minCents: 500,
			direction: "out",
			envelope: "none",
			owner: "",
			status: "any",
			recurring: true,
			limit: 50,
			cursor: "2026-03-04|led-2",
		});
		expect(found.countText).toBe("1 match, $42.18 out, $0.00 in");
		expect(found.days.at(0)?.lines.at(0)?.owner).toEqual({ id: "gomez", name: "Gomez", avatar: null });
		const url = new URL(seen, "http://localhost");
		expect(url.pathname).toBe("/api/ledger/find");
		const params = Object.fromEntries(url.searchParams);
		expect(params).toEqual({
			q: "cake",
			from: "2026-01-01",
			min: "500",
			direction: "out",
			envelope: "none",
			recurring: "1",
			limit: "50",
			cursor: "2026-03-04|led-2",
		});
	});

	it("Fix them posts the envelope, the lines with their versions and the press's request id", async () => {
		const server = fakeServer(() => json(done), "admin");
		const answer = await (
			await server.open()
		).bulkFixEnvelopes({
			requestId: "press-bulk-0001",
			envelopeId: "gifts",
			lines: [{ id: "led-1", updatedAt: "v1" }],
		});
		expect(answer).toEqual(done);
		expect(server.calls.at(-1)).toEqual({
			method: "POST",
			path: "/api/ledger/bulk-fix",
			body: { requestId: "press-bulk-0001", envelopeId: "gifts", lines: [{ id: "led-1", updatedAt: "v1" }] },
		});
	});

	it("a refusal in the answer is an answer, and Undo posts the batch", async () => {
		const refused = await (
			await fakeServer(
				() => json({ ok: false, message: "That envelope isn't available. Search again." }),
				"admin",
			).open()
		).bulkFixEnvelopes({
			requestId: "press-bulk-0002",
			envelopeId: "x",
			lines: [{ id: "led-1", updatedAt: "v1" }],
		});
		expect(refused).toEqual({ ok: false, message: "That envelope isn't available. Search again." });
		const server = fakeServer(
			() => json({ kind: "undone", undone: 1, refused: 0, message: "Undone. 1 line is back as it was." }),
			"admin",
		);
		const undone = await (
			await server.open()
		).undoBulkFix({ requestId: "press-undo-0001", batchId: "press-bulk-0001" });
		expect(undone).toEqual({
			kind: "undone",
			undone: 1,
			refused: 0,
			message: "Undone. 1 line is back as it was.",
		});
		expect(server.calls.at(-1)).toEqual({
			method: "POST",
			path: "/api/ledger/bulk-fix/undo",
			body: { requestId: "press-undo-0001", batchId: "press-bulk-0001" },
		});
	});

	it("a Member's 403, a reused request id, an odd answer and no connection are DataSourceErrors in words", async () => {
		const query = { q: "", tag: "", envelope: "", direction: "any", offset: 0, limit: 50 } as const;
		const forbidden = await fakeServer(() =>
			json({ error: { code: "forbidden", message: "Only the admin can use Find and fix." } }, 403),
		).open();
		await expect(forbidden.searchLedger(query)).rejects.toMatchObject({ status: 403 });
		const used = await fakeServer(
			() =>
				json(
					{ error: { code: "conflict", message: "That request id was already used. Make a new request." } },
					409,
				),
			"admin",
		).open();
		await expect(
			used.bulkFixEnvelopes({
				requestId: "press-bulk-0003",
				envelopeId: "",
				lines: [{ id: "a", updatedAt: "v1" }],
			}),
		).rejects.toMatchObject({ status: 409, code: "conflict" });
		const odd = await fakeServer(() => json({ rows: "no" }), "admin").open();
		await expect(odd.searchLedger(query)).rejects.toMatchObject({
			message: "The server's answer wasn't what this page expects. Reload the page and try again.",
		});
		const down = await fakeServer(() => {
			throw new TypeError("Failed to fetch");
		}, "admin").open();
		for (const attempt of [
			() => down.searchLedger(query),
			() =>
				down.bulkFixEnvelopes({
					requestId: "press-bulk-0004",
					envelopeId: "",
					lines: [{ id: "a", updatedAt: "v1" }],
				}),
			() => down.undoBulkFix({ requestId: "press-undo-0002", batchId: "b" }),
		]) {
			const error: unknown = await attempt().catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(error).toMatchObject({ message: "Can't reach the server right now." });
		}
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

	it("a 429 is the server's own calm words with its status and code; with no body it gets calm words of its own", async () => {
		const words =
			"That's a lot of changes in a short time. Nothing was lost. Wait about 13 seconds and try again.";
		const limited = await fakeServer(() =>
			json({ error: { code: "too_many_requests", message: words } }, 429),
		).open();
		await expect(limited.reconcileSnapshot()).rejects.toMatchObject({
			status: 429,
			code: "too_many_requests",
			message: words,
		});
		const bare = await fakeServer(() => new Response("", { status: 429 })).open();
		await expect(bare.reconcileSnapshot()).rejects.toMatchObject({
			status: 429,
			message: "That's a lot in a short time. Nothing was lost. Wait a moment and try again.",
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

	it("Pull now posts to its route and reads done, refused and failed, in the server's words", async () => {
		const answers = [
			{
				kind: "done",
				mode: "dry-run",
				message: "Dry run done: nothing was written to the record. Checked 3 lines.",
			},
			{ kind: "refused", reason: "busy", message: "A pull started less than a minute ago." },
			{ kind: "failed", message: "The bank didn't answer, so nothing changed." },
		];
		for (const answer of answers) {
			const server = admin(() => json(answer));
			const source = await server.open();
			expect(await source.pullNow()).toEqual(answer);
			expect(server.calls).toEqual([{ method: "POST", path: "/api/reconcile/pull", body: undefined }]);
		}
	});

	it("Pull now refuses a Member (403) and an answer that isn't one of its answers", async () => {
		const member = await fakeServer(() =>
			json({ error: { code: "forbidden", message: "Only the admin can do that." } }, 403),
		).open();
		await expect(member.pullNow()).rejects.toMatchObject({ status: 403, code: "forbidden" });
		const odd = await admin(() => json({ kind: "done", mode: "sometimes", message: "x" })).open();
		await expect(odd.pullNow()).rejects.toBeInstanceOf(DataSourceError);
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

	it("reads GET /api/aliases/cleanup-wizard for the cleanup wizard and sends nothing with it", async () => {
		const wizard = cleanupWizardSnapshot({
			read: cleanupWizardRead,
			snapshot: table,
			lines: cleanupWizardLines("list"),
		});
		const server = admin(() => json(wizard));
		expect(await (await server.open()).cleanupWizard()).toEqual(wizard);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/aliases/cleanup-wizard", body: undefined }]);
		const odd = await admin(() => json({ groups: "none", secret: "do-not-quote" })).open();
		const error: unknown = await odd.cleanupWizard().catch((e: unknown) => e);
		expect(error).toBeInstanceOf(DataSourceError);
		expect(String(error)).not.toContain("do-not-quote");
	});

	it("reads GET /api/aliases/names for the type-ahead and sends nothing with it", async () => {
		const names = { names: [{ name: "Cobweb Subscription Box", match: "Cobweb" }, { name: "Crypt Card" }] };
		const server = admin(() => json(names));
		expect(await (await server.open()).aliasNames()).toEqual(names);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/aliases/names", body: undefined }]);
	});

	it("an answer that isn't a list of names is refused in words, quoting nothing", async () => {
		for (const odd of [{ names: "none", secret: "do-not-quote" }, [], { names: [{ nope: 1 }] }]) {
			const source = await admin(() => json(odd)).open();
			const error: unknown = await source.aliasNames().catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(String(error)).not.toContain("do-not-quote");
		}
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

	it("a save that applies posts the moment and count of the question with it, and reads what was applied", async () => {
		const applied = {
			applied: 2,
			skipped: 1,
			rest: 0,
			words: "2 applied, 1 changed meanwhile and was skipped.",
		};
		const server = admin(() => json({ kind: "saved", id: "alias-9", applied }));
		const source = await server.open();
		const result = await source.saveAlias({
			...body,
			apply: { asOf: "2026-12-03T15:00:00.000Z", count: 3 },
		});
		expect(result).toEqual({ kind: "saved", id: "alias-9", applied });
		expect(server.calls.at(0)?.body).toEqual({
			requestId: "press-alias-0001",
			match: "Cobweb",
			merchant: "Cobweb Subscription Box",
			cardPayment: false,
			notes: "",
			apply: { asOf: "2026-12-03T15:00:00.000Z", count: 3 },
		});
	});

	it("the question posts the form's fields (and again) to /api/aliases/apply-preview and reads the preview", async () => {
		const preview = {
			kind: "preview",
			asOf: "2026-12-03T15:00:00.000Z",
			count: 3,
			total: 3,
			rest: 0,
			question: "Also apply to 3 earlier entries?",
			sample: ["Tue, Dec 1: Cobweb. Merchant becomes Cobweb Subscription Box."],
			sampleMore: "",
			heldWords: [],
			capWords: "",
		};
		const server = admin(() => json(preview));
		const source = await server.open();
		const form = { match: body.match, merchant: body.merchant, cardPayment: false, notes: "" };
		const withStray = { ...form, id: "alias-9", again: true, stray: "x" };
		expect(await source.previewAliasApply(withStray)).toEqual(preview);
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/aliases/apply-preview",
				body: {
					id: "alias-9",
					match: "Cobweb",
					merchant: "Cobweb Subscription Box",
					cardPayment: false,
					notes: "",
					again: true,
				},
			},
		]);
		const refused = { kind: "refused", errors: { match: "Enter the words." }, first: "match" };
		expect(await (await admin(() => json(refused)).open()).previewAliasApply(form)).toEqual(refused);
		await expect(
			(await admin(() => json({ kind: "preview", count: "many" })).open()).previewAliasApply(form),
		).rejects.toThrow("wasn't what this page expects");
		const forbidden = await fakeServer(() =>
			json({ error: { code: "forbidden", message: "Only an Admin can use the Aliases page." } }, 403),
		).open();
		await expect(forbidden.previewAliasApply(form)).rejects.toMatchObject({ status: 403 });
	});

	it("a merge posts the picked rows, the kept row and the one name, envelope and owner to /api/aliases/merge (and the question to merge-preview)", async () => {
		const merged = {
			kind: "merged",
			id: "alias-1",
			removed: 2,
			changed: 1,
			applied: { applied: 3, skipped: 0, rest: 0, words: "Applied to 3 entries." },
		};
		const server = admin(() => json(merged));
		const source = await server.open();
		const merge = {
			ids: ["alias-1", "alias-2", "alias-3"],
			keepId: "alias-1",
			merchant: "Cobweb Subscription Box",
			envelopeId: "shopping",
			owner: "gomez",
			removeCovered: true,
		};
		expect(
			await source.mergeAliases({
				...merge,
				requestId: "press-alias-0006",
				apply: { asOf: "2026-12-03T15:00:00.000Z", count: 3 },
			}),
		).toEqual(merged);
		const preview = {
			kind: "preview",
			asOf: "2026-12-03T15:00:00.000Z",
			count: 3,
			total: 3,
			rest: 0,
			question: "Also apply to 3 earlier entries?",
			sample: [],
			sampleMore: "",
			heldWords: [],
			capWords: "",
		};
		const asked = admin(() => json(preview));
		expect(await (await asked.open()).previewAliasMerge({ ...merge, again: true })).toEqual(preview);
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/aliases/merge",
				body: {
					requestId: "press-alias-0006",
					...merge,
					apply: { asOf: "2026-12-03T15:00:00.000Z", count: 3 },
				},
			},
		]);
		expect(asked.calls).toEqual([
			{ method: "POST", path: "/api/aliases/merge-preview", body: { ...merge, again: true } },
		]);
	});

	it("Tidy up with Bob posts the cursor (or nothing) to /api/aliases/cleanup-proposal and reads each kind of answer", async () => {
		const group = {
			id: "g1",
			keepId: "alias-1",
			name: "Cobweb",
			aliasIds: ["alias-1", "alias-2"],
			bankNames: [],
		};
		const answers = [
			{ kind: "proposal", groups: [group], dropped: 1, looked: 12, remaining: 3, next: "cursor-1" },
			{ kind: "resting", text: "I'm resting for now.", back: "2026-12-04T00:00:00.000Z" },
			{ kind: "unavailable", text: "No model here." },
			{ kind: "junk", text: "Couldn't read it." },
		];
		for (const answer of answers) {
			const server = admin(() => json(answer));
			const source = await server.open();
			expect(await source.proposeAliasCleanup({})).toEqual(answer);
			expect(await source.proposeAliasCleanup({ cursor: "cursor-1" })).toEqual(answer);
			expect(server.calls).toEqual([
				{ method: "POST", path: "/api/aliases/cleanup-proposal", body: {} },
				{ method: "POST", path: "/api/aliases/cleanup-proposal", body: { cursor: "cursor-1" } },
			]);
		}
	});

	it("Tidy up with Bob: an odd answer is refused in words, a 403 is the server's words, no connection is unreachable", async () => {
		const odd = await admin(() => json({ kind: "proposal", groups: [{ id: "g1" }] })).open();
		await expect(odd.proposeAliasCleanup({})).rejects.toThrow("wasn't what this page expects");
		const forbidden = await fakeServer(() =>
			json({ error: { code: "forbidden", message: "Only an Admin can use the Aliases page." } }, 403),
		).open();
		await expect(forbidden.proposeAliasCleanup({})).rejects.toMatchObject({ status: 403, code: "forbidden" });
		const down = await admin(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		await expect(down.proposeAliasCleanup({})).rejects.toMatchObject({
			message: "Can't reach the server right now.",
		});
	});

	it("a merge's refusal and gone answers are read as answers; an odd answer or a 403 is an error", async () => {
		const merge = { ids: ["alias-1", "alias-2"], keepId: "alias-1", merchant: "Cobweb", removeCovered: true };
		const refused = { kind: "refused", errors: { merchant: "Enter the name." }, first: "merchant" };
		const gone = { kind: "gone", message: "That alias is already gone. The list has been read again." };
		for (const answer of [refused, gone]) {
			const source = await admin(() => json(answer)).open();
			expect(await source.mergeAliases({ ...merge, requestId: "press-alias-0007" })).toEqual(answer);
			expect(await source.previewAliasMerge(merge)).toEqual(answer);
		}
		const odd = await admin(() => json({ kind: "maybe" })).open();
		await expect(odd.mergeAliases({ ...merge, requestId: "press-alias-0008" })).rejects.toThrow(
			"wasn't what this page expects",
		);
		const forbidden = await fakeServer(() =>
			json({ error: { code: "forbidden", message: "Only an Admin can use the Aliases page." } }, 403),
		).open();
		await expect(forbidden.mergeAliases({ ...merge, requestId: "press-alias-0009" })).rejects.toMatchObject({
			status: 403,
		});
		await expect(forbidden.previewAliasMerge(merge)).rejects.toMatchObject({ status: 403 });
		const down = await admin(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		await expect(down.mergeAliases({ ...merge, requestId: "press-alias-0010" })).rejects.toMatchObject({
			message: "Can't reach the server right now.",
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
			() => source.cleanupWizard(),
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
			() => down.cleanupWizard(),
			() => down.saveAlias(body),
			() => down.removeAlias("alias-1", "press-alias-0005"),
		]) {
			await expect(call()).rejects.toMatchObject({ message: "Can't reach the server right now." });
		}
	});
});

describe("the Cards page", () => {
	const admin = (answer: Parameters<typeof fakeServer>[0]) => fakeServer(answer, "admin");
	const table = cardsSnapshot("list");
	const body = { requestId: "press-card-0001", last4: "2468", owner: "gomez", notes: "" } as const;

	it("reads GET /api/cards/snapshot and sends nothing with it", async () => {
		const server = admin(() => json(table));
		const read = await (await server.open()).cardsSnapshot();
		expect(read).toEqual(table);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/cards/snapshot", body: undefined }]);
	});

	it("an answer that isn't a Cards snapshot is refused in words, quoting nothing", async () => {
		for (const odd of [{ cards: "none", secret: "do-not-quote" }, [], "text"]) {
			const source = await admin(() => json(odd)).open();
			const error: unknown = await source.cardsSnapshot().catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(String(error)).toContain("wasn't what this page expects");
			expect(String(error)).not.toContain("do-not-quote");
		}
	});

	it("a save posts exactly the row's fields and the press's request id to /api/cards, and reads saved", async () => {
		const server = admin(() => json({ kind: "saved", id: "card-9", change: "edited" }));
		const source = await server.open();
		const result = await source.saveCard({
			...body,
			id: "card-9",
			basis: "what it was",
			from: parseIsoDate("2026-10-01"),
			to: parseIsoDate("2026-12-31"),
			notes: "spare",
		});
		expect(result).toEqual({ kind: "saved", id: "card-9", change: "edited" });
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/cards",
				body: {
					requestId: "press-card-0001",
					id: "card-9",
					basis: "what it was",
					last4: "2468",
					owner: "gomez",
					from: parseIsoDate("2026-10-01"),
					to: parseIsoDate("2026-12-31"),
					notes: "spare",
				},
			},
		]);
	});

	it("a new row sends no id, basis or days, and nothing stray rides along", async () => {
		const server = admin(() => json({ kind: "saved", id: "card-10", change: "created" }));
		const source = await server.open();
		const withStray = { ...body, stray: "x" };
		await source.saveCard(withStray);
		expect(server.calls.at(0)?.body).toEqual({
			requestId: "press-card-0001",
			last4: "2468",
			owner: "gomez",
			notes: "",
		});
	});

	it("an end posts the day (or null) with the basis and request id to the row's own route, with the id URL-encoded", async () => {
		const server = admin(() => json({ kind: "ended", on: null, same: false }));
		const source = await server.open();
		const cleared = await source.endCard("card/../me", {
			requestId: "press-card-0002",
			basis: "b",
			on: null,
		});
		expect(cleared).toEqual({ kind: "ended", on: null, same: false });
		await source.endCard("card-1", {
			requestId: "press-card-0003",
			basis: "b",
			on: parseIsoDate("2026-12-31"),
		});
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/cards/card%2F..%2Fme/end",
				body: { requestId: "press-card-0002", basis: "b", on: null },
			},
			{
				method: "POST",
				path: "/api/cards/card-1/end",
				body: { requestId: "press-card-0003", basis: "b", on: parseIsoDate("2026-12-31") },
			},
		]);
	});

	it("a removal posts the request id and basis to the row's own route, with the id URL-encoded, and reads removed", async () => {
		const server = admin(() => json({ kind: "removed" }));
		const source = await server.open();
		expect(await source.removeCard("card/../me", { requestId: "press-card-0004", basis: "b" })).toEqual({
			kind: "removed",
		});
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/cards/card%2F..%2Fme/remove",
				body: { requestId: "press-card-0004", basis: "b" },
			},
		]);
	});

	it("a refusal, a changed row and a gone row are answers with the server's words, not errors", async () => {
		const refused = {
			kind: "refused",
			errors: { last4: "Use exactly 4 digits, 0 to 9. Keep a zero at the start if the card has one." },
			first: "last4",
		};
		expect(await (await admin(() => json(refused)).open()).saveCard(body)).toEqual(refused);
		const stale = { kind: "stale", message: "That card changed since you opened it." };
		const gone = { kind: "gone", message: "That card is already gone." };
		for (const answer of [stale, gone]) {
			const source = await admin(() => json(answer)).open();
			expect(await source.saveCard({ ...body, id: "card-9", basis: "b" })).toEqual(answer);
			expect(await source.endCard("card-9", { requestId: "press-card-0005", basis: "b", on: null })).toEqual(
				answer,
			);
			expect(await source.removeCard("card-9", { requestId: "press-card-0006", basis: "b" })).toEqual(answer);
		}
		const endRefused = { kind: "refused", message: "It can't end before it starts (Oct 1, 2026)." };
		const source = await admin(() => json(endRefused)).open();
		expect(
			await source.endCard("card-9", {
				requestId: "press-card-0007",
				basis: "b",
				on: parseIsoDate("2026-09-01"),
			}),
		).toEqual(endRefused);
	});

	it("an odd answer (an unknown field name, an unknown kind) is refused in words", async () => {
		for (const odd of [
			{ kind: "refused", errors: { colour: "red" }, first: "last4" },
			{ kind: "refused", errors: {}, first: "colour" },
			{ kind: "maybe" },
		]) {
			const source = await admin(() => json(odd)).open();
			await expect(source.saveCard(body)).rejects.toThrow("wasn't what this page expects");
			await expect(
				source.endCard("card-1", { requestId: "press-card-0008", basis: "b", on: null }),
			).rejects.toThrow("wasn't what this page expects");
		}
	});

	it("a Member's calls are the server's 403 in its own words, with status and code", async () => {
		const forbidden = () =>
			json({ error: { code: "forbidden", message: "Only an Admin can use the Cards page." } }, 403);
		const source = await fakeServer(forbidden).open();
		for (const call of [
			() => source.cardsSnapshot(),
			() => source.saveCard(body),
			() => source.endCard("card-1", { requestId: "press-card-0009", basis: "b", on: null }),
			() => source.removeCard("card-1", { requestId: "press-card-0010", basis: "b" }),
		]) {
			await expect(call()).rejects.toMatchObject({
				message: "Only an Admin can use the Cards page.",
				status: 403,
				code: "forbidden",
			});
		}
	});

	it("a reused request id (409) reads in its words; no connection is unreachable", async () => {
		const reused = await admin(() =>
			json({ error: { code: "request-id-reused", message: "That request id was already used." } }, 409),
		).open();
		await expect(reused.saveCard(body)).rejects.toMatchObject({ status: 409, code: "request-id-reused" });
		const down = await admin(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		for (const call of [
			() => down.cardsSnapshot(),
			() => down.saveCard(body),
			() => down.endCard("card-1", { requestId: "press-card-0011", basis: "b", on: null }),
			() => down.removeCard("card-1", { requestId: "press-card-0012", basis: "b" }),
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

	it("No end posts a null day (never a missing one), and reads the answer's null day", async () => {
		const server = admin(() => json({ kind: "ended", on: null, same: false }));
		const source = await server.open();
		expect(await source.endRecurring("recurring-1", "press-rec-0009", "basis-text", null)).toEqual({
			kind: "ended",
			on: null,
			same: false,
		});
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/recurring/recurring-1/end",
				body: { requestId: "press-rec-0009", basis: "basis-text", on: null },
			},
		]);
		const refused = await admin(() => json({ kind: "refused", message: "Because." })).open();
		expect(await refused.endRecurring("recurring-1", "press-rec-0010", "b", null)).toEqual({
			kind: "refused",
			message: "Because.",
		});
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
			() => source.endRecurring("recurring-1", "press-rec-0011", "b", null),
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
			() => down.endRecurring("recurring-1", "press-rec-0012", "b", null),
			() => down.removeRecurring("recurring-1", "press-rec-0008", "b"),
		]) {
			await expect(call()).rejects.toMatchObject({ message: "Can't reach the server right now." });
		}
	});
});

describe("the Envelopes page", () => {
	const admin = (answer: Parameters<typeof fakeServer>[0]) => fakeServer(answer, "admin");
	const household = envelopesSnapshot("gomez", "list");
	const body = {
		requestId: "press-env-0001",
		name: "Spring picnic",
		tag: "picnic",
		kind: "budget",
		start: day("2026-12-10"),
		end: day("2026-12-20"),
		cents: 15_000,
		private: false,
	} as const;

	it("reads GET /api/envelope-editor and sends nothing with it", async () => {
		const server = admin(() => json(household));
		const read = await (await server.open()).envelopesEditorSnapshot();
		expect(read).toEqual(household);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/envelope-editor", body: undefined }]);
	});

	it("an answer that isn't an Envelopes snapshot is refused in words, quoting nothing", async () => {
		for (const odd of [{ envelopes: "none", secret: "do-not-quote" }, [], "text"]) {
			const source = await admin(() => json(odd)).open();
			const error: unknown = await source.envelopesEditorSnapshot().catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(String(error)).toContain("wasn't what this page expects");
			expect(String(error)).not.toContain("do-not-quote");
		}
	});

	it("a new envelope posts exactly its fields and the request id to /api/envelope-editor, with no id or version", async () => {
		const server = admin(() => json({ kind: "saved", id: "env-req-press-env-0001" }));
		const source = await server.open();
		const withStray = { ...body, stray: "x" };
		expect(await source.saveEnvelope(withStray)).toEqual({ kind: "saved", id: "env-req-press-env-0001" });
		expect(server.calls).toEqual([{ method: "POST", path: "/api/envelope-editor", body }]);
	});

	it("an edit sends its id and the version it was made from", async () => {
		const server = admin(() => json({ kind: "saved", id: "reunion" }));
		const source = await server.open();
		await source.saveEnvelope({ ...body, id: "reunion", version: 3 });
		expect(server.calls.at(0)?.body).toEqual({ ...body, id: "reunion", version: 3 });
	});

	it("a refusal, a gone, a stale and a blocked answer are answers with the server's words, not errors", async () => {
		const answers = [
			{ kind: "refused", errors: { name: "Enter a name." }, first: "name" },
			{ kind: "gone", message: "That envelope is already gone. The list has been read again." },
			{ kind: "stale", message: "It changed first. The list has been read again." },
			{ kind: "blocked", message: "Only Gomez can change a private envelope." },
		];
		for (const answer of answers) {
			expect(await (await admin(() => json(answer)).open()).saveEnvelope(body)).toEqual(answer);
		}
	});

	it("an odd save answer (an unknown field name, an unknown kind) is refused in words", async () => {
		for (const odd of [
			{ kind: "refused", errors: { colour: "red" }, first: "name" },
			{ kind: "refused", errors: {}, first: "colour" },
			{ kind: "maybe" },
		]) {
			const source = await admin(() => json(odd)).open();
			await expect(source.saveEnvelope(body)).rejects.toThrow("wasn't what this page expects");
		}
	});

	it("close and reopen post the request id and version to the envelope's own route, with the id URL-encoded", async () => {
		const server = admin(() => json({ kind: "closed" }));
		const source = await server.open();
		expect(await source.closeEnvelope("env/../me", { requestId: "press-env-0002", version: 2 })).toEqual({
			kind: "closed",
		});
		const reopen = await admin(() => json({ kind: "reopened" })).open();
		expect(await reopen.reopenEnvelope("env-1", { requestId: "press-env-0003", version: 5 })).toEqual({
			kind: "reopened",
		});
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/envelope-editor/env%2F..%2Fme/close",
				body: { requestId: "press-env-0002", version: 2 },
			},
		]);
	});

	it("a fund's correction posts exactly its four fields to the fund's own route, and its Undo posts the request id to the correction's", async () => {
		const server = admin(() => json({ kind: "recorded", correctionId: "fcor-press-0001", message: "Done." }));
		const source = await server.open();
		const asked = {
			requestId: "press-0001",
			leftCents: 65_000,
			day: day("2026-12-02"),
			note: "Mis-typed a move",
		};
		const withStray = { ...asked, stray: "x" };
		expect(await source.fundCorrection("fund/../me", withStray)).toEqual({
			kind: "recorded",
			correctionId: "fcor-press-0001",
			message: "Done.",
		});
		const undo = admin(() => json({ kind: "undone", message: "Undone." }));
		const undoSource = await undo.open();
		expect(
			await undoSource.undoFundCorrection("fund/../me", "fcor/../1", { requestId: "press-0002" }),
		).toEqual({ kind: "undone", message: "Undone." });
		expect(server.calls).toEqual([
			{ method: "POST", path: "/api/envelope-editor/fund%2F..%2Fme/fund-correction", body: asked },
		]);
		expect(undo.calls).toEqual([
			{
				method: "POST",
				path: "/api/envelope-editor/fund%2F..%2Fme/fund-correction/fcor%2F..%2F1/undo",
				body: { requestId: "press-0002" },
			},
		]);
	});

	it("a correction answers refused, gone or blocked in the server's words; anything else is refused in words", async () => {
		const answers = [
			{ kind: "refused", errors: { left: "Type what is left." }, first: "left" },
			{ kind: "gone", message: "That envelope is already gone. The list has been read again." },
			{ kind: "blocked", message: "Only a fund can be corrected." },
		];
		for (const answer of answers) {
			const source = await admin(() => json(answer)).open();
			expect(
				await source.fundCorrection("fester", {
					requestId: "press-0003",
					leftCents: 1,
					day: day("2026-12-02"),
					note: "",
				}),
			).toEqual(answer);
		}
		const odd = await admin(() => json({ kind: "refused", errors: { amount: "x" }, first: "amount" })).open();
		await expect(
			odd.fundCorrection("fester", {
				requestId: "press-0004",
				leftCents: 1,
				day: day("2026-12-02"),
				note: "",
			}),
		).rejects.toThrow("wasn't what this page expects");
		const oddUndo = await admin(() => json({ kind: "maybe" })).open();
		await expect(oddUndo.undoFundCorrection("fester", "fcor-1", { requestId: "press-0005" })).rejects.toThrow(
			"wasn't what this page expects",
		);
	});

	it("a close answers closed, gone, stale or blocked; anything else is refused in words", async () => {
		const answers = [
			{ kind: "gone", message: "That envelope is already gone. The list has been read again." },
			{ kind: "stale", message: "It changed first. The list has been read again." },
			{ kind: "blocked", message: "The weekly envelopes can't be closed or renamed." },
		];
		for (const answer of answers) {
			const source = await admin(() => json(answer)).open();
			expect(await source.closeEnvelope("env-1", { requestId: "press-env-0004", version: 0 })).toEqual(
				answer,
			);
		}
		const odd = await admin(() => json({ kind: "maybe" })).open();
		await expect(odd.closeEnvelope("env-1", { requestId: "press-env-0005", version: 0 })).rejects.toThrow(
			"wasn't what this page expects",
		);
	});

	it("close and reopen for the week post to the envelope's own week routes, with the id URL-encoded", async () => {
		const server = admin(() => json({ kind: "closed" }));
		const source = await server.open();
		expect(
			await source.closeEnvelopeWeek("env/../me", {
				requestId: "press-env-0020",
				version: 2,
				weekStart: THIS_WEEK,
			}),
		).toEqual({
			kind: "closed",
		});
		const reopenServer = admin(() => json({ kind: "reopened" }));
		const reopen = await reopenServer.open();
		expect(
			await reopen.reopenEnvelopeWeek("env-1", {
				requestId: "press-env-0021",
				version: 5,
				weekStart: THIS_WEEK,
			}),
		).toEqual({
			kind: "reopened",
		});
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/envelopes/env%2F..%2Fme/close-week",
				body: { requestId: "press-env-0020", version: 2, weekStart: THIS_WEEK },
			},
		]);
		expect(reopenServer.calls).toEqual([
			{
				method: "POST",
				path: "/api/envelopes/env-1/reopen-week",
				body: { requestId: "press-env-0021", version: 5, weekStart: THIS_WEEK },
			},
		]);
	});

	it("a week close answers in words (gone, stale, blocked) or is refused when it is not what the page expects", async () => {
		for (const answer of [
			{ kind: "gone", message: "That envelope is already gone. The list has been read again." },
			{ kind: "stale", message: "It changed first. The list has been read again." },
			{ kind: "blocked", message: "It is already closed for this week. The list has been read again." },
		]) {
			const source = await admin(() => json(answer)).open();
			expect(
				await source.closeEnvelopeWeek("env-1", {
					requestId: "press-env-0022",
					version: 0,
					weekStart: THIS_WEEK,
				}),
			).toEqual(answer);
		}
		const odd = await admin(() => json({ kind: "maybe" })).open();
		await expect(
			odd.reopenEnvelopeWeek("env-1", { requestId: "press-env-0023", version: 0, weekStart: THIS_WEEK }),
		).rejects.toThrow("wasn't what this page expects");
		const forbidden = await admin(() =>
			json(
				{ error: { code: "forbidden", message: "Only an Admin can close a weekly envelope for the week." } },
				403,
			),
		).open();
		await expect(
			forbidden.closeEnvelopeWeek("env-1", { requestId: "press-env-0024", version: 0, weekStart: THIS_WEEK }),
		).rejects.toMatchObject({ status: 403 });
	});

	it("a reused request id (409) reads in its words; no connection is unreachable", async () => {
		const reused = await admin(() =>
			json({ error: { code: "conflict", message: "That request id was already used." } }, 409),
		).open();
		await expect(reused.saveEnvelope(body)).rejects.toMatchObject({ status: 409, code: "conflict" });
		await expect(
			reused.closeEnvelope("env-1", { requestId: "press-env-0006", version: 0 }),
		).rejects.toMatchObject({ status: 409 });
		const down = await admin(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		for (const call of [
			() => down.envelopesEditorSnapshot(),
			() => down.saveEnvelope(body),
			() => down.closeEnvelope("env-1", { requestId: "press-env-0007", version: 0 }),
			() => down.reopenEnvelope("env-1", { requestId: "press-env-0008", version: 0 }),
		]) {
			await expect(call()).rejects.toMatchObject({ message: "Can't reach the server right now." });
		}
	});
});

describe("a weekly envelope's Change amount", () => {
	const admin = (answer: Parameters<typeof fakeServer>[0]) => fakeServer(answer, "admin");
	const body = { requestId: "press-wk-0001", version: 3, cents: 25_000, start: "next-week" } as const;

	it("sends a PUT to the envelope's weekly-amounts route, the id URL-encoded, with only the four fields", async () => {
		const server = admin(() => json({ kind: "saved", from: "2026-12-08" }));
		const source = await server.open();
		expect(await source.saveWeeklyAmount("env/../me", body)).toEqual({ kind: "saved", from: "2026-12-08" });
		expect(server.calls).toEqual([
			{ method: "PUT", path: "/api/envelopes/env%2F..%2Fme/weekly-amounts", body },
		]);
	});

	it("a refusal, a gone, a stale and a blocked answer are answers with the server's words, not errors", async () => {
		const answers = [
			{ kind: "refused", errors: { amount: "Enter an amount." }, first: "amount" },
			{ kind: "gone", message: "That envelope is already gone. The list has been read again." },
			{ kind: "stale", message: "It changed first. The list has been read again." },
			{ kind: "blocked", message: "Only a weekly envelope has a weekly amount." },
		];
		for (const answer of answers) {
			expect(await (await admin(() => json(answer)).open()).saveWeeklyAmount("groceries", body)).toEqual(
				answer,
			);
		}
	});

	it("an odd answer is refused in words; a 403, a reused request id (409) and no connection are errors", async () => {
		const odd = await admin(() =>
			json({ kind: "refused", errors: { colour: "red" }, first: "amount" }),
		).open();
		await expect(odd.saveWeeklyAmount("groceries", body)).rejects.toThrow("wasn't what this page expects");
		const forbidden = await admin(() =>
			json(
				{ error: { code: "forbidden", message: "Only an Admin can see or change weekly envelope amounts." } },
				403,
			),
		).open();
		await expect(forbidden.saveWeeklyAmount("groceries", body)).rejects.toMatchObject({ status: 403 });
		const reused = await admin(() =>
			json({ error: { code: "conflict", message: "That request id was already used." } }, 409),
		).open();
		await expect(reused.saveWeeklyAmount("groceries", body)).rejects.toMatchObject({ status: 409 });
		const down = await admin(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		await expect(down.saveWeeklyAmount("groceries", body)).rejects.toMatchObject({
			message: "Can't reach the server right now.",
		});
	});
});

describe("the Settings editor", () => {
	const admin = (answer: Parameters<typeof fakeServer>[0]) => fakeServer(answer, "admin");
	const table = settingsSnapshot("list");
	const body = {
		requestId: "press-setting-0001",
		value: "600",
		effectiveFrom: "2026-12-20",
		expected: "2@2026-01-01",
	} as const;

	it("reads GET /api/settings/snapshot and sends nothing with it", async () => {
		const server = admin(() => json(table));
		const read = await (await server.open()).settingsSnapshot();
		expect(read).toEqual(table);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/settings/snapshot", body: undefined }]);
	});

	it("an answer that isn't a Settings snapshot is refused in words, quoting nothing", async () => {
		for (const odd of [{ settings: "none", secret: "do-not-quote" }, [], "text"]) {
			const source = await admin(() => json(odd)).open();
			const error: unknown = await source.settingsSnapshot().catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(String(error)).toContain("wasn't what this page expects");
			expect(String(error)).not.toContain("do-not-quote");
		}
	});

	it("a save PUTs exactly the form's fields to the key's own route, with the key URL-encoded, and reads saved", async () => {
		const answer = { kind: "saved", key: "cushion", effectiveFrom: "2026-12-20" };
		const server = admin(() => json(answer));
		const source = await server.open();
		expect(await source.saveSetting("cushion", body)).toEqual(answer);
		expect(await source.saveSetting("a/../b", { ...body, confirmed: true })).toEqual(answer);
		expect(server.calls).toEqual([
			{ method: "PUT", path: "/api/settings/cushion", body },
			{ method: "PUT", path: "/api/settings/a%2F..%2Fb", body: { ...body, confirmed: true } },
		]);
	});

	it("nothing stray rides along with a save", async () => {
		const server = admin(() => json({ kind: "stale", message: "Changed." }));
		const source = await server.open();
		const withStray = { ...body, stray: "x" };
		await source.saveSetting("cushion", withStray);
		expect(server.calls.at(0)?.body).toEqual(body);
	});

	it("every answer a save can give is an answer with the server's words, not an error", async () => {
		const answers = [
			{ kind: "refused", errors: { value: "Enter a value." }, first: "value" },
			{ kind: "stale", message: "Changed." },
			{ kind: "confirm", confirm: { title: "Sure?", lines: ["a"] } },
			{ kind: "unknown", message: "Not here." },
		];
		for (const answer of answers) {
			expect(await (await admin(() => json(answer)).open()).saveSetting("cushion", body)).toEqual(answer);
		}
	});

	it("an odd save answer (an unknown field, an unknown kind) is refused in words", async () => {
		for (const odd of [
			{ kind: "refused", errors: { colour: "red" }, first: "value" },
			{ kind: "saved", key: "cushion", effectiveFrom: "soon" },
			{ kind: "maybe" },
		]) {
			const source = await admin(() => json(odd)).open();
			await expect(source.saveSetting("cushion", body)).rejects.toThrow("wasn't what this page expects");
		}
	});

	it("turn off POSTs the day and the stamp to the key's /off route; edit PUTs the value to the key's day; remove POSTs to its /remove", async () => {
		const saved = { kind: "saved", key: "add_sanity_cap", effectiveFrom: "2026-12-20" };
		const server = admin(() => json(saved));
		const source = await server.open();
		const off = {
			requestId: "press-off-0001",
			effectiveFrom: "2026-12-20",
			expected: "1@2026-01-01#aaaaaaaa",
		};
		const withStray = { ...off, stray: "x" };
		expect(await source.turnOffSetting("add_sanity_cap", withStray)).toEqual(saved);
		const edit = { requestId: "press-edit-0001", value: "650", expected: "2@2026-12-20#bbbbbbbb" };
		expect(await source.editSetting("a/b", "2026-12-20", { ...edit, confirmed: true })).toEqual(saved);
		expect(await source.editSetting("cushion", "2026-12-20", edit)).toEqual(saved);
		const removed = { kind: "removed", key: "cushion", effectiveFrom: "2026-12-20" };
		const removeServer = admin(() => json(removed));
		const removeSource = await removeServer.open();
		const remove = { requestId: "press-remove-0001", expected: "2@2026-12-20#bbbbbbbb" };
		expect(await removeSource.removeSetting("cushion", "2026-12-20", remove)).toEqual(removed);
		expect(server.calls).toEqual([
			{ method: "POST", path: "/api/settings/add_sanity_cap/off", body: off },
			{ method: "PUT", path: "/api/settings/a%2Fb/2026-12-20", body: { ...edit, confirmed: true } },
			{ method: "PUT", path: "/api/settings/cushion/2026-12-20", body: edit },
		]);
		expect(removeServer.calls).toEqual([
			{ method: "POST", path: "/api/settings/cushion/2026-12-20/remove", body: remove },
		]);
	});

	it("every answer an edit, a turn off or a remove can give is an answer with the server's words", async () => {
		const edits = [
			{ kind: "refused", errors: { value: "Enter a value." }, first: "value" },
			{ kind: "stale", message: "Changed." },
			{ kind: "gone", message: "Gone." },
			{ kind: "confirm", confirm: { title: "Sure?", lines: ["a"] } },
			{ kind: "unknown", message: "Not here." },
		];
		for (const answer of edits) {
			const source = await admin(() => json(answer)).open();
			expect(
				await source.editSetting("cushion", "2026-12-20", { requestId: "p", value: "1", expected: "x" }),
			).toEqual(answer);
		}
		for (const answer of [
			{ kind: "stale", message: "Changed." },
			{ kind: "gone", message: "Gone." },
			{ kind: "unknown", message: "Not here." },
		]) {
			const source = await admin(() => json(answer)).open();
			expect(await source.removeSetting("cushion", "2026-12-20", { requestId: "p", expected: "x" })).toEqual(
				answer,
			);
		}
		const source = await admin(() => json({ kind: "stale", message: "Changed." })).open();
		expect(
			await source.turnOffSetting("add_sanity_cap", {
				requestId: "p",
				effectiveFrom: "2026-12-20",
				expected: "x",
			}),
		).toEqual({ kind: "stale", message: "Changed." });
	});

	it("an odd answer to an edit, a turn off or a remove is refused in words", async () => {
		const odd = await admin(() => json({ kind: "maybe" })).open();
		await expect(
			odd.editSetting("cushion", "2026-12-20", { requestId: "p", value: "1", expected: "x" }),
		).rejects.toThrow("wasn't what this page expects");
		await expect(
			odd.removeSetting("cushion", "2026-12-20", { requestId: "p", expected: "x" }),
		).rejects.toThrow("wasn't what this page expects");
		await expect(
			odd.turnOffSetting("add_sanity_cap", { requestId: "p", effectiveFrom: "2026-12-20", expected: "x" }),
		).rejects.toThrow("wasn't what this page expects");
		const wrong = await admin(() => json({ kind: "removed", key: "cushion", effectiveFrom: "soon" })).open();
		await expect(
			wrong.removeSetting("cushion", "2026-12-20", { requestId: "p", expected: "x" }),
		).rejects.toThrow("wasn't what this page expects");
	});

	it("their errors read in the server's words: 403 for a Member, 409 for a reused id, and no connection", async () => {
		const forbidden = await fakeServer(() =>
			json({ error: { code: "forbidden", message: "Only an Admin can see or change Settings." } }, 403),
		).open();
		await expect(
			forbidden.removeSetting("cushion", "2026-12-20", { requestId: "p", expected: "x" }),
		).rejects.toMatchObject({ status: 403, code: "forbidden" });
		const reused = await admin(() =>
			json({ error: { code: "conflict", message: "That request id was already used." } }, 409),
		).open();
		await expect(
			reused.editSetting("cushion", "2026-12-20", { requestId: "p", value: "1", expected: "x" }),
		).rejects.toMatchObject({ status: 409, code: "conflict" });
		const down = await admin(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		await expect(
			down.turnOffSetting("add_sanity_cap", { requestId: "p", effectiveFrom: "2026-12-20", expected: "x" }),
		).rejects.toMatchObject({ message: "Can't reach the server right now." });
	});

	it("a Member's calls are the server's 403 in its own words, with status and code", async () => {
		const forbidden = () =>
			json({ error: { code: "forbidden", message: "Only an Admin can see or change Settings." } }, 403);
		const source = await fakeServer(forbidden).open();
		for (const call of [() => source.settingsSnapshot(), () => source.saveSetting("cushion", body)]) {
			await expect(call()).rejects.toMatchObject({
				message: "Only an Admin can see or change Settings.",
				status: 403,
				code: "forbidden",
			});
		}
	});

	it("a reused request id (409) reads in its words, and no connection is unreachable", async () => {
		const reused = await admin(() =>
			json({ error: { code: "conflict", message: "That request id was already used." } }, 409),
		).open();
		await expect(reused.saveSetting("cushion", body)).rejects.toMatchObject({
			status: 409,
			code: "conflict",
		});
		const down = await admin(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		for (const call of [() => down.settingsSnapshot(), () => down.saveSetting("cushion", body)]) {
			await expect(call()).rejects.toMatchObject({ message: "Can't reach the server right now." });
		}
	});
});

describe("the Account page's calls", () => {
	const PROFILE = {
		name: "Morticia",
		avatar: "badge-2",
		colour: null,
		picture: null,
		phoneEnd: "4567",
		cards: [{ id: "card-9", last4: "1031" }],
	};

	it("reads GET /api/account and sends nothing with it", async () => {
		const server = fakeServer(() => json(PROFILE));
		expect(await (await server.open()).accountProfile()).toEqual(PROFILE);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/account", body: undefined }]);
	});

	it("an answer that carries more than the profile, or the wrong shape, is the app's own words, never the answer's", async () => {
		for (const odd of [{ ...PROFILE, phoneEnd: "whole number" }, { name: 1 }, [], "text"]) {
			const source = await fakeServer(() => json(odd)).open();
			const error: unknown = await source.accountProfile().catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(error instanceof Error ? error.message : "").not.toContain("whole number");
		}
	});

	it("a change is PUT to /api/account with exactly its fields: the person is never sent", async () => {
		const server = fakeServer(() => json({ kind: "saved", profile: PROFILE }));
		const source = await server.open();
		await source.saveAccountProfile({ field: "name", name: "Morticia Addams" });
		await source.saveAccountProfile({ field: "avatar", avatar: "initials" });
		await source.saveAccountProfile({ field: "phone", phone: null });
		expect(server.calls).toEqual([
			{ method: "PUT", path: "/api/account", body: { field: "name", name: "Morticia Addams" } },
			{ method: "PUT", path: "/api/account", body: { field: "avatar", avatar: "initials" } },
			{ method: "PUT", path: "/api/account", body: { field: "phone", phone: null } },
		]);
	});

	it("a refusal is an answer with its field's words, not an error", async () => {
		const refused = { kind: "refused", field: "name", error: "Enter your name." };
		const source = await fakeServer(() => json(refused)).open();
		expect(await source.saveAccountProfile({ field: "name", name: "" })).toEqual(refused);
	});

	it("a saved name and picture are in the session straight away, a refusal's are not", async () => {
		let answer: unknown = {
			kind: "saved",
			profile: { ...PROFILE, name: "Morticia Addams", avatar: "badge-5" },
		};
		const source = await fakeServer(() => json(answer)).open();
		expect((await source.session()).displayNames["morticia"]).toBe("Morticia");
		await source.saveAccountProfile({ field: "name", name: "Morticia Addams" });
		const session = await source.session();
		expect(session.displayNames["morticia"]).toBe("Morticia Addams");
		expect(session.avatars["morticia"]).toBe("badge-5");
		// Gomez is untouched.
		expect(session.displayNames["gomez"]).toBe("Gomez");
		answer = { kind: "refused", field: "name", error: "Enter your name." };
		await source.saveAccountProfile({ field: "name", name: "" });
		expect((await source.session()).displayNames["morticia"]).toBe("Morticia Addams");
	});

	it("the avatar's colour and picture go in the same PUT, and the session carries them at once, for everyone's avatars", async () => {
		const answer = {
			kind: "saved",
			profile: { ...PROFILE, avatar: "bobcat", colour: "green", picture: PICTURE_PNG },
		};
		const server = fakeServer(() => json(answer));
		const source = await server.open();
		await source.saveAccountProfile({
			field: "avatar",
			avatar: "bobcat",
			colour: "green",
			picture: PICTURE_PNG,
		});
		expect(server.calls).toEqual([
			{
				method: "PUT",
				path: "/api/account",
				body: { field: "avatar", avatar: "bobcat", colour: "green", picture: PICTURE_PNG },
			},
		]);
		const session = await source.session();
		expect(session.looks["morticia"]).toEqual({ colour: "green", picture: PICTURE_PNG });
		expect(session.avatars["morticia"]).toBe("bobcat");
		// Gomez is untouched.
		expect(session.looks["gomez"]).toEqual({ colour: null, picture: null });
	});

	it("reads everyone's colour and picture from the people list; a bad picture or colour reads as none, and a server that sends neither is fine", async () => {
		const server = fakeServer(() => json({}), "member", [
			{ id: "gomez", name: "Gomez", avatar: "badge-1", colour: "pink", picture: PICTURE_JPEG },
			{
				id: "morticia",
				name: "Morticia",
				avatar: null,
				colour: "red",
				picture: "https://example.test/me.png",
			},
			{ id: "wednesday", name: "Wednesday", avatar: null },
		]);
		const session = await (await server.open()).session();
		expect(session.looks).toEqual({
			gomez: { colour: "pink", picture: PICTURE_JPEG },
			morticia: { colour: null, picture: null },
			wednesday: { colour: null, picture: null },
		});
	});

	it("adds a card with the digits and the press's id, and removes one by its id in the body", async () => {
		const server = fakeServer(() => json({ kind: "saved", profile: PROFILE }));
		const source = await server.open();
		await source.addAccountCard("1031", "press-card-0001");
		await source.removeAccountCard("card/../9");
		expect(server.calls).toEqual([
			{ method: "POST", path: "/api/account/cards", body: { last4: "1031", requestId: "press-card-0001" } },
			{ method: "POST", path: "/api/account/cards/remove", body: { id: "card/../9" } },
		]);
	});

	it("a card that is gone is an answer; a server error and a lost connection are DataSourceErrors in words", async () => {
		const gone = { kind: "gone", message: "That card is already gone.", profile: PROFILE };
		expect(await (await fakeServer(() => json(gone)).open()).removeAccountCard("card-9")).toEqual(gone);
		const broken = await fakeServer(() =>
			json({ error: { code: "internal", message: "Something went wrong." } }, 500),
		).open();
		const error: unknown = await broken.addAccountCard("1031", "press-card-0002").catch((e: unknown) => e);
		expect(error).toBeInstanceOf(DataSourceError);
		expect(error instanceof DataSourceError ? error.status : undefined).toBe(500);
		const offline = await fakeServer(() => Promise.reject(new TypeError("offline"))).open();
		const lost: unknown = await offline.accountProfile().catch((e: unknown) => e);
		expect(lost).toBeInstanceOf(DataSourceError);
		expect(lost instanceof DataSourceError ? lost.status : 0).toBeUndefined();
	});
});

describe("the Money movements page", () => {
	const admin = (answer: Parameters<typeof fakeServer>[0]) => fakeServer(answer, "admin");
	const table = movementsSnapshot("list");
	const body = { requestId: "press-movement-0001", match: "Weekly treat", moneyOut: "savings out" } as const;

	it("reads GET /api/money-movements/snapshot and sends nothing with it", async () => {
		const server = admin(() => json(table));
		const read = await (await server.open()).movementsSnapshot();
		expect(read).toEqual(table);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/money-movements/snapshot", body: undefined }]);
	});

	it("an answer that isn't a Money movements snapshot is refused in words, quoting nothing", async () => {
		for (const odd of [{ movements: "none", secret: "do-not-quote" }, [], "text"]) {
			const source = await admin(() => json(odd)).open();
			const error: unknown = await source.movementsSnapshot().catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(String(error)).toContain("wasn't what this page expects");
			expect(String(error)).not.toContain("do-not-quote");
		}
	});

	it("a save posts exactly the row's fields and the press's request id to /api/money-movements, and reads saved", async () => {
		const server = admin(() => json({ kind: "saved", id: "movement-9" }));
		const source = await server.open();
		const result = await source.saveMovement({
			...body,
			id: "movement-9",
			moneyIn: "savings in",
			moneyOut: "allowance",
			personId: "pugsley",
		});
		expect(result).toEqual({ kind: "saved", id: "movement-9" });
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/money-movements",
				body: {
					requestId: "press-movement-0001",
					id: "movement-9",
					match: "Weekly treat",
					moneyIn: "savings in",
					moneyOut: "allowance",
					personId: "pugsley",
				},
			},
		]);
	});

	it("a new row sends no id, kind or person it doesn't have, and nothing stray rides along", async () => {
		const server = admin(() => json({ kind: "saved", id: "movement-10" }));
		const source = await server.open();
		const withStray = { ...body, stray: "x" };
		await source.saveMovement(withStray);
		expect(server.calls.at(0)?.body).toEqual({
			requestId: "press-movement-0001",
			match: "Weekly treat",
			moneyOut: "savings out",
		});
	});

	it("a refusal and a gone row are answers with the server's words, not errors", async () => {
		const refused = {
			kind: "refused",
			errors: {
				match: "Enter the words the bank or the note shows for this movement.",
				person: "Pick the person this allowance is for.",
			},
			first: "match",
		};
		expect(await (await admin(() => json(refused)).open()).saveMovement(body)).toEqual(refused);
		const gone = {
			kind: "gone",
			message: "That money movement is already gone. The list has been read again.",
		};
		expect(await (await admin(() => json(gone)).open()).saveMovement({ ...body, id: "movement-9" })).toEqual(
			gone,
		);
		expect(
			await (await admin(() => json(gone)).open()).removeMovement("movement-9", "press-movement-0002"),
		).toEqual(gone);
	});

	it("an odd save answer (an unknown field name, an unknown kind) is refused in words", async () => {
		for (const odd of [
			{ kind: "refused", errors: { colour: "red" }, first: "match" },
			{ kind: "refused", errors: {}, first: "colour" },
			{ kind: "maybe" },
		]) {
			const source = await admin(() => json(odd)).open();
			await expect(source.saveMovement(body)).rejects.toThrow("wasn't what this page expects");
		}
	});

	it("a removal posts the request id to the row's own route, with the id URL-encoded, and reads removed", async () => {
		const server = admin(() => json({ kind: "removed" }));
		const source = await server.open();
		expect(await source.removeMovement("movement/../me", "press-movement-0003")).toEqual({ kind: "removed" });
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/money-movements/movement%2F..%2Fme/remove",
				body: { requestId: "press-movement-0003" },
			},
		]);
	});

	it("a Member's calls are the server's 403 in its own words, with status and code", async () => {
		const forbidden = () =>
			json({ error: { code: "forbidden", message: "Only an Admin can use the Money movements page." } }, 403);
		const source = await fakeServer(forbidden).open();
		for (const call of [
			() => source.movementsSnapshot(),
			() => source.saveMovement(body),
			() => source.removeMovement("movement-1", "press-movement-0004"),
		]) {
			await expect(call()).rejects.toMatchObject({
				message: "Only an Admin can use the Money movements page.",
				status: 403,
				code: "forbidden",
			});
		}
	});

	it("a reused request id (409) reads in its words; no connection is unreachable", async () => {
		const reused = await admin(() =>
			json({ error: { code: "request-id-reused", message: "That request id was already used." } }, 409),
		).open();
		await expect(reused.saveMovement(body)).rejects.toMatchObject({ status: 409, code: "request-id-reused" });
		const down = await admin(() => {
			throw new TypeError("Failed to fetch");
		}).open();
		for (const call of [
			() => down.movementsSnapshot(),
			() => down.saveMovement(body),
			() => down.removeMovement("movement-1", "press-movement-0005"),
		]) {
			await expect(call()).rejects.toMatchObject({ message: "Can't reach the server right now." });
		}
	});
});

describe("Insights", () => {
	it("reads GET /api/insights, sends nothing with it, and takes the view as core's schema has it", async () => {
		const view = await createMockDataSource({ as: "member", now: demoNow }).getInsights();
		const server = fakeServer(() => json(view));
		const source = await server.open();
		expect(await source.getInsights()).toEqual(view);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/insights", body: undefined }]);
	});

	it("never takes an answer that isn't an Insights view (a missing part, a stray field)", async () => {
		const view = await createMockDataSource({ as: "member", now: demoNow }).getInsights();
		const without = { ...view, highlights: undefined };
		for (const body of [without, { ...view, extra: 1 }, { nothing: true }]) {
			const source = await fakeServer(() => json(body)).open();
			await expect(source.getInsights()).rejects.toBeInstanceOf(DataSourceError);
		}
	});

	it("says in words that it can't reach the server, and gives the server's own words for an error answer", async () => {
		const down = await fakeServer(() => {
			throw new TypeError("network down");
		}).open();
		await expect(down.getInsights()).rejects.toBeInstanceOf(DataSourceError);
		const broken = await fakeServer(() => json({ error: "Not today." }, 500)).open();
		await expect(broken.getInsights()).rejects.toBeInstanceOf(DataSourceError);
	});
});

describe("Year in review", () => {
	it("reads GET /api/year-review, with the year when one is asked, and takes the view as core's schema has it", async () => {
		const view = await createMockDataSource({ as: "member", now: demoNow }).getYearReview();
		const server = fakeServer(() => json(view));
		const source = await server.open();
		expect(await source.getYearReview()).toEqual(view);
		await source.getYearReview(2025);
		expect(server.calls).toEqual([
			{ method: "GET", path: "/api/year-review", body: undefined },
			{ method: "GET", path: "/api/year-review", body: undefined },
		]);
		expect(server.searches).toEqual(["", "?year=2025"]);
	});

	it("never takes an answer that isn't a year in review (a missing part, a stray field, a wrong state)", async () => {
		const view = await createMockDataSource({ as: "member", now: demoNow }).getYearReview();
		const wrongState = { ...view, insights: view.insights.map((i) => ({ ...i, state: "maybe" })) };
		for (const body of [
			{ ...view, insights: undefined },
			{ ...view, extra: 1 },
			wrongState,
			{ nothing: true },
		]) {
			const source = await fakeServer(() => json(body)).open();
			await expect(source.getYearReview()).rejects.toBeInstanceOf(DataSourceError);
		}
	});

	it("says in words that it can't reach the server, and gives the server's own words for a refused year", async () => {
		const down = await fakeServer(() => {
			throw new TypeError("network down");
		}).open();
		await expect(down.getYearReview()).rejects.toMatchObject({
			message: "Can't reach the server right now.",
		});
		const refused = await fakeServer(() =>
			json({ error: { code: "invalid_request", message: "Some of what you sent isn't valid." } }, 400),
		).open();
		await expect(refused.getYearReview(1999)).rejects.toMatchObject({ status: 400 });
	});
});

describe("Net worth", () => {
	it("reads GET /api/net-worth and takes the view as core's schema has it", async () => {
		const view = await createMockDataSource({ as: "member", now: demoNow }).getNetWorth();
		const server = fakeServer(() => json(view));
		const source = await server.open();
		expect(await source.getNetWorth()).toEqual(view);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/net-worth", body: undefined }]);
	});

	it("never takes an answer that isn't the card (a missing part, a stray field, a wrong state)", async () => {
		const view = await createMockDataSource({ as: "member", now: demoNow }).getNetWorth();
		for (const body of [
			{ ...view, points: undefined },
			{ ...view, extra: 1 },
			{ ...view, state: "maybe" },
			{ nothing: true },
		]) {
			const source = await fakeServer(() => json(body)).open();
			await expect(source.getNetWorth()).rejects.toBeInstanceOf(DataSourceError);
		}
	});

	it("says in words that it can't reach the server", async () => {
		const down = await fakeServer(() => {
			throw new TypeError("network down");
		}).open();
		await expect(down.getNetWorth()).rejects.toMatchObject({ message: "Can't reach the server right now." });
	});
});

describe("Spending breakdown", () => {
	it("reads GET /api/breakdown with what was picked, and takes the page as core's schema has it", async () => {
		const answer = await createMockDataSource({ as: "member", now: demoNow }).breakdown({
			pick: { kind: "fund", id: "fester" },
		});
		const server = fakeServer(() => json(answer));
		const source = await server.open();
		expect(await source.breakdown({ pick: { kind: "fund", id: "fester" } })).toEqual(answer);
		await source.breakdown();
		await source.breakdown({
			pick: { kind: "tag", tag: "a&b" },
			from: parseIsoDate("2026-11-01"),
			to: parseIsoDate("2026-12-01"),
		});
		expect(server.calls.every((c) => c.method === "GET" && c.path === "/api/breakdown")).toBe(true);
		expect(server.searches).toEqual(["?fund=fester", "", "?tag=a%26b&from=2026-11-01&to=2026-12-01"]);
	});
});

describe("Monthly recap", () => {
	it("reads GET /api/recap, with the month and the owner when they are asked, and takes the view as core's schema has it", async () => {
		const view = await createMockDataSource({ as: "member", now: demoNow }).getRecap();
		const server = fakeServer(() => json(view));
		const source = await server.open();
		expect(await source.getRecap()).toEqual(view);
		await source.getRecap({ month: "2026-10" });
		await source.getRecap({ ownerId: "morticia" });
		await source.getRecap({ month: "2026-09", ownerId: "household" });
		await source.getRecap({});
		expect(server.calls.every((c) => c.method === "GET" && c.path === "/api/recap")).toBe(true);
		expect(server.searches).toEqual([
			"",
			"?month=2026-10",
			"?owner=morticia",
			"?month=2026-09&owner=household",
			"",
		]);
	});

	it("never takes an answer that isn't a recap (a missing part, a stray field, a wrong state)", async () => {
		const view = await createMockDataSource({ as: "member", now: demoNow }).getRecap();
		for (const body of [
			{ ...view, whoSpent: undefined },
			{ ...view, extra: 1 },
			{ ...view, state: "maybe" },
			{ ...view, totalCents: 1.5 },
			{ nothing: true },
		]) {
			const source = await fakeServer(() => json(body)).open();
			await expect(source.getRecap()).rejects.toBeInstanceOf(DataSourceError);
		}
	});

	it("says in words that it can't reach the server, and gives the server's own words for a refused month", async () => {
		const down = await fakeServer(() => {
			throw new TypeError("network down");
		}).open();
		await expect(down.getRecap()).rejects.toMatchObject({ message: "Can't reach the server right now." });
		const refused = await fakeServer(() =>
			json({ error: { code: "invalid_request", message: "Some of what you sent isn't valid." } }, 400),
		).open();
		await expect(refused.getRecap({ month: "2099-01" })).rejects.toMatchObject({ status: 400 });
	});

	it("sends nothing but the two words a person picked, encoded", async () => {
		const view = await createMockDataSource({ as: "member", now: demoNow }).getRecap();
		const server = fakeServer(() => json(view));
		const source = await server.open();
		await source.getRecap({ ownerId: "a b&c=d" });
		expect(server.searches).toEqual(["?owner=a+b%26c%3Dd"]);
	});
});

describe("Bob", () => {
	/** The Worker's own answer for `GET /api/bob/chips`: `{ chips: [{ id, label }] }`, made from core's list as its route does. */
	const WORKER_CHIPS = {
		chips: bobChipsFor("member").map((chip) => ({ id: chip.id, label: chip.label })),
	};

	it("reads the suggested questions from GET /api/bob/chips as the Worker sends them, and turns each label into the chip's words", async () => {
		const server = fakeServer(() => json(WORKER_CHIPS));
		const chips = await (await server.open()).bobChips();
		expect(WORKER_CHIPS.chips.length).toBeGreaterThan(1);
		expect(chips).toEqual(WORKER_CHIPS.chips.map((chip) => ({ id: chip.id, text: chip.label })));
		expect(server.calls).toEqual([{ method: "GET", path: "/api/bob/chips", body: undefined }]);
	});

	it("ignores fields it doesn't use, and takes nothing but { chips: [{ id, label }] }", async () => {
		const first = WORKER_CHIPS.chips.at(0);
		if (first === undefined) throw new Error("core offers a chip");
		const extra = fakeServer(() => json({ chips: [{ ...first, roles: ["member"] }] }));
		expect(await (await extra.open()).bobChips()).toEqual([{ id: first.id, text: first.label }]);
		const wrong = [
			// A bare list, or the old `text` field, is not what the Worker sends.
			WORKER_CHIPS.chips,
			{ chips: [{ id: first.id, text: first.label }] },
			{ chips: [{ id: "", label: "x" }] },
			{ chips: [{ id: "a", label: "" }] },
			{ chips: "none" },
			{},
		];
		for (const body of wrong) {
			const server = fakeServer(() => json(body));
			const error: unknown = await (await server.open()).bobChips().catch((e: unknown) => e);
			expect(error, JSON.stringify(body)).toBeInstanceOf(DataSourceError);
			expect(error instanceof Error ? error.message : "").toContain("wasn't what this page expects");
		}
	});

	it("sends only the question to POST /api/bob and reads each kind of answer", async () => {
		const answers = [
			{ kind: "answer", text: "Next payday is Fri, Dec 4." },
			{ kind: "resting", text: "I'm resting.", resetsAt: "2026-12-04T14:00:00Z" },
			{ kind: "refused", text: "I can't help with that." },
			{ kind: "unavailable", text: "I can't read the numbers right now." },
		];
		for (const answer of answers) {
			const server = fakeServer(() => json(answer));
			expect(await (await server.open()).askBob("When is the next payday?")).toEqual(answer);
			expect(server.calls).toEqual([
				{ method: "POST", path: "/api/bob", body: { question: "When is the next payday?" } },
			]);
		}
	});

	it("never takes an answer that isn't core's BobAnswer (an unknown kind, extra fields, empty text, a bad time)", async () => {
		const bad = [
			{ kind: "approved", text: "Go ahead." },
			{ kind: "answer", text: "Hi.", extra: 1 },
			{ kind: "answer", text: "" },
			{ kind: "resting", text: "Resting.", resetsAt: "tomorrow" },
			{ kind: "resting", text: "Resting." },
			"just text",
		];
		for (const body of bad) {
			const server = fakeServer(() => json(body));
			const error: unknown = await (await server.open()).askBob("Hi").catch((e: unknown) => e);
			expect(error, JSON.stringify(body)).toBeInstanceOf(DataSourceError);
		}
	});

	it("reads a proposal as an answer, and a press sends only the id (confirm and cancel by path, no body)", async () => {
		const proposal = {
			kind: "proposal",
			text: "Here is the charge I would add.",
			choices: [{ id: "bp_abcdefghijklmnopqrstuv", label: "Add the charge", text: "Add $1.00." }],
			expiresAt: "2026-12-03T15:15:00.000Z",
		};
		const asked = fakeServer(() => json(proposal));
		expect(await (await asked.open()).askBob("add a charge of $1 at Cafe")).toEqual(proposal);

		const saved = {
			result: "saved",
			message: "Added.",
			undo: { id: "bp_zyxwvutsrqponmlkjihgfe", label: "Undo", text: "Take it back." },
		};
		const server = fakeServer(() => json(saved));
		const source = await server.open();
		expect(await source.bobProposalConfirm("bp_abcdefghijklmnopqrstuv")).toEqual(saved);
		expect(await source.bobProposalCancel("bp_abcdefghijklmnopqrstuv")).toEqual(saved);
		expect(server.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
			"POST /api/bob/proposals/bp_abcdefghijklmnopqrstuv/confirm",
			"POST /api/bob/proposals/bp_abcdefghijklmnopqrstuv/cancel",
		]);
		for (const call of server.calls) expect(call.body).toBeUndefined();
	});

	it("never takes a press answer that isn't the schema's, and URL-encodes the id", async () => {
		for (const body of [
			{ result: "approved", message: "Ok." },
			{ result: "saved" },
			{ result: "gone", message: "" },
			"x",
		]) {
			const server = fakeServer(() => json(body));
			const error: unknown = await (await server.open()).bobProposalConfirm("bp_x").catch((e: unknown) => e);
			expect(error, JSON.stringify(body)).toBeInstanceOf(DataSourceError);
		}
		const server = fakeServer(() => json({ result: "gone", message: "Gone." }));
		await (await server.open()).bobProposalCancel("a/b c");
		expect(server.calls.at(0)?.path).toBe("/api/bob/proposals/a%2Fb%20c/cancel");
	});

	it("says in words that it can't reach the server, and gives the server's own words for an error answer", async () => {
		const offline = fakeServer(() => Promise.reject(new TypeError("offline")));
		const unreachable: unknown = await (await offline.open()).askBob("Hi").catch((e: unknown) => e);
		expect(unreachable).toMatchObject({
			name: "DataSourceError",
			message: "Can't reach the server right now.",
		});
		const failing = fakeServer(() =>
			json({ error: { code: "bob_down", message: "Bob can't be asked right now." } }, 503),
		);
		const error: unknown = await (await failing.open()).askBob("Hi").catch((e: unknown) => e);
		expect(error).toMatchObject({ message: "Bob can't be asked right now.", status: 503, code: "bob_down" });
		const chips: unknown = await (await failing.open()).bobChips().catch((e: unknown) => e);
		expect(chips).toBeInstanceOf(DataSourceError);
	});
});

describe("the Tags page and the pickers' list", () => {
	const admin = (answer: Parameters<typeof fakeServer>[0]) => fakeServer(answer, "admin");
	const table = tagsSnapshot("list");
	const body = { requestId: "press-tag-0001", name: "pets", label: "Pets", note: "" } as const;

	it("the pickers read GET /api/tags and nothing goes with it", async () => {
		const list = { tags: [{ id: "tag-1", name: "bill", label: "Bill", archived: false }] };
		const server = fakeServer(() => json(list));
		const read = await (await server.open()).definedTags();
		expect(read).toEqual(list);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/tags", body: undefined }]);
		// A row that carries the admin's note is not a picker row, and is refused rather than passed on.
		const withNote = { tags: [{ ...list.tags[0], note: "For the admin" }] };
		const refused: unknown = await (
			await fakeServer(() => json(withNote)).open()
		)
			.definedTags()
			.catch((e: unknown) => e);
		expect(refused).toBeInstanceOf(DataSourceError);
		expect(String(refused)).not.toContain("For the admin");
	});

	it("the page reads GET /api/tags/snapshot, and an answer that isn't a tag snapshot is refused in words, quoting nothing", async () => {
		const server = admin(() => json(table));
		expect(await (await server.open()).tagsSnapshot()).toEqual(table);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/tags/snapshot", body: undefined }]);
		for (const odd of [{ tags: "none", secret: "do-not-quote" }, [], "text"]) {
			const source = await admin(() => json(odd)).open();
			const error: unknown = await source.tagsSnapshot().catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(String(error)).toContain("wasn't what this page expects");
			expect(String(error)).not.toContain("do-not-quote");
		}
	});

	it("a save posts exactly the row's fields and the press's request id, and nothing stray rides along", async () => {
		const server = admin(() => json({ kind: "saved", id: "tag-9", change: "created" }));
		const source = await server.open();
		const withStray = { ...body, stray: "x" };
		expect(await source.saveTag(withStray)).toEqual({ kind: "saved", id: "tag-9", change: "created" });
		await source.saveTag({ ...body, id: "tag-9", basis: "what it was", note: "For the pets" });
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/tags",
				body: { requestId: "press-tag-0001", name: "pets", label: "Pets", note: "" },
			},
			{
				method: "POST",
				path: "/api/tags",
				body: {
					requestId: "press-tag-0001",
					id: "tag-9",
					basis: "what it was",
					name: "pets",
					label: "Pets",
					note: "For the pets",
				},
			},
		]);
	});

	it("an archive posts the request id, basis and choice to the row's own route, with the id URL-encoded", async () => {
		const server = admin(() => json({ kind: "archived", archived: true, same: false }));
		const source = await server.open();
		expect(
			await source.archiveTag("tag/../me", { requestId: "press-tag-0002", basis: "b", archived: true }),
		).toEqual({ kind: "archived", archived: true, same: false });
		expect(server.calls).toEqual([
			{
				method: "POST",
				path: "/api/tags/tag%2F..%2Fme/archive",
				body: { requestId: "press-tag-0002", basis: "b", archived: true },
			},
		]);
	});

	it("a refusal, a changed row and a gone row are answers with the server's words, not errors", async () => {
		const refused = { kind: "refused", errors: { name: "Use letters and digits." }, first: "name" };
		expect(await (await admin(() => json(refused)).open()).saveTag(body)).toEqual(refused);
		const stale = { kind: "stale", message: "That tag changed since you opened it." };
		const gone = { kind: "gone", message: "That tag is already gone." };
		for (const answer of [stale, gone]) {
			const source = await admin(() => json(answer)).open();
			expect(await source.saveTag({ ...body, id: "tag-9", basis: "b" })).toEqual(answer);
			expect(
				await source.archiveTag("tag-9", { requestId: "press-tag-0003", basis: "b", archived: false }),
			).toEqual(answer);
		}
	});

	it("an odd answer (an unknown field name, an unknown kind) is refused in words", async () => {
		for (const odd of [
			{ kind: "refused", errors: { colour: "red" }, first: "name" },
			{ kind: "refused", errors: {}, first: "colour" },
			{ kind: "maybe" },
		]) {
			const source = await admin(() => json(odd)).open();
			await expect(source.saveTag(body)).rejects.toThrow("wasn't what this page expects");
			await expect(
				source.archiveTag("tag-1", { requestId: "press-tag-0004", basis: "b", archived: true }),
			).rejects.toThrow("wasn't what this page expects");
		}
	});

	it("a server that can't be reached says so, whichever call", async () => {
		const down = await fakeServer(() => {
			throw new TypeError("network");
		}, "admin").open();
		for (const call of [
			() => down.definedTags(),
			() => down.tagsSnapshot(),
			() => down.saveTag(body),
			() => down.archiveTag("tag-1", { requestId: "press-tag-0005", basis: "b", archived: true }),
		]) {
			await expect(call()).rejects.toMatchObject({ message: "Can't reach the server right now." });
		}
	});
});

describe("the Sale events section", () => {
	const admin = (answer: Parameters<typeof fakeServer>[0]) => fakeServer(answer, "admin");
	const body = {
		requestId: "press-sale-0001",
		name: "Cyber Week",
		tag: "cyber-week",
		start: "2026-12-01",
		end: "2026-12-07",
		budgetCents: 15_000,
	} as const;

	it("reads GET /api/sale-events, and an answer that isn't the section's page is refused in words, quoting nothing", async () => {
		const page = { view: saleEventsPageView("list", true), form: saleEventContext() };
		const server = admin(() => json(page));
		expect(await (await server.open()).saleEvents()).toEqual(page);
		expect(server.calls).toEqual([{ method: "GET", path: "/api/sale-events", body: undefined }]);
		for (const odd of [{ view: "none", secret: "do-not-quote" }, [], "text"]) {
			const error: unknown = await (
				await admin(() => json(odd)).open()
			)
				.saleEvents()
				.catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DataSourceError);
			expect(String(error)).toContain("wasn't what this page expects");
			expect(String(error)).not.toContain("do-not-quote");
		}
	});

	it("a save posts exactly the event's fields and the press's request id, and nothing stray rides along", async () => {
		const answer = { kind: "saved", id: "sale-9", change: "created" };
		const server = admin(() => json(answer));
		const source = await server.open();
		const withStray = { ...body, stray: "x" };
		expect(await source.saveSaleEvent(withStray)).toEqual(answer);
		await source.saveSaleEvent({ ...body, id: "sale-9", basis: "what it was" });
		expect(server.calls).toEqual([
			{ method: "POST", path: "/api/sale-events", body },
			{ method: "POST", path: "/api/sale-events", body: { ...body, id: "sale-9", basis: "what it was" } },
		]);
	});

	it("keeps every answer kind, and refuses an unknown field name or kind", async () => {
		for (const answer of [
			{ kind: "refused", errors: { budget: "Too big." }, first: "budget" },
			{ kind: "stale", message: "Changed." },
			{ kind: "gone", message: "Gone." },
		]) {
			expect(await (await admin(() => json(answer)).open()).saveSaleEvent(body)).toEqual(answer);
		}
		for (const odd of [{ kind: "refused", errors: { colour: "red" }, first: "name" }, { kind: "maybe" }]) {
			await expect((await admin(() => json(odd)).open()).saveSaleEvent(body)).rejects.toThrow(
				"wasn't what this page expects",
			);
		}
	});

	it("a server that can't be reached says so, whichever call", async () => {
		const down = await fakeServer(() => {
			throw new TypeError("network");
		}, "admin").open();
		for (const call of [() => down.saleEvents(), () => down.saveSaleEvent(body)]) {
			await expect(call()).rejects.toMatchObject({ message: "Can't reach the server right now." });
		}
	});
});

describe("Report a problem", () => {
	const error = (code: string, status: number) => json({ error: { code, message: "Plain words." } }, status);

	it("reads whether it is set up from GET /api/bug-report", async () => {
		const server = fakeServer(() => json({ on: true }));
		expect(await (await server.open()).bugReportStatus()).toEqual({ on: true });
		expect(server.calls).toEqual([{ method: "GET", path: "/api/bug-report", body: undefined }]);
		const odd = fakeServer(() => json({ on: "yes" }));
		await expect((await odd.open()).bugReportStatus()).rejects.toBeInstanceOf(DataSourceError);
	});

	it("sends exactly the words and the page, and answers the number it was logged under", async () => {
		const server = fakeServer(() => json({ number: 12 }));
		const result = await (await server.open()).sendBugReport({ text: "It broke", page: "/ledger" });
		expect(result).toEqual({ kind: "logged", number: 12 });
		expect(server.calls).toEqual([
			{ method: "POST", path: "/api/bug-report", body: { text: "It broke", page: "/ledger" } },
		]);
	});

	it.each([
		["not set up (503)", error("not_set_up", 503), { kind: "off" }],
		["over the hour (429)", error("report_limit", 429), { kind: "limit" }],
		["GitHub refusing (502)", error("upstream_failed", 502), { kind: "failed" }],
		["refused words (400)", error("invalid_request", 400), { kind: "refused", message: "Plain words." }],
	])("%s is an answer, not an error", async (_name, response, expected) => {
		const server = fakeServer(() => response);
		expect(await (await server.open()).sendBugReport({ text: "It broke" })).toEqual(expected);
	});

	it("any other failure, an odd answer or no connection is a DataSourceError", async () => {
		for (const response of [
			error("internal", 500),
			error("unauthorized", 401),
			// A general write limit (a 429 of any other code) is not this route's hourly limit: it is an error, never "limit".
			error("rate_limited", 429),
			json({ number: "twelve" }),
			json({ number: 0 }),
		]) {
			const server = fakeServer(() => response);
			await expect((await server.open()).sendBugReport({ text: "It broke" })).rejects.toBeInstanceOf(
				DataSourceError,
			);
		}
	});
});

describe("gifts from a receipt", () => {
	it("reads and marks at the receipt's own address, encoded", async () => {
		const answer = { kind: "gone", message: "That receipt isn't there." } as const;
		const server = fakeServer((call) => json(call.method === "GET" ? answer : { kind: "marked", count: 1 }));
		const source = await server.open();
		expect(await source.receiptGifts("a/b")).toEqual(answer);
		const body = {
			requestId: "press-gifts-0001",
			basis: "stamp",
			picks: [{ line: 0, giftId: "xmas-1", basis: "as-read", cents: 100 }],
		};
		expect(await source.markReceiptGifts("a/b", body)).toEqual({ kind: "marked", count: 1 });
		expect(server.calls.map((c) => [c.method, c.path, c.body])).toEqual([
			["GET", "/api/receipts/a%2Fb/gifts", undefined],
			["POST", "/api/receipts/a%2Fb/gifts", body],
		]);
	});
});
