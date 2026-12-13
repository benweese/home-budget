import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { buildForecast, dateInZone, type OccurrenceOverride, type RecurringLine } from "@home-budget/core";
import { ledgerSnapshotSchema, partnerSnapshotSchema } from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import { loadHousehold } from "../../src/api/load.ts";
import { householdForecast } from "../../src/api/model.ts";
import { persistOccurrence } from "../../src/api/ledger-writes.ts";
import { call, NOW, seedApi, type Who } from "./helpers.ts";

seedApi();

const all = async (query: string): Promise<Record<string, unknown>[]> => {
	const { results } = await env.DB.prepare(query).all();
	return results;
};

let counter = 0;
const requestId = (): string => `occurrence-req-${String((counter += 1)).padStart(4, "0")}`;

const Answer = z.looseObject({
	ok: z.boolean(),
	kind: z.string().optional(),
	message: z.string().optional(),
	confirmation: z.string().optional(),
	firstField: z.string().optional(),
	problems: z.array(z.looseObject({ field: z.string(), message: z.string() })).optional(),
});

const ledgerOf = async (as: Who) =>
	ledgerSnapshotSchema.parse(await (await call("/api/snapshot/ledger", { as })).json());

/** The planned lines of a recurring item as the forecast has them, the way the Ledger reads them. */
async function planned(as: Who, itemId?: string): Promise<{ date: string; line: RecurringLine }[]> {
	const snapshot = await ledgerOf(as);
	const forecast = buildForecast({ ...snapshot.ledger, today: dateInZone(new Date(NOW), snapshot.timeZone) });
	return forecast.days.flatMap((day) =>
		day.lines.flatMap((line) =>
			line.kind === "recurring" &&
			!line.paycheck &&
			line.amountCents < 0 &&
			(itemId ?? line.itemId) === line.itemId
				? [{ date: day.date, line }]
				: [],
		),
	);
}

/** The first bill with at least two planned dates in a row, so one can change and the next stay as it was. */
async function pickBill(): Promise<{
	itemId: string;
	first: RecurringLine;
	next: RecurringLine;
	day: string;
}> {
	const lines = await planned("gomez");
	for (const one of lines) {
		if (one.line.itemId.startsWith("mortgage")) continue;
		const rest = lines.filter((l) => l.line.itemId === one.line.itemId);
		const next = rest.at(1);
		if (next !== undefined && rest.at(0)?.line.scheduled === one.line.scheduled) {
			return { itemId: one.line.itemId, first: one.line, next: next.line, day: one.date };
		}
	}
	throw new Error("The seed has no bill with two planned dates.");
}

const edit = (as: Who, body: Record<string, unknown>, rid = requestId()) =>
	call("/api/ledger/occurrences/edit", { as, method: "POST", body: { ...body, requestId: rid } });
const act = (kind: "skip" | "restore", as: Who, body: Record<string, unknown>, rid = requestId()) =>
	call(`/api/ledger/occurrences/${kind}`, { as, method: "POST", body: { ...body, requestId: rid } });

const dollars = (cents: number): string => (Math.abs(cents) / 100).toFixed(2);

/** Takes every change in force away (the log is append-only: a `restore` row each), so each test starts from the schedule. */
const clearChanges = () =>
	env.DB.prepare(
		`INSERT INTO occurrence_changes (request_id, recurring_id, occurrence_date, action, changed_by, changed_at)
		 SELECT 'clear-' || id || '-' || strftime('%f', 'now'), recurring_id, occurrence_date, 'restore', 'gomez', '2026-12-03T15:00:00.000Z'
		 FROM occurrence_changes
		 WHERE id IN (SELECT MAX(id) FROM occurrence_changes GROUP BY recurring_id, occurrence_date) AND action != 'restore'`,
	).run();
beforeEach(clearChanges);
afterEach(clearChanges);

describe("changing one planned date of a recurring item", () => {
	test("edits only that date: the rule, the next date and the other items are as they were", async () => {
		const bill = await pickBill();
		const ruleBefore = await all(`SELECT * FROM recurring WHERE id = '${bill.itemId}'`);
		const others = await planned("gomez");
		const res = await edit("gomez", {
			itemId: bill.itemId,
			scheduled: bill.first.scheduled,
			amountText: dollars(bill.first.amountCents - 1_234),
			name: `${bill.first.name} (renewal)`,
			date: bill.day,
		});
		expect(res.status).toBe(200);
		const answer = Answer.parse(await res.json());
		expect(answer).toMatchObject({ ok: true, kind: "edit" });
		expect(answer.confirmation).toContain("only. The recurring item and every other date are unchanged.");

		const after = await planned("gomez");
		const changed = after.find(
			(l) => l.line.itemId === bill.itemId && l.line.scheduled === bill.first.scheduled,
		);
		expect(changed?.line).toMatchObject({
			name: `${bill.first.name} (renewal)`,
			amountCents: bill.first.amountCents - 1_234,
			rule: { amountCents: bill.first.amountCents },
		});
		// Every other planned line is exactly as before.
		const strip = (rows: typeof after) =>
			rows
				.filter((l) => !(l.line.itemId === bill.itemId && l.line.scheduled === bill.first.scheduled))
				.map((l) => [l.date, l.line.itemId, l.line.scheduled, l.line.amountCents, l.line.name]);
		expect(strip(after)).toEqual(strip(others));
		expect(await all(`SELECT * FROM recurring WHERE id = '${bill.itemId}'`)).toEqual(ruleBefore);

		// One change row and one audit line, the audit with fixed words and no amount, name or day.
		const rows = await all(`SELECT * FROM occurrence_changes WHERE recurring_id = '${bill.itemId}'`);
		expect(rows).toHaveLength(1);
		expect(rows.at(0)).toMatchObject({
			action: "override",
			amount_cents: bill.first.amountCents - 1_234,
			name: `${bill.first.name} (renewal)`,
			new_date: null,
			changed_by: "gomez",
		});
		const audit = await all(
			`SELECT action, table_name, after, actor_id FROM audit_log WHERE table_name = 'occurrence_changes'`,
		);
		expect(audit).toEqual([
			{
				action: "occurrence-edit",
				table_name: "occurrence_changes",
				after: JSON.stringify({ what: "Changed one planned date" }),
				actor_id: "gomez",
			},
		]);
	});

	test("a Member may change a date too, and Put it back takes the change away", async () => {
		const bill = await pickBill();
		const made = await edit("gomez", {
			itemId: bill.itemId,
			scheduled: bill.first.scheduled,
			amountText: "77.00",
			name: bill.first.name,
			date: bill.day,
		});
		expect(Answer.parse(await made.json())).toMatchObject({ ok: true, kind: "edit" });
		const res = await act("restore", "morticia", { itemId: bill.itemId, scheduled: bill.first.scheduled });
		expect(Answer.parse(await res.json())).toMatchObject({ ok: true, kind: "restore" });
		const back = await planned("morticia", bill.itemId);
		expect(back.at(0)?.line.rule).toBeUndefined();
		expect(back.at(0)?.line.amountCents).toBe(bill.first.amountCents);
		// A restore row is the newest now.
		const rows = await all(
			`SELECT action, changed_by FROM occurrence_changes WHERE recurring_id = '${bill.itemId}' ORDER BY id`,
		);
		expect(rows.slice(-2).map((r) => r.action)).toEqual(["override", "restore"]);
		expect(rows.at(-1)?.changed_by).toBe("morticia");
		// Nothing left to put back.
		const again = await act("restore", "morticia", { itemId: bill.itemId, scheduled: bill.first.scheduled });
		expect(Answer.parse(await again.json())).toMatchObject({ ok: false, kind: "gone" });
	});

	test("skips only that date, lists it as skipped and counts nothing; Put it back brings it back", async () => {
		const bill = await pickBill();
		const res = await act("skip", "gomez", { itemId: bill.itemId, scheduled: bill.first.scheduled });
		expect(Answer.parse(await res.json())).toMatchObject({ ok: true, kind: "skip" });
		const snapshot = await ledgerOf("morticia");
		const forecast = buildForecast({
			...snapshot.ledger,
			today: dateInZone(new Date(NOW), snapshot.timeZone),
		});
		expect(forecast.skipped.map((s) => [s.itemId, s.scheduled])).toEqual([
			[bill.itemId, bill.first.scheduled],
		]);
		const lines = await planned("morticia", bill.itemId);
		expect(lines.at(0)?.line.scheduled).toBe(bill.next.scheduled);

		await act("restore", "gomez", { itemId: bill.itemId, scheduled: bill.first.scheduled });
		const back = await planned("morticia", bill.itemId);
		expect(back.at(0)?.line.scheduled).toBe(bill.first.scheduled);
	});

	test("the newest change for a date is the one in force", async () => {
		const bill = await pickBill();
		await edit("gomez", {
			itemId: bill.itemId,
			scheduled: bill.first.scheduled,
			amountText: "10.00",
			name: bill.first.name,
			date: bill.day,
		});
		await edit("morticia", {
			itemId: bill.itemId,
			scheduled: bill.first.scheduled,
			amountText: "20.00",
			name: bill.first.name,
			date: bill.day,
		});
		expect((await planned("gomez", bill.itemId)).at(0)?.line.amountCents).toBe(-2_000);
		await act("restore", "gomez", { itemId: bill.itemId, scheduled: bill.first.scheduled });
		expect((await planned("gomez", bill.itemId)).at(0)?.line.amountCents).toBe(bill.first.amountCents);
	});

	test("every reader of the forecast sees it: the household forecast and the partner's snapshot", async () => {
		const bill = await pickBill();
		await edit("gomez", {
			itemId: bill.itemId,
			scheduled: bill.first.scheduled,
			amountText: "999.00",
			name: bill.first.name,
			date: bill.day,
		});
		const household = await loadHousehold(createDb(env.DB));
		expect(household.occurrenceOverrides).toEqual([
			{ itemId: bill.itemId, scheduled: bill.first.scheduled, action: "override", amountCents: -99_900 },
		]);
		const forecast = householdForecast(household, dateInZone(new Date(NOW), "America/New_York"));
		const line = forecast.days
			.flatMap((d) => d.lines)
			.find((l) => l.kind === "recurring" && l.itemId === bill.itemId);
		expect(line).toMatchObject({ amountCents: -99_900 });
		const partner = partnerSnapshotSchema.parse(
			await (await call("/api/snapshot/partner", { as: "morticia" })).json(),
		);
		expect(partner.ledger.overrides).toEqual(household.occurrenceOverrides);
		await act("restore", "gomez", { itemId: bill.itemId, scheduled: bill.first.scheduled });
		const clear = partnerSnapshotSchema.parse(
			await (await call("/api/snapshot/partner", { as: "morticia" })).json(),
		);
		expect(clear.ledger.overrides).toBeUndefined();
	});

	test("says what is wrong on each field and writes nothing", async () => {
		const bill = await pickBill();
		const before = await all(`SELECT COUNT(*) AS n FROM occurrence_changes`);
		const res = await edit("gomez", {
			itemId: bill.itemId,
			scheduled: bill.first.scheduled,
			amountText: "abc",
			name: " ",
			date: "2026-12-01",
		});
		expect(res.status).toBe(200);
		const answer = Answer.parse(await res.json());
		expect(answer).toMatchObject({ ok: false, kind: "fields", firstField: "amount" });
		expect(answer.problems?.map((p) => p.field)).toEqual(["amount", "name", "day"]);
		expect(await all(`SELECT COUNT(*) AS n FROM occurrence_changes`)).toEqual(before);
	});

	test("a date that isn't there, or an item that doesn't exist, says so and writes nothing", async () => {
		const bill = await pickBill();
		const before = await all(`SELECT COUNT(*) AS n FROM occurrence_changes`);
		const nowhere = await act("skip", "gomez", { itemId: bill.itemId, scheduled: "2026-12-04" });
		expect(Answer.parse(await nowhere.json())).toMatchObject({ ok: false, kind: "gone" });
		const noItem = await act("skip", "gomez", { itemId: "no-such-item", scheduled: bill.first.scheduled });
		expect(Answer.parse(await noItem.json())).toMatchObject({ ok: false, kind: "gone" });
		expect(await all(`SELECT COUNT(*) AS n FROM occurrence_changes`)).toEqual(before);
	});

	test("a retry of one press writes once and says the same; another person's repeat is a conflict", async () => {
		const bill = await pickBill();
		const rid = requestId();
		const body = { itemId: bill.itemId, scheduled: bill.first.scheduled };
		const first = await act("skip", "gomez", body, rid);
		const second = await act("skip", "gomez", body, rid);
		expect(await second.json()).toEqual(await first.json());
		expect(await all(`SELECT id FROM occurrence_changes WHERE request_id = '${rid}'`)).toHaveLength(1);
		const other = await act("skip", "morticia", body, rid);
		expect(await other.clone().json()).toMatchObject({ error: expect.anything() });
		expect(other.status).toBe(409);
		const wrongKind = await act("restore", "gomez", body, rid);
		expect(wrongKind.status).toBe(409);
		await act("restore", "gomez", body);
	});

	test("refuses a body with anything extra, a wrong day or no sign-in", async () => {
		const bill = await pickBill();
		const odd = await act("skip", "gomez", {
			itemId: bill.itemId,
			scheduled: bill.first.scheduled,
			amountCents: 5,
		});
		expect(odd.status).toBe(400);
		const day = await act("skip", "gomez", { itemId: bill.itemId, scheduled: "2026-02-30" });
		expect(day.status).toBe(400);
		const anon = await act("skip", "nobody", { itemId: bill.itemId, scheduled: bill.first.scheduled });
		expect(anon.status).toBe(401);
	});

	test("an override is ignored once an entry stands for the date", async () => {
		const bill = await pickBill();
		await act("skip", "gomez", { itemId: bill.itemId, scheduled: bill.first.scheduled });
		const added = await call("/api/ledger/transactions", {
			as: "gomez",
			method: "POST",
			body: {
				direction: "out",
				amountText: "5.00",
				note: "Placed by hand",
				date: bill.day,
				envelopeId: "shopping",
				private: false,
				requestId: requestId(),
			},
		});
		const { entryId } = z.looseObject({ entryId: z.string() }).parse(await added.json());
		await env.DB.prepare("UPDATE entries SET recurring_id = ?, scheduled_date = ? WHERE id = ?")
			.bind(bill.itemId, bill.first.scheduled, entryId)
			.run();
		const snapshot = await ledgerOf("gomez");
		const forecast = buildForecast({
			...snapshot.ledger,
			today: dateInZone(new Date(NOW), snapshot.timeZone),
		});
		expect(forecast.skipped).toEqual([]);
		await env.DB.prepare("UPDATE entries SET recurring_id = NULL, scheduled_date = NULL WHERE id = ?")
			.bind(entryId)
			.run();
		await act("restore", "gomez", { itemId: bill.itemId, scheduled: bill.first.scheduled });
	});

	test("loses a race cleanly: a change that landed since core read leaves nothing behind", async () => {
		const bill = await pickBill();
		const plan = {
			ref: { itemId: bill.itemId, scheduled: bill.first.scheduled },
			kind: "skip" as const,
			override: { itemId: bill.itemId, scheduled: bill.first.scheduled, action: "skip" as const },
			confirmation: "x",
			audit: "Skipped one planned date",
		};
		const clock = {
			now: new Date(NOW),
			today: dateInZone(new Date(NOW), "America/New_York"),
			timeZone: "America/New_York",
			overridden: true,
		};
		const before = await all(`SELECT COUNT(*) AS n FROM occurrence_changes`);
		const audits = await all(`SELECT COUNT(*) AS n FROM audit_log`);
		const done = await persistOccurrence(createDb(env.DB), {
			requestId: requestId(),
			viewer: { id: "gomez", name: "Gomez", role: "admin" },
			clock,
			plan,
			// Core read "no change yet" but the date already has rows from the tests above.
			newest: 0,
			answer: { ok: true },
		});
		expect(done).toBe(false);
		expect(await all(`SELECT COUNT(*) AS n FROM occurrence_changes`)).toEqual(before);
		expect(await all(`SELECT COUNT(*) AS n FROM audit_log`)).toEqual(audits);
	});

	test("an archived item takes no change", async () => {
		const rows = await all(`SELECT id FROM recurring WHERE archived_at IS NOT NULL LIMIT 1`);
		const archived = rows.at(0)?.id;
		if (typeof archived !== "string") return;
		const res = await act("skip", "gomez", { itemId: archived, scheduled: "2026-12-20" });
		expect(Answer.parse(await res.json())).toMatchObject({ ok: false, kind: "gone" });
	});
});

// Typed so a future change of the stored shape shows here.
export type _Override = OccurrenceOverride;
