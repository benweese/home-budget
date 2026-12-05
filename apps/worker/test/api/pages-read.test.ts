import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import {
	dashboardHome,
	isMemberFreshness,
	partnerHome,
	type JobHealthFacts,
	type MemberFreshnessFacts,
} from "@home-budget/core";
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

/** The Admin's full facts: the test fails when the snapshot carries the Member's small shape instead. */
const full = (facts: JobHealthFacts | MemberFreshnessFacts): JobHealthFacts => {
	if (isMemberFreshness(facts)) throw new Error("expected the Admin's full pull facts");
	return facts;
};
/** The Member's small facts: the test fails when the snapshot carries more. */
const small = (facts: JobHealthFacts | MemberFreshnessFacts): MemberFreshnessFacts => {
	if (!isMemberFreshness(facts)) throw new Error("expected the Member's small pull facts");
	return facts;
};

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
			expect(snapshot.people.map((p) => [p.id, p.role, p.avatar])).toEqual([
				["gomez", "admin", "badge-1"],
				["morticia", "member", "badge-2"],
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

	test("a Member's snapshot has only the small pull facts; an Admin's has all of them", async () => {
		const member = partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "morticia")).json);
		const facts = small(member.freshness);
		expect(Object.keys(facts).sort()).toEqual(["lastLiveOkAt", "trouble"]);
		expect(facts.trouble).toBe(false);
		expect(facts.lastLiveOkAt).toBeTypeOf("number");
		const admin = dashboardSnapshotSchema.parse((await read("/api/snapshot/dashboard", "gomez")).json);
		expect(full(admin.freshness).lastGoodPullAt).toBeTypeOf("number");
		const memberDash = dashboardSnapshotSchema.parse(
			(await read("/api/snapshot/dashboard", "morticia")).json,
		);
		expect(Object.keys(small(memberDash.freshness)).sort()).toEqual(["lastLiveOkAt", "trouble"]);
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

	test("the Admin's pull facts are the Settings mode, the bank's date and the job's re-login flag", async () => {
		const admin = full((await dashboardOf("gomez")).freshness);
		expect(admin.mode).toBe("dry-run");
		expect(admin.needsReauth).toBe(false);
		expect(admin.bankDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		await sql(`UPDATE job_health SET needs_relogin = 1 WHERE id = 1`);
		try {
			expect(
				full(partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "gomez")).json).freshness)
					.needsReauth,
			).toBe(true);
		} finally {
			await sql(`UPDATE job_health SET needs_relogin = 0 WHERE id = 1`);
		}
	});

	test("a Member only learns that something is wrong with the pulls, never what", async () => {
		const memberOf = async () =>
			small(partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "morticia")).json).freshness);
		expect((await memberOf()).trouble).toBe(false);
		// The login needed, reconcile off and an old bank day each read as the one flag.
		await sql(`UPDATE job_health SET needs_relogin = 1 WHERE id = 1`);
		try {
			expect(await memberOf()).toMatchObject({ trouble: true });
			const text = (await read("/api/snapshot/partner", "morticia")).text;
			expect(text).not.toMatch(/needsReauth|relogin|dry-run|bankDate|lastGoodPullAt|lastFailedAt/);
		} finally {
			await sql(`UPDATE job_health SET needs_relogin = 0 WHERE id = 1`);
		}
		await sql(`UPDATE settings SET value = 'off' WHERE key = 'reconcile_mode'`);
		try {
			expect((await memberOf()).trouble).toBe(true);
			const text = (await read("/api/snapshot/dashboard", "morticia")).text;
			expect(text).not.toMatch(/"mode"|dry-run/);
		} finally {
			await sql(`UPDATE settings SET value = 'dry-run' WHERE key = 'reconcile_mode'`);
		}
		expect((await memberOf()).trouble).toBe(false);
	});

	test("a Member's snapshots carry no error, count, mode or last good pull anywhere, in either shape", async () => {
		await sql(
			`UPDATE job_health SET last_error = 'Bank said no', last_error_at = '2026-12-03T10:00:00Z' WHERE id = 1`,
		);
		try {
			for (const path of ["/api/snapshot/partner", "/api/snapshot/dashboard"]) {
				const { text } = await read(path, "morticia");
				for (const word of [
					"Bank said no",
					"lastFailedAt",
					"lastGoodPullAt",
					"needsReauth",
					"bankDate",
					'"mode"',
					"dry-run",
					"settingsProblems",
				]) {
					expect(text, `${path} must not carry ${word}`).not.toContain(word);
				}
				const { freshness } = path.endsWith("partner")
					? partnerSnapshotSchema.parse(JSON.parse(text))
					: dashboardSnapshotSchema.parse(JSON.parse(text));
				expect(Object.keys(small(freshness)).sort()).toEqual(["lastLiveOkAt", "trouble"]);
			}
		} finally {
			await sql(`UPDATE job_health SET last_error = NULL, last_error_at = NULL WHERE id = 1`);
		}
	});

	test("the last failed pull is the Admin's to see, and only on the dashboard's snapshot", async () => {
		await sql(
			`UPDATE job_health SET last_error = 'Bank said no', last_error_at = '2026-12-03T10:00:00Z' WHERE id = 1`,
		);
		try {
			expect(full((await dashboardOf("gomez")).freshness).lastFailedAt).toBe(
				Date.parse("2026-12-03T10:00:00Z"),
			);
			expect((await read("/api/snapshot/partner", "gomez")).text).not.toContain("lastFailedAt");
			expect((await read("/api/snapshot/dashboard", "morticia")).text).not.toContain("lastFailedAt");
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

	test("a checking balance from an earlier day is brought forward by what was posted by hand since, and a fresh one is left alone", async () => {
		const saved = await env.DB.prepare(
			`SELECT balance_cents AS c, balance_as_of AS a FROM accounts WHERE role = 'checking'`,
		).first<{ c: number; a: string }>();
		expect(saved).not.toBeNull();
		const opening = async (): Promise<number> =>
			partnerSnapshotSchema.parse((await read("/api/snapshot/partner", "gomez")).json).ledger.openingCents;
		expect(await opening()).toBe(saved?.c);
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-anchor-hand', '2026-12-02', -4000, 'posted', 'typed', 0, 'Posted by hand', 'gomez', 'gomez', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z'),
			        ('entry-anchor-bank', '2026-12-02', -5000, 'posted', 'bank', 1, 'The bank has it', 'gomez', 'gomez', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z'),
			        ('entry-anchor-old', '2026-11-30', -6000, 'posted', 'typed', 0, 'Before the as-of day', 'gomez', 'gomez', '2026-11-30T12:00:00Z', '2026-11-30T12:00:00Z')`,
		);
		try {
			// The bank said so at noon (household clock) on Tue Dec 1: the Dec 2 line posted by hand is not in it yet; the
			// bank's own line and the one before the day are.
			await sql(`UPDATE accounts SET balance_as_of = '2026-12-01T17:00:00Z' WHERE role = 'checking'`);
			const handPosted = await env.DB.prepare(
				`SELECT COALESCE(SUM(amount_cents), 0) AS c FROM entries
				 WHERE status = 'posted' AND source = 'typed' AND confirmed = 0 AND archived_at IS NULL
				   AND date > '2026-12-01' AND date <= '2026-12-03'`,
			).first<{ c: number }>();
			expect(handPosted?.c).toBeLessThanOrEqual(-4000);
			expect(await opening()).toBe((saved?.c ?? 0) + (handPosted?.c ?? 0));
			// The household's clock decides the day: 03:00Z on Dec 2 is still Tue Dec 1 in New York, so Dec 2 is after it.
			await sql(`UPDATE accounts SET balance_as_of = '2026-12-02T03:00:00Z' WHERE role = 'checking'`);
			expect(await opening()).toBe((saved?.c ?? 0) + (handPosted?.c ?? 0));
			// The moment is on Dec 2 there: the Dec 2 line is in the balance, so only later lines (none here) would be added.
			await sql(`UPDATE accounts SET balance_as_of = '2026-12-02T15:00:00Z' WHERE role = 'checking'`);
			const afterDec2 = await env.DB.prepare(
				`SELECT COALESCE(SUM(amount_cents), 0) AS c FROM entries
				 WHERE status = 'posted' AND source = 'typed' AND confirmed = 0 AND archived_at IS NULL
				   AND date > '2026-12-02' AND date <= '2026-12-03'`,
			).first<{ c: number }>();
			expect(await opening()).toBe((saved?.c ?? 0) + (afterDec2?.c ?? 0));
			// As of today, nothing is brought forward.
			await sql(`UPDATE accounts SET balance_as_of = '2026-12-03T14:00:00Z' WHERE role = 'checking'`);
			expect(await opening()).toBe(saved?.c);
		} finally {
			await sql(`UPDATE entries SET archived_at = '2026-12-03T00:00:00Z' WHERE id LIKE 'entry-anchor-%'`);
			await sql(`UPDATE accounts SET balance_as_of = '${String(saved?.a)}' WHERE role = 'checking'`);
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
