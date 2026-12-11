import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	ENVELOPE_GONE_WORDS,
	FUND_CORRECTION_GONE_WORDS,
	FUND_CORRECTION_ONLY_WORDS,
	envelopesSnapshotSchema,
	fundCorrectionResultSchema,
	fundCorrectionUndoResultSchema,
	fundMoneyResultSchema,
	type FundCorrectionResult,
} from "@home-budget/core/wire";
import { WEEKLY_LOCKED } from "@home-budget/core";
import { parseIsoDate } from "@home-budget/core";
import { createDb } from "../../src/db/index.ts";
import {
	countFundCorrections,
	persistFundCorrection,
	replayFundCorrectionUndo,
} from "../../src/api/fund-writes.ts";
import { call, refused, seedApi, NOW, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03. Uncle Fester's gift is a fund (Oct 30 to Jan 31, starting with $250.00 in savings) and the seed
// holds nothing tagged to it. A correction (MR-138) is its own dated row: it moves Left and Owed to checking, never an entry.
let made = 0;
const requestId = (): string => `correct-request-${String(++made).padStart(4, "0")}`;
const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;

const post = (as: Who, path: string, body: unknown) => call(path, { as, method: "POST", body, now: NOW });
const correct = async (as: Who, id: string, body: object): Promise<FundCorrectionResult> => {
	const res = await post(as, `/api/envelope-editor/${id}/fund-correction`, {
		requestId: requestId(),
		leftCents: 15_000,
		day: "2026-12-03",
		note: "",
		...body,
	});
	expect(res.status).toBe(200);
	return fundCorrectionResultSchema.parse(await res.json());
};
const undo = async (as: Who, id: string, correctionId: string, rid: string = requestId()) => {
	const res = await post(as, `/api/envelope-editor/${id}/fund-correction/${correctionId}/undo`, {
		requestId: rid,
	});
	expect(res.status).toBe(200);
	return fundCorrectionUndoResultSchema.parse(await res.json());
};
const fester = async (as: Who = "gomez") => {
	const res = await call("/api/envelope-editor", { as, now: NOW });
	expect(res.status).toBe(200);
	const found = envelopesSnapshotSchema.parse(await res.json()).envelopes.find((e) => e.id === "fester");
	if (found === undefined) throw new Error("no fester");
	return found;
};
const tallies = async () => ({
	entries: await rows("SELECT id, date, amount_cents, status, updated_at FROM entries ORDER BY id"),
	parts: await rows("SELECT entry_id, envelope_id, cents FROM entry_parts ORDER BY entry_id, position"),
});

describe("correcting what a fund has left (MR-138)", () => {
	test("the worked example: the Admin types what Left should be, and Left and Owed to checking follow, with nothing old rewritten", async () => {
		// $1,000-style flow at the seed's size: $250.00 in savings, a $64.00 charge tagged to the fund, $20.00 paid back.
		const spent = await call("/api/entries", {
			as: "gomez",
			method: "POST",
			body: {
				kind: "charge",
				amountCents: 6_400,
				note: "Gift for Cousin Itt",
				date: "2026-12-03",
				envelopeId: "fester",
				requestId: requestId(),
			},
		});
		expect(spent.status).toBe(200);
		const back = await post("gomez", "/api/envelope-editor/fester/fund-money", {
			requestId: requestId(),
			kind: "deposit",
			cents: 2_000,
			day: "2026-12-03",
			note: "",
		});
		expect(fundMoneyResultSchema.parse(await back.json()).kind).toBe("recorded");
		expect(await fester()).toMatchObject({
			leftCents: 18_600,
			fund: { startCents: 25_000, spentCents: 6_400, returnedCents: 0, paidBackCents: 2_000 },
		});

		const before = await tallies();
		const rid = requestId();
		const res = await post("gomez", "/api/envelope-editor/fester/fund-correction", {
			requestId: rid,
			leftCents: 15_000,
			day: "2026-12-02",
			note: "Mis-typed a move",
		});
		expect(fundCorrectionResultSchema.parse(await res.json())).toEqual({
			kind: "recorded",
			correctionId: `fcor-${rid}`,
			message: "The fund now has $150.00 left. Owed to checking went up by $36.00.",
		});

		// Left is what was typed; spent counts the correction; the correction shows on its own.
		expect(await fester()).toMatchObject({
			leftCents: 15_000,
			spentCents: 10_000,
			fund: { startCents: 25_000, spentCents: 6_400, paidBackCents: 2_000, adjustedCents: 3_600 },
		});
		// One new row and one audit line; no entry or part is written, rewritten or removed, so checking is untouched.
		expect(await tallies()).toEqual(before);
		expect(
			await rows(
				"SELECT envelope_id, day, cents, note, created_by, undone_at FROM fund_corrections WHERE id = 'fcor-" +
					rid +
					"'",
			),
		).toEqual([
			{
				envelope_id: "fester",
				day: "2026-12-02",
				cents: 3_600,
				note: "Mis-typed a move",
				created_by: "gomez",
				undone_at: null,
			},
		]);
		const audit = await rows(
			`SELECT action, actor_kind, actor_id, table_name, after FROM audit_log WHERE record_id = 'fcor-${rid}'`,
		);
		expect(audit).toHaveLength(1);
		expect(audit.at(0)).toMatchObject({
			action: "create",
			actor_kind: "person",
			actor_id: "gomez",
			table_name: "fund_corrections",
		});
		expect(JSON.parse(String(audit.at(0)?.["after"]))).toMatchObject({
			requestId: rid,
			fundId: "fester",
			leftCents: 15_000,
			deltaCents: 3_600,
		});
	});

	test("a correction that puts money back lifts Left and lowers Owed; two corrections add up", async () => {
		const up = await correct("gomez", "fester", { leftCents: 17_000 });
		expect(up).toMatchObject({
			kind: "recorded",
			message: "The fund now has $170.00 left. Owed to checking went down by $20.00.",
		});
		expect(await fester()).toMatchObject({ leftCents: 17_000, fund: { adjustedCents: 1_600 } });
		const over = await correct("gomez", "fester", { leftCents: -3_500 });
		expect(over.kind === "recorded" ? over.message : "").toBe(
			"The fund is now $35.00 over. Owed to checking went up by $205.00.",
		);
		expect(await fester()).toMatchObject({ leftCents: -3_500, fund: { adjustedCents: 22_100 } });
	});

	test("Undo stops a correction counting and keeps its row; a second Undo says it is already undone", async () => {
		const before = await fester();
		const made = await correct("gomez", "fester", { leftCents: 9_000 });
		if (made.kind !== "recorded") throw new Error("not recorded");
		expect((await fester()).leftCents).toBe(9_000);
		const rid = requestId();
		const first = await undo("gomez", "fester", made.correctionId, rid);
		expect(first.kind).toBe("undone");
		expect(await fester()).toEqual(before);
		expect(
			await rows(
				`SELECT undone_by, undone_at IS NOT NULL AS undone FROM fund_corrections WHERE id = '${made.correctionId}'`,
			),
		).toEqual([{ undone_by: "gomez", undone: 1 }]);
		const lines = await rows(
			`SELECT action, actor_id FROM audit_log WHERE record_id = '${made.correctionId}' ORDER BY id`,
		);
		expect(lines).toEqual([
			{ action: "create", actor_id: "gomez" },
			{ action: "undo", actor_id: "gomez" },
		]);
		// The same press again says the same; another press finds nothing to undo.
		expect(await undo("gomez", "fester", made.correctionId, rid)).toEqual(first);
		expect(await undo("gomez", "fester", made.correctionId)).toEqual({
			kind: "gone",
			message: FUND_CORRECTION_GONE_WORDS,
		});
		expect(
			await rows(`SELECT COUNT(*) AS n FROM audit_log WHERE record_id = '${made.correctionId}'`),
		).toEqual([{ n: 2 }]);
		// A correction that was never made.
		expect(await undo("gomez", "fester", "fcor-nothing-here")).toEqual({
			kind: "gone",
			message: FUND_CORRECTION_GONE_WORDS,
		});
	});

	test("a correction can't have more left than the fund started with, can't repeat what it shows, and a bad day is refused on its field", async () => {
		const shown = (await fester()).leftCents ?? 0;
		expect(await correct("gomez", "fester", { leftCents: 25_001 })).toMatchObject({
			kind: "refused",
			first: "left",
		});
		expect(await correct("gomez", "fester", { leftCents: shown })).toMatchObject({
			kind: "refused",
			first: "left",
		});
		expect(await correct("gomez", "fester", { day: "2026-10-29" })).toEqual({
			kind: "refused",
			errors: { day: "Pick Oct 30, 2026 or later: that is the fund's first day." },
			first: "day",
		});
		expect(await correct("gomez", "fester", { day: "2026-12-04" })).toEqual({
			kind: "refused",
			errors: { day: "Pick today or an earlier day." },
			first: "day",
		});
		const count = await rows("SELECT COUNT(*) AS n FROM fund_corrections");
		expect(await correct("gomez", "fester", { note: "x".repeat(100) })).toMatchObject({
			kind: "refused",
			first: "note",
		});
		expect(await rows("SELECT COUNT(*) AS n FROM fund_corrections")).toEqual(count);
	});

	test("a repeat of the same press answers the same and writes once; another person's repeat is refused", async () => {
		const body = { requestId: requestId(), leftCents: 12_345, day: "2026-12-03", note: "Once" };
		const first = await (await post("gomez", "/api/envelope-editor/fester/fund-correction", body)).json();
		const again = await (await post("gomez", "/api/envelope-editor/fester/fund-correction", body)).json();
		expect(again).toEqual(first);
		expect(
			await rows(`SELECT COUNT(*) AS n FROM fund_corrections WHERE id = 'fcor-${body.requestId}'`),
		).toEqual([{ n: 1 }]);
		expect(
			(await refused(await post("morticia", "/api/envelope-editor/fester/fund-correction", body))).status,
		).toBe(403);
	});

	test("only the Admin may correct or undo: a Member is refused before anything is read, and nobody signed in is a 401", async () => {
		const made = await correct("gomez", "fester", { leftCents: 11_111 });
		if (made.kind !== "recorded") throw new Error("not recorded");
		const attempt = {
			requestId: requestId(),
			leftCents: 10_000,
			day: "2026-12-03",
			note: "",
		};
		const asMember = await refused(
			await post("morticia", "/api/envelope-editor/fester/fund-correction", attempt),
		);
		expect(asMember.status).toBe(403);
		expect(asMember.message).toBe(
			"Only an Admin can change a fund's money: money back from savings, giving money back, or correcting what it has left.",
		);
		expect(
			(
				await refused(
					await post("morticia", `/api/envelope-editor/fester/fund-correction/${made.correctionId}/undo`, {
						requestId: requestId(),
					}),
				)
			).status,
		).toBe(403);
		expect((await post("nobody", "/api/envelope-editor/fester/fund-correction", attempt)).status).toBe(401);
		// Still counted.
		expect((await fester()).leftCents).toBe(11_111);
	});

	test("only a fund is corrected: a budget, a weekly envelope and a missing one say so", async () => {
		expect(await correct("gomez", "trains", {})).toEqual({
			kind: "blocked",
			message: FUND_CORRECTION_ONLY_WORDS,
		});
		expect(await correct("gomez", "groceries", {})).toEqual({ kind: "blocked", message: WEEKLY_LOCKED });
		expect(await correct("gomez", "nothing-here", {})).toEqual({
			kind: "gone",
			message: ENVELOPE_GONE_WORDS,
		});
	});

	test("a body that isn't the shape is a 400", async () => {
		for (const bad of [
			{},
			{ requestId: requestId() },
			{ requestId: requestId(), leftCents: 1.5, day: "2026-12-03", note: "" },
			{ requestId: requestId(), leftCents: 100, day: "2101-01-01", note: "" },
			{ requestId: requestId(), leftCents: 100, day: "2026-12-03", note: "", extra: 1 },
			{ requestId: "short", leftCents: 100, day: "2026-12-03", note: "" },
		]) {
			expect(
				(await post("gomez", "/api/envelope-editor/fester/fund-correction", bad)).status,
				JSON.stringify(bad),
			).toBe(400);
		}
	});

	test("a Member sees the fund's corrected numbers on the same snapshot", async () => {
		const mine = await fester("gomez");
		const theirs = await fester("morticia");
		expect(theirs.leftCents).toBe(mine.leftCents);
		expect(theirs.fund).toEqual(mine.fund);
	});
});

describe("two presses that read the same Left, and another person's repeat (MR-138)", () => {
	const clock = { now: new Date(NOW), today: parseIsoDate("2026-12-03"), timeZone: "UTC", overridden: true };
	const gomez = { id: "gomez", name: "Gomez", role: "admin" } as const;
	const request = { leftCents: 100, deltaCents: 700, day: parseIsoDate("2026-12-03"), note: "" };

	test("a correction is written only while the fund still has the corrections it was read with", async () => {
		const db = createDb(env.DB);
		const known = await countFundCorrections(db, "fester");
		const write = { viewer: gomez, clock, fundId: "fester", request, answer: { kind: "recorded" }, known };
		expect(await persistFundCorrection(db, { ...write, requestId: "stale-press-0001" })).toBe(
			"fcor-stale-press-0001",
		);
		// The same read, a second press with another id: the count moved, so nothing is written.
		expect(await persistFundCorrection(db, { ...write, requestId: "stale-press-0002" })).toBeUndefined();
		expect(await rows("SELECT id FROM fund_corrections WHERE id = 'fcor-stale-press-0002'")).toEqual([]);
		expect(await rows("SELECT id FROM audit_log WHERE record_id = 'fcor-stale-press-0002'")).toEqual([]);
		// An Undo moves it too.
		const afterOne = await countFundCorrections(db, "fester");
		await undo("gomez", "fester", "fcor-stale-press-0001");
		expect(await countFundCorrections(db, "fester")).toBe(afterOne + 1);
	});

	test("another person's repeat of an Undo request id is a 409, never their answer", async () => {
		const db = createDb(env.DB);
		const made = await correct("gomez", "fester", { leftCents: 12_222 });
		if (made.kind !== "recorded") throw new Error("not recorded");
		const rid = requestId();
		await undo("gomez", "fester", made.correctionId, rid);
		const answer = fundCorrectionUndoResultSchema;
		const morticia = { id: "morticia", name: "Morticia", role: "admin" } as const;
		await expect(
			replayFundCorrectionUndo(db, made.correctionId, rid, morticia, answer),
		).rejects.toMatchObject({ status: 409 });
		expect(await replayFundCorrectionUndo(db, made.correctionId, rid, gomez, answer)).toMatchObject({
			kind: "undone",
		});
	});
});
