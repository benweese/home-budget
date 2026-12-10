import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { VARY_ENTRY_LIMIT, addDays, parseIsoDate } from "@home-budget/core";
import { aliasSaveResultSchema, aliasesSnapshotSchema } from "@home-budget/core/wire";
import { varyingEntries } from "../../src/api/aliases-data.ts";
import { loadHousehold } from "../../src/api/load.ts";
import { privacyFor } from "../../src/api/privacy.ts";
import { createDb } from "../../src/db/index.ts";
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

const AT = "2026-12-01T12:00:00.000Z";
const posted = (id: string, date: string, cents: number, merchant: string | null, over = "") =>
	sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, merchant, created_at, updated_at${over === "" ? "" : ", private_by"})
		 VALUES ('${id}', '${date}', ${String(-cents)}, 'posted', 'bank', 1, 'Bat Bazaar line', 'household', ${merchant === null ? "NULL" : `'${merchant}'`}, '${AT}', '${AT}'${over === "" ? "" : `, '${over}'`})`,
	);

describe("what each store's amounts did, for every alias (MR-211)", () => {
	test("a store with an alias gets numbers with no switch: posted money out of that merchant in the last six months, a Private line and another person's private envelope left out", async () => {
		const withAlias = await saved({ match: "Crow Cart", merchant: "Crow Cart Foods" });
		const plain = await saved({ match: "Crow Plain", merchant: "Crow Plain Foods" });
		expect(withAlias.kind === "saved" && plain.kind === "saved").toBe(true);
		const aliasId = withAlias.kind === "saved" ? withAlias.id : "";
		await posted("cc-1", "2026-12-02", 8_000, "Crow Cart Foods");
		await posted("cc-2", "2026-11-20", 12_000, "Crow Cart Foods");
		await posted("cc-3", "2026-10-05", 10_000, "crow cart foods");
		await posted("cc-old", "2026-05-05", 99_000, "Crow Cart Foods");
		// The first day of the oldest month counted is inside the window.
		await posted("cc-edge", "2026-07-01", 6_000, "Crow Cart Foods");
		await posted("cc-secret", "2026-12-02", 77_000, "Crow Cart Foods", "morticia");
		await posted("cc-nobody", "2026-12-02", 44_000, "Crow Nobody Foods");
		await sql(
			`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at)
			 VALUES ('crow-secret', 'Crow surprise', 'crowsurprise', 'budget', 'custom', '2026-12-01', '2026-12-31', 15000, 1, 0, 'morticia', '2026-12-01T00:00:00Z')`,
		);
		await posted("cc-private-env", "2026-12-02", 66_000, "Crow Cart Foods");
		// A note that names another person's private envelope by its tag keeps the line out, as a part would.
		await posted("cc-tagged", "2026-12-02", 33_000, "Crow Cart Foods");
		await sql("UPDATE entries SET note = 'Treat #crowsurprise' WHERE id = 'cc-tagged'");
		await sql(
			"INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('cc-private-env', 0, 'crow-secret', 66000)",
		);
		const snap = await snapshot();
		const store = snap.varying?.find((v) => v.aliasId === aliasId);
		expect(store?.recent.map((r) => [r.entryId, r.cents])).toEqual([
			["cc-1", 8_000],
			["cc-2", 12_000],
			["cc-3", 10_000],
			["cc-edge", 6_000],
		]);
		expect(store?.typicalCents).toBe(9_000);
		expect(store?.months.at(-1)?.totalCents).toBe(8_000);
		// The other alias has no posted spending yet, so it has no numbers; a merchant with no alias is not tracked.
		expect(snap.varying?.some((v) => v.merchant === "Crow Plain Foods")).toBe(false);
		expect(snap.varying?.some((v) => v.merchant === "Crow Nobody Foods")).toBe(false);
		expect(JSON.stringify(snap)).not.toMatch(
			/crow-secret|Crow surprise|cc-secret|cc-private-env|cc-tagged|77000|66000|33000/,
		);
	});

	test("the newest amounts come first by date, then id, whatever order the rows were loaded in, and a store is capped", async () => {
		const household = await loadHousehold(createDb(env.DB));
		const template = household.entries.find((e) => e.id === "cc-1");
		if (template === undefined) throw new Error("the first test seeds cc-1");
		const day = parseIsoDate("2026-12-03");
		const make = (id: string, date: string) => ({ ...template, id, date: parseIsoDate(date) });
		const aliases = [{ id: "alias-x", match: "Crow Cart", merchant: "Crow Cart Foods", notes: "" }];
		const entries = [
			make("o-b", "2026-12-01"),
			make("o-a", "2026-12-01"),
			make("o-new", "2026-12-02"),
			make("o-old", "2026-11-01"),
		];
		const order = (list: typeof entries) =>
			varyingEntries(
				{ ...household, entries: list },
				privacyFor(household, { id: "gomez", name: "Gomez", role: "admin" }),
				aliases,
				day,
			).map((e) => e.id);
		const expected = ["o-new", "o-b", "o-a", "o-old"];
		expect(order(entries)).toEqual(expected);
		// A store with no name is never tracked, even by an entry with no name.
		expect(
			varyingEntries(
				{ ...household, entries: [{ ...template, merchant: "" }] },
				privacyFor(household, { id: "gomez", name: "Gomez", role: "admin" }),
				[{ id: "alias-blank", match: "x", merchant: "", notes: "" }],
				day,
			),
		).toEqual([]);
		expect(order([...entries].reverse())).toEqual(expected);
		expect(
			order([entries[3] ?? template, entries[1] ?? template, entries[2] ?? template, entries[0] ?? template]),
		).toEqual(expected);
		// More than the cap for one store: the newest are kept, the oldest dropped.
		const many = Array.from({ length: VARY_ENTRY_LIMIT + 5 }, (_, i) =>
			make(`m-${String(i).padStart(4, "0")}`, addDays(day, -(i % 150)).toString()),
		);
		const kept = order(many);
		expect(kept).toHaveLength(VARY_ENTRY_LIMIT);
		expect(kept.at(0)).toBe("m-0300");
		// The five oldest (the last day, the day before it and the one before that) are the ones dropped.
		expect(kept).toContain("m-0297");
		for (const gone of ["m-0149", "m-0299", "m-0148", "m-0298", "m-0147"]) expect(kept).not.toContain(gone);
	});

	test("the numbers are sent by the page's own read only: saves and the apply questions never carry them", async () => {
		const res = await call("/api/aliases/apply-preview", {
			as: "gomez",
			method: "POST",
			body: { match: "Crow Cart", merchant: "Crow Cart Foods", cardPayment: false, notes: "" },
		});
		expect(res.status).toBe(200);
		expect(JSON.stringify(await res.json())).not.toContain("varying");
		const result = await saved({ match: "Crow Cart Two", merchant: "Crow Cart Foods" });
		expect(JSON.stringify(result)).not.toContain("varying");
	});

	test("a store with an alias and nothing posted in the six months has no numbers", async () => {
		const made = await saved({ match: "Empty Larder", merchant: "Empty Larder Foods" });
		const id = made.kind === "saved" ? made.id : "";
		expect((await snapshot()).varying?.some((v) => v.aliasId === id)).toBe(false);
	});

	test("a Member cannot read the page's data", async () => {
		expect((await call("/api/aliases/snapshot", { as: "morticia" })).status).toBe(403);
	});
});

describe("Reconcile reads an amount that differs as it always did", () => {
	test("a line whose amount the bank changed carries no history, at a store with an alias or not", async () => {
		await saved({ match: "Fox Foods", merchant: "Fox Foods Market" });
		await posted("fx-1", "2026-11-28", 9_000, "Fox Foods Market");
		await posted("fx-2", "2026-11-21", 11_000, "Fox Foods Market");
		await posted("fx-3", "2026-11-14", 10_000, "Fox Foods Market");
		await sql(
			`INSERT INTO entries (id, date, amount_cents, previous_amount_cents, status, source, confirmed, note, owner, merchant, created_at, updated_at)
			 VALUES ('fx-differs', '2026-12-02', -12400, -10000, 'posted', 'bank', 1, 'Differs line', 'household', 'Fox Foods Market', '${AT}', '${AT}')`,
		);
		const res = await call("/api/reconcile", { as: "gomez" });
		expect(res.status).toBe(200);
		const body: { needsAdmin: { amountDiffers: { id: string }[] } } = await res.json();
		const line = body.needsAdmin.amountDiffers.find((e) => e.id === "fx-differs");
		expect(line).toBeDefined();
		expect(JSON.stringify(line)).not.toMatch(/varying|priorCents/);
	});
});
