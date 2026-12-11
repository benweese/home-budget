import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { partnerHome, WEEKLY_LOCKED } from "@home-budget/core";
import {
	ENVELOPE_ARCHIVED_WORDS,
	ENVELOPE_GONE_WORDS,
	FUND_ONLY_WORDS,
	envelopeChangeResultSchema,
	envelopeSaveResultSchema,
	envelopesSnapshotSchema,
	fundMoneyResultSchema,
	partnerSnapshotSchema,
	type FundMoneyResult,
} from "@home-budget/core/wire";
import { call, refused, seedApi, sql, NOW, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. Uncle Fester's gift is a fund (Oct 30 to Jan 31, starting with $250.00 in savings, Morticia's,
// shared) and the seed holds nothing tagged to it. The train set is Gomez's private budget. Money here is MR-135 (a fund's tally) and MR-136 (archived).
let made = 0;
const requestId = (): string => `fund-request-${String(++made).padStart(4, "0")}`;
const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;

const fundMoney = (as: Who, id: string, body: unknown, now: string = NOW) =>
	call(`/api/envelope-editor/${id}/fund-money`, { as, method: "POST", body, now });
const money = async (as: Who, id: string, body: object): Promise<FundMoneyResult> => {
	const res = await fundMoney(as, id, {
		requestId: requestId(),
		kind: "deposit",
		cents: 1_000,
		day: "2026-12-03",
		note: "",
		...body,
	});
	expect(res.status).toBe(200);
	return fundMoneyResultSchema.parse(await res.json());
};
const snapshot = async (as: Who = "gomez", now: string = NOW) => {
	const res = await call("/api/envelope-editor", { as, now });
	expect(res.status).toBe(200);
	return envelopesSnapshotSchema.parse(await res.json());
};
const fester = async (as: Who = "gomez") => {
	const found = (await snapshot(as)).envelopes.find((e) => e.id === "fester");
	if (found === undefined) throw new Error("no fester");
	return found;
};
const charge = (as: Who, envelopeId: string, amountCents: number, note: string) =>
	call("/api/entries", {
		as,
		method: "POST",
		body: { kind: "charge", amountCents, note, date: "2026-12-03", envelopeId, requestId: requestId() },
	});

describe("putting money into a fund and giving some back (MR-135)", () => {
	test("money back from savings is a typed money-in entry tagged to the fund: it pays checking back and never raises the fund", async () => {
		const rid = requestId();
		const res = await fundMoney("gomez", "fester", {
			requestId: rid,
			kind: "deposit",
			cents: 25_000,
			day: "2026-12-02",
			note: "Card from Uncle",
		});
		expect(fundMoneyResultSchema.parse(await res.json())).toEqual({
			kind: "recorded",
			entryId: `fund-${rid}`,
		});
		expect(
			await rows(
				`SELECT amount_cents, status, source, owner, created_by, note, fund_return, date, confirmed FROM entries WHERE id = 'fund-${rid}'`,
			),
		).toEqual([
			{
				amount_cents: 25_000,
				status: "charged",
				source: "typed",
				owner: "household",
				created_by: "gomez",
				note: "Card from Uncle #fester",
				fund_return: null,
				date: "2026-12-02",
				confirmed: 0,
			},
		]);
		expect(
			await rows(`SELECT envelope_id, cents, position FROM entry_parts WHERE entry_id = 'fund-${rid}'`),
		).toEqual([{ envelope_id: "fester", cents: 25_000, position: 0 }]);
		const audit = await rows(
			`SELECT action, actor_id, table_name, after FROM audit_log WHERE record_id = 'fund-${rid}'`,
		);
		expect(audit).toHaveLength(1);
		expect(audit.at(0)).toMatchObject({ action: "create", actor_id: "gomez", table_name: "entries" });
		// The audit line says who did what, never an amount or a note.
		expect(String(audit.at(0)?.["after"])).not.toMatch(/25000|Uncle/);
		const row = await fester("gomez");
		expect(row).toMatchObject({
			amountCents: 25_000,
			spentCents: 0,
			leftCents: 25_000,
			fund: { startCents: 25_000, spentCents: 0, returnedCents: 0, paidBackCents: 25_000 },
		});
	});

	test("spending counts as spent, a check back as given back, and a reimbursement from savings changes nothing", async () => {
		const spent = await charge("gomez", "fester", 6_400, "Gift for Cousin Itt");
		expect(spent.status).toBe(200);
		const back = await money("gomez", "fester", {
			kind: "return",
			cents: 5_000,
			day: "2026-12-03",
			note: "",
		});
		expect(back.kind).toBe("recorded");
		const before = await fester("gomez");
		expect(before.fund).toEqual({
			startCents: 25_000,
			spentCents: 6_400,
			returnedCents: 5_000,
			paidBackCents: 25_000,
		});
		expect(before).toMatchObject({ amountCents: 25_000, spentCents: 11_400, leftCents: 13_600 });
		const returned = await rows(
			`SELECT amount_cents, fund_return, note FROM entries WHERE id = 'fund-${back.kind === "recorded" ? back.entryId.slice(5) : ""}'`,
		);
		expect(returned).toEqual([{ amount_cents: -5_000, fund_return: 1, note: "Fund check back #fester" }]);
		// The pull from savings that pays the fund back is a money movement with no envelope: internal.
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, movement_kind, created_at, updated_at)
			 VALUES ('entry-fund-pull-1', '2026-12-03', 6400, 'charged', 'typed', 0, 'From savings', 'household', 'savings in', '2026-12-03T12:00:00Z', '2026-12-03T12:00:00Z')`,
		);
		expect(await fester("gomez")).toEqual(before);
	});

	test("the tally is the same on the dashboard's and Partner's snapshots: a check back is marked as a return", async () => {
		const res = await call("/api/snapshot/partner", { as: "morticia" });
		expect(res.status).toBe(200);
		const snap = partnerSnapshotSchema.parse(await res.json());
		const returns = snap.ledger.entries.filter((e) => e.fundReturn === true);
		expect(returns.map((e) => [e.amountCents, e.parts.at(0)?.envelopeId])).toEqual([[-5_000, "fester"]]);
		// Nothing else carries the mark.
		expect(snap.ledger.entries.filter((e) => e.fundReturn !== undefined)).toHaveLength(1);
	});

	test("a check back can't be more than the fund holds, and nothing is written", async () => {
		const lines = await rows("SELECT COUNT(*) AS n FROM entries");
		const result = await money("gomez", "fester", { kind: "return", cents: 13_601 });
		expect(result).toEqual({
			kind: "refused",
			errors: { amount: "The fund holds only $136.00. Give back that much or less." },
			first: "amount",
		});
		expect(await rows("SELECT COUNT(*) AS n FROM entries")).toEqual(lines);
		expect((await money("gomez", "fester", { kind: "return", cents: 13_600 })).kind).toBe("recorded");
		expect((await fester("gomez")).leftCents).toBe(0);
	});

	test("a day before the fund's first day is refused on its field", async () => {
		expect(await money("gomez", "fester", { day: "2026-10-29" })).toEqual({
			kind: "refused",
			errors: { day: "Pick Oct 30, 2026 or later: that is the fund's first day." },
			first: "day",
		});
	});

	test("a fund never closes by itself, even at nothing left", async () => {
		expect((await fester("gomez")).closedOn).toBeNull();
		const used = await charge("gomez", "fester", 100, "Overspent a little");
		expect(used.status).toBe(200);
		const row = await fester("gomez");
		expect(row).toMatchObject({ closedOn: null, leftCents: -100 });
		expect(
			await rows("SELECT action FROM audit_log WHERE table_name = 'envelopes' AND record_id = 'fester'"),
		).toEqual([]);
	});

	test("a repeat of the same press answers the same and writes once; a Member's repeat is refused (403)", async () => {
		const body = { requestId: requestId(), kind: "deposit", cents: 700, day: "2026-12-03", note: "Once" };
		const first = await (await fundMoney("gomez", "fester", body)).json();
		const again = await (await fundMoney("gomez", "fester", body)).json();
		expect(again).toEqual(first);
		expect(await rows(`SELECT COUNT(*) AS n FROM entries WHERE id = 'fund-${body.requestId}'`)).toEqual([
			{ n: 1 },
		]);
		expect((await refused(await fundMoney("morticia", "fester", body))).status).toBe(403);
	});

	test("only the Admin puts money into a fund or gives some back: a Member is refused (403) before the body is read, and nothing is written", async () => {
		const lines = await rows("SELECT COUNT(*) AS n FROM entries");
		const audit = await rows("SELECT COUNT(*) AS n FROM audit_log");
		for (const body of [
			{ requestId: requestId(), kind: "deposit", cents: 700, day: "2026-12-03", note: "" },
			{ requestId: requestId(), kind: "return", cents: 100, day: "2026-12-03", note: "" },
			{},
		]) {
			const answer = await refused(await fundMoney("morticia", "fester", body));
			expect(answer.status, JSON.stringify(body)).toBe(403);
			expect(answer.message).toBe(
				"Only an Admin can change a fund's money: money back from savings, giving money back, or correcting what it has left.",
			);
		}
		expect(await rows("SELECT COUNT(*) AS n FROM entries")).toEqual(lines);
		expect(await rows("SELECT COUNT(*) AS n FROM audit_log")).toEqual(audit);
	});

	test("only a fund takes money: a budget, a weekly envelope, a missing one and a made-up id say so", async () => {
		expect(await money("gomez", "trains", {})).toEqual({ kind: "blocked", message: FUND_ONLY_WORDS });
		expect(await money("gomez", "groceries", {})).toEqual({ kind: "blocked", message: WEEKLY_LOCKED });
		expect(await money("gomez", "nothing-here", {})).toEqual({ kind: "gone", message: ENVELOPE_GONE_WORDS });
	});

	test("a body that isn't the shape is a 400, and nobody signed in is a 401", async () => {
		for (const bad of [
			{},
			{ requestId: requestId() },
			{ requestId: requestId(), kind: "gift", cents: 100, day: "2026-12-03", note: "" },
			{ requestId: requestId(), kind: "deposit", cents: 0, day: "2026-12-03", note: "" },
			{ requestId: requestId(), kind: "deposit", cents: 1.5, day: "2026-12-03", note: "" },
			{ requestId: requestId(), kind: "deposit", cents: 100, day: "2101-01-01", note: "" },
			{ requestId: requestId(), kind: "deposit", cents: 100, day: "2026-12-03", note: "", extra: 1 },
			{ requestId: "short", kind: "deposit", cents: 100, day: "2026-12-03", note: "" },
		]) {
			expect((await fundMoney("gomez", "fester", bad)).status, JSON.stringify(bad)).toBe(400);
		}
		expect((await fundMoney("nobody", "fester", {})).status).toBe(401);
	});

	test("a private fund a Member made earlier is gone to the Admin: money into it is refused as an opaque row, and the ledger's notes still never show its name", async () => {
		// A fund can no longer be made private (MR-132), but one saved earlier still is: nobody but its maker reads it by name.
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('secretfund', 'Secret gift fund', 'secretgift', 'fund', 'custom', '2026-12-01', '2026-12-31', 10000, 1, 0, 'morticia', '2026-12-01T12:00:00Z')`,
		);
		// Money she put in while she could: tagged to the fund, so its note is masked in the ledger for everyone else.
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-secret-aunts', '2026-12-02', 3000, 'charged', 'typed', 0, 'From the aunts #secretgift', 'household', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-secret-aunts', 0, 'secretfund', 3000)`,
		);
		// The Admin reads it as an opaque row (numbers only, no name) and can't put money into it, by its real id or its opaque one.
		const seen = (await snapshot("gomez")).envelopes.find((e) => e.hidden && e.madeBy === "Morticia");
		expect(seen).toMatchObject({
			hidden: true,
			name: null,
			tag: null,
			kind: null,
			fund: null,
			amountCents: 10_000,
		});
		const lines = await rows("SELECT COUNT(*) AS n FROM entries");
		expect((await money("gomez", "secretfund", { cents: 3_000 })).kind).toBe("gone");
		expect((await money("gomez", seen?.id ?? "none", { cents: 3_000 })).kind).toBe("gone");
		expect(await rows("SELECT COUNT(*) AS n FROM entries")).toEqual(lines);
		// The ledger's own rule is unchanged: another person's private envelope is never named in an entry's note.
		const entries = await (await call("/api/entries?from=2026-12-01&to=2026-12-31", { as: "gomez" })).text();
		expect(entries).not.toMatch(/secretgift|Secret gift/);
		expect(entries).toContain("From the aunts #private");
		// A made-up opaque id was never an envelope.
		expect((await money("gomez", "private-9", {})).kind).toBe("gone");
	});
});

describe("money in tagged to a fund pays checking back (MR-135)", () => {
	const add = (as: Who, body: object) =>
		call("/api/ledger/transactions", {
			as,
			method: "POST",
			body: {
				requestId: requestId(),
				direction: "in",
				amountText: "150.00",
				note: "From savings",
				date: "2026-12-03",
				private: false,
				...body,
			},
		});

	test("an income line picked against the fund is written with a positive part, and only the paid-back figure moves", async () => {
		const before = await fester("gomez");
		const res = await add("gomez", { envelopeId: "fester" });
		expect(res.status).toBe(200);
		const body: { ok: boolean; entryId?: string } = await res.json();
		expect(body.ok, JSON.stringify(body)).toBe(true);
		expect(
			await rows(`SELECT envelope_id, cents FROM entry_parts WHERE entry_id = '${body.entryId ?? ""}'`),
		).toEqual([{ envelope_id: "fester", cents: 15_000 }]);
		const after = await fester("gomez");
		expect(after.leftCents).toBe(before.leftCents);
		expect(after.amountCents).toBe(before.amountCents);
		expect(after.fund?.paidBackCents).toBe((before.fund?.paidBackCents ?? 0) + 15_000);
		expect(after.fund?.spentCents).toBe(before.fund?.spentCents);
	});

	test("the fund's #tag in the note of money in counts the same", async () => {
		const before = await fester("gomez");
		const res = await add("gomez", { note: "More from savings #fester" });
		const body: { ok: boolean; entryId?: string } = await res.json();
		expect(body.ok, JSON.stringify(body)).toBe(true);
		expect(
			await rows(`SELECT envelope_id, cents FROM entry_parts WHERE entry_id = '${body.entryId ?? ""}'`),
		).toEqual([{ envelope_id: "fester", cents: 15_000 }]);
		expect((await fester("gomez")).fund?.paidBackCents).toBe((before.fund?.paidBackCents ?? 0) + 15_000);
	});

	test("a budget envelope on money in is refused, and nothing is written", async () => {
		const lines = await rows("SELECT COUNT(*) AS n FROM entries");
		const res = await add("gomez", { envelopeId: "groceries" });
		expect(await res.json()).toMatchObject({
			ok: false,
			problems: [{ field: "envelope", message: "Only a fund takes money in. Pick a fund, or No envelope." }],
		});
		expect(await rows("SELECT COUNT(*) AS n FROM entries")).toEqual(lines);
	});
});

describe("an envelope archived by its closing week (MR-136)", () => {
	const makeClosed = (id: string, closedOn: string, extra: { kind?: string; private?: boolean } = {}) =>
		sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, closed_on, private, built_in, created_by, created_at)
			 VALUES ('${id}', '${id} party', '${id}tag', '${extra.kind ?? "budget"}', 'custom', '2026-10-01', '2026-10-31', 50000, '${closedOn}', ${extra.private === true ? "1" : "0"}, 0, 'morticia', '2026-10-01T12:00:00Z')`,
		);
	// Today is Thu Dec 3. Tue Dec 1 to Mon Dec 7 is this week: a closing day in it is still reopenable; the week before is over.
	test("closed this week it is listed and can be reopened; closed in an earlier week it is in no list", async () => {
		await makeClosed("recentone", "2026-12-01");
		await makeClosed("oldone", "2026-11-30");
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_at, updated_at)
			 VALUES ('entry-old-1', '2026-10-20', -4200, 'posted', 'bank', 1, 'Pumpkins #oldonetag', 'household', '2026-10-20T12:00:00Z', '2026-10-20T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('entry-old-1', 0, 'oldone', 4200)`,
		);
		const ids = (await snapshot("gomez")).envelopes.map((e) => e.id);
		expect(ids).toContain("recentone");
		expect(ids).not.toContain("oldone");
		// The next Tuesday: the week it closed in is over.
		expect((await snapshot("gomez", "2026-12-08T15:00:00Z")).envelopes.map((e) => e.id)).not.toContain(
			"recentone",
		);
	});

	test("the envelope list API leaves it out, even when closed ones are asked for; a day before it was archived is history", async () => {
		for (const path of [
			"/api/envelopes?includeClosed=true",
			"/api/envelopes?includeClosed=true&date=2026-12-15",
		]) {
			const text = await (await call(path, { as: "gomez" })).text();
			expect(text, path).not.toContain('"oldone"');
		}
		// Looking back at a day before it was archived is history: it was in the list then.
		const back = await (
			await call("/api/envelopes?includeClosed=true&date=2026-10-15", { as: "gomez" })
		).text();
		expect(back).toContain('"recentone"');
		expect(back).toContain('"oldone"');
	});

	test("reopening, changing or putting money into it is refused in plain words, and nothing is written", async () => {
		const lines = await rows("SELECT COUNT(*) AS n FROM audit_log");
		const reopen = await call("/api/envelope-editor/oldone/reopen", {
			as: "gomez",
			method: "POST",
			body: { requestId: requestId(), version: 0 },
		});
		expect(envelopeChangeResultSchema.parse(await reopen.json())).toEqual({
			kind: "blocked",
			message: ENVELOPE_ARCHIVED_WORDS,
		});
		const close = await call("/api/envelope-editor/oldone/close", {
			as: "gomez",
			method: "POST",
			body: { requestId: requestId(), version: 0 },
		});
		expect(envelopeChangeResultSchema.parse(await close.json()).kind).toBe("blocked");
		const edit = await call("/api/envelope-editor", {
			as: "gomez",
			method: "POST",
			body: {
				requestId: requestId(),
				id: "oldone",
				version: 0,
				name: "oldone party",
				tag: "oldonetag",
				kind: "budget",
				start: "2026-10-01",
				end: "2026-10-31",
				cents: 99_900,
				private: false,
			},
		});
		expect(envelopeSaveResultSchema.parse(await edit.json())).toEqual({
			kind: "blocked",
			message: ENVELOPE_ARCHIVED_WORDS,
		});
		await makeClosed("oldfund", "2026-11-03", { kind: "fund" });
		expect(await money("gomez", "oldfund", {})).toEqual({
			kind: "blocked",
			message: ENVELOPE_ARCHIVED_WORDS,
		});
		expect(await rows("SELECT COUNT(*) AS n FROM audit_log")).toEqual(lines);
		// Still in the table: nothing is archived or deleted by the passing of the week.
		expect(await rows("SELECT archived_at FROM envelopes WHERE id = 'oldone'")).toEqual([
			{ archived_at: null },
		]);
	});

	test("one still in its week reopens, and after the week it can't", async () => {
		const ok = await call("/api/envelope-editor/recentone/reopen", {
			as: "gomez",
			method: "POST",
			body: { requestId: requestId(), version: 0 },
		});
		expect(envelopeChangeResultSchema.parse(await ok.json())).toEqual({ kind: "reopened" });
		await makeClosed("lateone", "2026-12-02");
		const later = await call("/api/envelope-editor/lateone/reopen", {
			as: "gomez",
			method: "POST",
			now: "2026-12-08T15:00:00Z",
			body: { requestId: requestId(), version: 0 },
		});
		expect(envelopeChangeResultSchema.parse(await later.json())).toEqual({
			kind: "blocked",
			message: ENVELOPE_ARCHIVED_WORDS,
		});
	});

	test("it is not offered in Partner's pickers, the spend check, the alias choices or a new charge", async () => {
		const snap = partnerSnapshotSchema.parse(
			await (await call("/api/snapshot/partner", { as: "morticia" })).json(),
		);
		expect(snap.ledger.envelopes.map((e) => e.id)).toContain("oldone");
		const home = partnerHome(snap, new Date(NOW));
		expect(home.envelopeOptions.map((o) => o.value)).not.toContain("oldone");
		expect(home.envelopes.cards.concat(home.envelopes.more).map((c) => c.name)).not.toContain("oldone party");
		const dashRes = await call("/api/dashboard", { as: "gomez" });
		expect(dashRes.status).toBe(200);
		const dash = await dashRes.text();
		expect(dash).toContain(`"id":"envelopes"`);
		expect(dash).not.toContain("oldone");
		const aliases = await (await call("/api/aliases/snapshot", { as: "gomez" })).text();
		expect(aliases).not.toContain("oldone");
		const added = await charge("gomez", "oldone", 500, "Late pumpkins");
		expect(await added.json()).toMatchObject({ kind: "problem" });
		const ledgerAdd = await call("/api/ledger/transactions", {
			as: "gomez",
			method: "POST",
			body: {
				direction: "out",
				amountText: "5.00",
				note: "Late pumpkins",
				date: "2026-12-03",
				envelopeId: "oldone",
				private: false,
				requestId: requestId(),
			},
		});
		expect(await ledgerAdd.json()).toMatchObject({ ok: false });
	});

	test("its entries stay, and still show its name", async () => {
		const text = await (await call("/api/entries?from=2026-10-01&to=2026-10-31", { as: "gomez" })).text();
		expect(text).toContain("oldone party");
		const snap = partnerSnapshotSchema.parse(
			await (await call("/api/snapshot/partner", { as: "gomez" })).json(),
		);
		expect(snap.ledger.envelopes.find((e) => e.id === "oldone")).toMatchObject({ name: "oldone party" });
	});
});

describe("a charge that uses up a budget envelope closes it now (MR-133)", () => {
	test("adding the last dollar from the pages closes the envelope, with a system line, and a fund isn't touched", async () => {
		const made = await call("/api/envelope-editor", {
			as: "gomez",
			method: "POST",
			body: {
				requestId: requestId(),
				name: "Tiny trip",
				tag: "tinytrip",
				kind: "budget",
				start: "2026-12-01",
				end: "2026-12-31",
				cents: 2_000,
				private: false,
			},
		});
		const saved = envelopeSaveResultSchema.parse(await made.json());
		if (saved.kind !== "saved") throw new Error(JSON.stringify(saved));
		const res = await charge("gomez", saved.id, 2_000, "Train tickets");
		expect(res.status).toBe(200);
		expect(await rows(`SELECT closed_on FROM envelopes WHERE id = '${saved.id}'`)).toEqual([
			{ closed_on: "2026-12-03" },
		]);
		expect(
			await rows(
				`SELECT action, actor_kind FROM audit_log WHERE table_name = 'envelopes' AND record_id = '${saved.id}' ORDER BY id`,
			),
		).toEqual([
			{ action: "create", actor_kind: "person" },
			{ action: "close", actor_kind: "system" },
		]);
	});
});
