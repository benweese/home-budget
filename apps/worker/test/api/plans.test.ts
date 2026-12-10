import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import type { PlanProposal, PlansSnapshot } from "@home-budget/core";
import { PLAN_GONE_WORDS, PRIVATE_SAVINGS_WORDS } from "@home-budget/core";
import {
	planWriteBodySchema,
	planWriteResultSchema,
	plansSnapshotSchema,
	type PlanWriteResult,
} from "@home-budget/core/wire";
import { call, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. Morticia is the Member, Gomez the Admin.
let made = 0;
const requestId = (): string => `plan-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const count = async (table: string, where = "1 = 1"): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>())?.n ?? -1;

const FIELDS = {
	name: "New kiln",
	costCents: 60_000,
	savedCents: 0,
	targetDate: null,
	planCents: 20_000,
	period: "paycheck",
	holder: "checking",
	private: false,
	note: "",
} as const;

/** A create proposal read through the wire schema, so a test sends exactly what a page would (and a bad fixture fails here). */
const create = (over: Record<string, unknown> = {}): PlanProposal =>
	planWriteBodySchema.parse({
		requestId: "fixture",
		proposal: { kind: "create", plan: { ...FIELDS, ...over } },
	}).proposal;

const post = (as: Who, proposal: unknown, id = requestId()) =>
	call("/api/plans", { as, method: "POST", body: { requestId: id, proposal } });

const write = async (as: Who, proposal: unknown, id = requestId()): Promise<PlanWriteResult> => {
	const res = await post(as, proposal, id);
	expect(res.status).toBe(200);
	return planWriteResultSchema.parse(await res.json());
};

const snapshot = async (as: Who): Promise<PlansSnapshot> => {
	const res = await call("/api/plans", { as });
	expect(res.status).toBe(200);
	return plansSnapshotSchema.parse(await res.json());
};

const made_ = async (as: Who, over: Record<string, unknown> = {}): Promise<string> => {
	const result = await write(as, create(over));
	if (result.result !== "saved") throw new Error(`not saved: ${JSON.stringify(result)}`);
	return result.planId;
};

const TODAY = "2026-12-03";

describe("who may reach the Savings plans routes", () => {
	test("both people read the page and write, nobody signed out does", async () => {
		for (const as of ["gomez", "morticia"] as const) {
			expect((await call("/api/plans", { as })).status).toBe(200);
			expect((await post(as, { kind: "close", planId: "nothing" })).status).toBe(200);
		}
		expect((await call("/api/plans")).status).toBe(401);
		expect((await call("/api/plans", { method: "POST", body: {} })).status).toBe(401);
	});

	test("the data says what the household can carry, from the forecast, to both people alike", async () => {
		const member = await snapshot("morticia");
		const admin = await snapshot("gomez");
		expect(member.planning).toEqual(admin.planning);
		expect(member.planning.cushionCents).toBe(50_000);
		expect(member.planning.headroom.paycheckCents).toBeGreaterThan(0);
		expect(member.planning.headroom.weekCents).toBeGreaterThan(0);
		expect(member.planning.paydays.at(0)).toBe("2026-12-04");
		expect(member.today).toBe(TODAY);
		expect(member.people.map((p) => p.id)).toEqual(["gomez", "morticia"]);
		expect([member.viewerId, admin.viewerId]).toEqual(["morticia", "gomez"]);
	});
});

describe("making, changing, closing and reopening a plan", () => {
	test("a Member makes a shared plan; the envelope holds what is set aside; the Admin sees it by name", async () => {
		const id = await made_("morticia", { name: "Pottery wheel", savedCents: 5_000, note: "for the studio" });
		expect(id.startsWith("plan-plan-request-")).toBe(true);
		const mine = (await snapshot("morticia")).plans.find((p) => p.id === id);
		expect(mine).toMatchObject({
			name: "Pottery wheel",
			costCents: 60_000,
			openingCents: 5_000,
			ownerId: "morticia",
			private: false,
			holder: "checking",
			startedOn: TODAY,
			closedOn: null,
			note: "for the studio",
		});
		expect((await snapshot("gomez")).plans.find((p) => p.id === id)?.name).toBe("Pottery wheel");
		const [row] = await rows(`SELECT * FROM envelopes WHERE id = '${id}'`);
		expect(row).toMatchObject({
			kind: "budget",
			cadence: "custom",
			custom_cents: 5_000,
			custom_start: TODAY,
			private: 0,
			goal_target_cents: 60_000,
			goal_opening_cents: 5_000,
			goal_period: "paycheck",
			goal_private: 0,
			created_by: "morticia",
			tag: "potterywheel",
		});
	});

	test("the audit line names the real person and the kind of change, never what the plan was", async () => {
		const id = await made_("gomez", { name: "Ladder" });
		const lines = await rows(
			`SELECT actor_kind, actor_id, action, table_name, after FROM audit_log WHERE record_id = '${id}'`,
		);
		expect(lines).toHaveLength(1);
		expect(lines[0]).toMatchObject({
			actor_kind: "person",
			actor_id: "gomez",
			action: "create",
			table_name: "envelopes",
		});
		expect(String(lines[0]?.after)).not.toContain("Ladder");
		const dep = await write("morticia", {
			kind: "deposit",
			planId: id,
			cents: 1_000,
			day: TODAY,
			note: "tips",
		});
		expect(dep.result).toBe("saved");
		const depLine = await rows(
			`SELECT actor_id, action, table_name, after FROM audit_log WHERE table_name = 'plan_deposits' ORDER BY id DESC LIMIT 1`,
		);
		expect(depLine[0]).toMatchObject({ actor_id: "morticia", action: "deposit" });
		expect(String(depLine[0]?.after)).not.toContain("tips");
	});

	test("an edit changes the plan; the other person may change a shared one, not whether it is private", async () => {
		const id = await made_("morticia", { name: "Easel" });
		const edit = await write("gomez", {
			kind: "edit",
			planId: id,
			changes: {
				name: "Big easel",
				costCents: 80_000,
				planCents: 25_000,
				targetDate: "2027-03-01",
				note: "n",
			},
		});
		expect(edit).toMatchObject({ result: "saved", planId: id, message: 'Saved the plan "Big easel".' });
		const plan = (await snapshot("morticia")).plans.find((p) => p.id === id);
		expect(plan).toMatchObject({
			name: "Big easel",
			costCents: 80_000,
			planCents: 25_000,
			targetDate: "2027-03-01",
			note: "n",
			ownerId: "morticia",
		});
		const [row] = await rows(`SELECT name, custom_end, goal_target_date FROM envelopes WHERE id = '${id}'`);
		expect(row).toMatchObject({ name: "Big easel", goal_target_date: "2027-03-01" });
		// The envelope's own period never shows the date wanted.
		expect(row?.custom_end).not.toBe("2027-03-01");
		const flip = await write("gomez", { kind: "edit", planId: id, changes: { private: true } });
		expect(flip).toMatchObject({
			result: "refused",
			first: "private",
			message: "Only the person who made a plan changes whether it is private.",
		});
	});

	test("closing keeps everything and sets the day; reopening clears it", async () => {
		const id = await made_("morticia", { name: "Loom" });
		const closed = await write("morticia", { kind: "close", planId: id });
		expect(closed.result).toBe("saved");
		expect((await rows(`SELECT closed_on FROM envelopes WHERE id = '${id}'`))[0]).toEqual({
			closed_on: TODAY,
		});
		expect((await snapshot("morticia")).plans.find((p) => p.id === id)?.closedOn).toBe(TODAY);
		expect((await write("morticia", { kind: "close", planId: id })).result).toBe("refused");
		await write("gomez", { kind: "reopen", planId: id });
		expect((await rows(`SELECT closed_on FROM envelopes WHERE id = '${id}'`))[0]).toEqual({
			closed_on: null,
		});
		expect(await count("envelopes", `id = '${id}'`)).toBe(1);
	});

	test("what is set aside goes on the envelope, and taking it back takes it off; nothing is deleted", async () => {
		const id = await made_("morticia", { name: "Kiln shelves", savedCents: 10_000 });
		const dep = await write("morticia", {
			kind: "deposit",
			planId: id,
			cents: 2_500,
			day: "2026-12-03",
			note: "",
		});
		expect(dep.result).toBe("saved");
		await write("gomez", { kind: "deposit", planId: id, cents: 500, day: "2026-12-03", note: "" });
		expect((await rows(`SELECT custom_cents FROM envelopes WHERE id = '${id}'`))[0]).toEqual({
			custom_cents: 13_000,
		});
		const plan = (await snapshot("morticia")).plans.find((p) => p.id === id);
		expect(plan?.deposits.map((d) => [d.cents, d.by])).toEqual([
			[2_500, "morticia"],
			[500, "gomez"],
		]);
		const first = plan?.deposits.at(0)?.id ?? "";
		expect((await write("morticia", { kind: "undeposit", planId: id, depositId: first })).result).toBe(
			"saved",
		);
		expect((await rows(`SELECT custom_cents FROM envelopes WHERE id = '${id}'`))[0]).toEqual({
			custom_cents: 10_500,
		});
		expect(await count("plan_deposits", `envelope_id = '${id}'`)).toBe(2);
		expect(await count("plan_deposits", `envelope_id = '${id}' AND archived_at IS NOT NULL`)).toBe(1);
		// Taking back the same one again, or one that was never there, is gone.
		expect(await write("morticia", { kind: "undeposit", planId: id, depositId: first })).toEqual({
			result: "gone",
			message: PLAN_GONE_WORDS,
		});
	});

	test("a change to what was already saved moves the envelope with it", async () => {
		const id = await made_("morticia", { name: "Glaze", savedCents: 1_000 });
		await write("morticia", { kind: "deposit", planId: id, cents: 2_000, day: TODAY, note: "" });
		await write("morticia", { kind: "edit", planId: id, changes: { savedCents: 4_000 } });
		expect(
			(await rows(`SELECT custom_cents, goal_opening_cents FROM envelopes WHERE id = '${id}'`))[0],
		).toEqual({ custom_cents: 6_000, goal_opening_cents: 4_000 });
	});

	test("a refused plan comes back with the field's words and writes nothing", async () => {
		const before = await count("envelopes");
		const r = await write("morticia", create({ name: "  ", planCents: 0 }));
		expect(r).toMatchObject({
			result: "refused",
			first: "name",
			errors: {
				name: "Say what you want to buy.",
				amount: "Enter how much to set aside each time: more than $0.",
			},
		});
		expect(await count("envelopes")).toBe(before);
	});

	test("a plan kept in savings is a fund and can't be private, in core and in the database", async () => {
		const fund = await made_("morticia", { name: "Trip fund", holder: "savings" });
		expect((await rows(`SELECT kind, private, goal_private FROM envelopes WHERE id = '${fund}'`))[0]).toEqual(
			{ kind: "fund", private: 0, goal_private: 0 },
		);
		const r = await write("morticia", create({ name: "Secret fund", holder: "savings", private: true }));
		expect(r).toMatchObject({ result: "refused", first: "private", message: PRIVATE_SAVINGS_WORDS });
		expect(await write("morticia", { kind: "edit", planId: fund, changes: { private: true } })).toMatchObject(
			{ result: "refused", first: "private" },
		);
		// Whatever reaches the database: a private goal on a fund (or on a shared envelope) is refused by its own check.
		const bad = async (statement: string): Promise<string> => {
			try {
				await sql(statement);
				return "";
			} catch (error) {
				return String(
					error instanceof Error
						? error.message + (error.cause instanceof Error ? error.cause.message : "")
						: error,
				);
			}
		};
		expect(await bad(`UPDATE envelopes SET goal_private = 1 WHERE id = '${fund}'`)).toMatch(
			/CHECK|constraint/i,
		);
		expect(await bad(`UPDATE envelopes SET goal_target_cents = NULL WHERE id = '${fund}'`)).toMatch(
			/CHECK|constraint/i,
		);
		expect(await bad(`UPDATE envelopes SET goal_target_cents = 0 WHERE id = '${fund}'`)).toMatch(
			/CHECK|constraint/i,
		);
		expect(await bad(`UPDATE envelopes SET goal_period = 'month' WHERE id = '${fund}'`)).toMatch(
			/CHECK|constraint/i,
		);
		expect(await bad(`UPDATE envelopes SET goal_plan_cents = 0 WHERE id = '${fund}'`)).toMatch(
			/CHECK|constraint/i,
		);
		expect(await bad(`UPDATE envelopes SET goal_opening_cents = -1 WHERE id = '${fund}'`)).toMatch(
			/CHECK|constraint/i,
		);
		expect(await bad(`UPDATE envelopes SET goal_target_date = '2027-02-30' WHERE id = '${fund}'`)).toMatch(
			/CHECK|constraint/i,
		);
		expect(await bad(`UPDATE envelopes SET goal_target_cents = 100 WHERE id = 'groceries'`)).toMatch(
			/CHECK|constraint/i,
		);
		expect(await bad(`DELETE FROM plan_deposits`)).toMatch(/archived, never deleted/);
		expect(await bad(`UPDATE plan_deposits SET id = 'x'`)).toMatch(/never changes/);
	});

	test("a plan holder never closes by itself for having nothing set aside, and the Envelopes page doesn't list it", async () => {
		const id = await made_("morticia", { name: "Brand new, nothing yet" });
		// Any Envelopes-page write runs the "close what is used up" pass.
		const saved = await call("/api/envelope-editor", {
			as: "gomez",
			method: "POST",
			body: {
				requestId: requestId(),
				name: "Pumpkin patch",
				tag: "pumpkinpatch",
				kind: "budget",
				start: "2026-12-10",
				end: "2026-12-20",
				cents: 7_500,
				private: false,
			},
		});
		expect(saved.status).toBe(200);
		expect((await rows(`SELECT closed_on FROM envelopes WHERE id = '${id}'`))[0]).toEqual({
			closed_on: null,
		});
		for (const as of ["gomez", "morticia"] as const) {
			const page = JSON.stringify(await (await call("/api/envelope-editor", { as })).json());
			expect(page).not.toContain(id);
		}
		// Its tag is still taken, so a new envelope can't use it.
		const clash = await call("/api/envelope-editor", {
			as: "gomez",
			method: "POST",
			body: {
				requestId: requestId(),
				name: "Other",
				tag: "brandnewnothingyet",
				kind: "budget",
				start: "2026-12-10",
				end: "2026-12-20",
				cents: 7_500,
				private: false,
			},
		});
		expect(JSON.stringify(await clash.json())).toContain("already uses that tag");
		// The Envelopes editor can't change it by id either: it isn't there.
		const edit = await call("/api/envelope-editor", {
			as: "gomez",
			method: "POST",
			body: {
				requestId: requestId(),
				id,
				version: 0,
				name: "Hijack",
				tag: "hijack",
				kind: "budget",
				start: "2026-12-10",
				end: "2026-12-20",
				cents: 7_500,
				private: false,
			},
		});
		expect(await edit.json()).toMatchObject({ kind: "gone" });
	});

	test("the envelope holds back what is set aside, so the forecast and the Partner page carry it", async () => {
		const id = await made_("morticia", { name: "Saved for gift wrap", savedCents: 12_300 });
		const res = await call("/api/snapshot/partner", { as: "gomez" });
		const partner = await res.text();
		expect(partner).toContain(`"id":"${id}"`);
		expect(partner).toContain("Saved for gift wrap");
		expect(partner).toContain("12300");
	});
});

describe("writes are idempotent on the request id", () => {
	test("the same press twice writes once and says the same thing", async () => {
		const id = requestId();
		const before = await count("envelopes");
		const a = await write("morticia", create({ name: "Twice" }), id);
		const b = await write("morticia", create({ name: "Twice" }), id);
		// The log keeps no names, so the repeat gets the plain answer for the same plan.
		expect(b).toEqual({ ...a, message: "Saved." });
		expect(await count("envelopes")).toBe(before + 1);
		expect(await count("audit_log", `json_extract(after, '$.requestId') = '${id}'`)).toBe(1);
	});

	test("the same id for something else, or from someone else, is a 409", async () => {
		const id = requestId();
		await write("morticia", create({ name: "Mine" }), id);
		const other = await refused(await post("morticia", create({ name: "Not mine" }), id));
		expect(other).toMatchObject({ status: 409, code: "conflict" });
		const stolen = await refused(await post("gomez", create({ name: "Mine" }), id));
		expect(stolen).toMatchObject({ status: 409, code: "conflict" });
	});

	test("a repeat of a deposit adds it once", async () => {
		const plan = await made_("morticia", { name: "Once" });
		const id = requestId();
		const dep = { kind: "deposit", planId: plan, cents: 1_000, day: TODAY, note: "" };
		await write("morticia", dep, id);
		await write("morticia", dep, id);
		expect(await count("plan_deposits", `envelope_id = '${plan}'`)).toBe(1);
		expect((await rows(`SELECT custom_cents FROM envelopes WHERE id = '${plan}'`))[0]).toEqual({
			custom_cents: 1_000,
		});
	});
});

describe("what the request may say", () => {
	test("a body that does not fit is a 400 in the one error shape, and writes nothing", async () => {
		const before = await count("envelopes");
		const bad: unknown[] = [
			{},
			{ requestId: "", proposal: { kind: "close", planId: "x" } },
			{ requestId: "r", proposal: { kind: "nope" } },
			{ requestId: "r", proposal: { kind: "create", plan: { ...FIELDS, costCents: 1.5 } } },
			{ requestId: "r", proposal: { kind: "create", plan: { ...FIELDS, extra: true } } },
			{ requestId: "r", proposal: { kind: "create", plan: { ...FIELDS, period: "month" } } },
			{ requestId: "r", proposal: { kind: "create", plan: { ...FIELDS, costCents: 100_000_001 } } },
			{ requestId: "r", proposal: { kind: "edit", planId: "x", changes: { holder: "savings" } } },
			{ requestId: "r", proposal: { kind: "deposit", planId: "x", cents: 5, day: "soon", note: "" } },
			{ requestId: "r".repeat(55), proposal: { kind: "close", planId: "x" } },
			{ requestId: "r", proposal: { kind: "close", planId: "x" }, extra: 1 },
		];
		for (const body of bad) {
			const res = await call("/api/plans", { as: "morticia", method: "POST", body });
			expect((await refused(res)).status, JSON.stringify(body).slice(0, 80)).toBe(400);
		}
		expect(await count("envelopes")).toBe(before);
	});

	test("a body past 16 KB is refused before it is read", async () => {
		const res = await call("/api/plans", {
			as: "morticia",
			method: "POST",
			body: { requestId: "r", proposal: { kind: "create", plan: { ...FIELDS, note: "x".repeat(20_000) } } },
		});
		expect(res.status).toBe(413);
	});

	test("a query string is refused", async () => {
		expect((await call("/api/plans?as=gomez", { as: "morticia" })).status).toBe(400);
	});
});

describe("a private plan is hidden from the Admin, except for the amount set aside", () => {
	const SECRET_NAME = "Surprise anniversary watch";
	const SECRET_NOTE = "he loves the green dial";
	const SECRET_COST = 98_765; // an amount no other fixture uses, so a leak is easy to find

	const secret = async (): Promise<string> => {
		const id = await made_("morticia", {
			name: SECRET_NAME,
			note: SECRET_NOTE,
			costCents: SECRET_COST,
			savedCents: 7_777,
			planCents: 12_345,
			targetDate: "2027-04-01",
			private: true,
		});
		return id;
	};

	test("the owner sees all of it; the Admin's data holds only the amount, as a bare number", async () => {
		const id = await secret();
		const mine = (await snapshot("morticia")).plans.find((p) => p.id === id);
		expect(mine).toMatchObject({
			name: SECRET_NAME,
			note: SECRET_NOTE,
			costCents: SECRET_COST,
			private: true,
		});
		const admin = await snapshot("gomez");
		expect(admin.plans.find((p) => p.id === id)).toBeUndefined();
		expect(admin.hidden).toContainEqual({ savedCents: 7_777 });
		const text = JSON.stringify(admin);
		for (const leak of [
			SECRET_NAME,
			SECRET_NOTE,
			String(SECRET_COST),
			id,
			"Surprise",
			"2027-04-01",
			"watch",
		]) {
			expect(text, leak).not.toContain(leak);
		}
		// Every key of a hidden entry is the amount.
		for (const h of admin.hidden) expect(Object.keys(h)).toEqual(["savedCents"]);
	});

	test("its planned set-asides come off what the Admin has free, with no name", async () => {
		const first = await snapshot("gomez");
		const before = first.planning;
		const hiddenBefore = first.hidden.length;
		const id = await secret();
		const after = (await snapshot("gomez")).planning;
		expect(after.hiddenCommitted.paycheckCents).toBe(before.hiddenCommitted.paycheckCents + 12_345);
		// What it has already set aside is held back like any saved money, so what is free can only fall.
		expect(after.headroom.paycheckCents).toBeLessThanOrEqual(before.headroom.paycheckCents);
		const owner = (await snapshot("morticia")).planning;
		// The owner's own plan is a plan in her list, not a hidden amount.
		expect(owner.hiddenCommitted).toEqual({ paycheckCents: 0, weekCents: 0 });
		await write("morticia", { kind: "close", planId: id });
		expect((await snapshot("gomez")).planning.hiddenCommitted.paycheckCents).toBe(
			before.hiddenCommitted.paycheckCents,
		);
		expect((await snapshot("gomez")).hidden).toHaveLength(hiddenBefore);
	});

	test("no other read the Admin can make says what it is: only the amount, under 'Private plan'", async () => {
		const id = await secret();
		const paths = [
			"/api/plans",
			"/api/envelope-editor",
			"/api/envelopes",
			"/api/envelopes?includeClosed=true",
			"/api/snapshot/partner",
			"/api/snapshot/dashboard",
			"/api/snapshot/ledger",
			"/api/forecast",
			"/api/entries?from=2026-01-01&to=2027-12-31",
			"/api/dashboard",
			"/api/bob/chips",
			"/api/account",
			"/api/me",
			"/api/people",
		];
		for (const path of paths) {
			const res = await call(path, { as: "gomez" });
			const text = await res.text();
			for (const leak of [
				SECRET_NAME,
				SECRET_NOTE,
				String(SECRET_COST),
				"Surprise",
				"green dial",
				"2027-04-01",
			]) {
				expect(text, `${path} leaks ${leak}`).not.toContain(leak);
			}
			expect(text, `${path} names the plan's id`).not.toContain(`"${id}"`);
		}
		// The amount set aside is there, as a line with no name.
		const partner = JSON.stringify(await (await call("/api/snapshot/partner", { as: "gomez" })).json());
		expect(partner).toContain("Private plan");
		expect(partner).toContain("7777");
		// The envelope's tag is made of its id: the Admin never sees it, and the owner's own note tags still work.
		expect(partner).not.toMatch(/"tag":"plan[a-z]{6}"/);
	});

	test("a closed private plan says nothing of when it was closed, and is not on the Envelopes list at all", async () => {
		const id = await secret();
		// The day it began is not today, so a leaked closing day (today) can't hide behind it.
		await env.DB.prepare("UPDATE envelopes SET custom_start = '2026-11-20' WHERE id = ?").bind(id).run();
		await write("morticia", { kind: "close", planId: id });
		const list = JSON.stringify(
			await (await call("/api/envelopes?includeClosed=true", { as: "gomez" })).json(),
		);
		// Other tests' open private plans may be on the list; this closed one (begun 2026-11-20) is not.
		expect(list).not.toContain("2026-11-20");
		expect(list).not.toContain('"closedOn":"2026-12-03"');
		for (const path of ["/api/snapshot/partner", "/api/snapshot/ledger", "/api/snapshot/dashboard"]) {
			const text = JSON.stringify(await (await call(path, { as: "gomez" })).json());
			const at = text.indexOf('"start":"2026-11-20"');
			expect(at, path).toBeGreaterThan(-1);
			// The one line the closed plan leaves: its own start stands in for the closing day, which is never told.
			const line = text.slice(at, text.indexOf('"builtIn"', at));
			expect(line, path).toContain('"closedOn":"2026-11-20"');
			expect(line, path).not.toContain("2026-12-03");
		}
	});

	test("the Admin can't reach it by id: every proposal is `gone`, the same words as an id that was never there, and nothing is written", async () => {
		const id = await secret();
		const proposals: object[] = [
			{ kind: "edit", planId: id, changes: { name: "Mine now" } },
			{ kind: "edit", planId: id, changes: { private: false } },
			{ kind: "close", planId: id },
			{ kind: "reopen", planId: id },
			{ kind: "deposit", planId: id, cents: 100, day: TODAY, note: "" },
			{ kind: "undeposit", planId: id, depositId: "dep-anything" },
		];
		const lines = await count("audit_log");
		const snapshotBefore = JSON.stringify(await rows(`SELECT * FROM envelopes WHERE id = '${id}'`));
		for (const proposal of proposals) {
			const real = await post("gomez", proposal);
			const missing = await post("gomez", { ...proposal, planId: "plan-never-was" });
			expect(real.status).toBe(200);
			expect(await real.json()).toEqual({ result: "gone", message: PLAN_GONE_WORDS });
			expect(await missing.json()).toEqual({ result: "gone", message: PLAN_GONE_WORDS });
		}
		expect(await count("audit_log")).toBe(lines);
		expect(JSON.stringify(await rows(`SELECT * FROM envelopes WHERE id = '${id}'`))).toBe(snapshotBefore);
		expect(await count("plan_deposits", `envelope_id = '${id}'`)).toBe(0);
	});

	test("nor through the Envelopes page: a save, close or fund by its id is gone", async () => {
		const id = await secret();
		const edit = await call("/api/envelope-editor", {
			as: "gomez",
			method: "POST",
			body: {
				requestId: requestId(),
				id,
				version: 0,
				name: "x",
				tag: "xyz",
				kind: "budget",
				start: "2026-12-10",
				end: "2026-12-20",
				cents: 5_000,
				private: false,
			},
		});
		expect(await edit.json()).toMatchObject({ kind: "gone" });
		for (const path of ["close", "reopen"]) {
			const res = await call(`/api/envelope-editor/${id}/${path}`, {
				as: "gomez",
				method: "POST",
				body: { requestId: requestId(), version: 0 },
			});
			expect(await res.json()).toMatchObject({ kind: "gone" });
		}
		// The tag can't be learned either: the admin is told only that the word is taken.
		const tag = String((await rows(`SELECT tag FROM envelopes WHERE id = '${id}'`))[0]?.tag);
		const clash = await call("/api/envelope-editor", {
			as: "gomez",
			method: "POST",
			body: {
				requestId: requestId(),
				name: "Looking",
				tag,
				kind: "budget",
				start: "2026-12-10",
				end: "2026-12-20",
				cents: 5_000,
				private: false,
			},
		});
		const text = JSON.stringify(await clash.json());
		expect(text).toContain("That tag is already taken.");
		expect(text).not.toContain(SECRET_NAME);
	});

	test("the audit line for a private plan carries no words of it, and its answer is generic", async () => {
		const result = await write(
			"morticia",
			create({ name: SECRET_NAME, note: SECRET_NOTE, private: true, costCents: 55_555, planCents: 5_555 }),
		);
		expect(result).toMatchObject({ result: "saved", message: "Saved." });
		const lines = await rows("SELECT after FROM audit_log ORDER BY id DESC LIMIT 1");
		const text = String(lines[0]?.after);
		expect(text).not.toContain("Surprise");
		expect(text).not.toContain("green dial");
		expect(text).not.toContain("55555");
	});

	test("a private plan's name is not in the owner's partner either unless she is the owner: the owner sees it", async () => {
		await secret();
		const partner = JSON.stringify(await (await call("/api/snapshot/partner", { as: "morticia" })).json());
		expect(partner).toContain(SECRET_NAME);
	});

	test("making it shared shows it to the Admin in full; making it private again hides it", async () => {
		const id = await secret();
		await write("morticia", { kind: "edit", planId: id, changes: { private: false } });
		expect((await snapshot("gomez")).plans.find((p) => p.id === id)?.name).toBe(SECRET_NAME);
		expect((await rows(`SELECT private, goal_private FROM envelopes WHERE id = '${id}'`))[0]).toEqual({
			private: 0,
			goal_private: 0,
		});
		await write("morticia", { kind: "edit", planId: id, changes: { private: true } });
		expect((await snapshot("gomez")).plans.find((p) => p.id === id)).toBeUndefined();
		expect((await rows(`SELECT private, goal_private FROM envelopes WHERE id = '${id}'`))[0]).toEqual({
			private: 1,
			goal_private: 1,
		});
	});

	test("the Admin's private plan is hidden from the Member the same way", async () => {
		const id = await made_("gomez", {
			name: "Gift for Morticia's birthday",
			costCents: 43_210,
			private: true,
		});
		const member = JSON.stringify(await snapshot("morticia"));
		expect(member).not.toContain("birthday");
		expect(member).not.toContain("43210");
		expect(await write("morticia", { kind: "close", planId: id })).toEqual({
			result: "gone",
			message: PLAN_GONE_WORDS,
		});
	});
});
