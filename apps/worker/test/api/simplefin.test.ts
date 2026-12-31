import { env } from "cloudflare:workers";
import {
	SIMPLEFIN_REFUSAL_WORDS,
	simplefinConnectResultSchema,
	type SimplefinRefusalReason,
} from "@home-budget/core/wire";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { loadSettingsKey, openText } from "../../src/simplefin/sealed.ts";
import { OTHER_KEY, TEST_KEY } from "../simplefin/keys.ts";
import { call, client, ok, refused, seedApi, sql } from "./helpers.ts";

seedApi();

const CLAIM_URL = "https://bridge.example.com/simplefin/claim/ONE-TIME-CODE-77";
const TOKEN = btoa(CLAIM_URL);
const ACCESS_URL = "https://gomez-user:s3cr3t-pass-9f2@bridge.example.com/simplefin";
const SECRETS = [TOKEN, "ONE-TIME-CODE", "s3cr3t", "gomez-user", TEST_KEY, OTHER_KEY];

const withKey = { bindings: { SETTINGS_KEY: TEST_KEY } } as const;

/** Makes the global fetch answer like SimpleFIN's bridge (and records what it was asked). */
const bridge = (respond: () => Response | Promise<Response> = () => new Response(ACCESS_URL)) =>
	vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(respond()));

const connect = (token = TOKEN, options: Parameters<typeof call>[1] = { as: "gomez", ...withKey }) =>
	call("/api/simplefin/token", { method: "POST", body: { token }, ...options });

const stored = async (): Promise<string | null> =>
	(
		await env.DB.prepare(`SELECT sealed_value AS s FROM settings WHERE key = 'simplefin_access'`).first<{
			s: string | null;
		}>()
	)?.s ?? null;

const gomez = client("gomez", withKey);

const status = async (options: Parameters<typeof client>[1] = withKey) => {
	const res = await client("gomez", options).api.simplefin.$get({ query: {} });
	return ok(res, await res.json());
};

/** What a connect answered, parsed with the wire schema (so a stray field or a wrong shape fails here). */
const answerOf = async (res: Response) => simplefinConnectResultSchema.parse(await res.json());

const refusal = (reason: SimplefinRefusalReason) => ({
	kind: "refused",
	reason,
	message: SIMPLEFIN_REFUSAL_WORDS[reason],
});

const logs = () =>
	(["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));

beforeEach(async () => {
	await sql(`UPDATE settings SET sealed_value = NULL WHERE key = 'simplefin_access'`);
});
afterEach(() => {
	vi.restoreAllMocks();
});

describe("who may use it", () => {
	test("a Member is refused (403) on every SimpleFIN route, before anything is read, fetched or stored", async () => {
		const fetched = bridge();
		for (const [method, path, body] of [
			["GET", "/api/simplefin", undefined],
			["POST", "/api/simplefin/token", { token: TOKEN }],
			["POST", "/api/simplefin/token", "not even json"],
			["DELETE", "/api/simplefin", undefined],
			["POST", "/api/simplefin/test", undefined],
		] as const) {
			const res = await call(path, {
				as: "morticia",
				method,
				...(body === undefined ? {} : { body }),
				...withKey,
			});
			expect((await refused(res)).status, `${method} ${path}`).toBe(403);
		}
		expect(fetched).not.toHaveBeenCalled();
		expect(await stored()).toBeNull();
	});

	test("a Member can't wipe a stored connection", async () => {
		bridge();
		expect((await connect()).status).toBe(200);
		const before = await stored();
		expect((await call("/api/simplefin", { as: "morticia", method: "DELETE", ...withKey })).status).toBe(403);
		expect(await stored()).toBe(before);
	});

	test("nobody signed in is refused (401)", async () => {
		const fetched = bridge();
		expect((await connect(TOKEN, { as: "nobody", ...withKey })).status).toBe(401);
		expect(fetched).not.toHaveBeenCalled();
	});
});

describe("GET /api/simplefin: the status", () => {
	test("not connected, key ready", async () => {
		expect(await status()).toEqual({
			connected: false,
			key: "ready",
			unreadable: false,
			lastTestAt: "2026-12-03T14:00:00.000Z",
			needsRelogin: false,
		});
	});

	test("the key is missing, or isn't a key", async () => {
		expect((await status({ bindings: {} })).key).toBe("missing");
		expect((await status({ bindings: { SETTINGS_KEY: "nope" } })).key).toBe("invalid");
	});

	test("connected after a connect, and says nothing else about it", async () => {
		bridge();
		await connect();
		const res = await call("/api/simplefin", { as: "gomez", ...withKey });
		const body = await res.text();
		expect(JSON.parse(body)).toMatchObject({ connected: true, key: "ready", unreadable: false });
		expect(Object.keys(z.record(z.string(), z.unknown()).parse(JSON.parse(body))).sort()).toEqual([
			"connected",
			"key",
			"lastTestAt",
			"needsRelogin",
			"unreadable",
		]);
		for (const secret of SECRETS) expect(body).not.toContain(secret);
	});

	test("a stored connection the current key can't open is unreadable, not connected (a lost or rotated key)", async () => {
		bridge();
		await connect();
		const rotated = await status({ bindings: { SETTINGS_KEY: OTHER_KEY } });
		expect(rotated).toMatchObject({ connected: false, key: "ready", unreadable: true });
		const lost = await status({ bindings: {} });
		expect(lost).toMatchObject({ connected: false, key: "missing", unreadable: true });
		expect(await status()).toMatchObject({ connected: true, unreadable: false });
	});

	test("something that isn't sealed text in the column is unreadable", async () => {
		await sql(`UPDATE settings SET sealed_value = 'junk' WHERE key = 'simplefin_access'`);
		expect(await status()).toMatchObject({ connected: false, unreadable: true });
	});
});

describe("POST /api/simplefin/token: connecting", () => {
	test("claims the token, stores the access URL as ciphertext, and answers only 'connected'", async () => {
		const fetched = bridge();
		const res = await connect();
		const body = await res.text();
		expect(res.status).toBe(200);
		expect(JSON.parse(body)).toEqual({ kind: "connected" });
		expect(fetched).toHaveBeenCalledTimes(1);
		expect(fetched.mock.calls[0]?.[0]).toBe(CLAIM_URL);
		expect(fetched.mock.calls[0]?.[1]).toMatchObject({ method: "POST", redirect: "manual" });

		const sealed = await stored();
		expect(sealed).toMatch(/^v1\./);
		for (const secret of ["s3cr3t", "gomez-user", "bridge.example.com", "https", ACCESS_URL]) {
			expect(sealed, secret).not.toContain(secret);
			expect(body, secret).not.toContain(secret);
		}
		// And it is the access URL, sealed under the key (so the later bank pulls can open it).
		const key = await loadSettingsKey(TEST_KEY);
		if (!key.ok) throw new Error("test key");
		expect(await openText(key.key, sealed ?? "", "simplefin_access")).toBe(ACCESS_URL);
		expect(await status()).toMatchObject({ connected: true });
	});

	test("every write gets its own nonce: connecting again stores different ciphertext for the same URL", async () => {
		bridge();
		await connect();
		const first = await stored();
		await call("/api/simplefin", { as: "gomez", method: "DELETE", ...withKey });
		bridge();
		await connect();
		const second = await stored();
		expect(first).not.toBeNull();
		expect(second).not.toBe(first);
		expect(first?.split(".")[1]).not.toBe(second?.split(".")[1]);
	});

	test("migration 0004 made the one empty row for it: nothing stored yet, an empty value", async () => {
		const rows = await env.DB.prepare(
			`SELECT key, effective_from, value, sealed_value FROM settings WHERE key = 'simplefin_access'`,
		).all();
		expect(rows.results).toEqual([
			{ key: "simplefin_access", effective_from: "2000-01-01", value: "", sealed_value: null },
		]);
	});

	test("the value is kept in the one sealed_value column of the existing Settings table: one row, no new table", async () => {
		const others = async () =>
			(await env.DB.prepare(`SELECT * FROM settings WHERE key != 'simplefin_access' ORDER BY key`).all())
				.results;
		const tables = async () =>
			(
				await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).all<{
					name: string;
				}>()
			).results;
		const [othersBefore, tablesBefore] = [await others(), await tables()];
		bridge();
		await connect();
		bridge();
		await connect();
		expect(await others()).toEqual(othersBefore);
		expect(await tables()).toEqual(tablesBefore);
		const rows = await env.DB.prepare(
			`SELECT value, label, notes FROM settings WHERE key = 'simplefin_access'`,
		).all<{
			value: string;
			label: string;
			notes: string;
		}>();
		expect(rows.results).toHaveLength(1);
		expect(rows.results[0]?.value).toBe("");
		expect(JSON.stringify(rows.results)).not.toContain("v1.");
	});

	test("the Settings list leaves the row out, and no read of Settings returns the sealed column", async () => {
		bridge();
		await connect();
		const sealed = await stored();
		const res = await gomez.api.settings.$get({ query: {} });
		const text = await res.clone().text();
		expect(ok(res, await res.json()).settings.map((s) => s.key)).not.toContain("simplefin_access");
		expect(text).not.toContain(sealed ?? "never");
		expect(text).not.toContain("sealed");
	});

	test("writes an audit line that says only that a connection was made", async () => {
		bridge();
		await connect();
		const line = await env.DB.prepare(
			`SELECT * FROM audit_log WHERE table_name = 'settings' AND record_id = 'simplefin_access@2000-01-01' ORDER BY id DESC LIMIT 1`,
		).first();
		expect(line).toMatchObject({ actor_kind: "person", actor_id: "gomez", action: "connect", before: null });
		expect(JSON.parse(String(line?.["after"]))).toEqual({ connected: true });
		expect(JSON.stringify(line)).not.toMatch(/s3cr3t|gomez-user|v1\./);
	});

	describe("refusals are plain words, write nothing and say what to do", () => {
		const nothingStored = async (): Promise<void> => {
			expect(await stored()).toBeNull();
		};

		test("the key is missing: the token is NOT spent (nothing is fetched)", async () => {
			const fetched = bridge();
			expect(await answerOf(await connect(TOKEN, { as: "gomez", bindings: {} }))).toEqual(
				refusal("key-missing"),
			);
			expect(fetched).not.toHaveBeenCalled();
			await nothingStored();
		});

		test("the key is invalid: the token is NOT spent either", async () => {
			const fetched = bridge();
			for (const SETTINGS_KEY of ["nope", "   ", btoa("short")]) {
				const res = await connect(TOKEN, { as: "gomez", bindings: { SETTINGS_KEY } });
				expect(await answerOf(res)).toEqual(
					refusal(SETTINGS_KEY.trim() === "" ? "key-missing" : "key-invalid"),
				);
			}
			expect(fetched).not.toHaveBeenCalled();
			await nothingStored();
		});

		test("403: the token was already used", async () => {
			bridge(() => new Response("", { status: 403 }));
			const body = await answerOf(await connect());
			expect(body).toEqual(refusal("already-used"));
			expect(body.kind === "refused" ? body.message : "").toMatch(/already used/);
			expect(body.kind === "refused" ? body.message : "").toMatch(/Disable that token in SimpleFIN Bridge/);
			await nothingStored();
		});

		test("a network error: nothing saved, try again", async () => {
			bridge(() => {
				throw new TypeError(`fetch failed for ${ACCESS_URL}`);
			});
			const res = await connect();
			expect(res.status).toBe(200);
			expect(await answerOf(res)).toEqual(refusal("unreachable"));
			await nothingStored();
		});

		const others: [string, () => Response, SimplefinRefusalReason][] = [
			["a bridge error (500)", () => new Response("", { status: 500 }), "bridge-error"],
			[
				"a redirect",
				() => new Response(null, { status: 302, headers: { Location: "https://x.example.net/" } }),
				"redirected",
			],
			["an answer that isn't an access URL", () => new Response("nothing useful"), "bad-answer"],
			["an http access URL", () => new Response("http://u:p@bridge.example.com/simplefin"), "bad-answer"],
		];
		test.each(others)("%s", async (_name, respond, reason) => {
			bridge(respond);
			expect(await answerOf(await connect())).toEqual(refusal(reason));
			await nothingStored();
		});

		test("a token that isn't a token, or points somewhere it must not: nothing is fetched", async () => {
			const fetched = bridge();
			const bad = async (token: string) => {
				const answer = await answerOf(await connect(token));
				return answer.kind === "refused" ? answer.reason : "connected";
			};
			expect(await bad("not a token!")).toBe("bad-token");
			expect(await bad("")).toBe("bad-token");
			expect(await bad(btoa("http://bridge.example.com/simplefin/claim/x"))).toBe("bad-host");
			expect(await bad(btoa("https://127.0.0.1/simplefin/claim/x"))).toBe("bad-host");
			expect(await bad(btoa("https://u:p@bridge.example.com/simplefin/claim/x"))).toBe("bad-host");
			expect(fetched).not.toHaveBeenCalled();
			await nothingStored();
		});

		test("claimed but couldn't be saved: says the token is lost and what to do", async () => {
			bridge();
			await sql(
				`CREATE TRIGGER test_refuse_seal BEFORE UPDATE OF sealed_value ON settings BEGIN SELECT RAISE(ABORT, 'disk says no https://gomez-user:s3cr3t-pass-9f2@x'); END`,
			);
			try {
				const spies = logs();
				const res = await connect();
				expect(await answerOf(res)).toEqual(refusal("not-saved"));
				for (const spy of spies) expect(spy).not.toHaveBeenCalled();
			} finally {
				await sql(`DROP TRIGGER test_refuse_seal`);
			}
			await nothingStored();
			const lines = await env.DB.prepare(
				`SELECT count(*) AS n FROM audit_log WHERE action = 'connect' AND actor_id = 'gomez'`,
			).first<{ n: number }>();
			expect(lines?.n).toBeGreaterThan(0);
		});

		test("the row is gone (it can't be, short of tampering): says not saved rather than pretend", async () => {
			bridge();
			const trigger = await env.DB.prepare(
				`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'settings_no_delete'`,
			).first<{ sql: string }>();
			const auditLines = async () =>
				(
					await env.DB.prepare(
						`SELECT count(*) AS n FROM audit_log WHERE record_id = 'simplefin_access@2000-01-01'`,
					).first<{ n: number }>()
				)?.n;
			const linesBefore = await auditLines();
			await sql(`DROP TRIGGER settings_no_delete`);
			await sql(`DELETE FROM settings WHERE key = 'simplefin_access'`);
			try {
				expect(await answerOf(await connect())).toEqual(refusal("not-saved"));
				// A write that stored nothing leaves no audit line saying it did (connect or disconnect).
				expect((await call("/api/simplefin", { as: "gomez", method: "DELETE", ...withKey })).status).toBe(
					500,
				);
				expect(await auditLines()).toBe(linesBefore);
			} finally {
				await sql(
					`INSERT INTO settings (key, effective_from, value, label, notes) VALUES ('simplefin_access', '2000-01-01', '', 'SimpleFIN connection', '')`,
				);
				await sql(trigger?.sql ?? "SELECT 1");
			}
			await nothingStored();
		});

		test("already connected: asks to Disconnect first, and the token is NOT spent", async () => {
			bridge();
			await connect();
			const before = await stored();
			const fetched = bridge();
			fetched.mockClear();
			const res = await connect();
			expect(await answerOf(res)).toEqual(refusal("already-connected"));
			expect(refusal("already-connected").message).toMatch(/Disconnect first/);
			expect(fetched).not.toHaveBeenCalled();
			expect(await stored()).toBe(before);
			// After a Disconnect the same paste goes through.
			expect((await call("/api/simplefin", { as: "gomez", method: "DELETE", ...withKey })).status).toBe(200);
			bridge();
			expect(await answerOf(await connect())).toEqual({ kind: "connected" });
		});

		test("a saved value the current key can't open may be replaced by pasting again (key rotation)", async () => {
			bridge();
			await connect(TOKEN, { as: "gomez", bindings: { SETTINGS_KEY: OTHER_KEY } });
			const old = await stored();
			bridge();
			expect(await answerOf(await connect())).toEqual({ kind: "connected" });
			expect(await stored()).not.toBe(old);
			expect(await status()).toMatchObject({ connected: true, unreadable: false });
		});

		test("a refusal never changes what was stored before", async () => {
			bridge();
			await connect();
			const before = await stored();
			bridge(() => new Response("", { status: 403 }));
			await connect();
			expect(await stored()).toBe(before);
		});
	});

	test("a bad body is a 400 that doesn't repeat what was sent", async () => {
		const fetched = bridge();
		for (const body of [{}, { token: 5 }, { token: TOKEN, extra: SECRETS[1] }, { token: "x".repeat(3000) }]) {
			const res = await call("/api/simplefin/token", { as: "gomez", method: "POST", body, ...withKey });
			const error = await refused(res);
			expect(error.status).toBe(400);
			expect(JSON.stringify(error)).not.toMatch(/ONE-TIME|xxxxxxxx/);
		}
		expect(fetched).not.toHaveBeenCalled();
	});

	test("a body over 16 KB is refused before it is read (413)", async () => {
		const res = await call("/api/simplefin/token", {
			as: "gomez",
			method: "POST",
			body: { token: "x".repeat(20_000) },
			...withKey,
		});
		expect(res.status).toBe(413);
	});
});

describe("DELETE /api/simplefin: disconnecting", () => {
	test("wipes the stored value (the column is null again) and the status says not connected", async () => {
		bridge();
		await connect();
		expect(await stored()).not.toBeNull();
		const res = await call("/api/simplefin", { as: "gomez", method: "DELETE", ...withKey });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ kind: "disconnected" });
		expect(await stored()).toBeNull();
		expect(await status()).toMatchObject({ connected: false, unreadable: false });
	});

	test("forgets what SimpleFIN last said about each account", async () => {
		await env.DB.prepare(
			`INSERT INTO bank_accounts (id, bank_account_id, connection_id, name, checked_at)
			 VALUES ('ba-1', 'acct-1', 'conn-1', 'Vault', '2026-12-03T12:00:00.000Z')`,
		).run();
		await call("/api/simplefin", { as: "gomez", method: "DELETE", ...withKey });
		const rows = await env.DB.prepare("SELECT count(*) AS n FROM bank_accounts").first<{ n: number }>();
		expect(rows?.n).toBe(0);
	});

	test("needs no key: a lost key must not trap an old value", async () => {
		bridge();
		await connect();
		const res = await call("/api/simplefin", { as: "gomez", method: "DELETE", bindings: {} });
		expect(res.status).toBe(200);
		expect(await stored()).toBeNull();
	});

	test("disconnecting when nothing is stored is fine", async () => {
		const res = await call("/api/simplefin", { as: "gomez", method: "DELETE", ...withKey });
		expect(await res.json()).toEqual({ kind: "disconnected" });
		expect(await stored()).toBeNull();
	});

	test("writes an audit line, and the row itself stays (Settings rows are never deleted)", async () => {
		bridge();
		await connect();
		await call("/api/simplefin", { as: "gomez", method: "DELETE", ...withKey });
		const line = await env.DB.prepare(
			`SELECT action, after FROM audit_log WHERE record_id = 'simplefin_access@2000-01-01' ORDER BY id DESC LIMIT 1`,
		).first<{ action: string; after: string }>();
		expect(line?.action).toBe("disconnect");
		expect(JSON.parse(line?.after ?? "")).toEqual({ connected: false });
		const rows = await env.DB.prepare(
			`SELECT count(*) AS n FROM settings WHERE key = 'simplefin_access'`,
		).first<{ n: number }>();
		expect(rows?.n).toBe(1);
	});

	test("reconnecting after a disconnect works", async () => {
		bridge();
		await connect();
		await call("/api/simplefin", { as: "gomez", method: "DELETE", ...withKey });
		bridge();
		expect(await answerOf(await connect())).toEqual({ kind: "connected" });
		expect(await status()).toMatchObject({ connected: true });
	});
});

describe("key rotation", () => {
	test("a connection sealed under the old key is unreadable under the new one, and connecting again re-seals it under the new key", async () => {
		bridge();
		await connect();
		const oldSealed = await stored();
		const rotated = { as: "gomez", bindings: { SETTINGS_KEY: OTHER_KEY } } as const;
		expect(await status({ bindings: { SETTINGS_KEY: OTHER_KEY } })).toMatchObject({ unreadable: true });
		bridge();
		expect(await answerOf(await connect(TOKEN, rotated))).toEqual({ kind: "connected" });
		expect(await stored()).not.toBe(oldSealed);
		expect(await status({ bindings: { SETTINGS_KEY: OTHER_KEY } })).toMatchObject({
			connected: true,
			unreadable: false,
		});
		expect(await status()).toMatchObject({ connected: false, unreadable: true });
	});
});

describe("nothing secret is ever logged", () => {
	test("not on a connect, a refusal, a failure, a disconnect or a status read; and no error says it either", async () => {
		const spies = logs();
		const flows: (() => Promise<Response>)[] = [
			() => (bridge(), connect()),
			() => (bridge(() => new Response("", { status: 403 })), connect()),
			() => (
				bridge(() => {
					throw new Error(`boom ${ACCESS_URL} ${TOKEN}`);
				}),
				connect()
			),
			() => (bridge(() => new Response(`<b>${ACCESS_URL}</b>`)), connect()),
			() => connect(TOKEN, { as: "gomez", bindings: { SETTINGS_KEY: OTHER_KEY.slice(2) } }),
			() => call("/api/simplefin", { as: "gomez", ...withKey }),
			() => call("/api/simplefin", { as: "gomez", method: "DELETE", ...withKey }),
			() =>
				call("/api/simplefin/token", {
					as: "gomez",
					method: "POST",
					body: { token: TOKEN, x: ACCESS_URL },
					...withKey,
				}),
		];
		for (const flow of flows) {
			const res = await flow();
			const body = await res.text();
			for (const secret of SECRETS) expect(body).not.toContain(secret);
		}
		for (const spy of spies) {
			for (const [args] of spy.mock.calls.map((c) => [c])) {
				for (const secret of SECRETS) expect(JSON.stringify(args)).not.toContain(secret);
			}
		}
		// Not even an "Unhandled …" line was needed.
		for (const spy of spies) expect(spy).not.toHaveBeenCalled();
	});
});
