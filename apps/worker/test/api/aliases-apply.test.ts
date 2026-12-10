import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import {
	aliasApplyPreviewResultSchema,
	aliasSaveResultSchema,
	type AliasApplyPreviewResult,
	type AliasSaveResult,
} from "@home-budget/core/wire";
import { persistAliasChange } from "../../src/api/alias-writes.ts";
import { createDb } from "../../src/db/index.ts";
import { call, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03 and the test clock's moment is 15:00 UTC that day.
const ASKED = "2026-12-03T15:00:00.000Z";
let made = 0;
const requestId = (): string => `apply-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const one = async (query: string): Promise<Record<string, unknown> | undefined> => (await rows(query)).at(0);
const count = async (query: string): Promise<number> => {
	const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM (${query})`).first<{ n: number }>();
	return row?.n ?? -1;
};

const FORM = {
	match: "Wolfsbane Wholesale",
	merchant: "Wolfsbane Wholesale",
	envelopeId: "shopping",
	owner: "gomez",
	cardPayment: false,
	notes: "",
} as const;

const preview = (as: Who, body: unknown) => call("/api/aliases/apply-preview", { as, method: "POST", body });
const save = (as: Who, body: unknown) => call("/api/aliases", { as, method: "POST", body });

const previewOf = async (body: object): Promise<AliasApplyPreviewResult> => {
	const res = await preview("gomez", { ...FORM, ...body });
	expect(res.status).toBe(200);
	return aliasApplyPreviewResultSchema.parse(await res.json());
};
const saveOf = async (body: object): Promise<AliasSaveResult> => {
	const res = await save("gomez", { ...FORM, requestId: requestId(), ...body });
	expect(res.status).toBe(200);
	return aliasSaveResultSchema.parse(await res.json());
};

const AT = "2026-11-20T12:00:00.000Z";
const bankEntry = async (
	id: string,
	note: string,
	over: {
		date?: string;
		source?: string;
		amount?: number;
		status?: string;
		confirmed?: boolean;
		owner?: string;
		merchant?: string;
		privateBy?: string;
		archived?: boolean;
		envelope?: string;
		updatedAt?: string;
		createdAt?: string;
	} = {},
): Promise<void> => {
	const amount = over.amount ?? -2_000;
	const status = over.status ?? "posted";
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, merchant, private_by, created_at, updated_at, archived_at)
		 VALUES ('${id}', '${over.date ?? "2026-11-20"}', ${String(amount)}, '${status}', '${over.source ?? "bank"}', ${over.confirmed === true ? "1" : "0"},
		 '${note}', '${over.owner ?? "household"}', ${over.merchant === undefined ? "NULL" : `'${over.merchant}'`},
		 ${over.privateBy === undefined ? "NULL" : `'${over.privateBy}'`}, '${over.createdAt ?? AT}', '${over.updatedAt ?? AT}',
		 ${over.archived === true ? "'2026-11-21T12:00:00.000Z'" : "NULL"})`,
	);
	if (over.envelope !== undefined) {
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, '${over.envelope}', ${String(-amount)})`,
		);
	}
};

const entryRow = async (id: string) =>
	one(
		`SELECT merchant, owner, updated_at, (SELECT envelope_id FROM entry_parts WHERE entry_id = '${id}' AND position = 0) AS envelope FROM entries WHERE id = '${id}'`,
	);
const entryAudit = (id: string) =>
	count(
		`SELECT id FROM audit_log WHERE table_name = 'entries' AND record_id = '${id}' AND action = 'update'`,
	);

/** A bank line nobody has named, in the envelopes' shared words. */
const WORDS = "WOLFSBANE WHOLESALE";

describe("the question before a save: POST /api/aliases/apply-preview", () => {
	test("a Member is refused (403) before the body is read, and nobody is a 401", async () => {
		expect(await refused(await preview("morticia", "not even json"))).toMatchObject({
			status: 403,
			code: "forbidden",
		});
		expect(await refused(await preview("morticia", { ...FORM }))).toMatchObject({ status: 403 });
		expect((await preview("nobody", { ...FORM })).status).toBe(401);
	});

	test("counts what would change, shows it in words, names what is left alone, and writes nothing", async () => {
		await bankEntry("ap-a", `${WORDS} #12`, { date: "2026-11-24" });
		await bankEntry("ap-b", `${WORDS} #44`, { date: "2026-11-25" });
		// Left alone: locked, tagged, a person's edit, typed, dated after today, archived, another person's Private, a money movement.
		await bankEntry("ap-locked", `${WORDS} locked`, { confirmed: true });
		await bankEntry("ap-tag", `${WORDS} #shopping`);
		await bankEntry("ap-edited", `${WORDS} edited`, { envelope: "groceries" });
		await sql(
			`INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id, before, after) VALUES ('2026-11-22T12:00:00.000Z', 'person', 'gomez', 'update', 'entries', 'ap-edited', NULL, '{"what":"Edited on the Lynx Ledger."}')`,
		);
		await bankEntry("ap-typed", `${WORDS} typed`, { source: "typed" });
		await bankEntry("ap-future", `${WORDS} future`, { date: "2026-12-10", status: "planned" });
		await bankEntry("ap-gone", `${WORDS} gone`, { archived: true });
		await bankEntry("ap-private", `${WORDS} private`, { privateBy: "morticia" });
		const before = {
			audit: await count("SELECT id FROM audit_log"),
			aliases: await count("SELECT id FROM aliases"),
		};
		const result = await previewOf({});
		expect(result.kind).toBe("preview");
		if (result.kind !== "preview") return;
		expect(result.asOf).toBe(ASKED);
		// ap-a, ap-b and ap-edited (merchant still changes), tagged (merchant) too.
		expect(result.count).toBe(4);
		expect(result.total).toBe(4);
		expect(result.rest).toBe(0);
		expect(result.question).toBe("Also apply to 4 earlier entries?");
		expect(result.sample).toHaveLength(4);
		expect(result.sample.join(" ")).toContain("Merchant becomes Wolfsbane Wholesale.");
		expect(result.sample.join(" ")).toContain("Envelope becomes Shopping (was No envelope).");
		expect(result.heldWords).toEqual([
			"2 entries keep what a person set by hand.",
			"1 locked entry keeps what the bank confirmed.",
		]);
		// The other person's Private line is never named.
		expect(JSON.stringify(result)).not.toContain("private");
		expect(await count("SELECT id FROM audit_log")).toBe(before.audit);
		expect(await count("SELECT id FROM aliases")).toBe(before.aliases);
		expect((await entryRow("ap-a"))?.merchant).toBeNull();
	});

	test("an edit that changes nothing an entry keeps asks nothing, unless asked again", async () => {
		const first = await saved("Quiet Words", {
			merchant: "Quiet Words",
			owner: undefined,
			envelopeId: undefined,
		});
		const same = {
			id: first,
			match: "Quiet Words",
			merchant: "Quiet Words",
			cardPayment: false,
			notes: "A note.",
		};
		await bankEntry("ap-quiet", "QUIET WORDS shop");
		const none = await preview("gomez", same);
		expect(aliasApplyPreviewResultSchema.parse(await none.json())).toMatchObject({
			kind: "preview",
			count: 0,
			question: "",
		});
		const again = await preview("gomez", { ...same, again: true });
		expect(aliasApplyPreviewResultSchema.parse(await again.json())).toMatchObject({
			kind: "preview",
			count: 1,
		});
	});

	test("says what the save would say about a form that isn't good, and about a row that is gone", async () => {
		const bad = await previewOf({ match: "", merchant: "" });
		expect(bad).toMatchObject({ kind: "refused", first: "match" });
		const gone = await previewOf({ id: "alias-nope" });
		expect(gone).toMatchObject({ kind: "gone" });
	});
});

async function saved(match: string, over: object): Promise<string> {
	const result = await saveOf({ match, ...over });
	if (result.kind !== "saved") throw new Error("not saved");
	return result.id;
}

describe("POST /api/aliases with an apply", () => {
	test("saves the alias and applies it to the earlier entries in one write, with a line for each", async () => {
		await bankEntry("sv-a", `${WORDS} A`, { date: "2026-11-26" });
		await bankEntry("sv-b", `${WORDS} B`, {
			date: "2026-11-27",
			envelope: "groceries",
			owner: "morticia",
			merchant: "Old Name",
		});
		await bankEntry("sv-locked", `${WORDS} locked`, { confirmed: true });
		await bankEntry("sv-tag", `${WORDS} #groceries`);
		const asked = await previewOf({ match: "Wolfsbane Wholesale", merchant: "Wolfsbane Wholesale" });
		if (asked.kind !== "preview") throw new Error("no preview");
		const request = requestId();
		const lines = {
			audit: await count("SELECT id FROM audit_log"),
		};
		const result = await saveOf({ requestId: request, apply: { asOf: asked.asOf, count: asked.count } });
		expect(result.kind).toBe("saved");
		if (result.kind !== "saved") return;
		expect(result.id).toBe(`alias-req-${request}`);
		expect(result.applied).toMatchObject({ applied: asked.count, skipped: 0, rest: 0 });
		expect(result.applied?.words).toBe(`Applied to ${String(asked.count)} entries.`);

		// The entries now carry the alias's results.
		expect(await entryRow("sv-a")).toMatchObject({
			merchant: "Wolfsbane Wholesale",
			owner: "gomez",
			envelope: "shopping",
		});
		expect(await entryRow("sv-b")).toMatchObject({
			merchant: "Wolfsbane Wholesale",
			owner: "gomez",
			envelope: "shopping",
		});
		// The part keeps the entry's own amount.
		expect(await one("SELECT cents FROM entry_parts WHERE entry_id = 'sv-a'")).toEqual({ cents: 2_000 });
		// Hand-set and locked entries are as they were; the tagged one only gets its merchant.
		expect(await entryRow("sv-locked")).toMatchObject({
			merchant: null,
			owner: "household",
			envelope: null,
			updated_at: AT,
		});
		expect(await entryRow("sv-tag")).toMatchObject({
			merchant: "Wolfsbane Wholesale",
			owner: "household",
			envelope: null,
		});

		// One line for the alias, one for each entry changed (with the alias and the request on it).
		expect(await count("SELECT id FROM audit_log")).toBe(lines.audit + 1 + asked.count);
		const line = await one(
			`SELECT actor_id, before, after FROM audit_log WHERE record_id = 'sv-b' AND action = 'update' AND json_extract(after, '$.requestId') = '${request}'`,
		);
		expect(line?.actor_id).toBe("gomez");
		expect(JSON.parse(String(line?.before))).toEqual({
			merchant: "Old Name",
			owner: "morticia",
			envelopeId: "groceries",
		});
		expect(JSON.parse(String(line?.after))).toMatchObject({
			viaAlias: `alias-req-${request}`,
			merchant: "Wolfsbane Wholesale",
			owner: "gomez",
			envelopeId: "shopping",
		});
		const aliasLine = await one(
			`SELECT after FROM audit_log WHERE table_name = 'aliases' AND record_id = 'alias-req-${request}'`,
		);
		expect(JSON.parse(String(aliasLine?.after))).toMatchObject({ apply: { expected: asked.count, rest: 0 } });
		// A person's later edit still sees the apply as nobody's edit: it isn't hand-set.
		const again = await previewOf({
			id: result.id,
			match: "Wolfsbane Wholesale",
			merchant: "Wolfsbane Wholesale",
			again: true,
		});
		expect(again).toMatchObject({ kind: "preview", count: 0 });
	});

	test("a repeat of the same request gets the first answer and writes nothing more", async () => {
		await bankEntry("rp-a", "REPLAY ROOST A");
		const body = {
			match: "Replay Roost",
			merchant: "Replay Roost",
			envelopeId: "eatingout",
			cardPayment: false,
			notes: "",
		};
		const asked = await previewOf(body);
		if (asked.kind !== "preview") throw new Error("no preview");
		const request = requestId();
		const first = await save("gomez", {
			...body,
			requestId: request,
			apply: { asOf: asked.asOf, count: asked.count },
		});
		const firstBody = aliasSaveResultSchema.parse(await first.json());
		expect(firstBody).toMatchObject({ kind: "saved", applied: { applied: 1, skipped: 0, rest: 0 } });
		const audit = await count("SELECT id FROM audit_log");
		const updated = (await entryRow("rp-a"))?.updated_at;
		const second = await save("gomez", {
			...body,
			requestId: request,
			apply: { asOf: asked.asOf, count: asked.count },
		});
		expect(aliasSaveResultSchema.parse(await second.json())).toEqual(firstBody);
		expect(await count("SELECT id FROM audit_log")).toBe(audit);
		expect((await entryRow("rp-a"))?.updated_at).toBe(updated);
		// The same id for another ask (without the apply, or another count) is a conflict, not a second write.
		expect(await refused(await save("gomez", { ...body, requestId: request }))).toMatchObject({
			status: 409,
			code: "conflict",
		});
		expect(
			await refused(
				await save("gomez", { ...body, requestId: request, apply: { asOf: asked.asOf, count: 2 } }),
			),
		).toMatchObject({ status: 409 });
		// Another person can't reuse it either.
		expect(await refused(await save("morticia", { ...body, requestId: request }))).toMatchObject({
			status: 403,
		});
	});

	test("No: a save without an apply writes the alias and leaves every entry alone", async () => {
		await bankEntry("no-a", "DECLINED DINER A");
		const audit = await count("SELECT id FROM audit_log");
		const result = await saveOf({
			match: "Declined Diner",
			merchant: "Declined Diner",
			envelopeId: "eatingout",
		});
		expect(result).toMatchObject({ kind: "saved" });
		expect(result.kind === "saved" ? result.applied : "x").toBeUndefined();
		expect(await entryRow("no-a")).toMatchObject({ merchant: null, envelope: null, updated_at: AT });
		expect(await count("SELECT id FROM audit_log")).toBe(audit + 1);
	});

	test("an entry that changed after the question was asked is skipped and the answer says so", async () => {
		await bankEntry("st-a", "STALE SHOP A", { date: "2026-11-21" });
		await bankEntry("st-b", "STALE SHOP B", { date: "2026-11-22" });
		await bankEntry("st-c", "STALE SHOP C", { date: "2026-11-23" });
		const body = {
			match: "Stale Shop",
			merchant: "Stale Shop",
			envelopeId: "shopping",
			cardPayment: false,
			notes: "",
		};
		const asked = await previewOf(body);
		if (asked.kind !== "preview") throw new Error("no preview");
		expect(asked.count).toBe(3);
		// Someone changes st-b after the question was asked.
		await sql("UPDATE entries SET updated_at = '2026-12-03T15:00:05.000Z' WHERE id = 'st-b'");
		// And the bank adds another entry afterwards: it isn't part of what was asked.
		await bankEntry("st-new", "STALE SHOP NEW", {
			createdAt: "2026-12-03T15:00:06.000Z",
			updatedAt: "2026-12-03T15:00:06.000Z",
		});
		const result = await saveOf({ ...body, apply: { asOf: asked.asOf, count: asked.count } });
		if (result.kind !== "saved") throw new Error("not saved");
		expect(result.applied).toEqual({
			applied: 2,
			skipped: 1,
			rest: 0,
			words: "2 applied, 1 changed meanwhile and was skipped.",
		});
		expect((await entryRow("st-a"))?.merchant).toBe("Stale Shop");
		expect((await entryRow("st-c"))?.merchant).toBe("Stale Shop");
		expect(await entryRow("st-b")).toMatchObject({
			merchant: null,
			envelope: null,
			updated_at: "2026-12-03T15:00:05.000Z",
		});
		expect((await entryRow("st-new"))?.merchant).toBeNull();
		expect(await entryAudit("st-b")).toBe(0);
	});

	test("the edges: an entry changed at the very moment of the question is untouched, one a moment later is skipped; today counts, tomorrow doesn't; a money movement stays", async () => {
		const asOf = "2026-12-03T14:59:00.000Z";
		await bankEntry("ed-same", "EDGE SHOP SAME", { date: "2026-11-21", updatedAt: asOf });
		await bankEntry("ed-later", "EDGE SHOP LATER", {
			date: "2026-11-21",
			updatedAt: "2026-12-03T14:59:00.001Z",
		});
		await bankEntry("ed-today", "EDGE SHOP TODAY", { date: "2026-12-03" });
		await bankEntry("ed-tomorrow", "EDGE SHOP TOMORROW", { date: "2026-12-04", status: "planned" });
		await bankEntry("ed-move", "EDGE SHOP MOVE", { date: "2026-11-21" });
		await sql("UPDATE entries SET movement_kind = 'mortgage payback' WHERE id = 'ed-move'");
		const body = { match: "Edge Shop", merchant: "Edge Shop", cardPayment: false, notes: "" };
		const asked = await previewOf(body);
		if (asked.kind !== "preview") throw new Error("no preview");
		// Same, later and today; not tomorrow and not the movement.
		expect(asked.count).toBe(3);
		const result = await saveOf({ ...body, apply: { asOf, count: 3 } });
		if (result.kind !== "saved") throw new Error("not saved");
		expect(result.applied).toMatchObject({ applied: 2, skipped: 1, rest: 0 });
		expect((await entryRow("ed-same"))?.merchant).toBe("Edge Shop");
		expect((await entryRow("ed-today"))?.merchant).toBe("Edge Shop");
		expect((await entryRow("ed-later"))?.merchant).toBeNull();
		expect((await entryRow("ed-tomorrow"))?.merchant).toBeNull();
		expect((await entryRow("ed-move"))?.merchant).toBeNull();
	});

	test("a moment that isn't a time is a 400, and nothing is written", async () => {
		const audit = await count("SELECT id FROM audit_log");
		const res = await save("gomez", {
			...FORM,
			match: "Odd Moment",
			merchant: "Odd Moment Shop",
			requestId: requestId(),
			apply: { asOf: "last tuesday", count: 1 },
		});
		expect(await refused(res)).toMatchObject({ status: 400, code: "invalid_request" });
		expect(await count("SELECT id FROM audit_log")).toBe(audit);
	});

	test("a Member is refused (403) before the body is read", async () => {
		const res = await save("morticia", { ...FORM, requestId: requestId(), apply: { asOf: ASKED, count: 1 } });
		expect(await refused(res)).toMatchObject({ status: 403, code: "forbidden" });
		expect(await refused(await save("morticia", "garbage"))).toMatchObject({ status: 403 });
	});

	test("changes a row with an id: its entries follow the new envelope, and one with no envelope any more loses it", async () => {
		const id = await saved("Lamp Light", { merchant: "Lamp Light", envelopeId: "shopping" });
		await bankEntry("ch-a", "LAMP LIGHT A", { merchant: "Lamp Light", envelope: "shopping" });
		const body = {
			id,
			match: "Lamp Light",
			merchant: "Lamp Light",
			envelopeId: undefined,
			cardPayment: false,
			notes: "",
		};
		const asked = await previewOf(body);
		if (asked.kind !== "preview") throw new Error("no preview");
		expect(asked.count).toBe(1);
		const result = await saveOf({ ...body, apply: { asOf: asked.asOf, count: 1 } });
		expect(result).toMatchObject({ kind: "saved", id, applied: { applied: 1 } });
		expect(await entryRow("ch-a")).toMatchObject({ merchant: "Lamp Light", envelope: null });
		expect(await count("SELECT entry_id FROM entry_parts WHERE entry_id = 'ch-a'")).toBe(0);
		// Moved to another envelope: the one part is updated in place.
		await bankEntry("ch-b", "LAMP LIGHT B", { merchant: "Lamp Light", envelope: "groceries" });
		const move = { ...body, envelopeId: "eatingout" };
		const asked2 = await previewOf(move);
		if (asked2.kind !== "preview") throw new Error("no preview");
		await saveOf({ ...move, apply: { asOf: asked2.asOf, count: asked2.count } });
		expect((await entryRow("ch-b"))?.envelope).toBe("eatingout");
		expect(await count("SELECT entry_id FROM entry_parts WHERE entry_id = 'ch-b'")).toBe(1);
	});
});

describe("the write itself is atomic and guarded", () => {
	const db = () => createDb(env.DB);
	const clock = {
		now: new Date(Date.parse("2026-12-03T15:00:30.000Z")),
		today: parseIsoDate("2026-12-03"),
		timeZone: "America/New_York",
		overridden: true,
	};
	const viewer = { id: "gomez", name: "Gomez", role: "admin" } as const;
	const fields = (merchant: string) => ({
		match: "Guard Guild",
		merchant,
		envelopeId: null,
		owner: null,
		cardPayment: false,
		varies: false,
		notes: "",
	});
	const base = (request: string) => ({
		requestId: request,
		request: "asked",
		viewer,
		clock,
		answer: { kind: "saved", id: "x" },
	});
	const aliasMerchant = async (id: string) =>
		(await one(`SELECT merchant FROM aliases WHERE id = '${id}'`))?.merchant;

	test("an entry read at an older moment is left alone and writes no line, while the others go through", async () => {
		const id = await saved("Guard Guild", {
			merchant: "Guard Guild",
			envelopeId: undefined,
			owner: undefined,
		});
		await bankEntry("gd-ok", "GUARD GUILD OK");
		await bankEntry("gd-stale", "GUARD GUILD STALE");
		await sql("UPDATE entries SET updated_at = '2026-12-02T09:00:00.000Z' WHERE id = 'gd-stale'");
		const request = requestId();
		const entry = (entryId: string, updatedAt: string) => ({
			entryId,
			updatedAt,
			amountCents: -2_000,
			before: { merchant: null, owner: "household", envelopeId: null },
			merchant: "Guard Guild",
			envelopeId: "shopping",
		});
		expect(
			await persistAliasChange(db(), {
				...base(request),
				id,
				before: fields("Guard Guild"),
				fields: fields("Guard Guild"),
				apply: { expected: 2, rest: 0, entries: [entry("gd-ok", AT), entry("gd-stale", AT)] },
			}),
		).toBe(true);
		expect(await entryRow("gd-ok")).toMatchObject({ merchant: "Guard Guild", envelope: "shopping" });
		expect(await entryRow("gd-stale")).toMatchObject({
			merchant: null,
			envelope: null,
			updated_at: "2026-12-02T09:00:00.000Z",
		});
		expect(await entryAudit("gd-ok")).toBe(1);
		expect(await entryAudit("gd-stale")).toBe(0);
		expect(await count("SELECT entry_id FROM entry_parts WHERE entry_id = 'gd-stale'")).toBe(0);
	});

	test("a locked entry is never written, even when it was read as unlocked", async () => {
		const id = await saved("Guard Lock", { merchant: "Guard Lock", envelopeId: undefined, owner: undefined });
		await bankEntry("gl-a", "GUARD LOCK A", { confirmed: true });
		await persistAliasChange(db(), {
			...base(requestId()),
			id,
			before: fields("Guard Lock"),
			fields: { ...fields("Guard Lock"), match: "Guard Lock" },
			apply: {
				expected: 1,
				rest: 0,
				entries: [
					{
						entryId: "gl-a",
						updatedAt: AT,
						amountCents: -2_000,
						before: { merchant: null, owner: "household", envelopeId: null },
						merchant: "Guard Lock",
					},
				],
			},
		});
		expect(await entryRow("gl-a")).toMatchObject({ merchant: null, updated_at: AT });
		expect(await entryAudit("gl-a")).toBe(0);
	});

	test("one statement failing rolls the whole batch back: the alias is unchanged and no entry or line is written", async () => {
		const id = await saved("Guard Atomic", {
			merchant: "Guard Atomic",
			envelopeId: undefined,
			owner: undefined,
		});
		await bankEntry("at-a", "GUARD ATOMIC A");
		await bankEntry("at-b", "GUARD ATOMIC B");
		const audit = await count("SELECT id FROM audit_log");
		const bad = (entryId: string, envelopeId: string) => ({
			entryId,
			updatedAt: AT,
			amountCents: -2_000,
			before: { merchant: null, owner: "household", envelopeId: null },
			merchant: "Guard Atomic",
			envelopeId,
		});
		await expect(
			persistAliasChange(db(), {
				...base(requestId()),
				id,
				before: { ...fields("Guard Atomic"), match: "Guard Atomic" },
				fields: { ...fields("Changed Atomic"), match: "Guard Atomic" },
				// The second entry names an envelope that doesn't exist: its part is refused by the database.
				apply: { expected: 2, rest: 0, entries: [bad("at-a", "shopping"), bad("at-b", "no-such-envelope")] },
			}),
		).rejects.toThrow();
		expect(await aliasMerchant(id)).toBe("Guard Atomic");
		expect(await entryRow("at-a")).toMatchObject({ merchant: null, envelope: null, updated_at: AT });
		expect(await entryRow("at-b")).toMatchObject({ merchant: null, envelope: null });
		expect(await count("SELECT id FROM audit_log")).toBe(audit);
	});
});

describe("the cap and Apply the rest", () => {
	test("200 at a time, the newest first; the rest wait and are applied by asking again", async () => {
		const total = 205;
		for (let i = 0; i < total; i += 1) {
			const day = String(1 + (i % 28)).padStart(2, "0");
			await bankEntry(`cp-${String(i).padStart(3, "0")}`, `CAPPED CRYPT ${String(i)}`, {
				date: `2026-10-${day}`,
				amount: -500,
			});
		}
		const body = { match: "Capped Crypt", merchant: "Capped Crypt", cardPayment: false, notes: "" };
		const asked = await previewOf(body);
		if (asked.kind !== "preview") throw new Error("no preview");
		expect([asked.count, asked.total, asked.rest]).toEqual([200, 205, 5]);
		expect(asked.question).toBe("Also apply to 200 earlier entries?");
		expect(asked.capWords).toBe('Only the newest 200 are applied now. 5 more wait for "Apply the rest".');
		const first = await saveOf({ ...body, apply: { asOf: asked.asOf, count: 200 } });
		if (first.kind !== "saved") throw new Error("not saved");
		expect(first.applied).toEqual({
			applied: 200,
			skipped: 0,
			rest: 5,
			words: "Applied to 200 entries. 5 more entries are still waiting.",
		});
		expect(await count("SELECT id FROM entries WHERE merchant = 'Capped Crypt'")).toBe(200);
		// The five oldest days are the ones left.
		const left = await rows(
			"SELECT date FROM entries WHERE note LIKE 'CAPPED CRYPT%' AND merchant IS NULL ORDER BY date",
		);
		expect(left).toHaveLength(5);

		// Apply the rest: the saved row, asked again.
		const again = await previewOf({ ...body, id: first.id, again: true });
		if (again.kind !== "preview") throw new Error("no preview");
		expect([again.count, again.rest]).toEqual([5, 0]);
		const second = await saveOf({ ...body, id: first.id, apply: { asOf: again.asOf, count: 5 } });
		expect(second).toMatchObject({ kind: "saved", applied: { applied: 5, skipped: 0, rest: 0 } });
		expect(await count("SELECT id FROM entries WHERE merchant = 'Capped Crypt'")).toBe(205);
	});

	test("the 200 is cut first, then a changed entry is dropped: it is skipped, and nobody the admin was not shown slips in behind it", async () => {
		const total = 205;
		for (let i = 0; i < total; i += 1) {
			const day = String(1 + (i % 28)).padStart(2, "0");
			await bankEntry(`wd-${String(i).padStart(3, "0")}`, `WINDOWED CRYPT ${String(i)}`, {
				date: `2026-09-${day}`,
				amount: -500,
			});
		}
		const body = { match: "Windowed Crypt", merchant: "Windowed Crypt", cardPayment: false, notes: "" };
		const asked = await previewOf(body);
		if (asked.kind !== "preview") throw new Error("no preview");
		expect([asked.count, asked.total, asked.rest]).toEqual([200, 205, 5]);
		// One of the newest 200 is changed by someone after the question was asked (wd-027 is on the newest day).
		await sql("UPDATE entries SET updated_at = '2026-12-03T15:00:05.000Z' WHERE id = 'wd-027'");
		const result = await saveOf({ ...body, apply: { asOf: asked.asOf, count: 200 } });
		if (result.kind !== "saved") throw new Error("not saved");
		// 199 applied, 1 skipped, and the 5 that were never shown still wait (not 4: the 201st is not pulled in).
		expect(result.applied).toMatchObject({ applied: 199, skipped: 1, rest: 5 });
		expect(await count("SELECT id FROM entries WHERE merchant = 'Windowed Crypt'")).toBe(199);
		expect((await entryRow("wd-027"))?.merchant).toBeNull();
		expect(await count("SELECT id FROM entries WHERE note LIKE 'WINDOWED CRYPT%' AND merchant IS NULL")).toBe(
			6,
		);
	});
});
