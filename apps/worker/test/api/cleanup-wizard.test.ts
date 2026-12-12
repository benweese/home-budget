import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, test } from "vitest";
import { cleanupWizardSnapshotSchema } from "@home-budget/core/wire";
import { call, refused, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

const SURPRISE_ENVELOPE = `INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
	VALUES ('surprise', 'Fester surprise', 'surprise', 'budget', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`;

const entry = (
	id: string,
	note: string,
	over: { date?: string; source?: string; envelope?: string; privateBy?: string; archived?: boolean } = {},
) =>
	sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, private_by, created_at, updated_at, archived_at)
		 VALUES ('${id}', '${over.date ?? "2026-12-01"}', -2000, 'posted', '${over.source ?? "bank"}', 0, '${note}', 'household',
		 ${over.privateBy === undefined ? "NULL" : `'${over.privateBy}'`}, '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z',
		 ${over.archived === true ? "'2026-12-02T12:00:00.000Z'" : "NULL"})`,
	).then(() =>
		over.envelope === undefined
			? undefined
			: sql(
					`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, '${over.envelope}', 2000)`,
				),
	);

beforeAll(async () => {
	await sql(SURPRISE_ENVELOPE);
	// Three lines no alias catches (one of them with a digit run, one with a #tag), the first name's lines on different days.
	await entry("cw-1", "WITCH HAZEL APOTHECARY #1201", { date: "2026-12-02" });
	await entry("cw-2", "WITCH HAZEL APOTHECARY #1188", { date: "2026-11-20" });
	await entry("cw-3", "WITCH HAZEL APOTHECARY #1100 #weekend", { date: "2026-11-02" });
	await entry("cw-4", "CAULDRON AND CO", { date: "2026-12-01" });
	// Not read: typed by hand, archived, older than a year, changed by a person since.
	await entry("cw-typed", "BIRTHDAY GIFT SHOP", { source: "typed" });
	await entry("cw-gone", "ARCHIVED ABBEY", { archived: true });
	await entry("cw-old", "ANCIENT ARMOURY", { date: "2025-11-01" });
	// The day exactly 365 days back is read, the day before it is not (today is 2026-12-03).
	await entry("cw-edge", "EDGE EMPORIUM", { date: "2025-12-03" });
	await entry("cw-over", "OVER EMPORIUM", { date: "2025-12-02" });
	await entry("cw-edited", "RENAMED BY HAND");
	await sql(
		`INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id, before, after) VALUES ('2026-12-02T12:00:00.000Z', 'person', 'gomez', 'update', 'entries', 'cw-edited', NULL, '{"what":"Edited on the Lynx Ledger."}')`,
	);
	// Another person's private business: by envelope, by a tag in the note, and a charge ticked Private.
	await entry("cw-s1", "SECRET SURPRISE BAKERY", { envelope: "surprise" });
	await entry("cw-s2", "SECRET SURPRISE BAKERY", { envelope: "surprise" });
	await entry("cw-s3", "SECRET SURPRISE BAKERY #surprise");
	await entry("cw-s4", "SECRET SURPRISE BAKERY", { privateBy: "morticia" });
	// The Admin's own private envelope is his to see.
	await entry("cw-t1", "TRAIN HOBBY DEPOT", { envelope: "trains" });
});

const get = (as: Who) => call("/api/aliases/cleanup-wizard", { as });
const read = async (as: Who = "gomez") => {
	const res = await get(as);
	expect(res.status).toBe(200);
	return cleanupWizardSnapshotSchema.parse(await res.json());
};

describe("GET /api/aliases/cleanup-wizard", () => {
	test("a Member is refused (403), nobody is a 401, and neither reads a row", async () => {
		expect(await refused(await get("morticia"))).toMatchObject({ status: 403, code: "forbidden" });
		expect((await get("nobody")).status).toBe(401);
	});

	test("the steps: the names no alias catches, most lines first, with the newest lines as examples", async () => {
		const snap = await read();
		const witch = snap.groups.find((g) => g.match === "WITCH HAZEL APOTHECARY");
		expect(witch).toMatchObject({ count: 3, more: 0 });
		expect(witch?.examples.map((e) => [e.date, e.text, e.amountCents])).toEqual([
			["2026-12-02", "WITCH HAZEL APOTHECARY #1201", -2_000],
			["2026-11-20", "WITCH HAZEL APOTHECARY #1188", -2_000],
			// The note's #tag is never shown.
			["2026-11-02", "WITCH HAZEL APOTHECARY #1100", -2_000],
		]);
		expect(snap.groups.at(0)?.id).toBe(witch?.id);
		expect(snap.groups.some((g) => g.match === "CAULDRON AND CO")).toBe(true);
	});

	test("it says where the read starts: 365 days back, the edge day in and the day before it out", async () => {
		const snap = await read();
		expect(snap).toMatchObject({ since: "2025-12-03", truncated: false });
		expect(snap.groups.some((g) => g.match === "EDGE EMPORIUM")).toBe(true);
		expect(JSON.stringify(snap)).not.toContain("OVER EMPORIUM");
	});

	test("typed, archived, old and hand-changed entries are not read", async () => {
		const text = JSON.stringify(await read());
		for (const left of ["BIRTHDAY", "ARCHIVED", "ANCIENT", "RENAMED"]) expect(text).not.toContain(left);
	});

	test("another person's private business is no step, no count and no example, for the Admin too", async () => {
		const snap = await read();
		const text = JSON.stringify(snap);
		expect(text).not.toMatch(/SECRET|BAKERY|surprise/i);
		expect(snap.groups.find((g) => g.name.includes("SECRET"))).toBeUndefined();
		// His own private envelope's line is his to see.
		expect(snap.groups.some((g) => g.match === "TRAIN HOBBY DEPOT")).toBe(true);
	});

	test("the places to pick from are the aliases' names, once each", async () => {
		const snap = await read();
		expect(snap.merchants.map((m) => m.name)).toEqual([
			"Cash",
			"Crypt Card",
			"Graveside Fuel",
			"Graveside Grocer",
			"Hemlock & Co.",
			"Model Rail Emporium",
			"The Raven's Roost",
		]);
		expect(snap.merchants.find((m) => m.name === "Cash")?.aliasId).toBe("alias-007");
	});

	test("it writes nothing", async () => {
		const before = await env.DB.prepare(
			"SELECT (SELECT COUNT(*) FROM aliases) a, (SELECT COUNT(*) FROM audit_log) l",
		).first();
		await read();
		const after = await env.DB.prepare(
			"SELECT (SELECT COUNT(*) FROM aliases) a, (SELECT COUNT(*) FROM audit_log) l",
		).first();
		expect(after).toEqual(before);
	});
});
