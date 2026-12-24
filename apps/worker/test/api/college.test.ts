import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import {
	collegeAssumptionsResultSchema,
	collegeKidResultSchema,
	collegeResponseSchema,
	type CollegeAssumptionsResult,
	type CollegeKidResult,
	type CollegeResponse,
} from "@home-budget/core/wire";
import { parseIsoDate } from "@home-budget/core";
import { createDb, type Db } from "../../src/db/index.ts";
import { addKid, editKid, saveAssumptions } from "../../src/api/college-writes.ts";
import { call, refused, seedApi, type Who } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03 (15:00 UTC).
let made = 0;
const requestId = (): string => `college-request-${String(++made).padStart(4, "0")}`;

const count = async (table: string): Promise<number> =>
	(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;

/** A clock that moves a second with every write, so no two changes share a basis. */
let seconds = 0;
const later = (): string => new Date(Date.parse("2026-12-03T15:00:00Z") + ++seconds * 1000).toISOString();

const read = async (as: Who = "gomez"): Promise<CollegeResponse> => {
	const res = await call("/api/college", { as });
	expect(res.status).toBe(200);
	return collegeResponseSchema.parse(await res.json());
};

const kid = (over: object = {}) => ({
	name: "Kid A",
	birthYear: 2012,
	birthMonth: 3,
	goal: "four_year",
	balanceCents: 4_200_000,
	balanceAsOf: "2026-12-01",
	monthlyCents: 50_000,
	...over,
});

const write = async (path: string, method: string, body: unknown, as: Who = "gomez", now = later()) => {
	const res = await call(path, { as, method, body, now });
	expect(res.status).toBe(200);
	return res.json();
};
const add = async (over: object = {}, id = requestId()): Promise<CollegeKidResult> =>
	collegeKidResultSchema.parse(await write("/api/college/kids", "POST", { requestId: id, kid: kid(over) }));
const change = async (id: string, basis: string, over: object = {}, request = requestId()) =>
	collegeKidResultSchema.parse(
		await write(`/api/college/kids/${id}`, "PATCH", { requestId: request, basis, kid: kid(over) }),
	);
const remove = async (id: string, basis: string, request = requestId()) =>
	collegeKidResultSchema.parse(
		await write(`/api/college/kids/${id}/remove`, "POST", { requestId: request, basis }),
	);
const assume = async (
	basis: string,
	over: object = {},
	request = requestId(),
): Promise<CollegeAssumptionsResult> =>
	collegeAssumptionsResultSchema.parse(
		await write("/api/college/assumptions", "PUT", {
			requestId: request,
			basis,
			assumptions: {
				growthBp: 600,
				costIncreaseBp: 300,
				fourYearCents: 2_000_000,
				twoYearCents: 1_000_000,
				...over,
			},
		}),
	);

/** A press handed straight to the writer, for the races a request can't stage. */
const pressOf = (db: Db, request: string): Parameters<typeof addKid>[0] => ({
	db,
	clock: { now: new Date(later()), today: parseIsoDate("2026-12-03"), timeZone: "UTC", overridden: true },
	viewer: { id: "gomez", name: "Gomez", role: "admin" },
	requestId: request,
});

const addedId = async (over: object = {}): Promise<string> => {
	const answer = await add(over);
	if (answer.result !== "saved") throw new Error(`not saved: ${JSON.stringify(answer)}`);
	return answer.kidId;
};
const basisOf = async (id: string): Promise<string> => {
	const basis = (await read()).meta[id]?.basis;
	if (basis === undefined) throw new Error("not listed");
	return basis;
};

const auditRows = async () =>
	(
		await env.DB.prepare(
			`SELECT action, table_name, before, after FROM audit_log WHERE table_name IN ('college_kids', 'college_assumptions') ORDER BY id`,
		).all<{ action: string; table_name: string; before: string | null; after: string }>()
	).results;

describe("reading the College page", () => {
	test("starts empty with the starting assumptions, the same for both, and never for a stranger", async () => {
		for (const who of ["gomez", "morticia"] as const) {
			const d = await read(who);
			expect(d.snapshot).toEqual({
				today: "2026-12-03",
				kids: [],
				assumptions: {
					growthBp: 500,
					costIncreaseBp: 300,
					fourYearCents: 2_672_000,
					twoYearCents: 1_547_000,
					fourYearPriceYear: 2026,
					twoYearPriceYear: 2026,
				},
			});
			expect(d.canEdit).toBe(who === "gomez");
			expect(d.assumptionsBasis).toBe("none");
		}
		expect((await call("/api/college")).status).toBe(401);
	});
});

describe("who may write (MR-566)", () => {
	test("a member is refused every write before the body is read, and nothing is written", async () => {
		const writes = [
			["/api/college/kids", "POST"],
			["/api/college/kids/college-x", "PATCH"],
			["/api/college/kids/college-x/remove", "POST"],
			["/api/college/assumptions", "PUT"],
		] as const;
		for (const [path, method] of writes) {
			const res = await call(path, { as: "morticia", method, body: { not: "read" } });
			expect(res.status, path).toBe(403);
		}
		expect(await count("college_kids")).toBe(0);
		expect(await count("college_assumptions")).toBe(0);
		expect(await auditRows()).toEqual([]);
	});

	test("a body with an unknown field, or an owner of its own, is a 400", async () => {
		for (const body of [
			{ requestId: requestId(), kid: kid({ createdBy: "morticia" }) },
			{ requestId: requestId(), kid: kid({ birthDay: 3 }) },
			{ requestId: requestId(), kid: kid(), createdBy: "morticia" },
			{ requestId: "x".repeat(55), kid: kid() },
		]) {
			const answer = await refused(await call("/api/college/kids", { as: "gomez", method: "POST", body }));
			expect(answer, JSON.stringify(body)).toMatchObject({ status: 400 });
		}
		expect(await count("college_kids")).toBe(0);
	});
});

describe("a kid", () => {
	test("is added by the session's admin, listed for both, with a content-free audit line", async () => {
		const id = await addedId({ name: "  Kid   A " });
		const row = await env.DB.prepare("SELECT * FROM college_kids WHERE id = ?").bind(id).first();
		expect(row).toMatchObject({ name: "Kid A", created_by: "gomez", archived_at: null });
		for (const who of ["gomez", "morticia"] as const) {
			expect((await read(who)).snapshot.kids).toEqual([
				{
					id,
					name: "Kid A",
					birthYear: 2012,
					birthMonth: 3,
					goal: "four_year",
					balanceCents: 4_200_000,
					balanceAsOf: "2026-12-01",
					monthlyCents: 50_000,
				},
			]);
		}
		const lines = await auditRows();
		expect(lines).toHaveLength(1);
		expect(lines.at(0)).toMatchObject({ action: "create", table_name: "college_kids", before: null });
		const text = JSON.stringify(lines);
		for (const secret of ["Kid", "2012", "4200000", "50000", "birth"]) expect(text).not.toContain(secret);
	});

	test("a repeat of one press writes once; another request or person with its id is a 409", async () => {
		const request = requestId();
		const before = await count("college_kids");
		const first = await add({ name: "Kid B" }, request);
		expect(await add({ name: "Kid B" }, request)).toEqual(first);
		expect(await count("college_kids")).toBe(before + 1);
		const reused = await call("/api/college/kids", {
			as: "gomez",
			method: "POST",
			body: { requestId: request, kid: kid({ name: "Kid C" }) },
		});
		expect(await refused(reused)).toMatchObject({ status: 409, code: "conflict" });
		// Another person's repeat: the Member never gets past the admin check, so the writer is asked directly.
		await expect(
			addKid(
				{
					...pressOf(createDb(env.DB), request),
					viewer: { id: "morticia", name: "Morticia", role: "admin" },
				},
				{ ...kid({ name: "Kid B" }) },
			),
		).rejects.toMatchObject({ status: 409 });
		expect(await count("college_kids")).toBe(before + 1);
	});

	test("a mistake is answered in core's words and writes nothing", async () => {
		const before = await count("college_kids");
		expect(await add({ name: " ", birthYear: 2027 })).toMatchObject({
			result: "refused",
			first: "name",
			errors: { name: "Type a name.", birthYear: "The birth month can't be in the future." },
		});
		expect(await count("college_kids")).toBe(before);
	});

	test("is changed in place, and a change from an older read is stale", async () => {
		const id = await addedId({ name: "Kid D" });
		const basis = await basisOf(id);
		const request = requestId();
		const answer = await change(
			id,
			basis,
			{ name: "Kid E", startYear: 2031, yearCostCents: 100_000 },
			request,
		);
		expect(answer).toEqual({ result: "saved", kidId: id, message: "Saved." });
		expect((await read()).snapshot.kids.find((k) => k.id === id)).toMatchObject({
			name: "Kid E",
			startYear: 2031,
			yearCostCents: 100_000,
			yearCostPriceYear: 2026,
		});
		// The same press again: the first answer, no second line.
		const lines = (await auditRows()).length;
		expect(
			await change(id, basis, { name: "Kid E", startYear: 2031, yearCostCents: 100_000 }, request),
		).toEqual(answer);
		expect(await change(id, basis, { name: "Kid F" })).toMatchObject({ result: "stale" });
		expect((await auditRows()).length).toBe(lines);
		expect((await read()).snapshot.kids.find((k) => k.id === id)?.name).toBe("Kid E");
		// A change that leaves the optional figures blank clears them.
		await change(id, await basisOf(id), { name: "Kid E" });
		expect((await read()).snapshot.kids.find((k) => k.id === id)).not.toHaveProperty("startYear");
		expect((await read()).snapshot.kids.find((k) => k.id === id)).not.toHaveProperty("yearCostPriceYear");
		expect(await change(id, await basisOf(id), { balanceCents: -1 })).toMatchObject({
			result: "refused",
			first: "balance",
		});
	});

	test("is stale in SQL too, when the row changes between the check and the write", async () => {
		const id = await addedId({ name: "Kid G" });
		const basis = await basisOf(id);
		const db = createDb(env.DB);
		const batch = db.batch.bind(db);
		db.batch = async (statements) => {
			db.batch = batch;
			await env.DB.prepare("UPDATE college_kids SET updated_at = ? WHERE id = ?")
				.bind("2026-12-03T16:00:00.000Z", id)
				.run();
			return batch(statements);
		};
		const lines = (await auditRows()).length;
		const answer = await editKid(pressOf(db, requestId()), id, basis, kid({ name: "Kid H" }));
		expect(answer).toMatchObject({ result: "stale" });
		expect((await auditRows()).length).toBe(lines);
		expect((await read()).snapshot.kids.find((k) => k.id === id)?.name).toBe("Kid G");
	});

	test("is removed by archiving: off the list, the row kept, and gone to a later change", async () => {
		const id = await addedId({ name: "Kid I" });
		const basis = await basisOf(id);
		expect(await remove(id, "2026-01-01T00:00:00.000Z")).toMatchObject({ result: "stale" });
		const request = requestId();
		expect(await remove(id, basis, request)).toMatchObject({ result: "saved", kidId: id });
		expect(await remove(id, basis, request)).toMatchObject({ result: "saved", kidId: id });
		expect((await read()).snapshot.kids.map((k) => k.id)).not.toContain(id);
		const row = await env.DB.prepare("SELECT archived_at FROM college_kids WHERE id = ?")
			.bind(id)
			.first<{ archived_at: string | null }>();
		expect(row?.archived_at).not.toBeNull();
		expect(await change(id, basis)).toMatchObject({ result: "gone" });
		expect(await remove("college-never", basis)).toMatchObject({ result: "gone" });
	});

	test("the list holds 12, in the check and again in SQL", async () => {
		const listed = (await read()).snapshot.kids.length;
		for (let n = listed; n < 11; n += 1) await addedId();
		// Two presses at once: both pass the check, one finds the list full inside the batch.
		const db = createDb(env.DB);
		const batch = db.batch.bind(db);
		db.batch = async (statements) => {
			db.batch = batch;
			await addedId();
			return batch(statements);
		};
		const full = { result: "refused", errors: {}, first: null };
		const raced = await addKid(pressOf(db, requestId()), kid());
		expect(raced).toMatchObject(full);
		expect((await read()).snapshot.kids).toHaveLength(12);
		expect(await add()).toMatchObject(full);
		expect((await read()).snapshot.kids).toHaveLength(12);
	});
});

describe("the assumptions", () => {
	test("are saved as one row, changed in place, stale from an older read and refused out of bounds", async () => {
		expect(await assume("2026-01-01T00:00:00.000Z")).toMatchObject({ result: "stale" });
		expect(await assume("none", { growthBp: 1501 })).toMatchObject({ result: "refused", first: "growth" });
		expect(await count("college_assumptions")).toBe(0);
		const request = requestId();
		expect(await assume("none", {}, request)).toEqual({ result: "saved", message: "Saved." });
		expect(await assume("none", {}, request)).toEqual({ result: "saved", message: "Saved." });
		// A second page that still thinks nothing was saved.
		expect(await assume("none", { growthBp: 100 })).toMatchObject({ result: "stale" });
		const d = await read("morticia");
		expect(d.snapshot.assumptions).toEqual({
			growthBp: 600,
			costIncreaseBp: 300,
			fourYearCents: 2_000_000,
			twoYearCents: 1_000_000,
			fourYearPriceYear: 2026,
			twoYearPriceYear: 2026,
		});
		expect(await assume(d.assumptionsBasis, { growthBp: 700 })).toMatchObject({ result: "saved" });
		expect((await read()).snapshot.assumptions.growthBp).toBe(700);
		expect(await assume(d.assumptionsBasis, { growthBp: 800 })).toMatchObject({ result: "stale" });
		expect(await count("college_assumptions")).toBe(1);
		const lines = (await auditRows()).filter((l) => l.table_name === "college_assumptions");
		expect(lines.map((l) => l.action)).toEqual(["create", "update"]);
		for (const figure of ["600", "700", "2000000", "1000000"])
			expect(JSON.stringify(lines.map((l) => [l.before, l.after]))).not.toContain(`:${figure}`);
	});

	test("is stale in SQL too when saved twice at once", async () => {
		const basis = (await read()).assumptionsBasis;
		const db = createDb(env.DB);
		const batch = db.batch.bind(db);
		db.batch = async (statements) => {
			db.batch = batch;
			await assume(basis, { growthBp: 900 });
			return batch(statements);
		};
		const answer = await saveAssumptions(pressOf(db, requestId()), basis, {
			growthBp: 100,
			costIncreaseBp: 100,
			fourYearCents: 100,
			twoYearCents: 100,
		});
		expect(answer).toMatchObject({ result: "stale" });
		expect((await read()).snapshot.assumptions.growthBp).toBe(900);
	});
});

describe("the school year a cost is the price for (MR-561)", () => {
	// The household's clock is behind UTC, so this is still Aug 31 there, and the next is Sep 1.
	const AUGUST_31 = "2027-09-01T02:00:00Z";
	const SEPTEMBER_1 = "2027-09-01T15:00:00Z";
	const send = async (path: string, method: string, body: unknown, now: string) =>
		collegeKidResultSchema.parse(await write(path, method, body, "gomez", now));
	const kidAt = async (id: string) => (await read()).snapshot.kids.find((k) => k.id === id);
	const saveAt = async (id: string, over: object, now: string) =>
		send(
			`/api/college/kids/${id}`,
			"PATCH",
			{ requestId: requestId(), basis: await basisOf(id), kid: kid(over) },
			now,
		);

	test("is set on a kid's cost when it is added or changed, on the household's day, and kept otherwise", async () => {
		// The list is full by now (above): make room.
		const [first] = (await read()).snapshot.kids;
		if (first !== undefined) await remove(first.id, await basisOf(first.id));
		const cost = { name: "Kid P", yearCostCents: 100_000 };
		const added = await send(
			"/api/college/kids",
			"POST",
			{ requestId: requestId(), kid: kid(cost) },
			AUGUST_31,
		);
		if (added.result !== "saved") throw new Error("not saved");
		const id = added.kidId;
		expect((await kidAt(id))?.yearCostPriceYear).toBe(2026);
		await saveAt(id, { ...cost, name: "Kid Q" }, SEPTEMBER_1);
		expect(await kidAt(id)).toMatchObject({ name: "Kid Q", yearCostPriceYear: 2026 });
		await saveAt(id, { ...cost, yearCostCents: 100_001 }, SEPTEMBER_1);
		expect((await kidAt(id))?.yearCostPriceYear).toBe(2027);
		await saveAt(id, { name: "Kid Q" }, SEPTEMBER_1);
		expect(await kidAt(id)).not.toHaveProperty("yearCostPriceYear");
		await remove(id, await basisOf(id));
	});

	test("is set on each household cost only when that cost changes", async () => {
		const save = async (over: object, now: string) => {
			const current = await read();
			const { growthBp, costIncreaseBp, fourYearCents, twoYearCents } = current.snapshot.assumptions;
			const answer = collegeAssumptionsResultSchema.parse(
				await write(
					"/api/college/assumptions",
					"PUT",
					{
						requestId: requestId(),
						basis: current.assumptionsBasis,
						assumptions: { growthBp, costIncreaseBp, fourYearCents, twoYearCents, ...over },
					},
					"gomez",
					now,
				),
			);
			expect(answer).toMatchObject({ result: "saved" });
			const { fourYearPriceYear, twoYearPriceYear } = (await read()).snapshot.assumptions;
			return [fourYearPriceYear, twoYearPriceYear];
		};
		// A save that changes only the growth keeps the years the costs had.
		const [four, two] = await save({ growthBp: 550 }, SEPTEMBER_1);
		expect([four, two]).toEqual([2026, 2026]);
		expect(await save({ growthBp: 560 }, SEPTEMBER_1)).toEqual([2026, 2026]);
		expect(await save({ fourYearCents: 2_700_000 }, SEPTEMBER_1)).toEqual([2027, 2026]);
		expect(await save({ twoYearCents: 1_600_000 }, "2028-09-01T15:00:00Z")).toEqual([2027, 2028]);
	});
});
