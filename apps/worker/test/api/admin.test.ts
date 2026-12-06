import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { client, ok, refused, call, seedApi } from "./helpers.ts";

seedApi();

const gomez = client("gomez");

describe("GET /api/settings (Admin)", () => {
	test("groups the effective-dated rows by key with the value in force today", async () => {
		const res = await gomez.api.settings.$get({ query: {} });
		const body = ok(res, await res.json());
		expect(body.today).toBe("2026-12-03");
		expect(body.settings.map((s) => s.key)).toEqual([
			"add_sanity_cap",
			"admin_phone",
			"bank_card_word",
			"bank_debit_leads",
			"bank_place_codes",
			"bank_transfer_words",
			"bank_virtual_card_marker",
			"bank_virtual_card_start",
			"cushion",
			"escrow",
			"family_loan_owed",
			"mortgage_words",
			"paycheck_words",
			"reconcile_mode",
			"roll_cap_days",
			"set_aside",
			"tag_aliases",
			"time_zone",
			"virtual_card_owner",
		]);
		const cushion = body.settings.find((s) => s.key === "cushion");
		expect(cushion).toEqual({
			key: "cushion",
			label: "Cushion",
			notes: "",
			current: { value: "50000", effectiveFrom: "2026-01-01" },
			history: [{ value: "50000", effectiveFrom: "2026-01-01", label: "Cushion" }],
		});
	});

	test("the admin's phone number is masked like the editor's, a turned-off (blank) row stays blank, the shape is the same", async () => {
		await env.DB.prepare(
			`INSERT INTO settings (key, effective_from, value, label, notes) VALUES ('admin_phone', '2026-12-10', '', 'Admin phone', '')`,
		).run();
		const res = await gomez.api.settings.$get({ query: {} });
		const text = JSON.stringify(await res.clone().json());
		const body = ok(res, await res.json());
		const phone = body.settings.find((s) => s.key === "admin_phone");
		expect(phone?.current).toEqual({ value: "A number ending in 99", effectiveFrom: "2026-01-01" });
		expect(phone?.history.map((h) => h.value)).toEqual(["A number ending in 99", ""]);
		expect(text).not.toContain("0199");
		expect(Object.keys(phone ?? {}).sort()).toEqual(["current", "history", "key", "label", "notes"]);
	});

	test("a later row is history until its day: the value in force is the latest on or before today", async () => {
		await env.DB.prepare(
			`INSERT INTO settings (key, effective_from, value, label, notes) VALUES ('cushion', '2026-12-15', '60000', 'Cushion', 'raised')`,
		).run();
		const at = async (now: string) => {
			const res = await client("gomez", { now }).api.settings.$get({ query: {} });
			return ok(res, await res.json()).settings.find((s) => s.key === "cushion");
		};
		expect((await at("2026-12-03T15:00:00Z"))?.current).toEqual({
			value: "50000",
			effectiveFrom: "2026-01-01",
		});
		expect((await at("2026-12-15T15:00:00Z"))?.current).toEqual({
			value: "60000",
			effectiveFrom: "2026-12-15",
		});
		expect((await at("2026-12-15T15:00:00Z"))?.history.map((h) => h.value)).toEqual(["50000", "60000"]);
		// The new cushion also reaches the forecast's cushion on that day.
		const forecast = await client("gomez", { now: "2026-12-15T15:00:00Z" }).api.forecast.$get({
			query: { days: "1" },
		});
		expect(ok(forecast, await forecast.json()).cushionCents).toBe(60_000);
	});

	test("a key whose first value starts later has no current value yet", async () => {
		await env.DB.prepare(
			`INSERT INTO settings (key, effective_from, value, label) VALUES ('later_key', '2027-01-01', 'x', 'Later')`,
		).run();
		const res = await gomez.api.settings.$get({ query: {} });
		const later = ok(res, await res.json()).settings.find((s) => s.key === "later_key");
		expect(later).toMatchObject({ current: null, label: "Later" });
	});
});

describe("GET /api/reconcile (Admin)", () => {
	test("the page's data: mode, health, the newest run, the run history and the pull log", async () => {
		const res = await gomez.api.reconcile.$get({ query: {} });
		const body = ok(res, await res.json());
		expect(body.mode).toBe("dry-run");
		expect(body.timeZone).toBe("America/New_York");
		expect(body.health).toMatchObject({ status: "ok", reconcileLink: { enabled: true } });
		expect(body.lastRun).toMatchObject({
			id: "run-003",
			dryRun: false,
			matched: 4,
			amountDiffers: 1,
			balanceDiffCents: 0,
		});
		expect(body.runs.map((r) => r.id)).toEqual(["run-003", "run-002", "run-001"]);
		expect(body.runs.find((r) => r.id === "run-002")).toMatchObject({
			mode: "dry-run",
			dryRun: true,
			added: 0,
			updated: 0,
		});
		expect(body.pulls).toHaveLength(9);
		expect(body.pulls.filter((p) => p.runId === "run-003").map((p) => p.accountRole)).toEqual([
			"checking",
			"savings",
			"trust",
		]);
		expect(body.pulls.find((p) => p.id === "pull-001-checking")).toEqual({
			id: "pull-001-checking",
			runId: "run-001",
			accountRole: "checking",
			pulledAt: "2026-12-02T14:00:00.000Z",
			ok: true,
			error: null,
			itemCount: 18,
			pendingCount: 1,
			bankUpdatedOn: "2026-12-02",
		});
	});

	test("can be filtered to one run: its run and its pulls only", async () => {
		const res = await gomez.api.reconcile.$get({ query: { run: "run-002" } });
		const body = ok(res, await res.json());
		expect(body.runs.map((r) => r.id)).toEqual(["run-002"]);
		expect(body.pulls.map((p) => p.runId)).toEqual(["run-002", "run-002", "run-002"]);
		expect(body.lastRun?.id).toBe("run-003");
	});

	test("an unknown run is a 404 in the error shape", async () => {
		expect(await refused(await call("/api/reconcile?run=nope", { as: "gomez" }))).toMatchObject({
			status: 404,
			code: "not_found",
		});
	});

	test("lists what needs the Admin: amounts reconcile changed, and pending items that vanished a week ago", async () => {
		const res = await gomez.api.reconcile.$get({ query: {} });
		const first = ok(res, await res.json()).needsAdmin;
		expect(first.amountDiffers.map((e) => [e.id, e.previousAmountCents, e.amountCents])).toEqual([
			["entry-002", -4_000, -4_200],
		]);
		expect(first.dropAsks).toEqual([]);
		// The Raven's Roost item vanished from the bank on Nov 25: by Dec 3 that's 8 days, past the 7-day ask.
		await env.DB.prepare(
			`UPDATE roll_state SET vanished_on = '2026-11-25' WHERE entry_id = 'entry-003'`,
		).run();
		const again = await gomez.api.reconcile.$get({ query: {} });
		const { dropAsks } = ok(again, await again.json()).needsAdmin;
		expect(dropAsks.map((d) => [d.entry.id, d.vanishedOn, d.days])).toEqual([["entry-003", "2026-11-25", 8]]);
		// Six days is too soon to ask.
		await env.DB.prepare(
			`UPDATE roll_state SET vanished_on = '2026-11-27' WHERE entry_id = 'entry-003'`,
		).run();
		const sooner = await gomez.api.reconcile.$get({ query: {} });
		expect(ok(sooner, await sooner.json()).needsAdmin.dropAsks).toEqual([]);
		// Exactly seven days asks.
		await env.DB.prepare(
			`UPDATE roll_state SET vanished_on = '2026-11-26' WHERE entry_id = 'entry-003'`,
		).run();
		const exactly = await gomez.api.reconcile.$get({ query: {} });
		expect(ok(exactly, await exactly.json()).needsAdmin.dropAsks.map((d) => d.days)).toEqual([7]);
	});
});

describe("the editor lists (Admin)", () => {
	test("recurring items with their schedules", async () => {
		const res = await gomez.api.recurring.$get({ query: {} });
		const { recurring } = ok(res, await res.json());
		expect(recurring).toHaveLength(7);
		expect(recurring.find((r) => r.id === "recurring-001")).toEqual({
			id: "recurring-001",
			name: "Gomez's dividends",
			amountCents: 310_000,
			kind: "income",
			paycheck: "mortgage paycheck",
			unit: "week",
			every: 2,
			weekday: 5,
			dayOfMonth: null,
			lastDay: false,
			startDate: "2026-01-02",
			endDate: null,
			shift: "before",
		});
		expect(recurring.find((r) => r.name === "Crypt insurance")).toMatchObject({
			unit: "month",
			lastDay: true,
			dayOfMonth: null,
		});
	});

	test("aliases, cards and money movements", async () => {
		const aliases = await gomez.api.aliases.$get({ query: {} });
		expect(ok(aliases, await aliases.json()).aliases).toHaveLength(7);
		const cards = await gomez.api.cards.$get({ query: {} });
		expect(ok(cards, await cards.json()).cards).toEqual([
			{ id: "card-001", last4: "1313", owner: "gomez", from: null, to: null, notes: "" },
			{ id: "card-002", last4: "0666", owner: "morticia", from: null, to: "2026-09-30", notes: "" },
			{ id: "card-003", last4: "1031", owner: "morticia", from: "2026-10-01", to: null, notes: "" },
		]);
		const movements = await gomez.api["money-movements"].$get({ query: {} });
		const list = ok(movements, await movements.json()).moneyMovements;
		expect(list).toHaveLength(7);
		expect(list.find((m) => m.match === "Coffin Cash")).toMatchObject({
			moneyOut: "allowance",
			personId: "pugsley",
		});
	});

	test("an archived row is hidden from its list", async () => {
		await env.DB.prepare(
			`UPDATE aliases SET archived_at = '2026-12-02T00:00:00Z' WHERE id = 'alias-007'`,
		).run();
		await env.DB.prepare(`UPDATE cards SET archived_at = '2026-12-02T00:00:00Z' WHERE id = 'card-002'`).run();
		await env.DB.prepare(
			`UPDATE money_movements SET archived_at = '2026-12-02T00:00:00Z' WHERE id = 'movement-007'`,
		).run();
		await env.DB.prepare(
			`UPDATE recurring SET archived_at = '2026-12-02T00:00:00Z' WHERE id = 'recurring-007'`,
		).run();
		const [a, c, m, r] = await Promise.all([
			gomez.api.aliases.$get({ query: {} }),
			gomez.api.cards.$get({ query: {} }),
			gomez.api["money-movements"].$get({ query: {} }),
			gomez.api.recurring.$get({ query: {} }),
		]);
		expect(ok(a, await a.json()).aliases.map((x) => x.id)).not.toContain("alias-007");
		expect(ok(c, await c.json()).cards.map((x) => x.id)).toEqual(["card-001", "card-003"]);
		expect(ok(m, await m.json()).moneyMovements).toHaveLength(6);
		expect(ok(r, await r.json()).recurring.map((x) => x.id)).not.toContain("recurring-007");
	});
});

describe("GET /api/simplefin (Admin)", () => {
	// Connecting, disconnecting and the key are in simplefin.test.ts; here: the shape, and the job-health facts it carries.
	test("says connected (a stored, readable connection) / key / last test / needs re-login, and never the access URL", async () => {
		const res = await gomez.api.simplefin.$get({ query: {} });
		const text = await res.text();
		expect(JSON.parse(text)).toEqual({
			connected: false,
			key: "missing",
			unreadable: false,
			lastTestAt: "2026-12-03T14:00:00.000Z",
			needsRelogin: false,
		});
		expect(text.toLowerCase()).not.toMatch(/url|token|secret|https?:/);
	});

	test("needs re-login is reported, and the job-health line says so to the Admin and only 'stale' to a Member", async () => {
		await env.DB.prepare(`UPDATE job_health SET needs_relogin = 1 WHERE id = 1`).run();
		const res = await gomez.api.simplefin.$get({ query: {} });
		expect(ok(res, await res.json())).toMatchObject({
			needsRelogin: true,
			lastTestAt: "2026-12-03T14:00:00.000Z",
		});
		const admin = await gomez.api["job-health"].$get({ query: {} });
		expect(ok(admin, await admin.json())).toMatchObject({
			status: "needs-relogin",
			detail: { needsRelogin: true },
		});
		const member = await client("morticia").api["job-health"].$get({ query: {} });
		const memberBody = ok(member, await member.json());
		expect(memberBody.status).toBe("stale");
		expect(JSON.stringify(memberBody)).not.toContain("relogin");
	});

	test("never pulled: no last test on record", async () => {
		await env.DB.prepare(
			`UPDATE job_health SET needs_relogin = 0, last_good_pull_at = NULL WHERE id = 1`,
		).run();
		const res = await gomez.api.simplefin.$get({ query: {} });
		expect(ok(res, await res.json())).toMatchObject({ lastTestAt: null, needsRelogin: false });
	});
});

describe("GET /api/envelopes/:id/weekly-amounts (Admin)", () => {
	test("lists a weekly envelope's amounts, oldest first", async () => {
		await env.DB.prepare(
			`INSERT INTO envelope_weekly_amounts (envelope_id, effective_from, cents) VALUES ('groceries', '2026-12-29', 25000)`,
		).run();
		const res = await gomez.api.envelopes[":id"]["weekly-amounts"].$get({ param: { id: "groceries" } });
		expect(ok(res, await res.json()).amounts).toEqual([
			{ from: "2026-11-24", cents: 22_500 },
			{ from: "2026-12-29", cents: 25_000 },
		]);
	});

	test("an unknown envelope is 404 and a custom one has no weekly amounts (400)", async () => {
		expect(await refused(await call("/api/envelopes/nope/weekly-amounts", { as: "gomez" }))).toMatchObject({
			status: 404,
			code: "not_found",
		});
		expect(await refused(await call("/api/envelopes/fester/weekly-amounts", { as: "gomez" }))).toMatchObject({
			status: 400,
			code: "invalid_request",
		});
	});
});

describe("the writes that aren't built yet", () => {
	test("answer an Admin 501 and write nothing", async () => {
		const before = await env.DB.prepare(
			`SELECT (SELECT count(*) FROM settings) AS s, (SELECT count(*) FROM audit_log) AS a`,
		).first();
		for (const [method, path] of [
			["POST", "/api/recurring"],
			["POST", "/api/entries/entry-001/unlock"],
			["POST", "/api/days/2026-12-01/unlock"],
			["POST", "/api/simplefin/test"],
		] as const) {
			expect((await refused(await call(path, { as: "gomez", method }))).status, `${method} ${path}`).toBe(
				501,
			);
		}
		const after = await env.DB.prepare(
			`SELECT (SELECT count(*) FROM settings) AS s, (SELECT count(*) FROM audit_log) AS a`,
		).first();
		expect(after).toEqual(before);
	});

	test("an Admin's bad parameter is a 400, not a 501", async () => {
		expect(
			(await refused(await call("/api/days/2026-02-30/unlock", { as: "gomez", method: "POST" }))).status,
		).toBe(400);
	});
});
