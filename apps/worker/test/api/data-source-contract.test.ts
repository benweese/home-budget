import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { dashboardSnapshotSchema } from "@home-budget/core/wire";
import app from "../../src/index.ts";
import { createApiDataSource, type ApiSourceOptions } from "../../../web/src/data/api-data-source.ts";
import { DataSourceError } from "../../../web/src/data/data-source.ts";
import { LOCAL_LOGINS, stubToken } from "../../../web/src/data/stub-token.ts";
import { describeDataSourceContract, type Person } from "../../../web/test/contract/data-source-contract.ts";
import { localBindings, NOW, seedApi, sql } from "./helpers.ts";

seedApi();

/** The Worker's own `fetch`, as the browser would reach it: no network, the same code and the same D1. */
const toWorker =
	(down: { value: boolean }): typeof fetch =>
	(input, init) => {
		if (down.value) return Promise.reject(new TypeError("Failed to fetch"));
		return Promise.resolve(app.request(input, init, localBindings()));
	};

const open = (who: Person, extra: ApiSourceOptions = {}) =>
	createApiDataSource({
		base: "http://localhost",
		fetch: toWorker({ value: false }),
		token: stubToken(LOCAL_LOGINS[who] ?? ""),
		now: new Date(NOW),
		...extra,
	});

const urlOf = (input: RequestInfo | URL): string =>
	typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

let payments = 0;
let waiting = 0;

// The API source against the same contract the mock passes (apps/web/test/contract).
describeDataSourceContract("the API", () => ({
	open: (who) => open(who),
	failing: async () => {
		const down = { value: false };
		const source = await open("morticia", { fetch: toWorker(down) });
		down.value = true;
		return source;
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
		const seen = await admin.dashboardSnapshot();
		const entry = seen.ledger.entries.find((e) => e.note === "shared store check");
		expect(entry).toMatchObject({ amountCents: -4_321, status: "charged" });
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
		const pinned = await open("morticia");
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
