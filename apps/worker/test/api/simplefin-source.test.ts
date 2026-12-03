import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import app from "../../src/index.ts";
import { createApiDataSource } from "../../../web/src/data/api-data-source.ts";
import { LOCAL_LOGINS, stubToken } from "../../../web/src/data/stub-token.ts";
import { TEST_KEY } from "../simplefin/keys.ts";
import { localBindings, NOW, seedApi } from "./helpers.ts";

seedApi();

// The app's API data source against the real Worker (no network): what the Settings page will actually receive.
const TOKEN = btoa("https://bridge.example.com/simplefin/claim/SRC-ONE-TIME");
const ACCESS = "https://src-user:src-pass-77@bridge.example.com/simplefin";

const open = (who: "gomez" | "morticia", key: string | null = TEST_KEY) =>
	createApiDataSource({
		base: "http://localhost",
		fetch: (input, init) =>
			Promise.resolve(
				app.request(input, init, { ...localBindings(), ...(key === null ? {} : { SETTINGS_KEY: key }) }),
			),
		token: stubToken(LOCAL_LOGINS[who] ?? ""),
		now: new Date(NOW),
	});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("the API data source's SimpleFIN calls, against the Worker", () => {
	it("status, connect, status, disconnect, status: the page's whole story", async () => {
		const bridge = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(() => Promise.resolve(new Response(ACCESS)));
		const source = await open("gomez");
		expect(await source.simplefinStatus()).toMatchObject({
			connected: false,
			key: "ready",
			unreadable: false,
		});
		expect(await source.simplefinConnect(TOKEN)).toEqual({ kind: "connected" });
		expect(bridge).toHaveBeenCalledTimes(1);
		expect(await source.simplefinStatus()).toMatchObject({ connected: true, key: "ready" });
		expect(await source.simplefinDisconnect()).toEqual({ kind: "disconnected" });
		expect(await source.simplefinStatus()).toMatchObject({ connected: false });
		const row = await env.DB.prepare(
			`SELECT sealed_value AS s FROM settings WHERE key = 'simplefin_access'`,
		).first();
		expect(row).toEqual({ s: null });
	});

	it("a refusal reads as the Worker's words; the missing key is a refusal too, and nothing is fetched", async () => {
		const bridge = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(() => Promise.resolve(new Response("", { status: 403 })));
		const used = await (await open("gomez")).simplefinConnect(TOKEN);
		expect(used).toMatchObject({ kind: "refused", reason: "already-used" });
		bridge.mockClear();
		const noKey = await (await open("gomez", null)).simplefinConnect(TOKEN);
		expect(noKey).toMatchObject({ kind: "refused", reason: "key-missing" });
		expect(bridge).not.toHaveBeenCalled();
		expect(await (await open("gomez", null)).simplefinStatus()).toMatchObject({ key: "missing" });
	});

	it("a Member's calls are the Worker's 403, in its words", async () => {
		const source = await open("morticia");
		for (const call of [
			() => source.simplefinStatus(),
			() => source.simplefinConnect(TOKEN),
			() => source.simplefinDisconnect(),
		]) {
			await expect(call()).rejects.toMatchObject({ name: "DataSourceError", status: 403, code: "forbidden" });
		}
	});
});
