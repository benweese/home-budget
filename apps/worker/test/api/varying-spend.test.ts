import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { aliasSaveResultSchema, aliasesSnapshotSchema } from "@home-budget/core/wire";
import { call, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03.
let made = 0;
const requestId = (): string => `vary-request-${String(++made).padStart(4, "0")}`;

const post = (as: Who, body: unknown) => call("/api/aliases", { as, method: "POST", body });
const saved = async (body: object) => {
	const res = await post("gomez", { requestId: requestId(), cardPayment: false, notes: "", ...body });
	expect(res.status).toBe(200);
	return aliasSaveResultSchema.parse(await res.json());
};
const snapshot = async () => {
	const res = await call("/api/aliases/snapshot", { as: "gomez" });
	expect(res.status).toBe(200);
	return aliasesSnapshotSchema.parse(await res.json());
};
const rows = async (query: string): Promise<Record<string, unknown>[]> =>
	(await env.DB.prepare(query).all()).results;

const AT = "2026-12-01T12:00:00.000Z";
const posted = (id: string, date: string, cents: number, merchant: string | null, over = "") =>
	sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, merchant, created_at, updated_at${over === "" ? "" : ", private_by"})
		 VALUES ('${id}', '${date}', ${String(-cents)}, 'posted', 'bank', 1, 'Bat Bazaar line', 'household', ${merchant === null ? "NULL" : `'${merchant}'`}, '${AT}', '${AT}'${over === "" ? "" : `, '${over}'`})`,
	);

describe("the amount is different every time: saving it (MR-210)", () => {
	test("a new alias can be marked, the flag is stored as 1 and the snapshot sends it only when true", async () => {
		const result = await saved({ match: "Bat Bazaar", merchant: "Bat Bazaar Market", varies: true });
		expect(result.kind).toBe("saved");
		const id = result.kind === "saved" ? result.id : "";
		expect((await rows(`SELECT varies FROM aliases WHERE id = '${id}'`))[0]?.varies).toBe(1);
		const row = (await snapshot()).aliases.find((a) => a.id === id);
		expect(row?.varies).toBe(true);
		const other = (await snapshot()).aliases.find((a) => a.id === "alias-001");
		expect(other && "varies" in other).toBe(false);
	});

	test("unticking writes 0 again; a save that never mentions it is the same as unticked; each change leaves an audit line with the flag", async () => {
		const first = await saved({ match: "Moth Mart", merchant: "Moth Mart Foods", varies: true });
		const id = first.kind === "saved" ? first.id : "";
		const off = await saved({ id, match: "Moth Mart", merchant: "Moth Mart Foods", varies: false });
		expect(off.kind).toBe("saved");
		expect((await rows(`SELECT varies FROM aliases WHERE id = '${id}'`))[0]?.varies).toBe(0);
		const on = await saved({ id, match: "Moth Mart", merchant: "Moth Mart Foods", varies: true });
		expect(on.kind).toBe("saved");
		const absent = await saved({ id, match: "Moth Mart", merchant: "Moth Mart Foods" });
		expect(absent.kind).toBe("saved");
		expect((await rows(`SELECT varies FROM aliases WHERE id = '${id}'`))[0]?.varies).toBe(0);
		const lines = await rows(
			`SELECT json_extract(before, '$.varies') AS b, json_extract(after, '$.varies') AS a FROM audit_log WHERE table_name = 'aliases' AND record_id = '${id}' ORDER BY id`,
		);
		expect(lines.map((l) => [l.b, l.a])).toEqual([
			[null, 1],
			[1, 0],
			[0, 1],
			[1, 0],
		]);
	});

	test("the same request id with the flag changed is a conflict, and a repeat writes once", async () => {
		const id = requestId();
		const body = {
			requestId: id,
			cardPayment: false,
			notes: "",
			match: "Owl Outlet",
			merchant: "Owl Outlet Foods",
			varies: true,
		};
		const a = await post("gomez", body);
		const b = await post("gomez", body);
		expect(a.status).toBe(200);
		expect(await b.json()).toEqual(await a.clone().json());
		const changed = await post("gomez", { ...body, varies: false });
		expect(changed.status).toBe(409);
	});

	test("a Member cannot save it", async () => {
		const res = await post("morticia", {
			requestId: requestId(),
			cardPayment: false,
			notes: "",
			match: "Rat Roost",
			merchant: "Rat Roost Foods",
			varies: true,
		});
		expect(res.status).toBe(403);
	});

	test("a body whose varies is not a boolean is refused", async () => {
		const res = await post("gomez", {
			requestId: requestId(),
			cardPayment: false,
			notes: "",
			match: "Rat Roost",
			merchant: "Rat Roost Foods",
			varies: "yes",
		});
		expect(res.status).toBe(400);
	});
});

describe("the marked stores' numbers (MR-211)", () => {
	test("only marked stores get numbers; posted money out of that merchant in the last six months; a Private line and another person's private envelope are left out", async () => {
		const marked = await saved({ match: "Crow Cart", merchant: "Crow Cart Foods", varies: true });
		const plain = await saved({ match: "Crow Plain", merchant: "Crow Plain Foods" });
		expect(marked.kind === "saved" && plain.kind === "saved").toBe(true);
		const markedId = marked.kind === "saved" ? marked.id : "";
		await posted("cc-1", "2026-12-02", 8_000, "Crow Cart Foods");
		await posted("cc-2", "2026-11-20", 12_000, "Crow Cart Foods");
		await posted("cc-3", "2026-10-05", 10_000, "crow cart foods");
		await posted("cc-old", "2026-05-05", 99_000, "Crow Cart Foods");
		await posted("cc-other", "2026-12-02", 55_000, "Crow Plain Foods");
		await posted("cc-secret", "2026-12-02", 77_000, "Crow Cart Foods", "morticia");
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('crow-secret', 'Crow surprise', 'crowsurprise', 'budget', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`,
		);
		await posted("cc-private-env", "2026-12-02", 66_000, "Crow Cart Foods");
		await sql(
			"INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('cc-private-env', 0, 'crow-secret', 66000)",
		);
		const snap = await snapshot();
		expect(snap.varying?.map((v) => v.aliasId)).toContain(markedId);
		expect(snap.varying?.some((v) => v.merchant === "Crow Plain Foods")).toBe(false);
		const store = snap.varying?.find((v) => v.aliasId === markedId);
		expect(store?.recent.map((r) => [r.entryId, r.cents])).toEqual([
			["cc-1", 8_000],
			["cc-2", 12_000],
			["cc-3", 10_000],
		]);
		expect(store?.typicalCents).toBe(10_000);
		expect(store?.months.at(-1)?.totalCents).toBe(8_000);
		expect(JSON.stringify(snap)).not.toMatch(
			/crow-secret|Crow surprise|cc-secret|cc-private-env|77000|66000/,
		);
	});

	test("the numbers are sent by the page's own read only: saves and the apply questions never carry them", async () => {
		const res = await call("/api/aliases/apply-preview", {
			as: "gomez",
			method: "POST",
			body: { match: "Crow Cart", merchant: "Crow Cart Foods", cardPayment: false, varies: true, notes: "" },
		});
		expect(res.status).toBe(200);
		expect(JSON.stringify(await res.json())).not.toContain("varying");
	});

	test("a store with nothing posted still gets its (empty) numbers", async () => {
		const made = await saved({ match: "Empty Larder", merchant: "Empty Larder Foods", varies: true });
		const id = made.kind === "saved" ? made.id : "";
		const store = (await snapshot()).varying?.find((v) => v.aliasId === id);
		expect(store).toMatchObject({ count: 0, recent: [], typicalCents: null });
		expect(store?.months).toHaveLength(6);
	});
});

describe("Reconcile: the difference at a marked store (MR-210)", () => {
	const differs = (id: string, cents: number, prev: number, merchant: string) =>
		sql(
			`INSERT INTO entries (id, date, amount_cents, previous_amount_cents, status, source, confirmed, note, owner, merchant, created_at, updated_at)
			 VALUES ('${id}', '2026-12-02', ${String(-cents)}, ${String(-prev)}, 'posted', 'bank', 1, 'Differs line', 'household', '${merchant}', '${AT}', '${AT}')`,
		);

	test("the line carries the store's earlier amounts, newest first, leaving itself out; other lines carry none", async () => {
		await saved({ match: "Fox Foods", merchant: "Fox Foods Market", varies: true });
		await posted("fx-1", "2026-11-28", 9_000, "Fox Foods Market");
		await posted("fx-2", "2026-11-21", 11_000, "Fox Foods Market");
		await posted("fx-3", "2026-11-14", 10_000, "Fox Foods Market");
		await posted("fx-later", "2026-12-03", 1_000, "Fox Foods Market");
		await differs("fx-differs", 12_400, 10_000, "Fox Foods Market");
		await differs("fx-plain", 12_400, 10_000, "Unmarked Store");
		const res = await call("/api/reconcile", { as: "gomez" });
		expect(res.status).toBe(200);
		const body: { needsAdmin: { amountDiffers: { id: string; varying?: unknown }[] } } = await res.json();
		const byId = new Map(body.needsAdmin.amountDiffers.map((e) => [e.id, e]));
		expect(byId.get("fx-differs")?.varying).toEqual({
			merchant: "Fox Foods Market",
			priorCents: [9_000, 11_000, 10_000],
		});
		expect(byId.get("fx-plain") && "varying" in (byId.get("fx-plain") ?? {})).toBe(false);
	});

	test("a Member is refused before anything is read", async () => {
		expect((await call("/api/reconcile", { as: "morticia" })).status).toBe(403);
	});
});
