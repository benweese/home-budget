import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import { partnerHome, dashboardHome } from "@home-budget/core";
import { dashboardSnapshotSchema, partnerSnapshotSchema } from "@home-budget/core/wire";
import { accountBalances, demoNow, partnerSnapshot as mockSnapshot } from "@home-budget/mocks";
import { call, NOW, seedApi, sql } from "./helpers.ts";

seedApi();

// A private envelope Morticia made, with a charge in it (the seed's own private one is Gomez's train set).
beforeAll(async () => {
	await sql(
		`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
		 VALUES ('surprise', 'Fester surprise', 'surprise', 'budget', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`,
	);
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
		 VALUES ('entry-950', '2026-12-02', -3000, 'charged', 'typed', 0, 'Wrapping paper #surprise:30', 'morticia', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
	);
	await sql(
		`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-950', 0, 'surprise', 3000)`,
	);
});

const read = async (path: string, as: "gomez" | "morticia"): Promise<{ text: string; json: unknown }> => {
	const res = await call(path, { as });
	expect(res.status).toBe(200);
	const text = await res.text();
	return { text, json: JSON.parse(text) };
};

describe("GET /api/snapshot/partner", () => {
	test("is core's PartnerSnapshot for the person asking, and the page's view model reads it", async () => {
		for (const as of ["morticia", "gomez"] as const) {
			const { json } = await read("/api/snapshot/partner", as);
			const snapshot = partnerSnapshotSchema.parse(json);
			expect(snapshot.viewerId).toBe(as);
			expect(snapshot.people.map((p) => [p.id, p.role])).toEqual([
				["gomez", "admin"],
				["morticia", "member"],
			]);
			expect(partnerHome(snapshot, new Date(NOW)).viewer.id).toBe(as);
		}
	});

	test("golden: the ledger is the mock household's (envelopes, moves, recurring, set-aside, opening balance)", async () => {
		const { json } = await read("/api/snapshot/partner", "morticia");
		const snapshot = partnerSnapshotSchema.parse(json);
		const mock = mockSnapshot("morticia");
		expect(snapshot.timeZone).toBe(mock.timeZone);
		expect(snapshot.cushionCents).toBe(mock.cushionCents);
		// The opening balance is the bank's posted checking balance on the seeded account.
		expect(snapshot.ledger.openingCents).toBe(accountBalances.checking.balanceCents);
		expect(snapshot.ledger.recurring.map((r) => [r.name, r.amountCents, r.schedule])).toEqual(
			mock.ledger.recurring.map((r) => [r.name, r.amountCents, r.schedule]),
		);
		expect(snapshot.ledger.setAside.at(0)).toEqual(mock.ledger.setAside.at(0));
		// Gomez's private envelope reaches Morticia as the same opaque id and name the mock gives her.
		const byId = new Map(snapshot.ledger.envelopes.map((e) => [e.id, e]));
		for (const envelope of mock.ledger.envelopes) expect(byId.get(envelope.id)).toEqual(envelope);
		expect(snapshot.ledger.moves).toEqual(mock.ledger.moves);
	});

	test("a private envelope is Private to the other person: no name, tag or real id anywhere", async () => {
		const morticia = (await read("/api/snapshot/partner", "morticia")).text;
		for (const secret of ["trains", "train set"]) expect(morticia).not.toContain(secret);
		expect(morticia).toContain("private-1");
		expect(morticia).toContain("surprise");
		const gomez = (await read("/api/snapshot/partner", "gomez")).text;
		for (const secret of ["surprise", "Fester surprise"]) expect(gomez).not.toContain(secret);
		expect(gomez).toContain("trains");
		const notes = partnerSnapshotSchema
			.parse(JSON.parse(gomez))
			.ledger.entries.filter((e) => e.id === "entry-950")
			.map((e) => e.note);
		expect(notes).toEqual(["Wrapping paper #private:30"]);
	});

	test("the tag vocabulary leaves out another person's private envelope", async () => {
		const gomez = partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "gomez")).json);
		expect(gomez.tagVocabulary.envelopes.map((e) => e.tag)).not.toContain("surprise");
		expect(gomez.tagVocabulary.envelopes.map((e) => e.tag)).toContain("trains");
		expect(gomez.tagVocabulary.owners.map((o) => o.tag)).toContain("household");
	});

	test("the trust account is in no snapshot", async () => {
		for (const path of ["/api/snapshot/partner", "/api/snapshot/dashboard"]) {
			for (const as of ["gomez", "morticia"] as const) {
				const { text } = await read(path, as);
				expect(text, `${as} ${path}`).not.toContain("960000");
				expect(text.toLowerCase()).not.toContain("trust");
			}
		}
	});

	test("a Member's snapshot has no bank-pull detail; an Admin's has it", async () => {
		const member = partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "morticia")).json);
		expect(member.freshness.lastGoodPullAt).toBeUndefined();
		expect(member.freshness.lastLiveOkAt).toBeTypeOf("number");
		const admin = dashboardSnapshotSchema.parse((await read("/api/snapshot/dashboard", "gomez")).json);
		expect(admin.freshness.lastGoodPullAt).toBeTypeOf("number");
		const memberDash = dashboardSnapshotSchema.parse(
			(await read("/api/snapshot/dashboard", "morticia")).json,
		);
		expect(memberDash.freshness.lastGoodPullAt).toBeUndefined();
		expect(memberDash.freshness.lastFailedAt).toBeUndefined();
	});
});

describe("GET /api/snapshot/dashboard", () => {
	test("is core's DashboardSnapshot, with the dashboard's facts from Settings and the savings account", async () => {
		const snapshot = dashboardSnapshotSchema.parse((await read("/api/snapshot/dashboard", "gomez")).json);
		expect(snapshot.escrow.at(-1)?.cents).toBeGreaterThan(0);
		expect(snapshot.savings?.cents).toBe(1_250_000);
		expect(snapshot.familyLoanOwed.length).toBeGreaterThan(0);
		const home = dashboardHome(snapshot, new Date(NOW));
		expect(home.viewer.id).toBe("gomez");
		expect(home.tiles.length).toBe(4);
	});

	test("the Member reads the same page's data (her own viewer, her own masking)", async () => {
		const snapshot = dashboardSnapshotSchema.parse((await read("/api/snapshot/dashboard", "morticia")).json);
		expect(snapshot.viewerId).toBe("morticia");
		expect(dashboardHome(snapshot, demoNow).viewer.isAdmin).toBe(false);
	});

	test("an unknown query is refused, like every read route", async () => {
		const res = await call("/api/snapshot/dashboard?layout=admin", { as: "gomez" });
		expect(res.status).toBe(400);
	});

	test("409 when the bank hasn't reported checking yet (and back to 200 once it has)", async () => {
		await sql(`UPDATE accounts SET balance_cents = NULL WHERE role = 'checking'`);
		const res = await call("/api/snapshot/partner", { as: "morticia" });
		expect(res.status).toBe(409);
		await sql(`UPDATE accounts SET balance_cents = 482150 WHERE role = 'checking'`);
		expect((await call("/api/snapshot/partner", { as: "morticia" })).status).toBe(200);
	});
});

describe("what the snapshots say about the bank pulls and the accounts", () => {
	const dashboardOf = async (as: "gomez" | "morticia") =>
		dashboardSnapshotSchema.parse((await read("/api/snapshot/dashboard", as)).json);

	test("both snapshots carry the household's optional spending limit (the add_sanity_cap Setting)", async () => {
		expect(
			dashboardSnapshotSchema.parse((await read("/api/snapshot/dashboard", "gomez")).json).sanityCapCents,
		).toBe(10_000_000);
		const member = partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "morticia")).json);
		expect(member.sanityCapCents).toBe(10_000_000);
	});

	test("the pull facts are the Settings mode, the bank's date and the job's re-login flag", async () => {
		const member = partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "morticia")).json);
		expect(member.freshness.mode).toBe("dry-run");
		expect(member.freshness.needsReauth).toBe(false);
		expect(member.freshness.bankDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		await sql(`UPDATE job_health SET needs_relogin = 1 WHERE id = 1`);
		try {
			const flagged = partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "morticia")).json);
			expect(flagged.freshness.needsReauth).toBe(true);
		} finally {
			await sql(`UPDATE job_health SET needs_relogin = 0 WHERE id = 1`);
		}
	});

	test("the last failed pull is the Admin's to see, and only on the dashboard's snapshot", async () => {
		await sql(
			`UPDATE job_health SET last_error = 'Bank said no', last_error_at = '2026-12-03T10:00:00Z' WHERE id = 1`,
		);
		try {
			expect((await dashboardOf("gomez")).freshness.lastFailedAt).toBe(Date.parse("2026-12-03T10:00:00Z"));
			expect((await dashboardOf("morticia")).freshness.lastFailedAt).toBeUndefined();
			expect((await read("/api/snapshot/partner", "gomez")).text).not.toContain("lastFailedAt");
		} finally {
			await sql(`UPDATE job_health SET last_error = NULL, last_error_at = NULL WHERE id = 1`);
		}
	});

	test("the savings widget needs both a balance and the day it was read; with either missing there is none", async () => {
		const saved = await env.DB.prepare(
			`SELECT balance_cents AS c, balance_as_of AS a FROM accounts WHERE role = 'savings'`,
		).first<{ c: number; a: string }>();
		expect(saved).not.toBeNull();
		expect((await dashboardOf("gomez")).savings?.cents).toBe(saved?.c);
		try {
			await sql(`UPDATE accounts SET balance_cents = NULL WHERE role = 'savings'`);
			expect((await dashboardOf("gomez")).savings).toBeUndefined();
			await sql(
				`UPDATE accounts SET balance_cents = ${String(saved?.c)}, balance_as_of = NULL WHERE role = 'savings'`,
			);
			expect((await dashboardOf("gomez")).savings).toBeUndefined();
		} finally {
			await sql(
				`UPDATE accounts SET balance_cents = ${String(saved?.c)}, balance_as_of = '${String(saved?.a)}' WHERE role = 'savings'`,
			);
		}
	});

	test("a move into or out of a private envelope shows the other person an opaque id", async () => {
		await sql(
			`INSERT INTO envelope_moves (id, period_start, from_envelope_id, to_envelope_id, cents, by_person_id, made_on, created_at)
			 VALUES ('move-private-out', '2026-12-01', 'trains', 'groceries', 500, 'gomez', '2026-12-02', '2026-12-02T10:00:00.000Z'),
			        ('move-private-in', '2026-12-01', 'shopping', 'trains', 700, 'gomez', '2026-12-02', '2026-12-02T10:00:00.000Z')`,
		);
		const member = partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "morticia")).json);
		const pairs = member.ledger.moves.map((m) => `${m.from}>${m.to}`);
		expect(pairs).toContain("private-1>groceries");
		expect(pairs).toContain("shopping>private-1");
		expect(pairs.join(" ")).not.toContain("trains");
		const admin = partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "gomez")).json);
		expect(admin.ledger.moves.map((m) => `${m.from}>${m.to}`)).toContain("trains>groceries");
	});
});
