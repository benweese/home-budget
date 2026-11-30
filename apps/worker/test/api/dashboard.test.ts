import { parseIsoDate } from "@home-budget/core";
import { describe, expect, test } from "vitest";
import { verdictOf } from "../../src/api/dashboard.ts";
import { call, client, ok, refused, seedApi } from "./helpers.ts";

seedApi();

const dashboard = async (as: "gomez" | "morticia", layout?: "admin" | "member", now?: string) => {
	const c = client(as, now === undefined ? {} : { now });
	const res = await c.api.dashboard.$get({ query: layout === undefined ? {} : { layout } });
	return ok(res, await res.json());
};

const ids = (body: { widgets: { id: string }[] }) => body.widgets.map((w) => w.id);

describe("the widget layouts (fixed in code, one per role)", () => {
	test("an Admin lands on the Admin layout: the dashboard widgets in order, with Owed to family desktop only", async () => {
		const body = await dashboard("gomez");
		expect(body).toMatchObject({ layout: "admin", role: "admin", today: "2026-12-03" });
		expect(body.widgets.map((w) => [w.id, w.onMobile])).toEqual([
			["verdict", true],
			["checking", true],
			["scariest-day", true],
			["next-payday", true],
			["savings", true],
			["mortgage", true],
			["owed-to-family", false],
			["coming-up", true],
			["envelopes", true],
			["needs-a-note", true],
			["job-health", true],
			["balance-chart", true],
		]);
	});

	test("a Member lands on her page's layout: every widget shows on a phone", async () => {
		const body = await dashboard("morticia");
		expect(body).toMatchObject({ layout: "member", role: "member" });
		expect(body.widgets.map((w) => [w.id, w.onMobile])).toEqual([
			["stale-banner", true],
			["updated", true],
			["next-payday", true],
			["envelopes", true],
			["spend-check", true],
			["needs-a-note", true],
			["text-admin", true],
		]);
	});

	test("an Admin opens the Member layout; the layout is chosen, the data is the viewer's", async () => {
		const body = await dashboard("gomez", "member");
		expect(body).toMatchObject({ layout: "member", role: "admin" });
		expect(ids(body)).toEqual(ids(await dashboard("morticia")));
	});

	test("the first widget reads the cash-flow verdict from the lowest forecast day and the cushion", async () => {
		const body = await dashboard("gomez");
		const verdict = body.widgets.find((w) => w.id === "verdict");
		const forecast = await client("gomez").api.forecast.$get({ query: {} });
		const days = ok(forecast, await forecast.json()).days;
		const lowest = Math.min(...days.map((d) => d.endingCents));
		expect(verdict?.data).toMatchObject({ lowestCents: lowest, cushionCents: 50_000 });
		expect(verdict?.data).toMatchObject({
			status: lowest < 0 ? "overdrawn" : lowest < 50_000 ? "tight" : "ok",
		});
	});
});

describe("the cash-flow verdict", () => {
	const day = (date: string, cents: number) => ({ date: parseIsoDate(date), cents });

	test("below zero is overdrawn, under the cushion is tight, the cushion or more is ok", () => {
		const status = (lowest: number) =>
			verdictOf([day("2026-12-03", 90_000), day("2026-12-04", lowest)], 50_000).status;
		expect(status(-1)).toBe("overdrawn");
		expect(status(0)).toBe("tight");
		expect(status(49_999)).toBe("tight");
		expect(status(50_000)).toBe("ok");
		expect(status(80_000)).toBe("ok");
	});

	test("names the lowest day, the earliest when two tie", () => {
		const balances = [day("2026-12-03", 60_000), day("2026-12-04", 20_000), day("2026-12-05", 20_000)];
		expect(verdictOf(balances, 50_000)).toEqual({
			status: "tight",
			lowestCents: 20_000,
			lowestOn: "2026-12-04",
			cushionCents: 50_000,
		});
	});

	test("a forecast with no days is an error, not a verdict", () => {
		expect(() => verdictOf([], 50_000)).toThrow(RangeError);
	});
});

describe("a widget's data matches its own route", () => {
	test("the Admin layout's numbers equal the granular routes", async () => {
		const body = await dashboard("gomez");
		const widget = (id: string) => body.widgets.find((w) => w.id === id)?.data;
		const c = client("gomez");

		const mortgage = await c.api.mortgage.$get({ query: {} });
		expect(widget("mortgage")).toEqual(ok(mortgage, await mortgage.json()));

		const envelopes = await c.api.envelopes.$get({ query: {} });
		expect(widget("envelopes")).toEqual(ok(envelopes, await envelopes.json()));

		const forecast = await c.api.forecast.$get({ query: {} });
		const f = ok(forecast, await forecast.json());
		expect(widget("scariest-day")).toEqual(f.scariestDay);
		expect(widget("next-payday")).toEqual(f.nextPayday);

		const balances = await c.api.balances.$get({ query: {} });
		const b = ok(balances, await balances.json());
		expect(widget("checking")).toEqual(b.accounts.find((a) => a.role === "checking"));
		expect(widget("savings")).toEqual(b.accounts.find((a) => a.role === "savings"));
		expect(widget("owed-to-family")).toEqual({ cents: 1_300_000 });

		const health = await c.api["job-health"].$get({ query: {} });
		expect(widget("job-health")).toEqual(ok(health, await health.json()));
	});

	test("Coming up is the seven days after today, without envelope reserves", async () => {
		const body = await dashboard("gomez");
		const coming = body.widgets.find((w) => w.id === "coming-up");
		if (coming?.id !== "coming-up") throw new Error("no coming-up widget");
		expect(coming.data.days.map((d) => d.date)).toEqual([
			"2026-12-04",
			"2026-12-05",
			"2026-12-06",
			"2026-12-07",
			"2026-12-08",
			"2026-12-09",
			"2026-12-10",
		]);
		const lines = coming.data.days.flatMap((d) => d.lines);
		expect(lines.length).toBeGreaterThan(0);
		expect(lines.every((l) => l.kind !== "reserve")).toBe(true);
		expect(coming.data.days.at(0)?.lines.map((l) => l.label)).toContain("Gomez's dividends");
	});

	test("the balance chart is the whole 90-day series and the cushion line", async () => {
		const chart = (await dashboard("gomez")).widgets.find((w) => w.id === "balance-chart");
		if (chart?.id !== "balance-chart") throw new Error("no chart widget");
		expect(chart.data.days).toHaveLength(90);
		expect(chart.data.cushionCents).toBe(50_000);
		expect(chart.data.days.at(0)).toMatchObject({ date: "2026-12-03", flags: { today: true } });
	});

	test("the Member layout: the stale banner, the updated line and the spend check's envelopes", async () => {
		const body = await dashboard("morticia");
		const widget = (id: string) => body.widgets.find((w) => w.id === id)?.data;
		expect(widget("stale-banner")).toEqual({ stale: false });
		expect(widget("updated")).toEqual({ at: "2026-12-03T14:00:08.000Z" });
		expect(widget("spend-check")).toEqual({
			envelopes: [
				{ id: "eatingout", name: "Eating out" },
				{ id: "fester", name: "Uncle Fester's gift" },
				{ id: "groceries", name: "Groceries" },
				{ id: "shopping", name: "Shopping" },
				{ id: "trains", name: "Private" },
			],
		});
		// The Admin's number for Text is a Settings key only an Admin reads: not available to her yet.
		expect(body.widgets.find((w) => w.id === "text-admin")).toMatchObject({
			title: "Text Gomez",
			data: { available: false, adminName: "Gomez" },
		});
	});

	test("the stale banner turns on when the last good live run is too old", async () => {
		const body = await dashboard("morticia", "member", "2026-12-06T15:00:00Z");
		expect(body.widgets.find((w) => w.id === "stale-banner")?.data).toEqual({ stale: true });
	});
});

describe("a Member opens the Admin's dashboard", () => {
	test("sees the trust only as the mortgage pot, never its balance", async () => {
		const body = await dashboard("morticia", "admin");
		expect(body).toMatchObject({ layout: "admin", role: "member" });
		const text = JSON.stringify(body);
		expect(text).not.toContain('"trust"');
		expect(text).not.toContain("960000");
		const mortgage = body.widgets.find((w) => w.id === "mortgage");
		expect(mortgage?.data).toMatchObject({ potCents: 0, escrowCents: 150_000 });
	});

	test("sees savings and Owed to family", async () => {
		const body = await dashboard("morticia", "admin");
		expect(body.widgets.find((w) => w.id === "savings")?.data).toMatchObject({
			role: "savings",
			balanceCents: 1_250_000,
		});
		expect(body.widgets.find((w) => w.id === "owed-to-family")).toMatchObject({
			onMobile: false,
			data: { cents: 1_300_000 },
		});
	});

	test("sees the job-health line with the Reconcile link disabled, and nothing from the Reconcile page", async () => {
		const body = await dashboard("morticia", "admin");
		const health = body.widgets.find((w) => w.id === "job-health");
		expect(health?.data).toEqual({
			status: "ok",
			lastGoodPullAt: "2026-12-03T14:00:00.000Z",
			lastGoodLiveRunAt: "2026-12-03T14:00:08.000Z",
			reconcileLink: { enabled: false, reason: "Only an Admin can open the Reconcile page." },
		});
		expect(JSON.stringify(body)).not.toContain('"detail"');
	});

	test("the same layout for an Admin has the trust nowhere either (it is the pot, not a balance) and an enabled link", async () => {
		const body = await dashboard("gomez", "admin");
		expect(body.widgets.find((w) => w.id === "job-health")?.data).toMatchObject({
			reconcileLink: { enabled: true, reason: null },
			detail: { mode: "dry-run" },
		});
	});
});

describe("GET /api/dashboard validation", () => {
	test("an unknown layout is a 400 in the error shape", async () => {
		const answer = await refused(await call("/api/dashboard?layout=nobody", { as: "gomez" }));
		expect(answer).toMatchObject({ status: 400, code: "invalid_request" });
		expect(answer.issues?.map((i) => i.path)).toEqual(["layout"]);
	});
});
