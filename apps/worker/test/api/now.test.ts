import { describe, expect, test } from "vitest";
import { dateInZone } from "@home-budget/core";
import { NOW_HEADER, parseNow } from "../../src/api/clock.ts";
import { client, call, NOW, ok, refused, seedApi } from "./helpers.ts";

seedApi();

describe("parseNow", () => {
	test.each([
		["2026-12-03T15:00:00Z", "2026-12-03T15:00:00.000Z"],
		["2026-12-03T15:00:00.5Z", "2026-12-03T15:00:00.500Z"],
		["2026-12-03T23:30:00-05:00", "2026-12-04T04:30:00.000Z"],
		["2026-12-03T10:00:00+01:00", "2026-12-03T09:00:00.000Z"],
		["2000-01-01T00:00:00Z", "2000-01-01T00:00:00.000Z"],
		["2100-12-31T23:59:59Z", "2100-12-31T23:59:59.000Z"],
		["2028-02-29T12:00:00Z", "2028-02-29T12:00:00.000Z"],
	])("reads %s", (text, iso) => {
		expect(parseNow(text)?.toISOString()).toBe(iso);
	});

	test.each([
		"",
		"2026-12-03",
		"2026-12-03T15:00:00",
		"2026-12-03 15:00:00Z",
		"2026-12-03T15:00Z",
		"2026-13-03T15:00:00Z",
		"2026-12-32T15:00:00Z",
		"2026-12-03T25:00:00Z",
		"2026-12-03T24:00:00Z",
		"2026-12-03T10:00:00+99:99",
		"2026-12-03T15:60:00Z",
		"2026-02-30T15:00:00Z",
		"2026-02-29T15:00:00Z",
		"2026-04-31T15:00:00Z",
		"9999-12-31T23:59:59Z",
		"1999-12-31T23:59:59Z",
		"0001-01-01T00:00:00Z",
		"2101-01-01T00:00:00Z",
		"2100-12-31T23:00:00-05:00",
		["17647", "74000000"].join(""), // an epoch in milliseconds
		"yesterday",
		"2026-12-03T15:00:00Zjunk",
		" 2026-12-03T15:00:00Z",
	])("refuses %j", (text) => {
		expect(parseNow(text)).toBeUndefined();
	});
});

describe("the override (NOW_OVERRIDE=allowed)", () => {
	test("sets the instant and the household day, and says so", async () => {
		const res = await client("gomez").api.me.$get({ query: {} });
		expect(ok(res, await res.json()).now).toEqual({
			instant: "2026-12-03T15:00:00.000Z",
			today: "2026-12-03",
			timeZone: "America/New_York",
			overridden: true,
		});
	});

	test("the day is the household's calendar day, not UTC's", async () => {
		const day = async (now: string) => {
			const res = await client("gomez", { now }).api.me.$get({ query: {} });
			return ok(res, await res.json()).now.today;
		};
		// New York is UTC-5 in December: its midnight is 05:00 UTC.
		expect(await day("2026-12-04T04:59:59Z")).toBe("2026-12-03");
		expect(await day("2026-12-04T05:00:00Z")).toBe("2026-12-04");
		expect(await day("2026-12-03T23:30:00-05:00")).toBe("2026-12-03");
		expect(await day("2026-12-03T23:30:00+01:00")).toBe("2026-12-03");
		expect(await day("2026-12-04T00:30:00+01:00")).toBe("2026-12-03");
	});

	test("every route reads the pinned day: the forecast, envelopes and entries follow it", async () => {
		const c = client("gomez", { now: "2026-12-10T15:00:00Z" });
		const forecast = await c.api.forecast.$get({ query: { days: "1" } });
		expect(ok(forecast, await forecast.json()).today).toBe("2026-12-10");
		const envelopes = await c.api.envelopes.$get({ query: {} });
		const body = ok(envelopes, await envelopes.json());
		expect(body.today).toBe("2026-12-10");
		// The next envelope week (Tue Dec 8 – Mon Dec 14) has nothing spent yet.
		expect(body.envelopes.find((e) => e.id === "groceries")).toMatchObject({
			period: { start: "2026-12-08", end: "2026-12-14" },
			spentCents: 0,
		});
		const entries = await c.api.entries.$get({ query: {} });
		expect(ok(entries, await entries.json())).toMatchObject({ from: "2026-11-10", to: "2027-01-09" });
	});

	test("job health follows the pinned clock: the last good live run ages", async () => {
		const status = async (now: string) => {
			const res = await client("gomez", { now }).api["job-health"].$get({ query: {} });
			return ok(res, await res.json()).status;
		};
		// The last good live run was Dec 3 14:00. 36h is the stale line, 26h the warning.
		expect(await status("2026-12-03T15:00:00Z")).toBe("ok");
		expect(await status("2026-12-04T15:59:00Z")).toBe("ok");
		expect(await status("2026-12-04T16:30:00Z")).toBe("late");
		expect(await status("2026-12-05T01:59:00Z")).toBe("late");
		expect(await status("2026-12-05T02:30:00Z")).toBe("stale");
	});

	test("a malformed value is 400 invalid_now", async () => {
		for (const now of ["2026-12-03", "tomorrow", "2026-12-03T15:00:00", ""]) {
			const answer = await refused(await call("/api/me", { as: "gomez", now }));
			expect(answer, now).toMatchObject({ status: 400, code: "invalid_now" });
		}
	});
});

describe("anything but NOW_OVERRIDE=allowed rejects the header (never ignores it)", () => {
	test.each([undefined, "", "ALLOWED", "Allowed", "allowed ", "true", "1", "yes", "off", "demo"])(
		"NOW_OVERRIDE %j: 400 now_override_not_allowed",
		async (mode) => {
			const answer = await refused(await call("/api/me", { as: "gomez", bindings: { NOW_OVERRIDE: mode } }));
			expect(answer).toMatchObject({ status: 400, code: "now_override_not_allowed" });
			expect(answer.message).toContain(NOW_HEADER);
		},
	);

	test("everyone gets the same answer: signed in or not, any route", async () => {
		for (const path of ["/api/me", "/api/nope"]) {
			for (const as of ["gomez", "morticia", "nobody"] as const) {
				const res = await call(path, { as, bindings: { NOW_OVERRIDE: undefined } });
				expect((await refused(res)).code, `${as} ${path}`).toBe("now_override_not_allowed");
			}
		}
	});

	test("/api/health needs no login and ignores the header", async () => {
		for (const bindings of [{ NOW_OVERRIDE: undefined }, { NOW_OVERRIDE: "allowed" }]) {
			for (const now of [null, "garbage", NOW]) {
				const res = await call("/api/health", { now, bindings });
				expect(res.status).toBe(200);
				expect(await res.json()).toEqual({ status: "ok" });
			}
		}
	});

	test("a malformed value is refused as not allowed first (the server doesn't read it)", async () => {
		const res = await call("/api/me", { as: "gomez", now: "garbage", bindings: { NOW_OVERRIDE: undefined } });
		expect((await refused(res)).code).toBe("now_override_not_allowed");
	});

	test("with no header the real clock is used, and the setup is fine without the override", async () => {
		const before = Date.now();
		const res = await client("gomez", { now: null, bindings: { NOW_OVERRIDE: undefined } }).api.me.$get({
			query: {},
		});
		const after = Date.now();
		const { now } = ok(res, await res.json());
		expect(now.overridden).toBe(false);
		const instant = new Date(now.instant).getTime();
		expect(instant).toBeGreaterThanOrEqual(before);
		expect(instant).toBeLessThanOrEqual(after);
		expect(now.today).toBe(dateInZone(new Date(now.instant), now.timeZone));
	});
});

describe("one clock for every route", () => {
	const sources = import.meta.glob("../../src/**/*.ts", { query: "?raw", import: "default", eager: true });

	test("only clock.ts reads the system time", () => {
		const reads = /new\s+Date\s*\(\s*\)|Date\.now\s*\(|performance\.now|new\s+Intl\.DateTimeFormat/;
		const offenders = Object.entries(sources)
			.filter(
				([file, text]) => typeof text === "string" && reads.test(text) && !file.endsWith("/api/clock.ts"),
			)
			.map(([file]) => file);
		expect(offenders).toEqual([]);
	});
});

describe("X-Server-Now: the moment the server used, on every signed-in answer", () => {
	test("is the override when one was sent, and the real moment otherwise", async () => {
		const overridden = await call("/api/me", { as: "morticia" });
		expect(overridden.headers.get("X-Server-Now")).toBe("2026-12-03T15:00:00.000Z");
		const before = Date.now();
		const real = await call("/api/me", { as: "morticia", now: null });
		const stamp = Date.parse(real.headers.get("X-Server-Now") ?? "");
		expect(stamp).toBeGreaterThanOrEqual(before);
		expect(stamp).toBeLessThanOrEqual(Date.now());
	});

	test("is also on the page routes", async () => {
		for (const path of ["/api/snapshot/partner", "/api/snapshot/dashboard"]) {
			expect((await call(path, { as: "gomez" })).headers.get("X-Server-Now")).toBe(
				"2026-12-03T15:00:00.000Z",
			);
		}
	});

	test("is not on an answer to nobody (401): the clock isn't read before sign-in", async () => {
		expect((await call("/api/me")).headers.get("X-Server-Now")).toBeNull();
	});
});
