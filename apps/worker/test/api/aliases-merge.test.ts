import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import {
	aliasMergePreviewResultSchema,
	aliasMergeResultSchema,
	aliasesSnapshotSchema,
	type AliasMergePreviewResult,
	type AliasMergeResult,
} from "@home-budget/core/wire";
import { persistAliasMerge } from "../../src/api/alias-merge-writes.ts";
import { createDb } from "../../src/db/index.ts";
import { call, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03 and the test clock's moment is 15:00 UTC that day.
const ASKED = "2026-12-03T15:00:00.000Z";
const AT = "2026-11-20T12:00:00.000Z";
let made = 0;
const requestId = (): string => `merge-request-${String(++made).padStart(4, "0")}`;

const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;
const one = async (query: string): Promise<Record<string, unknown> | undefined> => (await rows(query)).at(0);
const count = async (query: string): Promise<number> => {
	const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM (${query})`).first<{ n: number }>();
	return row?.n ?? -1;
};

const alias = (
	id: string,
	match: string,
	merchant: string,
	over: { envelope?: string; owner?: string } = {},
): Promise<unknown> =>
	sql(
		`INSERT INTO aliases (id, match, merchant, envelope_id, owner, card_payment, notes, created_at)
		 VALUES ('${id}', '${match}', '${merchant}', ${over.envelope === undefined ? "NULL" : `'${over.envelope}'`},
		 ${over.owner === undefined ? "NULL" : `'${over.owner}'`}, 0, '', '${AT}')`,
	);

const bankEntry = async (
	id: string,
	note: string,
	over: { date?: string; merchant?: string; confirmed?: boolean; updatedAt?: string } = {},
): Promise<void> => {
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, merchant, created_at, updated_at)
		 VALUES ('${id}', '${over.date ?? "2026-11-20"}', -2000, 'posted', 'bank', ${over.confirmed === true ? "1" : "0"},
		 '${note}', 'household', ${over.merchant === undefined ? "NULL" : `'${over.merchant}'`}, '${AT}', '${over.updatedAt ?? AT}')`,
	);
};

const entryRow = async (id: string) =>
	one(
		`SELECT merchant, owner, updated_at, (SELECT envelope_id FROM entry_parts WHERE entry_id = '${id}' AND position = 0) AS envelope FROM entries WHERE id = '${id}'`,
	);
const aliasRow = (id: string) =>
	one(`SELECT merchant, envelope_id, owner, archived_at, match FROM aliases WHERE id = '${id}'`);

const merge = (as: Who, body: unknown) => call("/api/aliases/merge", { as, method: "POST", body });
const mergePreview = (as: Who, body: unknown) =>
	call("/api/aliases/merge-preview", { as, method: "POST", body });

const REQUEST = {
	ids: ["fm-1", "fm-2", "fm-3", "fm-4"],
	keepId: "fm-1",
	merchant: "Funko",
	envelopeId: "shopping",
	owner: "gomez",
	removeCovered: true,
} as const;

const mergeOf = async (body: object = {}): Promise<AliasMergeResult> => {
	const res = await merge("gomez", { ...REQUEST, requestId: requestId(), ...body });
	expect(res.status).toBe(200);
	return aliasMergeResultSchema.parse(await res.json());
};
const previewOf = async (body: object = {}): Promise<AliasMergePreviewResult> => {
	const res = await mergePreview("gomez", { ...REQUEST, ...body });
	expect(res.status).toBe(200);
	return aliasMergePreviewResultSchema.parse(await res.json());
};

const setup = async (suffix: string): Promise<Record<string, string>> => {
	// Four rows of one company with their own ids, so each test starts from its own rows.
	const id = (n: number): string => `fm-${String(n)}${suffix === "" ? "" : `-${suffix}`}`;
	const word = suffix === "" ? "Funko" : `Funko${suffix}`;
	await alias(id(1), word, `${word} Pop`, { envelope: "groceries", owner: "morticia" });
	await alias(id(2), `${word} Pop`, word, { envelope: "groceries", owner: "morticia" });
	await alias(id(3), `${word} LLC`, `${word} LLC`);
	await alias(id(4), `FNK${suffix}*Pop`, `FNK${suffix} Pop`);
	return { a: id(1), b: id(2), c: id(3), d: id(4), word };
};

describe("who may merge", () => {
	test("a Member is refused (403) before the body is read, and nobody is a 401", async () => {
		for (const send of [merge, mergePreview]) {
			expect(await refused(await send("morticia", "not even json"))).toMatchObject({
				status: 403,
				code: "forbidden",
			});
			expect((await send("nobody", { ...REQUEST })).status).toBe(401);
		}
	});

	test("a body that isn't a merge is a 400", async () => {
		expect((await merge("gomez", { ...REQUEST, requestId: requestId(), extra: 1 })).status).toBe(400);
		expect((await mergePreview("gomez", { ...REQUEST, requestId: "no" })).status).toBe(400);
	});
});

describe("POST /api/aliases/merge", () => {
	test("refuses in core's words and writes nothing; a row that is gone is `gone`", async () => {
		await setup("");
		const before = await count("SELECT id FROM audit_log");
		expect(await mergeOf({ ids: ["fm-1"] })).toMatchObject({
			kind: "refused",
			first: "ids",
			errors: { ids: "Pick at least 2 aliases to merge." },
		});
		expect(await mergeOf({ merchant: "" })).toMatchObject({ kind: "refused", first: "merchant" });
		expect(await mergeOf({ envelopeId: "nope" })).toMatchObject({ kind: "refused", first: "envelope" });
		expect(await mergeOf({ ids: ["fm-1", "fm-gone"] })).toMatchObject({ kind: "gone" });
		expect(await count("SELECT id FROM audit_log")).toBe(before);
		expect((await aliasRow("fm-1"))?.merchant).toBe("Funko Pop");
	});

	test("renames the picked rows, archives the ones the kept words catch, and writes a line for each", async () => {
		const ids = await setup("m");
		const request = requestId();
		const before = await count("SELECT id FROM audit_log");
		const result = await mergeOf({
			requestId: request,
			ids: [ids["a"], ids["b"], ids["c"], ids["d"]],
			keepId: ids["a"],
			merchant: String(ids["word"]),
		});
		expect(result).toEqual({ kind: "merged", id: ids["a"], removed: 3, changed: 1 });
		// The kept row takes the one name and the words of the row that wasn't inside its own, as another spelling.
		expect(await aliasRow(String(ids["a"]))).toMatchObject({
			merchant: ids["word"],
			envelope_id: "shopping",
			owner: "gomez",
			archived_at: null,
			match: `${String(ids["word"])} | FNKm*Pop`,
		});
		expect(await aliasRow(String(ids["d"]))).toMatchObject({ archived_at: ASKED, merchant: "FNKm Pop" });
		// Archived: the row stays (never deleted) with the time of the merge, and its fields as they were.
		expect(await aliasRow(String(ids["b"]))).toMatchObject({ archived_at: ASKED, merchant: "Funkom" });
		expect(await aliasRow(String(ids["c"]))).toMatchObject({ archived_at: ASKED, merchant: "Funkom LLC" });
		// One line for the kept row (with the request and the answer) and one for each of the others.
		expect(await count("SELECT id FROM audit_log")).toBe(before + 4);
		const kept = await one(
			`SELECT actor_id, action, before, after FROM audit_log WHERE table_name = 'aliases' AND record_id = '${String(ids["a"])}' AND json_extract(after, '$.requestId') = '${request}'`,
		);
		expect(kept?.actor_id).toBe("gomez");
		expect(JSON.parse(String(kept?.before))).toMatchObject({ merchant: "Funkom Pop" });
		expect(JSON.parse(String(kept?.after))).toMatchObject({
			merchant: ids["word"],
			answer: result,
			merge: { ids: [ids["a"], ids["b"], ids["c"], ids["d"]], removed: [ids["b"], ids["c"], ids["d"]] },
		});
		const removedLine = await one(
			`SELECT action, before, after FROM audit_log WHERE record_id = '${String(ids["b"])}' AND table_name = 'aliases' AND action = 'archive'`,
		);
		expect(JSON.parse(String(removedLine?.after))).toEqual({
			archivedAt: ASKED,
			mergeRequestId: request,
			mergedInto: ids["a"],
		});
		expect(JSON.parse(String(removedLine?.before))).toMatchObject({ merchant: "Funkom", archivedAt: null });
		// The page's own read no longer lists the archived rows.
		const snapshot = aliasesSnapshotSchema.parse(
			await (await call("/api/aliases/snapshot", { as: "gomez" })).json(),
		);
		expect(snapshot.aliases.map((a) => a.id)).not.toContain(ids["b"]);
		expect(snapshot.aliases.map((a) => a.id)).not.toContain(ids["d"]);
		expect(snapshot.aliases.map((a) => a.id)).toContain(ids["a"]);
	});

	test("a repeat of the press gets the first answer and writes once; the same id for other changes is a 409", async () => {
		const ids = await setup("r");
		const request = requestId();
		const body = {
			requestId: request,
			ids: [ids["a"], ids["b"], ids["c"], ids["d"]],
			keepId: ids["a"],
			merchant: String(ids["word"]),
		};
		const first = await mergeOf(body);
		const lines = await count("SELECT id FROM audit_log");
		expect(await mergeOf(body)).toEqual(first);
		expect(await count("SELECT id FROM audit_log")).toBe(lines);
		const other = await merge("gomez", {
			...REQUEST,
			requestId: request,
			ids: [ids["a"], ids["b"], ids["c"], ids["d"]],
			keepId: ids["a"],
			merchant: "Funko Two",
		});
		expect(await refused(other)).toMatchObject({ status: 409, code: "conflict" });
		// A Member cannot call it at all, whatever the id.
		const stranger = await merge("morticia", { ...REQUEST, requestId: request });
		expect(stranger.status).toBe(403);
	});

	test("forty rows are merged in one write; forty-one are refused in words and nothing is written", async () => {
		const names = Array.from(
			{ length: 41 },
			(_, i) => `Borough${String.fromCharCode(97 + (i % 26))}${String(Math.floor(i / 26))} Market`,
		);
		const bulk = names.map((_, i) => `bk-${String(i)}`);
		for (const [i, name] of names.entries()) await alias(bulk.at(i) ?? "", name, `Borough ${String(i)}`);
		const before = await count("SELECT id FROM audit_log");
		const base = { merchant: "Borough Market", removeCovered: false };
		const over = await mergeOf({ ...base, ids: bulk, keepId: "bk-0" });
		expect(over).toMatchObject({ kind: "refused", first: "ids" });
		expect(await count("SELECT id FROM audit_log")).toBe(before);
		const forty = await mergeOf({ ...base, ids: bulk.slice(0, 40), keepId: "bk-0" });
		expect(forty).toMatchObject({ kind: "merged", removed: 0, changed: 40 });
		expect(await count("SELECT id FROM audit_log")).toBe(before + 40);
		expect((await aliasRow("bk-39"))?.merchant).toBe("Borough Market");
		expect((await aliasRow("bk-40"))?.merchant).toBe("Borough 40");
	});

	test("with removal off, every row stays and is renamed", async () => {
		const ids = await setup("k");
		const result = await mergeOf({
			ids: [ids["a"], ids["b"], ids["c"], ids["d"]],
			keepId: ids["a"],
			merchant: String(ids["word"]),
			removeCovered: false,
		});
		expect(result).toMatchObject({ kind: "merged", removed: 0, changed: 4 });
		expect(await count(`SELECT id FROM aliases WHERE id LIKE 'fm-%-k' AND archived_at IS NULL`)).toBe(4);
		expect(await count(`SELECT id FROM aliases WHERE id LIKE 'fm-%-k' AND merchant = 'Funkok'`)).toBe(4);
	});

	test("answers `gone` when a picked row was removed since the page read it", async () => {
		const ids = await setup("g");
		await sql(`UPDATE aliases SET archived_at = '${AT}' WHERE id = '${String(ids["b"])}'`);
		const lines = await count("SELECT id FROM audit_log");
		expect(await mergeOf({ ids: [ids["a"], ids["b"], ids["c"], ids["d"]], keepId: ids["a"] })).toMatchObject({
			kind: "gone",
		});
		expect(await count("SELECT id FROM audit_log")).toBe(lines);
		expect((await aliasRow(String(ids["a"])))?.merchant).toBe("Funkog Pop");
	});
});

describe("the question before a merge: POST /api/aliases/merge-preview", () => {
	test("counts what would change, in words, and writes nothing", async () => {
		const ids = await setup("p");
		await bankEntry("mp-a", "FUNKOP POP STORE", { date: "2026-11-24", merchant: "Funkop" });
		await bankEntry("mp-b", "FNKP*POP ONLINE", { date: "2026-11-25" });
		await bankEntry("mp-locked", "FUNKOP LLC", { confirmed: true });
		await bankEntry("mp-other", "GRAVESIDE GROCER");
		const audit = await count("SELECT id FROM audit_log");
		const result = await previewOf({
			ids: [ids["a"], ids["b"], ids["c"], ids["d"]],
			keepId: ids["a"],
			merchant: String(ids["word"]),
		});
		expect(result.kind).toBe("preview");
		if (result.kind !== "preview") return;
		expect(result.asOf).toBe(ASKED);
		expect(result.count).toBe(2);
		expect(result.question).toBe("Also apply to 2 earlier entries?");
		expect(result.heldWords).toEqual(["1 locked entry keeps what the bank confirmed."]);
		expect(result.sample.join(" ")).toContain("Merchant becomes Funkop.");
		expect(await count("SELECT id FROM audit_log")).toBe(audit);
		expect((await entryRow("mp-a"))?.merchant).toBe("Funkop");
	});

	test("says what the merge would say about a bad form and about a row that is gone", async () => {
		await setup("q");
		expect(await previewOf({ ids: ["fm-1"] })).toMatchObject({ kind: "refused", first: "ids" });
		expect(await previewOf({ ids: ["fm-1", "fm-nope"] })).toMatchObject({ kind: "gone" });
	});
});

describe("a merge with an apply", () => {
	test("changes the merged rows and the earlier entries in one write, a line for each entry", async () => {
		const ids = await setup("x");
		await bankEntry("mx-a", "FUNKOX POP STORE", { date: "2026-11-24", merchant: "Funkox Old" });
		await bankEntry("mx-b", "FNKX*POP ONLINE", { date: "2026-11-25" });
		await bankEntry("mx-locked", "FUNKOX LLC", { confirmed: true });
		const body = {
			ids: [ids["a"], ids["b"], ids["c"], ids["d"]],
			keepId: ids["a"],
			merchant: String(ids["word"]),
		};
		const asked = await previewOf(body);
		if (asked.kind !== "preview") throw new Error("no preview");
		const request = requestId();
		const audit = await count("SELECT id FROM audit_log");
		const result = await mergeOf({
			...body,
			requestId: request,
			apply: { asOf: asked.asOf, count: asked.count },
		});
		expect(result).toMatchObject({
			kind: "merged",
			removed: 3,
			applied: { applied: 2, skipped: 0, rest: 0, words: "Applied to 2 entries." },
		});
		expect(await entryRow("mx-a")).toMatchObject({
			merchant: "Funkox",
			owner: "gomez",
			envelope: "shopping",
		});
		expect(await entryRow("mx-b")).toMatchObject({
			merchant: "Funkox",
			owner: "gomez",
			envelope: "shopping",
		});
		expect(await entryRow("mx-locked")).toMatchObject({ merchant: null, updated_at: AT });
		// 4 alias lines (the kept row's and three more) and one for each entry.
		expect(await count("SELECT id FROM audit_log")).toBe(audit + 4 + 2);
		const line = await one(
			`SELECT before, after FROM audit_log WHERE record_id = 'mx-a' AND json_extract(after, '$.requestId') = '${request}'`,
		);
		expect(JSON.parse(String(line?.before))).toMatchObject({ merchant: "Funkox Old" });
		expect(JSON.parse(String(line?.after))).toMatchObject({ viaAlias: ids["a"], merchant: "Funkox" });
		// A repeat says the same, and writes nothing more.
		const again = await mergeOf({
			...body,
			requestId: request,
			apply: { asOf: asked.asOf, count: asked.count },
		});
		expect(again).toEqual(result);
		expect(await count("SELECT id FROM audit_log")).toBe(audit + 6);
	});

	test("an entry that changed since the question was asked is skipped, and the answer says so", async () => {
		const ids = await setup("y");
		await bankEntry("my-a", "FUNKOY POP STORE", { date: "2026-11-24" });
		await bankEntry("my-b", "FUNKOY POP ONLINE", { date: "2026-11-25" });
		const body = {
			ids: [ids["a"], ids["b"], ids["c"], ids["d"]],
			keepId: ids["a"],
			merchant: String(ids["word"]),
		};
		const asked = await previewOf(body);
		if (asked.kind !== "preview") throw new Error("no preview");
		expect(asked.count).toBe(2);
		await sql("UPDATE entries SET updated_at = '2026-12-03T15:00:00.500Z' WHERE id = 'my-b'");
		const result = await mergeOf({
			...body,
			apply: { asOf: "2026-12-03T15:00:00.000Z", count: asked.count },
		});
		expect(result).toMatchObject({
			kind: "merged",
			applied: { applied: 1, skipped: 1, rest: 0, words: "1 applied, 1 changed meanwhile and was skipped." },
		});
		expect((await entryRow("my-a"))?.merchant).toBe("Funkoy");
		expect((await entryRow("my-b"))?.merchant).toBeNull();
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
	const fields = (merchant: string, match: string) => ({
		match,
		merchant,
		envelopeId: null,
		owner: null,
		cardPayment: false,
		varies: false,
		notes: "",
	});
	const write = (
		request: string,
		keptId: string,
		otherId: string,
		keptMatch = "Guard",
		otherMatch = "Guard Two",
	) => ({
		requestId: request,
		request: "asked",
		viewer,
		clock,
		answer: { kind: "merged", id: keptId, removed: 1, changed: 1 },
		keptId,
		rows: [
			{ id: keptId, before: fields("Old", keptMatch), after: fields("New", keptMatch), removed: false },
			{ id: otherId, before: fields("Old", otherMatch), after: fields("New", otherMatch), removed: true },
		],
	});

	test("writes nothing when a picked row isn't active any more", async () => {
		await alias("gd-1", "Guard", "Old");
		await alias("gd-2", "Guard Two", "Old");
		await sql(`UPDATE aliases SET archived_at = '${AT}' WHERE id = 'gd-2'`);
		const lines = await count("SELECT id FROM audit_log");
		expect(await persistAliasMerge(db(), write(requestId(), "gd-1", "gd-2"))).toBe(false);
		expect(await count("SELECT id FROM audit_log")).toBe(lines);
		expect((await aliasRow("gd-1"))?.merchant).toBe("Old");
	});

	test("writes nothing when a picked row was changed after it was read, so that change is not written over", async () => {
		await alias("st-1", "Stale One", "Old");
		await alias("st-2", "Stale Two", "Old");
		// Another tab edited the notes after the merge was worked out.
		await sql(`UPDATE aliases SET notes = 'Edited meanwhile' WHERE id = 'st-2'`);
		const lines = await count("SELECT id FROM audit_log");
		expect(await persistAliasMerge(db(), write(requestId(), "st-1", "st-2", "Stale One", "Stale Two"))).toBe(
			false,
		);
		expect(await count("SELECT id FROM audit_log")).toBe(lines);
		expect((await aliasRow("st-1"))?.merchant).toBe("Old");
		expect((await aliasRow("st-2"))?.archived_at).toBeNull();
		// The kept row too, and a changed Match or Card payment flag counts as a change.
		await alias("st-3", "Stale Three", "Old");
		await alias("st-4", "Stale Four", "Old");
		await sql(`UPDATE aliases SET card_payment = 1 WHERE id = 'st-3'`);
		expect(
			await persistAliasMerge(db(), write(requestId(), "st-3", "st-4", "Stale Three", "Stale Four")),
		).toBe(false);
		expect((await aliasRow("st-4"))?.archived_at).toBeNull();
	});

	test("writes nothing when the request id was used already", async () => {
		await alias("gu-1", "Guard Uno", "Old");
		await alias("gu-2", "Guard Dos", "Old");
		const request = requestId();
		expect(await persistAliasMerge(db(), write(request, "gu-1", "gu-2", "Guard Uno", "Guard Dos"))).toBe(
			true,
		);
		await alias("gu-3", "Guard Tres", "Old");
		await alias("gu-4", "Guard Cuatro", "Old");
		const lines = await count("SELECT id FROM audit_log");
		expect(await persistAliasMerge(db(), write(request, "gu-3", "gu-4", "Guard Tres", "Guard Cuatro"))).toBe(
			false,
		);
		expect(await count("SELECT id FROM audit_log")).toBe(lines);
		expect((await aliasRow("gu-3"))?.merchant).toBe("Old");
		expect((await aliasRow("gu-4"))?.archived_at).toBeNull();
	});

	test("refuses a kept row that isn't one of the rows", async () => {
		await expect(
			persistAliasMerge(db(), { ...write(requestId(), "gd-1", "gd-2"), keptId: "gd-nope" }),
		).rejects.toThrow();
	});
});
