import { SIMPLEFIN_REFUSAL_REASONS, SIMPLEFIN_REFUSAL_WORDS, simplefinRefusal } from "@home-budget/core/wire";
import type { SimplefinConnectResult } from "@home-budget/core/wire";
import { describe, expect, it, vi } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { mockOptionsFromSearch, type MockOptions } from "../src/data/mock-options.ts";
import { changeToasts, clearToasts } from "../src/toast/toasts.ts";
import {
	createSettingsController,
	EMPTY_TOKEN,
	UNREACHABLE,
	UNREADABLE,
} from "../src/pages/settings/settings-controller.ts";

// The setup token is the base64 of a claim URL on a placeholder host; built here, not written out.
const GOOD_TOKEN = btoa("https://bridge.example.com/simplefin/claim/DEMO");

async function ready(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	const ctrl = createSettingsController(wrap(createMockDataSource({ as: "admin", ...options })));
	await ctrl.start();
	return ctrl;
}

const statusOf = (ctrl: Awaited<ReturnType<typeof ready>>) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error(`not ready: ${state.kind}`);
	return state.status;
};

describe("the mock's SimpleFIN connection", () => {
	it("starts not connected with the key ready", async () => {
		expect(statusOf(await ready())).toEqual({
			connected: false,
			key: "ready",
			unreadable: false,
			lastTestAt: null,
			needsRelogin: false,
		});
	});

	it.each([
		["connected", { connected: true, key: "ready", unreadable: false }],
		["nokey", { connected: false, key: "missing", unreadable: false }],
		["badkey", { connected: false, key: "invalid", unreadable: false }],
		["unreadable", { connected: false, key: "ready", unreadable: true }],
	] as const)("?simplefin=%s starts in that state", async (name, expected) => {
		const options = mockOptionsFromSearch(`?simplefin=${name}`, true);
		expect(statusOf(await ready(options))).toMatchObject(expected);
	});

	it("the switch is ignored when mock mode is off or the word is unknown", () => {
		expect(mockOptionsFromSearch("?simplefin=connected", false)).toEqual({});
		expect(mockOptionsFromSearch("?simplefin=nonsense", true)).toEqual({});
	});

	it("a Member's calls reject 403, and the error scenario rejects with its words", async () => {
		const member = createMockDataSource({ as: "member" });
		for (const call of [
			() => member.simplefinStatus(),
			() => member.simplefinConnect(GOOD_TOKEN),
			() => member.simplefinDisconnect(),
		]) {
			await expect(call()).rejects.toMatchObject({ name: "DataSourceError", status: 403 });
		}
		const down = createMockDataSource({ as: "admin", scenario: "error" });
		await expect(down.simplefinStatus()).rejects.toThrow("Can't reach the server right now.");
	});

	it("answers a token like the Worker: shapes, already used, offline, key states, then connected, then disconnected", async () => {
		const mock = createMockDataSource({ as: "admin" });
		expect(await mock.simplefinConnect("short")).toEqual(simplefinRefusal("bad-token"));
		expect(await mock.simplefinConnect("used-token-aaaaaaaaaaaa")).toEqual(simplefinRefusal("already-used"));
		expect(await mock.simplefinConnect("offline-token-aaaaaaaaaa")).toEqual(simplefinRefusal("unreachable"));
		expect(await mock.simplefinConnect(GOOD_TOKEN)).toEqual({ kind: "connected" });
		expect((await mock.simplefinStatus()).connected).toBe(true);
		expect(await mock.simplefinDisconnect()).toEqual({ kind: "disconnected" });
		expect((await mock.simplefinStatus()).connected).toBe(false);
		const noKey = createMockDataSource({ as: "admin", simplefin: "nokey" });
		expect(await noKey.simplefinConnect(GOOD_TOKEN)).toEqual(simplefinRefusal("key-missing"));
		const badKey = createMockDataSource({ as: "admin", simplefin: "badkey" });
		expect(await badKey.simplefinConnect(GOOD_TOKEN)).toEqual(simplefinRefusal("key-invalid"));
	});

	it("connecting again replaces an unreadable connection", async () => {
		const mock = createMockDataSource({ as: "admin", simplefin: "unreadable" });
		expect(await mock.simplefinStatus()).toMatchObject({ connected: false, unreadable: true });
		await mock.simplefinConnect(GOOD_TOKEN);
		expect(await mock.simplefinStatus()).toMatchObject({ connected: true, unreadable: false });
	});

	it("every refusal reason has plain words that end the way a sentence does", () => {
		for (const reason of SIMPLEFIN_REFUSAL_REASONS) {
			const words = SIMPLEFIN_REFUSAL_WORDS[reason];
			expect(words, reason).toMatch(/\.$/);
			expect(words, reason).not.toMatch(/https?:|@|\d{4,}/);
			for (const sentence of words.split(/(?<=\.)\s+/))
				expect(sentence.split(/\s+/).length, `${reason}: ${sentence}`).toBeLessThanOrEqual(32);
		}
	});
});

describe("loading", () => {
	it("starts loading, then ready; an unreadable source is an error with its words, and a retry can recover", async () => {
		const ctrl = createSettingsController(createMockDataSource({ as: "admin" }));
		expect(ctrl.load.value.kind).toBe("loading");
		await ctrl.start();
		expect(ctrl.load.value.kind).toBe("ready");
		const down = await ready({ scenario: "error" });
		expect(down.load.value).toEqual({ kind: "error", message: "Can't reach the server right now." });
		const good = createMockDataSource({ as: "admin" });
		let calls = 0;
		const flaky: DataSource = {
			...good,
			simplefinStatus: () => (calls++ === 0 ? Promise.reject(new Error("boom")) : good.simplefinStatus()),
		};
		const ctrl2 = createSettingsController(flaky);
		await ctrl2.start();
		expect(ctrl2.load.value).toEqual({ kind: "error", message: UNREADABLE });
		await ctrl2.start();
		expect(ctrl2.load.value.kind).toBe("ready");
	});
});

describe("connecting", () => {
	it("an empty token is said on the field, nothing is sent, and focus goes to the field", async () => {
		const mock = createMockDataSource({ as: "admin" });
		const send = vi.spyOn(mock, "simplefinConnect");
		const ctrl = createSettingsController(mock);
		await ctrl.start();
		for (const blank of ["", "   \n "]) {
			ctrl.setToken(blank);
			await ctrl.connect();
			expect(ctrl.tokenError.value).toBe(EMPTY_TOKEN);
			expect(ctrl.focusTarget.value.id).toBe("token");
		}
		expect(send).not.toHaveBeenCalled();
		ctrl.setToken("x");
		expect(ctrl.tokenError.value).toBeUndefined();
	});

	it("sends the trimmed token once, then clears it, rereads the status and says connected in the status box", async () => {
		const mock = createMockDataSource({ as: "admin" });
		const send = vi.spyOn(mock, "simplefinConnect");
		const ctrl = createSettingsController(mock);
		await ctrl.start();
		ctrl.setToken(`  ${GOOD_TOKEN}\n`);
		await ctrl.connect();
		expect(send).toHaveBeenCalledExactlyOnceWith(GOOD_TOKEN);
		expect(ctrl.token.value).toBe("");
		expect(statusOf(ctrl).connected).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "connected" });
		expect(ctrl.connecting.value).toBe(false);
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("while it is on its way: connecting is on, the box says so, and a second press does nothing", async () => {
		const mock = createMockDataSource({ as: "admin" });
		let release: (result: SimplefinConnectResult) => void = () => undefined;
		const send = vi.fn(() => new Promise<SimplefinConnectResult>((resolve) => (release = resolve)));
		const ctrl = createSettingsController({ ...mock, simplefinConnect: send });
		await ctrl.start();
		ctrl.setToken(GOOD_TOKEN);
		const first = ctrl.connect();
		expect(ctrl.connecting.value).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "working", text: "Connecting…" });
		await ctrl.connect();
		expect(send).toHaveBeenCalledTimes(1);
		release({ kind: "connected" });
		await first;
		expect(ctrl.connecting.value).toBe(false);
	});

	it.each(SIMPLEFIN_REFUSAL_REASONS)(
		"a refusal (%s) shows its words and writes nothing; a spent token is cleared, the rest kept",
		async (reason) => {
			const mock = createMockDataSource({ as: "admin" });
			const ctrl = createSettingsController({
				...mock,
				simplefinConnect: () => Promise.resolve(simplefinRefusal(reason)),
			});
			await ctrl.start();
			ctrl.setToken(GOOD_TOKEN);
			await ctrl.connect();
			expect(ctrl.notice.value).toEqual({ kind: "refused", reason, text: SIMPLEFIN_REFUSAL_WORDS[reason] });
			expect(statusOf(ctrl).connected).toBe(false);
			const spent = ["already-used", "bad-answer", "not-saved"].includes(reason);
			expect(ctrl.token.value).toBe(spent ? "" : GOOD_TOKEN);
			expect(ctrl.focusTarget.value.id).toBe("status");
		},
	);

	it("a failed call is 'nothing changed' in the error's words (or ours), and the token is kept to try again", async () => {
		const mock = createMockDataSource({ as: "admin" });
		for (const [error, words] of [
			[
				new DataSourceError("The server refused that request.", { status: 400 }),
				"The server refused that request.",
			],
			[new Error("boom"), UNREACHABLE],
		] as const) {
			const ctrl = createSettingsController({ ...mock, simplefinConnect: () => Promise.reject(error) });
			await ctrl.start();
			ctrl.setToken(GOOD_TOKEN);
			await ctrl.connect();
			expect(ctrl.notice.value).toEqual({ kind: "problem", text: words });
			expect(ctrl.token.value).toBe(GOOD_TOKEN);
			expect(ctrl.connecting.value).toBe(false);
		}
	});

	it("with no key the button does nothing: nothing is sent", async () => {
		const mock = createMockDataSource({ as: "admin", simplefin: "nokey" });
		const send = vi.spyOn(mock, "simplefinConnect");
		const ctrl = createSettingsController(mock);
		await ctrl.start();
		ctrl.setToken(GOOD_TOKEN);
		await ctrl.connect();
		expect(send).not.toHaveBeenCalled();
	});

	it("when the status can't be read again after a connect, the page still says connected", async () => {
		const mock = createMockDataSource({ as: "admin" });
		let reads = 0;
		const ctrl = createSettingsController({
			...mock,
			simplefinStatus: () => (reads++ === 0 ? mock.simplefinStatus() : Promise.reject(new Error("down"))),
		});
		await ctrl.start();
		ctrl.setToken(GOOD_TOKEN);
		await ctrl.connect();
		expect(statusOf(ctrl)).toMatchObject({ connected: true, unreadable: false });
	});
});

describe("disconnecting", () => {
	const connected = (wrap: (s: DataSource) => DataSource = (s) => s) =>
		ready({ simplefin: "connected" }, wrap);

	it("asks first: the question shows and focus goes to 'No, keep it'; Keep puts focus back on Disconnect", async () => {
		const mock = createMockDataSource({ as: "admin", simplefin: "connected" });
		const send = vi.spyOn(mock, "simplefinDisconnect");
		const ctrl = createSettingsController(mock);
		await ctrl.start();
		ctrl.askDisconnect();
		expect(ctrl.confirming.value).toBe(true);
		expect(ctrl.focusTarget.value.id).toBe("keep");
		ctrl.cancelDisconnect();
		expect(ctrl.confirming.value).toBe(false);
		expect(ctrl.focusTarget.value.id).toBe("disconnect");
		expect(send).not.toHaveBeenCalled();
	});

	it("'Yes, disconnect' wipes it: not connected, a plain notice in the status box, focus there", async () => {
		const ctrl = await connected();
		ctrl.askDisconnect();
		await ctrl.disconnect();
		expect(statusOf(ctrl)).toMatchObject({ connected: false, unreadable: false });
		expect(ctrl.notice.value).toEqual({ kind: "disconnected" });
		expect(ctrl.confirming.value).toBe(false);
		expect(ctrl.disconnecting.value).toBe(false);
		expect(ctrl.focusTarget.value.id).toBe("status");
	});

	it("a failed disconnect changes nothing, says so, and puts focus back on Disconnect", async () => {
		const ctrl = await connected((s) => ({
			...s,
			simplefinDisconnect: () => Promise.reject(new Error("down")),
		}));
		ctrl.askDisconnect();
		await ctrl.disconnect();
		expect(statusOf(ctrl).connected).toBe(true);
		expect(ctrl.notice.value).toEqual({ kind: "problem", text: UNREACHABLE });
		expect(ctrl.focusTarget.value.id).toBe("disconnect");
		expect(ctrl.disconnecting.value).toBe(false);
	});

	it("a second press while it is on its way does nothing", async () => {
		const mock = createMockDataSource({ as: "admin", simplefin: "connected" });
		let release: () => void = () => undefined;
		const send = vi.fn(
			() =>
				new Promise<{ kind: "disconnected" }>((resolve) => {
					release = () => {
						resolve({ kind: "disconnected" });
					};
				}),
		);
		const ctrl = createSettingsController({ ...mock, simplefinDisconnect: send });
		await ctrl.start();
		const first = ctrl.disconnect();
		await ctrl.disconnect();
		expect(send).toHaveBeenCalledTimes(1);
		release();
		await first;
	});
});

describe("the change notice after connecting or disconnecting", () => {
	it("says neither can be undone from here, and why", async () => {
		clearToasts();
		const mock = createMockDataSource({ as: "admin" });
		const ctrl = createSettingsController(mock);
		await ctrl.start();
		ctrl.setToken(GOOD_TOKEN);
		await ctrl.connect();
		expect(changeToasts.value.toasts.at(-1)).toMatchObject({ kind: "saved", phase: "final" });
		ctrl.askDisconnect();
		await ctrl.disconnect();
		expect(changeToasts.value.toasts.at(-1)).toMatchObject({ kind: "deleted", phase: "final" });
		expect(changeToasts.value.toasts.at(-1)?.text).toContain("It can't be undone.");
	});
});
