import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
	CARD_GONE_WORDS,
	TAG_GONE_WORDS,
	TAG_STALE_WORDS,
	cardBasis,
	tagBasis,
	parseIsoDate,
	recentlyAdded,
	recurringBasis,
	recurringFormCheck,
	recurringFormFor,
	UNDO_MESSAGES,
} from "@home-budget/core";
import {
	ALIAS_GONE_WORDS,
	ENVELOPE_GONE_WORDS,
	MOVEMENT_GONE_WORDS,
	aliasNamesSchema,
	aliasesSnapshotSchema,
	cleanupWizardSnapshotSchema,
	cardsSnapshotSchema,
	dashboardSnapshotSchema,
	envelopesSnapshotSchema,
	recurringSnapshotSchema,
	type RecurringSaveBody,
	movementsSnapshotSchema,
	settingsSnapshotSchema,
	tagsSnapshotSchema,
} from "@home-budget/core/wire";
import { manicureRecurringId } from "../../src/dev/demo-reconcile.ts";
import app from "../../src/index.ts";
import { createApiDataSource, type ApiSourceOptions } from "../../../web/src/data/api-data-source.ts";
import { DataSourceError, type DataSource } from "../../../web/src/data/data-source.ts";
import { LOCAL_LOGINS, stubToken } from "../../../web/src/data/stub-token.ts";
import { describeDataSourceContract, type Person } from "../../../web/test/contract/data-source-contract.ts";
import { localBindings, NOW, seedApi, sql } from "./helpers.ts";

const day = parseIsoDate;

seedApi();

/** The Worker's own `fetch`, as the browser would reach it: no network, the same code and the same D1. */
const toWorker =
	(down: { value: boolean }): typeof fetch =>
	(input, init) => {
		if (down.value) return Promise.reject(new TypeError("Failed to fetch"));
		return Promise.resolve(app.request(input, init, localBindings()));
	};

// Each source opened sees a moment one second after the last: what every test adds is then newer than what the tests before
// added (with one pinned moment the "Recently added" list, which keeps the newest five, would tie and cut the newest).
let opened = 0;
const open = (who: Person, extra: ApiSourceOptions = {}) =>
	createApiDataSource({
		base: "http://localhost",
		fetch: toWorker({ value: false }),
		token: stubToken(LOCAL_LOGINS[who] ?? ""),
		now: new Date(Date.parse(NOW) + (opened += 1) * 1000),
		...extra,
	});

const urlOf = (input: RequestInfo | URL): string =>
	typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

let payments = 0;
let overspent = 0;
let waiting = 0;
let scheduled = 0;
let vanished = 0;

// The API source against the same contract the mock passes (apps/web/test/contract).
describeDataSourceContract("the API", () => ({
	ledger: true,
	shared: true,
	open: (who) => open(who),
	failing: async () => {
		const down = { value: false };
		const source = await open("morticia", { fetch: toWorker(down) });
		down.value = true;
		return source;
	},
	openOverspent: async () => {
		// A posted $120 at a restaurant: Eating out is well over for the week; Groceries and Shopping have room.
		overspent += 1;
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-over-${String(overspent)}', '2026-12-02', -12000, 'posted', 'bank', 1, 'Raven Roost', 'household', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-over-${String(overspent)}', 0, 'eatingout', 12000)`,
		);
		return { source: await open("morticia"), envelopeId: "eatingout" };
	},
	ensureNeedsNote: async () => {
		payments += 1;
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-pay-${String(payments)}', '2026-11-28', -2000, 'posted', 'bank', 1, 'Venmo', 'morticia', '2026-11-28T12:00:00Z', '2026-11-28T12:00:00Z')`,
		);
	},
	ensureDidntPost: async () => {
		waiting += 1;
		const id = `entry-waiting-${String(waiting)}`;
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('${id}', '2026-11-27', -3500, 'charged', 'typed', 0, 'Late bill', 'gomez', 'gomez', '2026-11-20T12:00:00.000Z', '2026-11-20T12:00:00.000Z')`,
		);
		await sql(`INSERT INTO roll_state (entry_id, origin) VALUES ('${id}', '2026-11-25')`);
		return id;
	},
	ensureScheduledDidntPost: async () => {
		// Thing's manicure, planned for Sat Nov 21 and never posted: Ended should end the schedule on Fri Nov 20.
		scheduled += 1;
		const id = `entry-scheduled-${String(scheduled)}`;
		const recurringId = manicureRecurringId();
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, recurring_id, scheduled_date, created_at, updated_at)
			 VALUES ('${id}', '2026-11-21', -3000, 'planned', 'typed', 0, 'Manicure', 'household', '${recurringId}', '2026-11-21', '2026-11-20T12:00:00.000Z', '2026-11-20T12:00:00.000Z')`,
		);
		await sql(`INSERT INTO roll_state (entry_id, origin) VALUES ('${id}', '2026-11-21')`);
		return {
			entryId: id,
			recurringId,
			lastDay: "2026-11-20",
			endDate: async () =>
				(
					await env.DB.prepare("SELECT end_date FROM recurring WHERE id = ?").bind(recurringId).first<{
						end_date: string | null;
					}>()
				)?.end_date ?? null,
		};
	},
	ensureDropAsk: async () => {
		// A pending bank item that vanished from the bank almost two weeks ago.
		vanished += 1;
		const id = `entry-vanished-${String(vanished)}`;
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, merchant, created_at, updated_at)
			 VALUES ('${id}', '2026-11-18', -3900, 'pending', 'bank', 0, 'Wolfsbane', 'household', 'Wolfsbane', '2026-11-18T12:00:00.000Z', '2026-11-18T12:00:00.000Z')`,
		);
		await sql(
			`INSERT INTO roll_state (entry_id, origin, vanished_on) VALUES ('${id}', '2026-11-18', '2026-11-20')`,
		);
		return id;
	},
}));

describe("the API source, beyond the contract", () => {
	it("a Member's write is the Admin's next read: one store, two people", async () => {
		const member = await open("morticia");
		const admin = await open("gomez");
		const added = await member.addEntry({
			amountCents: 4_321,
			note: "shared store check",
			date: "2026-12-03",
			requestId: "shared-store-0001",
		});
		expect(added.kind).toBe("write");
		// $43.21 plus the default 7.25% sales tax ($3.13) is what Add it writes (MR-182).
		const seen = await admin.dashboardSnapshot();
		const entry = seen.ledger.entries.find((e) => e.note === "shared store check");
		expect(entry).toMatchObject({ amountCents: -4_634, status: "charged" });
		expect(dashboardSnapshotSchema.safeParse(JSON.parse(JSON.stringify(seen))).success).toBe(true);
	});

	it("the stub login the local build makes is the one the Worker accepts, for each seeded person", async () => {
		for (const [person, subject] of Object.entries(LOCAL_LOGINS)) {
			const row = await env.DB.prepare("SELECT id FROM people WHERE access_subject = ?")
				.bind(subject)
				.first<{ id: string }>();
			expect(row?.id, person).toBe(person);
		}
	});

	it("the local 'now' makes the server's clock, and without one now() follows the server and keeps moving", async () => {
		const moment = new Date("2026-12-03T15:00:00.000Z");
		const pinned = await open("morticia", { now: moment });
		expect(pinned.now().toISOString()).toBe("2026-12-03T15:00:00.000Z");
		const live = await createApiDataSource({
			base: "http://localhost",
			fetch: toWorker({ value: false }),
			token: stubToken("dev-morticia"),
		});
		const a = live.now().getTime();
		expect(Math.abs(a - Date.now())).toBeLessThan(5_000);
		await new Promise((resolve) => setTimeout(resolve, 15));
		expect(live.now().getTime()).toBeGreaterThan(a);
	});

	it("sends the login and the clock override on every call, and neither when there is none", async () => {
		const seen: Headers[] = [];
		const spy: typeof fetch = (input, init) => {
			seen.push(new Headers(init?.headers));
			return Promise.resolve(app.request(input, init, localBindings()));
		};
		const source = await createApiDataSource({
			base: "http://localhost",
			fetch: spy,
			token: stubToken("dev-gomez"),
			now: new Date(NOW),
		});
		await source.partnerSnapshot();
		await source.addCharge({
			amountCents: 100,
			note: "header spy",
			date: "2026-12-03",
			requestId: "header-spy-0001",
		});
		expect(seen.length).toBeGreaterThanOrEqual(4);
		for (const headers of seen) {
			expect(headers.get("Cf-Access-Jwt-Assertion")).toBe(stubToken("dev-gomez"));
			expect(headers.get("X-Now")).toBe("2026-12-03T15:00:00.000Z");
		}
		// A production build hands in neither: nothing is sent (Access adds the login itself).
		seen.length = 0;
		await createApiDataSource({ base: "http://localhost", fetch: spy }).catch(() => undefined);
		expect(seen.length).toBeGreaterThan(0);
		for (const headers of seen) {
			expect(headers.get("Cf-Access-Jwt-Assertion")).toBeNull();
			expect(headers.get("X-Now")).toBeNull();
		}
	});

	it("sends each write as the kind it is, with the pull and the envelope only when there is one", async () => {
		const bodies: unknown[] = [];
		const spy: typeof fetch = async (input, init) => {
			if (typeof init?.body === "string") bodies.push(JSON.parse(init.body));
			return app.request(input, init, localBindings());
		};
		const source = await createApiDataSource({
			base: "http://localhost",
			fetch: spy,
			token: stubToken("dev-gomez"),
			now: new Date(NOW),
		});
		const base = { amountCents: 100, note: "body spy", date: "2026-12-03" };
		await source.addEntry({ ...base, requestId: "body-spy-0001" });
		await source.addEntry({
			...base,
			envelopeId: "groceries",
			pull: { fromEnvelopeId: "shopping", cents: 50 },
			requestId: "body-spy-0002",
		});
		await source.addCharge({ ...base, requestId: "body-spy-0003" });
		await source.addCharge({ ...base, envelopeId: "groceries", requestId: "body-spy-0004" });
		expect(bodies).toEqual([
			{ kind: "add", ...base, requestId: "body-spy-0001" },
			{
				kind: "add",
				...base,
				envelopeId: "groceries",
				pull: { fromEnvelopeId: "shopping", cents: 50 },
				requestId: "body-spy-0002",
			},
			{ kind: "charge", ...base, requestId: "body-spy-0003" },
			{ kind: "charge", ...base, envelopeId: "groceries", requestId: "body-spy-0004" },
		]);
	});

	it("a move carries the press's request id, so a retry of it writes once; without one each call is its own move", async () => {
		const bodies: unknown[] = [];
		const spy: typeof fetch = async (input, init) => {
			if (typeof init?.body === "string") bodies.push(JSON.parse(init.body));
			return app.request(input, init, localBindings());
		};
		const source = await createApiDataSource({
			base: "http://localhost",
			fetch: spy,
			token: stubToken("dev-morticia"),
			now: new Date(NOW),
		});
		const move = { fromEnvelopeId: "shopping", toEnvelopeId: "eatingout", cents: 100 };
		const moves = async (): Promise<number> =>
			Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM envelope_moves").first<{ n: number }>())?.n);
		const before = await moves();
		const first = await source.moveBetweenEnvelopes({ ...move, requestId: "press-move-0001" });
		const retry = await source.moveBetweenEnvelopes({ ...move, requestId: "press-move-0001" });
		expect(first.kind).toBe("write");
		expect(retry).toEqual(first);
		expect(await moves()).toBe(before + 1);
		await source.moveBetweenEnvelopes(move);
		await source.moveBetweenEnvelopes(move);
		expect(await moves()).toBe(before + 3);
		const ids = bodies.flatMap((b) =>
			typeof b === "object" && b !== null && "requestId" in b ? [String(b.requestId)] : [],
		);
		expect(ids.slice(0, 2)).toEqual(["press-move-0001", "press-move-0001"]);
		expect(new Set(ids.slice(2)).size).toBe(2);
	});

	it("Recently added through the API: Add it's entry id, the list's rows from the snapshot, and who may undo what", async () => {
		// Later than every other test's Add it (which all sit at NOW), so these are the newest on the list.
		const later = new Date(Date.parse(NOW) + 3_600_000);
		const member = await open("morticia", { now: later });
		const admin = await open("gomez", { now: later });
		const rowFor = async (source: DataSource, id: string) =>
			recentlyAdded(await source.partnerSnapshot(), source.now()).rows.find((r) => r.entryId === id);
		const added = await member.addEntry({
			amountCents: 2_345,
			note: "recent list check",
			date: "2026-12-03",
			envelopeId: "shopping",
			requestId: "recent-list-0001",
		});
		if (added.kind !== "write") throw new Error("the Add it should write");
		expect(added.entryId).toBe("entry-recent-list-0001");
		const fromAdmin = await admin.addEntry({
			amountCents: 1_111,
			note: "admin recent check",
			date: "2026-12-03",
			requestId: "recent-list-0002",
		});
		if (fromAdmin.kind !== "write" || fromAdmin.entryId === undefined) throw new Error("should write");

		// One store, two people: each sees both rows, with who added them and who may undo.
		expect(await rowFor(admin, "entry-recent-list-0001")).toMatchObject({
			label: "recent list check",
			envelope: "Shopping",
			addedBy: { id: "morticia", name: "Morticia" },
			canUndo: true,
		});
		expect(await rowFor(member, fromAdmin.entryId)).toMatchObject({
			addedBy: { id: "gomez", name: "Gomez" },
			canUndo: false,
			undoReason: "not-yours",
		});
		expect(await member.undo(fromAdmin.entryId, "recent-undo-0001")).toMatchObject({
			kind: "refused",
			reason: "not-yours",
		});
		expect(await rowFor(admin, fromAdmin.entryId)).toBeDefined();
		// The Admin takes the Member's back; it is gone for the Member's next read.
		expect(await admin.undo("entry-recent-list-0001", "recent-undo-0002")).toMatchObject({ kind: "undone" });
		expect(await rowFor(member, "entry-recent-list-0001")).toBeUndefined();
	});

	it("Undo's refusals read in words through the source: locked, and changed after a note was saved", async () => {
		const member = await open("morticia", { now: new Date(Date.parse(NOW) + 7_200_000) });
		const make = async (id: string) => {
			const added = await member.addEntry({
				amountCents: 500,
				note: `refusal ${id}`,
				date: "2026-12-03",
				requestId: `refusal-add-${id}`,
			});
			if (added.kind !== "write" || added.entryId === undefined) throw new Error("should write");
			return added.entryId;
		};
		const locked = await make("0001");
		await sql(`UPDATE entries SET status = 'posted', confirmed = 1 WHERE id = '${locked}'`);
		expect(await member.undo(locked, "refusal-undo-0001")).toEqual({
			kind: "refused",
			reason: "locked",
			message: UNDO_MESSAGES.locked,
		});
		const changed = await make("0002");
		await sql(
			`INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id) VALUES ('2026-12-03T15:30:00.000Z', 'person', 'gomez', 'update', 'entries', '${changed}')`,
		);
		expect(await member.undo(changed, "refusal-undo-0002")).toEqual({
			kind: "refused",
			reason: "changed",
			message: UNDO_MESSAGES.changed,
		});
		// Neither was archived.
		const rows = await env.DB.prepare(
			`SELECT archived_at FROM entries WHERE id IN ('${locked}', '${changed}')`,
		).all();
		expect(rows.results).toEqual([{ archived_at: null }, { archived_at: null }]);
	});

	it("Undo posts the press's request id to the entry's route; a retry of one press writes once", async () => {
		const seen: { url: string; body: unknown }[] = [];
		const spy: typeof fetch = async (input, init) => {
			if (urlOf(input).includes("/undo"))
				seen.push({
					url: urlOf(input),
					body: JSON.parse(typeof init?.body === "string" ? init.body : "null"),
				});
			return app.request(input, init, localBindings());
		};
		const source = await open("morticia", { fetch: spy });
		const added = await source.addEntry({
			amountCents: 300,
			note: "undo body spy",
			date: "2026-12-03",
			requestId: "undo-spy-add-0001",
		});
		if (added.kind !== "write" || added.entryId === undefined) throw new Error("should write");
		const first = await source.undo(added.entryId, "undo-spy-0001");
		const lines = async () =>
			(await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log").first<{ n: number }>())?.n;
		const before = await lines();
		expect(await source.undo(added.entryId, "undo-spy-0001")).toEqual(first);
		expect(await lines()).toBe(before);
		expect(seen.map((s) => [new URL(s.url).pathname, s.body])).toEqual([
			["/api/entries/entry-undo-spy-add-0001/undo", { requestId: "undo-spy-0001" }],
			["/api/entries/entry-undo-spy-add-0001/undo", { requestId: "undo-spy-0001" }],
		]);
	});

	it("an envelope move shows in both people's next read", async () => {
		const member = await open("morticia");
		const admin = await open("gomez");
		const before = (await admin.partnerSnapshot()).ledger.moves.length;
		const moved = await member.moveBetweenEnvelopes({
			fromEnvelopeId: "groceries",
			toEnvelopeId: "eatingout",
			cents: 250,
			requestId: "move-shared-0001",
		});
		expect(moved).toMatchObject({ kind: "write", move: { from: "groceries", to: "eatingout", cents: 250 } });
		const after = await admin.partnerSnapshot();
		expect(after.ledger.moves.length).toBe(before + 1);
		expect(after.ledger.moves.some((m) => m.cents === 250 && m.by === "morticia")).toBe(true);
	});

	it("a pinned clock stays pinned however long the page sits", async () => {
		const pinned = await open("morticia");
		const first = pinned.now().getTime();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(pinned.now().getTime()).toBe(first);
	});

	it("a server answer with no words gets words by status (401, 403, 500)", async () => {
		const words = async (status: number): Promise<string> => {
			const error = await createApiDataSource({
				base: "http://localhost",
				fetch: () => Promise.resolve(new Response("", { status })),
			}).then(
				() => undefined,
				(e: unknown) => e,
			);
			expect(error).toBeInstanceOf(DataSourceError);
			return error instanceof DataSourceError ? error.message : "";
		};
		expect(await words(401)).toBe("You aren't signed in.");
		expect(await words(403)).toBe("This login can't do that.");
		expect(await words(500)).toBe("Something went wrong on the server. Try again in a moment.");
		expect(await words(418)).toBe("The server refused that request.");
	});

	describe("error mapping", () => {
		const failure = async (run: () => Promise<unknown>): Promise<DataSourceError> => {
			const error: unknown = await run().then(
				() => undefined,
				(e: unknown) => e,
			);
			expect(error).toBeInstanceOf(DataSourceError);
			if (!(error instanceof DataSourceError)) throw new Error("not a DataSourceError");
			return error;
		};

		it("no login: refused at creation, in the API's words, with the status and code", async () => {
			const error = await failure(() =>
				createApiDataSource({ base: "http://localhost", fetch: toWorker({ value: false }) }),
			);
			expect(error).toMatchObject({
				status: 401,
				code: "unauthorized",
				message: "Sign in to use the budget.",
			});
		});

		it("a login nobody has is a 403, a mangled one a 401", async () => {
			const nobody = await failure(() => open("morticia", { token: stubToken("dev-nobody") }));
			expect(nobody).toMatchObject({ status: 403, code: "forbidden" });
			const mangled = await failure(() => open("morticia", { token: "not.a.token" }));
			expect(mangled).toMatchObject({ status: 401 });
		});

		it("a clock override the Worker doesn't allow is a 400 in words", async () => {
			const error = await failure(() =>
				createApiDataSource({
					base: "http://localhost",
					token: stubToken("dev-morticia"),
					now: new Date(NOW),
					fetch: (input, init) =>
						Promise.resolve(app.request(input, init, { ...localBindings(), NOW_OVERRIDE: "off" })),
				}),
			);
			expect(error).toMatchObject({ status: 400, code: "now_override_not_allowed" });
			expect(error.message).toContain("X-Now");
		});

		it("the bank hasn't reported checking: a 409 with the Worker's words, on the read that needs it", async () => {
			const source = await open("morticia");
			await sql(`UPDATE accounts SET balance_cents = NULL WHERE role = 'checking'`);
			try {
				const error = await failure(() => source.partnerSnapshot());
				expect(error).toMatchObject({ status: 409, code: "balance_unknown" });
			} finally {
				await sql(`UPDATE accounts SET balance_cents = 482150 WHERE role = 'checking'`);
			}
		});

		it("a server error says nothing about its cause; an unreadable body gets words by status", async () => {
			const boom = await failure(async () => {
				const source = await createApiDataSource({
					base: "http://localhost",
					token: stubToken("dev-morticia"),
					fetch: async (input, init) => {
						const url = urlOf(input);
						if (url.includes("/snapshot/")) return new Response("<html>oops</html>", { status: 502 });
						return app.request(input, init, localBindings());
					},
				});
				return source.partnerSnapshot();
			});
			expect(boom).toMatchObject({
				status: 502,
				message: "Something went wrong on the server. Try again in a moment.",
			});
		});

		it("an answer that isn't the expected shape is refused in words, quoting nothing", async () => {
			const source = await createApiDataSource({
				base: "http://localhost",
				token: stubToken("dev-morticia"),
				fetch: async (input, init) => {
					if (urlOf(input).includes("/snapshot/partner")) {
						return Response.json({ viewerId: "morticia", secret: "do not quote me" });
					}
					return app.request(input, init, localBindings());
				},
			});
			const error = await failure(() => source.partnerSnapshot());
			expect(error.message).toBe(
				"The server's answer wasn't what this page expects. Reload the page and try again.",
			);
			expect(error.message).not.toContain("quote");
		});

		it("a write answer that isn't a result is refused the same way, and a network failure reads as unreachable", async () => {
			let mode: "odd" | "down" = "odd";
			const source = await createApiDataSource({
				base: "http://localhost",
				token: stubToken("dev-morticia"),
				fetch: async (input, init) => {
					if (urlOf(input).includes("/api/entries") || urlOf(input).includes("/api/envelope-moves")) {
						if (mode === "down") throw new TypeError("Failed to fetch");
						return Response.json({ kind: "write", plan: "nope" });
					}
					return app.request(input, init, localBindings());
				},
			});
			const odd = await failure(() =>
				source.addEntry({ amountCents: 100, note: "x", date: "2026-12-03", requestId: "odd-answer-0001" }),
			);
			expect(odd.message).toContain("wasn't what this page expects");
			mode = "down";
			const down = await failure(() =>
				source.addCharge({ amountCents: 100, note: "x", date: "2026-12-03", requestId: "down-answer-0001" }),
			);
			expect(down.message).toBe("Can't reach the server right now.");
			expect(down.status).toBeUndefined();
		});
	});
});

// The Aliases page's three calls, through the API source against the real Worker: the cases of the mock's own tests
// (`apps/web/test/mock-aliases.test.ts`), so the two answer alike.
describe("the API source: the Aliases page", () => {
	const NEW = {
		match: "Cobweb",
		merchant: "Cobweb Subscription Box",
		cardPayment: false,
		notes: "",
	} as const;
	const failure = async (run: () => Promise<unknown>): Promise<DataSourceError> => {
		const error: unknown = await run().then(
			() => undefined,
			(e: unknown) => e,
		);
		if (!(error instanceof DataSourceError)) throw new Error("not a DataSourceError");
		return error;
	};

	it("reads a snapshot the wire schema accepts, and a Member's calls reject 403", async () => {
		const source = await open("gomez");
		const snapshot = await source.aliasesSnapshot();
		expect(aliasesSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(snapshot.aliases.length).toBeGreaterThan(0);
		const member = await open("morticia");
		for (const call of [
			() => member.aliasesSnapshot(),
			() => member.saveAlias({ ...NEW, requestId: "contract-member-0001" }),
			() => member.removeAlias("alias-001", "contract-member-0002"),
		]) {
			expect((await failure(call)).status).toBe(403);
		}
	});

	it("reads the merchant cleanup wizard's steps as the admin, and a Member's read rejects 403", async () => {
		const wizard = await (await open("gomez")).cleanupWizard();
		expect(cleanupWizardSnapshotSchema.safeParse(wizard).success).toBe(true);
		expect(wizard.merchants.length).toBeGreaterThan(0);
		expect((await failure(() => open("morticia").then((member) => member.cleanupWizard()))).status).toBe(403);
	});

	it("reads the names for the type-ahead as either person: the admin's with each Match, a Member's without", async () => {
		const admin = await (await open("gomez")).aliasNames();
		expect(aliasNamesSchema.safeParse(admin).success).toBe(true);
		expect(admin.names.length).toBeGreaterThan(0);
		expect(admin.names.every((n) => n.match !== undefined)).toBe(true);
		const member = await (await open("morticia")).aliasNames();
		expect(aliasNamesSchema.safeParse(member).success).toBe(true);
		expect(member.names.length).toBeGreaterThan(0);
		expect(member.names.every((n) => n.match === undefined)).toBe(true);
	});

	it("saves a new row (the same request id is the same answer and writes once), then changes it", async () => {
		const source = await open("gomez");
		const first = await source.saveAlias({ ...NEW, requestId: "contract-save-0001" });
		expect(first.kind).toBe("saved");
		expect(await source.saveAlias({ ...NEW, requestId: "contract-save-0001" })).toEqual(first);
		const rows = (await source.aliasesSnapshot()).aliases.filter((a) => a.match === "Cobweb");
		expect(rows).toHaveLength(1);
		const id = first.kind === "saved" ? first.id : "";
		const edited = await source.saveAlias({
			...NEW,
			id,
			merchant: "Cobweb Box Co.",
			requestId: "contract-save-0002",
		});
		expect(edited).toEqual({ kind: "saved", id });
		expect((await source.aliasesSnapshot()).aliases.find((a) => a.id === id)?.merchant).toBe(
			"Cobweb Box Co.",
		);
	});

	it("refuses a form that isn't good with core's words, and says gone for a row that isn't there", async () => {
		const source = await open("gomez");
		const snapshot = await source.aliasesSnapshot();
		const refusal = await source.saveAlias({ ...NEW, match: "graveside", requestId: "contract-refuse-0001" });
		expect(refusal).toMatchObject({ kind: "refused", first: "match" });
		expect(await source.aliasesSnapshot()).toEqual(snapshot);
		expect(await source.saveAlias({ ...NEW, id: "alias-404", requestId: "contract-gone-0001" })).toEqual({
			kind: "gone",
			message: ALIAS_GONE_WORDS,
		});
	});

	it("asks 'Also apply to N earlier entries?' and applies on Yes: the same request id is the same answer, a Member is 403", async () => {
		const at = "2026-11-20T12:00:00.000Z";
		for (const id of ["contract-apply-a", "contract-apply-b"]) {
			await sql(
				`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
				 VALUES ('${id}', '2026-11-21', -1500, 'posted', 'bank', 0, 'QUILL AND INK SUPPLY ${id}', 'household', '${at}', '${at}')`,
			);
		}
		const form = { match: "Quill And Ink", merchant: "Quill And Ink Supply", cardPayment: false, notes: "" };
		const source = await open("gomez");
		const question = await source.previewAliasApply(form);
		expect(question).toMatchObject({
			kind: "preview",
			count: 2,
			question: "Also apply to 2 earlier entries?",
		});
		if (question.kind !== "preview") throw new Error("no preview");
		expect(await source.previewAliasApply({ ...form, match: " " })).toMatchObject({ kind: "refused" });
		expect(await source.previewAliasApply({ ...form, id: "alias-404" })).toEqual({
			kind: "gone",
			message: ALIAS_GONE_WORDS,
		});
		const apply = { asOf: question.asOf, count: question.count };
		const yes = await source.saveAlias({ ...form, requestId: "contract-apply-0001", apply });
		expect(yes).toMatchObject({ kind: "saved", applied: { applied: 2, skipped: 0, rest: 0 } });
		expect(await source.saveAlias({ ...form, requestId: "contract-apply-0001", apply })).toEqual(yes);
		expect((await source.previewAliasApply({ ...form, id: yes.kind === "saved" ? yes.id : "" })).kind).toBe(
			"preview",
		);
		const member = await open("morticia");
		expect((await failure(() => member.previewAliasApply(form))).status).toBe(403);
	});

	it("removes (archives) a row once; another request finds it gone, and an edit of it is gone too", async () => {
		const source = await open("gomez");
		expect(await source.removeAlias("alias-002", "contract-remove-0001")).toEqual({ kind: "removed" });
		expect(await source.removeAlias("alias-002", "contract-remove-0001")).toEqual({ kind: "removed" });
		expect(await source.removeAlias("alias-002", "contract-remove-0002")).toEqual({
			kind: "gone",
			message: ALIAS_GONE_WORDS,
		});
		expect((await source.aliasesSnapshot()).aliases.map((a) => a.id)).not.toContain("alias-002");
		expect(
			await source.saveAlias({
				...NEW,
				id: "alias-002",
				match: "Graveside Fuel",
				requestId: "contract-gone-0002",
			}),
		).toMatchObject({ kind: "gone" });
	});
});

// The Cards page's four calls, through the API source against the real Worker: the cases of the mock's own tests
// (`apps/web/test/mock-cards.test.ts`), so the two answer alike.
describe("the API source: the Cards page", () => {
	const NEW = { last4: "8642", owner: "gomez", notes: "" } as const;
	const failure = async (run: () => Promise<unknown>): Promise<DataSourceError> => {
		const error: unknown = await run().then(
			() => undefined,
			(e: unknown) => e,
		);
		if (!(error instanceof DataSourceError)) throw new Error("not a DataSourceError");
		return error;
	};
	const rowOf = async (source: DataSource, id: string) => {
		const found = (await source.cardsSnapshot()).cards.find((c) => c.id === id);
		if (found === undefined) throw new Error(`no row ${id}`);
		return found;
	};

	it("reads a snapshot the wire schema accepts, and a Member's calls reject 403", async () => {
		const source = await open("gomez");
		const snapshot = await source.cardsSnapshot();
		expect(cardsSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(snapshot.cards.length).toBeGreaterThan(0);
		const member = await open("morticia");
		const body = { requestId: "contract-card-member-0003", basis: "x" };
		for (const call of [
			() => member.cardsSnapshot(),
			() => member.saveCard({ ...NEW, requestId: "contract-card-member-0001" }),
			() => member.endCard("card-001", { ...body, on: null }),
			() => member.removeCard("card-001", body),
		]) {
			expect((await failure(call)).status).toBe(403);
		}
	});

	it("saves a new row (the same request id is the same answer and writes once), then changes it", async () => {
		const source = await open("gomez");
		const first = await source.saveCard({ ...NEW, requestId: "contract-card-save-0001" });
		expect(first).toMatchObject({ kind: "saved", change: "created" });
		expect(await source.saveCard({ ...NEW, requestId: "contract-card-save-0001" })).toEqual(first);
		expect((await source.cardsSnapshot()).cards.filter((c) => c.last4 === "8642")).toHaveLength(1);
		const id = first.kind === "saved" ? first.id : "";
		const row = await rowOf(source, id);
		const edited = await source.saveCard({
			...NEW,
			id,
			basis: cardBasis(row),
			notes: "Spare",
			requestId: "contract-card-save-0002",
		});
		expect(edited).toEqual({ kind: "saved", id, change: "edited" });
		expect((await rowOf(source, id)).notes).toBe("Spare");
		const stale = await source.saveCard({
			...NEW,
			id,
			basis: cardBasis(row),
			notes: "Late",
			requestId: "contract-card-save-0003",
		});
		expect(stale.kind).toBe("stale");
	});

	it("refuses a form that isn't good with core's words, and says gone for a row that isn't there", async () => {
		const source = await open("gomez");
		const snapshot = await source.cardsSnapshot();
		const refusal = await source.saveCard({ ...NEW, last4: "12", requestId: "contract-card-refuse-0001" });
		expect(refusal).toMatchObject({ kind: "refused", first: "last4" });
		expect(await source.cardsSnapshot()).toEqual(snapshot);
		expect(
			await source.saveCard({ ...NEW, id: "card-404", basis: "x", requestId: "contract-card-gone-0001" }),
		).toEqual({ kind: "gone", message: CARD_GONE_WORDS });
	});

	it("ends a row on a day and clears it again, refuses a day before the first, and answers the same for the same request id", async () => {
		const source = await open("gomez");
		const made = await source.saveCard({
			...NEW,
			last4: "8643",
			from: parseIsoDate("2026-11-01"),
			requestId: "contract-card-end-0001",
		});
		const id = made.kind === "saved" ? made.id : "";
		const row = await rowOf(source, id);
		const before = await source.endCard(id, {
			requestId: "contract-card-end-0002",
			basis: cardBasis(row),
			on: parseIsoDate("2026-10-01"),
		});
		expect(before).toMatchObject({ kind: "refused" });
		const body = {
			requestId: "contract-card-end-0003",
			basis: cardBasis(row),
			on: parseIsoDate("2026-12-31"),
		} as const;
		const ended = await source.endCard(id, body);
		expect(ended).toEqual({ kind: "ended", on: parseIsoDate("2026-12-31"), same: false });
		expect(await source.endCard(id, body)).toEqual(ended);
		const endedRow = await rowOf(source, id);
		expect(endedRow.to).toBe("2026-12-31");
		const cleared = await source.endCard(id, {
			requestId: "contract-card-end-0004",
			basis: cardBasis(endedRow),
			on: null,
		});
		expect(cleared).toEqual({ kind: "ended", on: null, same: false });
		expect((await rowOf(source, id)).to).toBeUndefined();
	});

	it("removes (archives) a row once; another request finds it gone, and an end or edit of it is gone too", async () => {
		const source = await open("gomez");
		const made = await source.saveCard({ ...NEW, last4: "8644", requestId: "contract-card-remove-0001" });
		const id = made.kind === "saved" ? made.id : "";
		const basis = cardBasis(await rowOf(source, id));
		expect(await source.removeCard(id, { requestId: "contract-card-remove-0002", basis })).toEqual({
			kind: "removed",
		});
		expect(await source.removeCard(id, { requestId: "contract-card-remove-0002", basis })).toEqual({
			kind: "removed",
		});
		expect(await source.removeCard(id, { requestId: "contract-card-remove-0003", basis })).toEqual({
			kind: "gone",
			message: CARD_GONE_WORDS,
		});
		expect((await source.cardsSnapshot()).cards.map((c) => c.id)).not.toContain(id);
		expect(
			await source.endCard(id, { requestId: "contract-card-remove-0004", basis, on: null }),
		).toMatchObject({ kind: "gone" });
		expect(
			await source.saveCard({ ...NEW, id, basis, requestId: "contract-card-remove-0005" }),
		).toMatchObject({ kind: "gone" });
	});
});

// The Tags page's calls and the pickers' read, through the API source against the real Worker: the cases of the mock's own tests
// (`apps/web/test/mock-tags.test.ts`), so the two answer alike.
describe("the API source: the Tags page and the pickers' list", () => {
	const NEW = { name: "pets", label: "Pets", note: "" } as const;
	const rowOf = async (source: DataSource, id: string) => {
		const found = (await source.tagsSnapshot()).tags.find((t) => t.id === id);
		if (found === undefined) throw new Error(`no row ${id}`);
		return found;
	};

	it("reads a snapshot the wire schema accepts; the pickers' list is open to a Member, the page is not", async () => {
		const source = await open("gomez");
		const snapshot = await source.tagsSnapshot();
		expect(tagsSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(snapshot.tags.length).toBeGreaterThan(0);
		const member = await open("morticia");
		const list = await member.definedTags();
		expect(list.tags.length).toBeGreaterThan(0);
		expect(list.tags.every((t) => !t.archived)).toBe(true);
		const body = { requestId: "contract-tag-member-0002", basis: "x", archived: true };
		for (const call of [
			() => member.tagsSnapshot(),
			() => member.saveTag({ ...NEW, requestId: "contract-tag-member-0001" }),
			() => member.archiveTag("tag-1", body),
		]) {
			await expect(call()).rejects.toMatchObject({ status: 403 });
		}
	});

	it("creates a tag once (the same request id is the same answer), then refuses its twin with words", async () => {
		const source = await open("gomez");
		const first = await source.saveTag({ ...NEW, requestId: "contract-tag-new-0001" });
		expect(first).toMatchObject({ kind: "saved", change: "created" });
		expect(await source.saveTag({ ...NEW, requestId: "contract-tag-new-0001" })).toEqual(first);
		const twin = await source.saveTag({ ...NEW, requestId: "contract-tag-new-0002" });
		expect(twin).toMatchObject({ kind: "refused", first: "name" });
		const id = first.kind === "saved" ? first.id : "";
		expect((await source.definedTags()).tags.map((t) => t.name)).toContain("pets");
		expect((await rowOf(source, id)).label).toBe("Pets");
	});

	it("edits the label and note but not the name, and a changed row is stale, with the page's words", async () => {
		const source = await open("gomez");
		const made = await source.saveTag({
			...NEW,
			name: "pets-edit",
			label: "Pets, to edit",
			requestId: "contract-tag-edit-0001",
		});
		const id = made.kind === "saved" ? made.id : "";
		const basis = tagBasis(await rowOf(source, id));
		expect(
			await source.saveTag({
				...NEW,
				name: "pets-edit",
				label: "Pet costs",
				id,
				basis,
				requestId: "contract-tag-edit-0002",
			}),
		).toMatchObject({ kind: "saved", change: "edited" });
		expect((await rowOf(source, id)).label).toBe("Pet costs");
		expect(
			await source.saveTag({ ...NEW, name: "pets-edit", id, basis, requestId: "contract-tag-edit-0003" }),
		).toEqual({ kind: "stale", message: TAG_STALE_WORDS });
	});

	it("archives and restores once; a row that is not there is gone", async () => {
		const source = await open("gomez");
		const made = await source.saveTag({
			...NEW,
			name: "pets-arch",
			label: "Pets, to archive",
			requestId: "contract-tag-arch-0001",
		});
		const id = made.kind === "saved" ? made.id : "";
		const basis = tagBasis(await rowOf(source, id));
		expect(
			await source.archiveTag(id, { requestId: "contract-tag-arch-0002", basis, archived: true }),
		).toEqual({
			kind: "archived",
			archived: true,
			same: false,
		});
		expect((await source.definedTags()).tags.map((t) => t.id)).not.toContain(id);
		const after = tagBasis(await rowOf(source, id));
		expect(
			await source.archiveTag(id, { requestId: "contract-tag-arch-0003", basis: after, archived: false }),
		).toEqual({
			kind: "archived",
			archived: false,
			same: false,
		});
		expect((await source.definedTags()).tags.map((t) => t.id)).toContain(id);
		expect(
			await source.archiveTag("tag-nobody", { requestId: "contract-tag-arch-0004", basis, archived: true }),
		).toEqual({ kind: "gone", message: TAG_GONE_WORDS });
	});
});

// The Recurring items page's four calls, through the API source against the real Worker: the cases of the mock's own tests
// (`apps/web/test/mock-recurring.test.ts`), so the two answer alike.
describe("the API source: the Recurring items page", () => {
	const NEW: RecurringSaveBody = {
		requestId: "contract-rec-0001",
		name: "Cobweb dusting",
		amountCents: -4_500,
		kind: "flex",
		schedule: { unit: "month", every: 1, day: 12, start: parseIsoDate("2026-12-03"), shift: "none" },
	};
	const failure = async (run: () => Promise<unknown>): Promise<DataSourceError> => {
		const error: unknown = await run().then(
			() => undefined,
			(e: unknown) => e,
		);
		if (!(error instanceof DataSourceError)) throw new Error("not a DataSourceError");
		return error;
	};
	/** The body a form for `id` would send once `change` has been typed. */
	const bodyFor = async (
		source: DataSource,
		id: string,
		requestId: string,
		change: Partial<Record<"name" | "amount" | "effective", string>>,
	): Promise<RecurringSaveBody> => {
		const snapshot = await source.recurringSnapshot();
		const row = snapshot.items.find((i) => i.id === id);
		if (row === undefined) throw new Error(`no ${id}`);
		const checked = recurringFormCheck(snapshot, { ...recurringFormFor(row, snapshot.today), ...change });
		if (!checked.ok) throw new Error("form not good");
		return { ...checked.request, requestId };
	};

	it("reads a snapshot the wire schema accepts, and a Member's calls reject 403", async () => {
		const source = await open("gomez");
		const snapshot = await source.recurringSnapshot();
		expect(recurringSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(snapshot.items.length).toBeGreaterThan(0);
		const member = await open("morticia");
		for (const call of [
			() => member.recurringSnapshot(),
			() => member.saveRecurring(NEW),
			() => member.endRecurring("recurring-005", "contract-rec-m2", "basis", parseIsoDate("2026-12-31")),
			() => member.endRecurring("recurring-005", "contract-rec-m3", "basis", null),
			() => member.removeRecurring("recurring-005", "contract-rec-m3", "basis"),
		]) {
			expect((await failure(call)).status).toBe(403);
		}
	});

	it("saves a new item (the same request id is the same answer and writes once), then renames it where it is", async () => {
		const source = await open("gomez");
		const first = await source.saveRecurring(NEW);
		expect(first).toMatchObject({ kind: "saved", change: "created" });
		expect(await source.saveRecurring(NEW)).toEqual(first);
		expect((await source.recurringSnapshot()).items.filter((i) => i.name === "Cobweb dusting")).toHaveLength(
			1,
		);
		const id = first.kind === "saved" ? first.id : "";
		const edited = await source.saveRecurring(
			await bodyFor(source, id, "contract-rec-0002", { name: "Cobweb dusting weekly" }),
		);
		expect(edited).toEqual({ kind: "saved", id, change: "edited" });
		expect((await source.recurringSnapshot()).items.find((i) => i.id === id)?.name).toBe(
			"Cobweb dusting weekly",
		);
	});

	it("a new amount on a running item ends the old row the day before and starts a new one", async () => {
		const source = await open("gomez");
		const result = await source.saveRecurring(
			await bodyFor(source, "recurring-005", "contract-rec-0003", {
				amount: "105.00",
				effective: "2026-12-14",
			}),
		);
		expect(result).toMatchObject({ kind: "saved", change: "changed", endedOn: "2026-12-13" });
		const items = (await source.recurringSnapshot()).items;
		expect(items.find((i) => i.id === "recurring-005")?.schedule.end).toBe("2026-12-13");
		expect(items.filter((i) => i.name === "Crypt insurance")).toHaveLength(2);
	});

	it("refuses a form that isn't good with core's words, says stale for a changed item and gone for one that isn't there", async () => {
		const source = await open("gomez");
		const snapshot = await source.recurringSnapshot();
		const refusal = await source.saveRecurring({ ...NEW, requestId: "contract-rec-0004", name: "  " });
		expect(refusal).toMatchObject({ kind: "refused", first: "name" });
		expect(await source.recurringSnapshot()).toEqual(snapshot);
		const stale = await source.saveRecurring({
			...NEW,
			requestId: "contract-rec-0005",
			id: "recurring-006",
			basis: "an old basis",
		});
		expect(stale.kind).toBe("stale");
		const gone = await source.saveRecurring({
			...NEW,
			requestId: "contract-rec-0006",
			id: "recurring-404",
			basis: "x",
		});
		expect(gone.kind).toBe("gone");
	});

	it("End sets the last day once; Remove archives an item once, and another request finds it gone", async () => {
		const source = await open("gomez");
		const row = (await source.recurringSnapshot()).items.find((i) => i.id === "recurring-007");
		if (row === undefined) throw new Error("no row");
		const basis = recurringBasis(row);
		const ended = await source.endRecurring(
			"recurring-007",
			"contract-rec-0007",
			basis,
			parseIsoDate("2026-12-31"),
		);
		expect(ended).toEqual({ kind: "ended", on: "2026-12-31", same: false });
		expect(
			await source.endRecurring("recurring-007", "contract-rec-0007", basis, parseIsoDate("2026-12-31")),
		).toEqual(ended);
		// No end undoes it: the same answers from the real Worker as from the mock.
		const withEnd = (await source.recurringSnapshot()).items.find((i) => i.id === "recurring-007");
		if (withEnd === undefined) throw new Error("no row");
		expect(withEnd.schedule.end).toBe("2026-12-31");
		const clearBasis = recurringBasis(withEnd);
		const cleared = await source.endRecurring("recurring-007", "contract-rec-0010", clearBasis, null);
		expect(cleared).toEqual({ kind: "ended", on: null, same: false });
		expect(await source.endRecurring("recurring-007", "contract-rec-0010", clearBasis, null)).toEqual(
			cleared,
		);
		const now = (await source.recurringSnapshot()).items.find((i) => i.id === "recurring-007");
		if (now === undefined) throw new Error("no row");
		expect(now.schedule.end).toBeUndefined();
		expect(
			await source.endRecurring("recurring-007", "contract-rec-0011", recurringBasis(now), null),
		).toEqual({
			kind: "ended",
			on: null,
			same: true,
		});
		expect(await source.endRecurring("recurring-007", "contract-rec-0012", "old basis", null)).toMatchObject({
			kind: "stale",
		});
		const removeBasis = recurringBasis(now);
		expect(await source.removeRecurring("recurring-007", "contract-rec-0008", removeBasis)).toEqual({
			kind: "removed",
		});
		expect(await source.removeRecurring("recurring-007", "contract-rec-0008", removeBasis)).toEqual({
			kind: "removed",
		});
		expect(await source.removeRecurring("recurring-007", "contract-rec-0009", removeBasis)).toMatchObject({
			kind: "gone",
		});
		expect((await source.recurringSnapshot()).items.map((i) => i.id)).not.toContain("recurring-007");
	});
});

// The Envelopes page's four calls, through the API source against the real Worker (the mock's own cases are in
// `apps/web/test/mock-envelope-editor.test.ts`), so the two answer alike.
describe("the API source: the Envelopes page", () => {
	const NEW = {
		name: "Spring picnic",
		tag: "picnic",
		kind: "budget",
		start: day("2026-12-10"),
		end: day("2026-12-20"),
		cents: 15_000,
		private: false,
	} as const;

	it("both people read a snapshot the wire schema accepts; each copy hides the other person's private envelope", async () => {
		const admin = await (await open("gomez")).envelopesEditorSnapshot();
		const member = await (await open("morticia")).envelopesEditorSnapshot();
		expect(envelopesSnapshotSchema.safeParse(admin).success).toBe(true);
		expect(envelopesSnapshotSchema.safeParse(member).success).toBe(true);
		expect(admin.envelopes.find((e) => e.tag === "trains")?.mine).toBe(true);
		expect(member.envelopes.some((e) => e.hidden)).toBe(true);
		expect(JSON.stringify(member)).not.toContain("train");
	});

	it("saves a new envelope once (the same request id is the same answer), then changes it, with its version", async () => {
		const source = await open("gomez");
		const first = await source.saveEnvelope({ ...NEW, requestId: "contract-env-0001" });
		expect(first.kind).toBe("saved");
		expect(await source.saveEnvelope({ ...NEW, requestId: "contract-env-0001" })).toEqual(first);
		const rows = (await source.envelopesEditorSnapshot()).envelopes.filter((e) => e.tag === "picnic");
		expect(rows).toHaveLength(1);
		const id = first.kind === "saved" ? first.id : "";
		const row = rows[0];
		const edited = await source.saveEnvelope({
			...NEW,
			id,
			version: row?.version ?? -1,
			name: "Picnic weekend",
			requestId: "contract-env-0002",
		});
		expect(edited).toEqual({ kind: "saved", id });
		const after = (await source.envelopesEditorSnapshot()).envelopes.find((e) => e.id === id);
		expect(after?.name).toBe("Picnic weekend");
		expect(after?.version).toBe((row?.version ?? 0) + 1);
		// The version it was made from is now old.
		expect(
			await source.saveEnvelope({ ...NEW, id, version: row?.version ?? -1, requestId: "contract-env-0003" }),
		).toMatchObject({ kind: "stale" });
	});

	it("refuses a form that isn't good with core's words, and says gone for an envelope that isn't there", async () => {
		const source = await open("gomez");
		const snapshot = await source.envelopesEditorSnapshot();
		expect(await source.saveEnvelope({ ...NEW, name: " ", requestId: "contract-env-0010" })).toMatchObject({
			kind: "refused",
			first: "name",
		});
		expect(await source.envelopesEditorSnapshot()).toEqual(snapshot);
		expect(
			await source.saveEnvelope({ ...NEW, id: "nothing", version: 0, requestId: "contract-env-0011" }),
		).toEqual({ kind: "gone", message: ENVELOPE_GONE_WORDS });
	});

	it("closes and reopens (the row is kept), and a weekly envelope is blocked", async () => {
		const source = await open("gomez");
		const made = await source.saveEnvelope({ ...NEW, tag: "outing", requestId: "contract-env-0020" });
		const id = made.kind === "saved" ? made.id : "";
		const version =
			(await source.envelopesEditorSnapshot()).envelopes.find((e) => e.id === id)?.version ?? -1;
		expect(await source.closeEnvelope(id, { requestId: "contract-env-0021", version })).toEqual({
			kind: "closed",
		});
		expect(await source.closeEnvelope(id, { requestId: "contract-env-0021", version })).toEqual({
			kind: "closed",
		});
		const closed = (await source.envelopesEditorSnapshot()).envelopes.find((e) => e.id === id);
		expect(closed?.closedOn).not.toBeNull();
		expect(
			await source.reopenEnvelope(id, { requestId: "contract-env-0022", version: closed?.version ?? -1 }),
		).toEqual({
			kind: "reopened",
		});
		expect(
			await source.closeEnvelope("groceries", { requestId: "contract-env-0023", version: 0 }),
		).toMatchObject({ kind: "blocked" });
	});

	it("a request id belongs to one press: the same id for another write is a 409", async () => {
		const source = await open("gomez");
		await source.saveEnvelope({ ...NEW, tag: "gala", requestId: "contract-env-0030" });
		const error: unknown = await source
			.saveEnvelope({ ...NEW, tag: "gala", cents: 99_900, requestId: "contract-env-0030" })
			.then(
				() => undefined,
				(e: unknown) => e,
			);
		expect(error).toBeInstanceOf(DataSourceError);
		expect(error instanceof DataSourceError ? error.status : 0).toBe(409);
	});
});

// The Settings editor's two calls, through the API source against the real Worker: the cases of the mock's own tests
// (`apps/web/test/mock-settings.test.ts`), so the two answer alike.
describe("the API source: the Settings editor", () => {
	const failure = async (run: () => Promise<unknown>): Promise<DataSourceError> => {
		const error: unknown = await run().then(
			() => undefined,
			(e: unknown) => e,
		);
		if (!(error instanceof DataSourceError)) throw new Error("not a DataSourceError");
		return error;
	};
	const stamp = async (source: DataSource, key: string): Promise<string> =>
		(await source.settingsSnapshot()).settings.find((s) => s.key === key)?.version ?? "";
	const press = async (
		source: DataSource,
		key: string,
		over: {
			value?: string;
			effectiveFrom?: string;
			expected?: string;
			requestId: string;
			confirmed?: boolean;
		},
	) =>
		source.saveSetting(key, {
			value: over.value ?? "600",
			effectiveFrom: over.effectiveFrom ?? "2026-12-03",
			expected: over.expected ?? (await stamp(source, key)),
			requestId: over.requestId,
			...(over.confirmed === undefined ? {} : { confirmed: over.confirmed }),
		});

	it("reads a snapshot the wire schema accepts, and a Member's calls reject 403", async () => {
		const source = await open("gomez");
		const snapshot = await source.settingsSnapshot();
		expect(settingsSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(JSON.stringify(snapshot)).not.toContain("555");
		const member = await open("morticia");
		const body = { requestId: "contract-set-0001", value: "1", effectiveFrom: "2026-12-03", expected: "x" };
		for (const call of [() => member.settingsSnapshot(), () => member.saveSetting("cushion", body)]) {
			expect((await failure(call)).status).toBe(403);
		}
	});

	it("a good save adds a new row (the same request id is the same answer and writes once)", async () => {
		const source = await open("gomez");
		const before = (await source.settingsSnapshot()).settings.find((s) => s.key === "escrow")?.rows ?? [];
		const stampThen = await stamp(source, "escrow");
		const first = await press(source, "escrow", { value: "$1,600", requestId: "contract-set-0002" });
		expect(first).toEqual({ kind: "saved", key: "escrow", effectiveFrom: "2026-12-03" });
		expect(
			await press(source, "escrow", {
				value: "$1,600",
				requestId: "contract-set-0002",
				expected: stampThen,
			}),
		).toEqual(first);
		const after = (await source.settingsSnapshot()).settings.find((s) => s.key === "escrow")?.rows ?? [];
		expect(after.slice(0, before.length)).toEqual(before);
		expect(after.at(-1)).toMatchObject({ effectiveFrom: "2026-12-03", value: "160000" });
		expect(after).toHaveLength(before.length + 1);
	});

	it("refuses a day that has gone by, a blank, a stale stamp and an unknown or sealed key, writing nothing", async () => {
		const source = await open("gomez");
		const snapshot = await source.settingsSnapshot();
		expect(
			await press(source, "cushion", { effectiveFrom: "2026-12-02", requestId: "contract-set-0003" }),
		).toMatchObject({
			kind: "refused",
			first: "effectiveFrom",
		});
		expect(await press(source, "cushion", { value: "", requestId: "contract-set-0004" })).toMatchObject({
			kind: "refused",
			first: "value",
		});
		expect(
			await press(source, "cushion", { expected: "0@none", requestId: "contract-set-0005" }),
		).toMatchObject({
			kind: "stale",
		});
		for (const key of ["nonsense", "simplefin_access"]) {
			expect(
				await press(source, key, { expected: "0@none", requestId: `contract-set-${key}` }),
			).toMatchObject({
				kind: "unknown",
			});
		}
		expect(await source.settingsSnapshot()).toEqual(snapshot);
	});

	it("going live asks first and holds to it", async () => {
		const source = await open("gomez");
		expect(
			await press(source, "reconcile_mode", { value: "live", requestId: "contract-set-0006" }),
		).toMatchObject({
			kind: "confirm",
			confirm: { title: "Turn on live bank writes?" },
		});
		const rows = async () =>
			(await source.settingsSnapshot()).settings.find((s) => s.key === "reconcile_mode")?.rows.length;
		const count = await rows();
		expect(
			await press(source, "reconcile_mode", {
				value: "live",
				requestId: "contract-set-0007",
				confirmed: true,
			}),
		).toMatchObject({ kind: "saved" });
		expect(await rows()).toBe((count ?? 0) + 1);
	});
});

describe("the API source: turn off, edit and remove", () => {
	const stamp = async (source: DataSource, key: string): Promise<string> =>
		(await source.settingsSnapshot()).settings.find((s) => s.key === key)?.version ?? "";
	const rowsOf = async (source: DataSource, key: string) =>
		(await source.settingsSnapshot()).settings.find((s) => s.key === key)?.rows ?? [];

	it("a Member's calls reject 403, and nothing is written", async () => {
		const member = await open("morticia");
		const failed = async (run: () => Promise<unknown>) => {
			const error: unknown = await run().then(
				() => undefined,
				(e: unknown) => e,
			);
			return error instanceof DataSourceError ? error.status : undefined;
		};
		expect(
			await failed(() =>
				member.turnOffSetting("add_sanity_cap", {
					requestId: "contract-off-0001",
					effectiveFrom: "2026-12-03",
					expected: "x",
				}),
			),
		).toBe(403);
		expect(
			await failed(() =>
				member.editSetting("cushion", "2026-12-20", {
					requestId: "contract-edit-0001",
					value: "1",
					expected: "x",
				}),
			),
		).toBe(403);
		expect(
			await failed(() =>
				member.removeSetting("cushion", "2026-12-20", { requestId: "contract-remove-0001", expected: "x" }),
			),
		).toBe(403);
	});

	it("turns the spending limit off (blank row, history kept); the same request id answers the same", async () => {
		const source = await open("gomez");
		const before = await rowsOf(source, "add_sanity_cap");
		const body = {
			requestId: "contract-off-0002",
			effectiveFrom: "2026-12-03",
			expected: await stamp(source, "add_sanity_cap"),
		};
		const first = await source.turnOffSetting("add_sanity_cap", body);
		expect(first).toEqual({ kind: "saved", key: "add_sanity_cap", effectiveFrom: "2026-12-03" });
		expect(await source.turnOffSetting("add_sanity_cap", body)).toEqual(first);
		const after = await rowsOf(source, "add_sanity_cap");
		expect(after.slice(0, before.length)).toEqual(before);
		expect(after.at(-1)).toMatchObject({ effectiveFrom: "2026-12-03", value: "" });
		expect(after).toHaveLength(before.length + 1);
		expect(
			await source.turnOffSetting("cushion", {
				requestId: "contract-off-0003",
				effectiveFrom: "2026-12-03",
				expected: await stamp(source, "cushion"),
			}),
		).toMatchObject({ kind: "refused", first: "effectiveFrom" });
	});

	it("edits a waiting row's value, then removes it: the key carries on, and the day is free again", async () => {
		const source = await open("gomez");
		const schedule = {
			requestId: "contract-edit-0002",
			value: "$1,700",
			effectiveFrom: "2026-12-20",
			expected: await stamp(source, "escrow"),
		};
		expect(await source.saveSetting("escrow", schedule)).toMatchObject({ kind: "saved" });
		const old = await stamp(source, "escrow");
		const edit = { requestId: "contract-edit-0003", value: "$1,750", expected: old };
		const first = await source.editSetting("escrow", "2026-12-20", edit);
		expect(first).toEqual({ kind: "saved", key: "escrow", effectiveFrom: "2026-12-20" });
		expect(await source.editSetting("escrow", "2026-12-20", edit)).toEqual(first);
		expect((await rowsOf(source, "escrow")).at(-1)).toMatchObject({
			effectiveFrom: "2026-12-20",
			value: "175000",
		});
		// The edit changed the stamp: the old one is stale.
		expect(
			await source.editSetting("escrow", "2026-12-20", {
				requestId: "contract-edit-0004",
				value: "$1,800",
				expected: old,
			}),
		).toMatchObject({ kind: "stale" });
		// A row in force can't be edited or removed.
		expect(
			await source.editSetting("escrow", "2026-01-01", {
				requestId: "contract-edit-0005",
				value: "$1,800",
				expected: await stamp(source, "escrow"),
			}),
		).toMatchObject({ kind: "gone" });
		const remove = { requestId: "contract-remove-0002", expected: await stamp(source, "escrow") };
		const gone = await source.removeSetting("escrow", "2026-12-20", remove);
		expect(gone).toEqual({ kind: "removed", key: "escrow", effectiveFrom: "2026-12-20" });
		expect(await source.removeSetting("escrow", "2026-12-20", remove)).toEqual(gone);
		expect((await rowsOf(source, "escrow")).map((r) => r.effectiveFrom)).toEqual([
			"2026-01-01",
			"2026-12-03",
		]);
		expect(
			await source.saveSetting("escrow", {
				...schedule,
				requestId: "contract-edit-0006",
				expected: await stamp(source, "escrow"),
			}),
		).toMatchObject({ kind: "saved" });
	});
});

// The Money movements page's three calls, through the API source against the real Worker: the cases of the mock's own tests
// (`apps/web/test/mock-movements.test.ts`), so the two answer alike.
describe("the API source: the Money movements page", () => {
	const NEW = { match: "Weekly treat", moneyOut: "savings out" } as const;
	const failure = async (run: () => Promise<unknown>): Promise<DataSourceError> => {
		const error: unknown = await run().then(
			() => undefined,
			(e: unknown) => e,
		);
		if (!(error instanceof DataSourceError)) throw new Error("not a DataSourceError");
		return error;
	};

	it("reads a snapshot the wire schema accepts, and a Member's calls reject 403", async () => {
		const source = await open("gomez");
		const snapshot = await source.movementsSnapshot();
		expect(movementsSnapshotSchema.safeParse(snapshot).success).toBe(true);
		expect(snapshot.movements.length).toBeGreaterThan(0);
		const member = await open("morticia");
		for (const call of [
			() => member.movementsSnapshot(),
			() => member.saveMovement({ ...NEW, requestId: "contract-mm-member-0001" }),
			() => member.removeMovement("movement-001", "contract-mm-member-0002"),
		]) {
			expect((await failure(call)).status).toBe(403);
		}
	});

	it("saves a new row (the same request id is the same answer and writes once), then changes it", async () => {
		const source = await open("gomez");
		const first = await source.saveMovement({ ...NEW, requestId: "contract-mm-save-0001" });
		expect(first.kind).toBe("saved");
		expect(await source.saveMovement({ ...NEW, requestId: "contract-mm-save-0001" })).toEqual(first);
		const rows = (await source.movementsSnapshot()).movements.filter((m) => m.match === "Weekly treat");
		expect(rows).toHaveLength(1);
		const id = first.kind === "saved" ? first.id : "";
		const edited = await source.saveMovement({
			...NEW,
			id,
			moneyOut: "allowance",
			personId: "wednesday",
			requestId: "contract-mm-save-0002",
		});
		expect(edited).toEqual({ kind: "saved", id });
		expect((await source.movementsSnapshot()).movements.find((m) => m.id === id)).toEqual({
			id,
			match: "Weekly treat",
			moneyOut: "allowance",
			personId: "wednesday",
		});
	});

	it("refuses a form that isn't good with core's words, and says gone for a row that isn't there", async () => {
		const source = await open("gomez");
		const snapshot = await source.movementsSnapshot();
		const refusal = await source.saveMovement({
			...NEW,
			match: "to mortgage",
			requestId: "contract-mm-refuse-0001",
		});
		expect(refusal).toMatchObject({ kind: "refused", first: "match" });
		expect(
			await source.saveMovement({
				match: "pocket",
				moneyOut: "allowance",
				requestId: "contract-mm-refuse-0002",
			}),
		).toMatchObject({ kind: "refused", first: "person" });
		expect(await source.movementsSnapshot()).toEqual(snapshot);
		expect(
			await source.saveMovement({ ...NEW, id: "movement-404", requestId: "contract-mm-gone-0001" }),
		).toEqual({ kind: "gone", message: MOVEMENT_GONE_WORDS });
	});

	it("removes (archives) a row once; another request finds it gone, and an edit of it is gone too", async () => {
		const source = await open("gomez");
		expect(await source.removeMovement("movement-002", "contract-mm-remove-0001")).toEqual({
			kind: "removed",
		});
		expect(await source.removeMovement("movement-002", "contract-mm-remove-0001")).toEqual({
			kind: "removed",
		});
		expect(await source.removeMovement("movement-002", "contract-mm-remove-0002")).toEqual({
			kind: "gone",
			message: MOVEMENT_GONE_WORDS,
		});
		expect((await source.movementsSnapshot()).movements.map((m) => m.id)).not.toContain("movement-002");
		expect(
			await source.saveMovement({
				...NEW,
				id: "movement-002",
				match: "to mortgage",
				requestId: "contract-mm-gone-0002",
			}),
		).toMatchObject({ kind: "gone" });
	});
});
