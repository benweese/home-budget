import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LOGIN, LOCAL_LOGINS, stubToken } from "../src/data/stub-token.ts";
import { localSignIn, type ChoiceStore } from "../src/data/local-login.ts";

const memory = (start: string | null = null): ChoiceStore & { value: string | null } => {
	const store = {
		value: start,
		read: () => store.value,
		write: (value: string) => {
			store.value = value;
		},
	};
	return store;
};

const subjectOf = (token: string | undefined): unknown => {
	const payload = token?.split(".").at(1) ?? "";
	const base64 = payload.replaceAll("-", "+").replaceAll("_", "/");
	const parsed: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
	return typeof parsed === "object" && parsed !== null && "sub" in parsed ? parsed.sub : undefined;
};

describe("stubToken", () => {
	it("is three base64url parts with the login's subject as the payload", () => {
		const token = stubToken("dev-gomez");
		expect(token.split(".")).toHaveLength(3);
		expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
		expect(subjectOf(token)).toBe("dev-gomez");
	});
});

describe("localSignIn", () => {
	it("signs in as the owner when the address and the tab say nothing", () => {
		expect(subjectOf(localSignIn("", memory()).token)).toBe(LOCAL_LOGINS[DEFAULT_LOGIN]);
	});

	it("the owner is who you are by default, and an empty ?token= counts as none", () => {
		expect(DEFAULT_LOGIN).toBe("gomez");
		expect(subjectOf(localSignIn("?token=", memory()).token)).toBe("dev-gomez");
		const store = memory();
		localSignIn("?token=", store);
		expect(store.value).toBeNull();
	});

	it("reads ?login=<person>, and remembers it for the tab", () => {
		const store = memory();
		expect(subjectOf(localSignIn("?login=morticia", store).token)).toBe("dev-morticia");
		expect(store.value).toBe("morticia");
		// A page opened later in the tab, with no ?login=, is still her.
		expect(subjectOf(localSignIn("", store).token)).toBe("dev-morticia");
		// The address wins over what was kept.
		expect(subjectOf(localSignIn("?login=gomez", store).token)).toBe("dev-gomez");
		expect(store.value).toBe("gomez");
	});

	it("an unknown login name gets no token (the Worker will say 401) and isn't remembered", () => {
		const store = memory();
		expect(localSignIn("?login=nobody", store).token).toBeUndefined();
		expect(store.value).toBeNull();
	});

	it("passes a whole ?token= through and keeps it", () => {
		const store = memory();
		expect(localSignIn("?token=a.b.c", store).token).toBe("a.b.c");
		expect(store.value).toBe("a.b.c");
		expect(localSignIn("", store).token).toBeUndefined();
	});

	it("reads ?now= as an instant, and ignores one that isn't", () => {
		expect(localSignIn("?now=2026-12-05T15:00:00Z", memory()).now).toEqual(new Date("2026-12-05T15:00:00Z"));
		expect(localSignIn("?now=yesterday", memory()).now).toBeUndefined();
		expect(localSignIn("?now=", memory()).now).toBeUndefined();
		expect(localSignIn("", memory()).now).toBeUndefined();
	});
});

describe("the data source chooser in an API build", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
		vi.resetModules();
	});

	it("ignores every mock switch, and sends no login and no clock override of its own", async () => {
		vi.stubEnv("VITE_DATA_SOURCE", "api");
		vi.resetModules();
		const seen: { url: string; headers: Headers }[] = [];
		vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
			seen.push({
				url: input instanceof Request ? input.url : input.toString(),
				headers: new Headers(init?.headers),
			});
			return Promise.resolve(
				Response.json(
					{ error: { code: "unauthorized", message: "Sign in to use the budget." } },
					{ status: 401 },
				),
			);
		});
		const { getDataSource, MOCK_MODE } = await import("../src/data/index.ts");
		const { DataSourceError } = await import("../src/data/data-source.ts");
		expect(MOCK_MODE).toBe(false);
		// The mock would answer ?mock=error with its own error after a moment; the API asks the server and gets a 401.
		const error: unknown = await getDataSource(
			"?mock=stale&as=admin&now=2026-12-05T15:00:00Z&login=morticia",
		).then(
			() => undefined,
			(e: unknown) => e,
		);
		expect(error).toBeInstanceOf(DataSourceError);
		expect(error).toMatchObject({ status: 401, code: "unauthorized" });
		expect(seen.map((s) => new URL(s.url, "http://localhost").pathname)).toEqual(["/api/me"]);
		expect(seen.at(0)?.headers.get("Cf-Access-Jwt-Assertion")).toBeNull();
		expect(seen.at(0)?.headers.get("X-Now")).toBeNull();
	});

	it("a failed start isn't kept: asking again asks the server again", async () => {
		vi.stubEnv("VITE_DATA_SOURCE", "api");
		vi.resetModules();
		let asked = 0;
		vi.stubGlobal("fetch", () => {
			asked += 1;
			return Promise.reject(new TypeError("offline"));
		});
		const { getDataSource } = await import("../src/data/index.ts");
		const { DataSourceError } = await import("../src/data/data-source.ts");
		await expect(getDataSource("")).rejects.toBeInstanceOf(DataSourceError);
		await expect(getDataSource("")).rejects.toBeInstanceOf(DataSourceError);
		expect(asked).toBe(2);
	});
});
