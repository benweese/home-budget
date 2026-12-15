import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { addDays, parseIsoDate } from "@home-budget/core";
import { flagWriteAnswerSchema, flagsViewSchema } from "@home-budget/core/wire";
import { call, seedApi, sql, type Who } from "./helpers.ts";

seedApi();

// A Member asks the admin to update the recurring amount behind a price that went up (MR-282). The seed's today is Thu 2026-12-03.
const TODAY = parseIsoDate("2026-12-03");
const ago = (days: number): string => addDays(TODAY, -days);

let n = 0;
async function charge(date: string, cents: number, note: string, recurringId: string): Promise<string> {
	n += 1;
	const id = `ask-test-${String(n).padStart(3, "0")}`;
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, recurring_id, scheduled_date, created_at, updated_at)
		 VALUES ('${id}', '${date}', -${String(cents)}, 'posted', 'typed', 1, '${note}', 'gomez', 'gomez', '${recurringId}', '${date}', '2026-12-01T12:00:00Z', '2026-12-01T12:00:00Z')`,
	);
	return id;
}

let counter = 0;
const requestId = (): string => `ask-request-${String((counter += 1)).padStart(4, "0")}`;
const post = (path: string, as: Who, body: unknown) => call(path, { as, method: "POST", body });
const read = async (as: Who) => {
	const res = await call("/api/flags", { as });
	expect(res.status).toBe(200);
	return flagsViewSchema.parse(await res.json());
};
const priceFlag = async (as: Who) => (await read(as)).flags.find((f) => f.rule === "price-up");
const ask = async (as: Who, flagId: string, id = requestId()) => {
	const res = await post("/api/flags/ask", as, { flagId, requestId: id });
	expect(res.status).toBe(200);
	return flagWriteAnswerSchema.parse(await res.json());
};
const count = async (table: string, where = "1 = 1"): Promise<number> => {
	const { results } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).all();
	return Number(results.at(0)?.n);
};

async function plantPriceUp(): Promise<string> {
	await sql(
		`INSERT INTO recurring (id, name, amount_cents, kind, unit, every, day_of_month, last_day, start_date, shift, created_at, subkind)
		 VALUES ('ask-gazette', 'Gargoyle Gazette', -999, 'fixed', 'month', 1, 2, 0, '2026-01-01', 'none', '2026-01-01T00:00:00Z', 'subscription')`,
	);
	await charge(ago(31), 999, "Gargoyle Gazette", "ask-gazette");
	await charge(ago(1), 1_299, "Gargoyle Gazette", "ask-gazette");
	const flag = await priceFlag("gomez");
	if (flag === undefined) throw new Error("The price flag was not raised.");
	return flag.id;
}

describe("POST /api/flags/ask", () => {
	test("a Member asks once: one row, one audit line saying who and when, and both people see who asked", async () => {
		const flagId = await plantPriceUp();
		expect((await priceFlag("gomez"))?.asked).toBeUndefined();
		const rows = await count("flag_asks");
		const audits = await count("audit_log", "table_name = 'flag_asks'");
		expect(await ask("morticia", flagId)).toEqual({ kind: "done", flagId, repeat: false });
		expect(await count("flag_asks")).toBe(rows + 1);
		expect(await count("audit_log", "table_name = 'flag_asks'")).toBe(audits + 1);
		const { results } = await env.DB.prepare(
			"SELECT actor_id, action, record_id, before, after FROM audit_log WHERE table_name = 'flag_asks' ORDER BY id DESC LIMIT 1",
		).all();
		expect(results.at(0)).toMatchObject({
			actor_id: "morticia",
			action: "ask",
			record_id: flagId,
			before: null,
		});
		expect(String(results.at(0)?.after)).not.toMatch(/Gargoyle|1299|12\.99/);
		expect((await priceFlag("gomez"))?.asked).toEqual({ byName: "Morticia", byYou: false });
		expect((await priceFlag("morticia"))?.asked).toEqual({ byName: "Morticia", byYou: true });
	});

	test("no duplicates: the same press again, or a second press with a new id, writes nothing and still says done", async () => {
		const flagId = (await priceFlag("gomez"))?.id ?? "";
		const rows = await count("flag_asks");
		const audits = await count("audit_log", "table_name = 'flag_asks'");
		expect(await ask("morticia", flagId)).toEqual({ kind: "done", flagId, repeat: true });
		expect(await count("flag_asks")).toBe(rows);
		expect(await count("audit_log", "table_name = 'flag_asks'")).toBe(audits);
	});

	test("a request id used for another flag is a 409", async () => {
		const flagId = (await priceFlag("gomez"))?.id ?? "";
		await sql(
			`INSERT INTO flag_asks (request_id, flag_id, asked_by, at) VALUES ('ask-request-used1', 'flag-price-up-aaaaaaaaaaa', 'morticia', '2026-12-03T10:00:00.000Z')`,
		);
		const res = await post("/api/flags/ask", "morticia", { flagId, requestId: "ask-request-used1" });
		expect(res.status).toBe(409);
		// The same id and flag, by the person who used it, is a repeat.
		const again = await post("/api/flags/ask", "morticia", {
			flagId: "flag-price-up-aaaaaaaaaaa",
			requestId: "ask-request-used1",
		});
		expect(flagWriteAnswerSchema.parse(await again.json())).toEqual({
			kind: "done",
			flagId: "flag-price-up-aaaaaaaaaaa",
			repeat: true,
		});
	});

	test("the admin is refused (403) and nothing is written: the update is theirs to press", async () => {
		const flagId = (await priceFlag("gomez"))?.id ?? "";
		const rows = await count("flag_asks");
		const res = await post("/api/flags/ask", "gomez", { flagId, requestId: requestId() });
		expect(res.status).toBe(403);
		expect(await count("flag_asks")).toBe(rows);
	});

	test("a flag nothing raises, and a flag of another kind, answer unknown and write nothing", async () => {
		const rows = await count("flag_asks");
		const view = await read("morticia");
		const other = view.flags.find((f) => f.rule !== "price-up");
		for (const flagId of ["flag-price-up-00000000000", other?.id ?? "flag-missing-bill-0000000"]) {
			const answer = await ask("morticia", flagId);
			expect(answer.kind).toBe("unknown");
		}
		expect(await count("flag_asks")).toBe(rows);
	});

	test("takes only a flag id and a request id, and needs a login", async () => {
		const flagId = (await priceFlag("gomez"))?.id ?? "";
		expect(
			(await post("/api/flags/ask", "morticia", { flagId, requestId: requestId(), extra: 1 })).status,
		).toBe(400);
		expect(
			(await post("/api/flags/ask", "morticia", { flagId: "nope", requestId: requestId() })).status,
		).toBe(400);
		expect(
			(await call("/api/flags/ask", { method: "POST", body: { flagId, requestId: requestId() } })).status,
		).toBe(401);
	});

	test("an ask stays after the admin answers the flag, and the answered flag is simply hidden", async () => {
		const flagId = (await priceFlag("gomez"))?.id ?? "";
		const res = await post("/api/flags/dismiss", "gomez", { flagId, requestId: requestId() });
		expect(res.status).toBe(200);
		expect(await priceFlag("morticia")).toBeUndefined();
		expect(await count("flag_asks", `flag_id = '${flagId}'`)).toBe(1);
	});
});
