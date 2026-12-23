import { beforeAll, describe, expect, test } from "vitest";
import { seedAddams } from "../../src/db/seed.ts";
import { failure, sqlRun, testDb } from "./helpers.ts";

const db = testDb();

beforeAll(async () => {
	await seedAddams(db);
});

const AT = "2026-12-04T09:00:00.000Z";

const debt = (id: string, tag: string | null, over: Record<string, unknown> = {}) => {
	const r = { kind: "revolving", family: 0, ...over };
	return sqlRun(
		`INSERT INTO debts (id, name, kind, balance_cents, balance_as_of, apr_bp, minimum_cents, status, tracks_family_loan, tag, created_by, created_at, updated_at)
		 VALUES (?, ?, ?, 10000, '2026-12-01', 0, 500, 'active', ?, ?, 'gomez', ?, ?)`,
		id,
		id,
		r.kind,
		r.family,
		tag,
		AT,
		AT,
	);
};

describe("debts.tag: the table says what core's tagNameProblem says (MR-484)", () => {
	test("a debt may have no tag, or a good one", async () => {
		await debt("tag-none", null);
		await debt("tag-ok", "examplecard");
		await debt("tag-hyphen", "sample-card");
		await debt("tag-two-none", null);
	});

	test.each<[string, string]>([
		["an empty tag", ""],
		["capitals", "Card"],
		["a digit", "card2"],
		["a space", "my card"],
		["a leading hyphen", "-card"],
		["a trailing hyphen", "card-"],
		["a double hyphen", "my--card"],
		["a leading #", "#card"],
		["an underscore", "my_card"],
		["31 characters", "a".repeat(31)],
	])("refuses %s", async (_what, tag) => {
		expect(await failure(() => debt("tag-bad", tag))).toMatch(/debts_tag/);
	});

	test("takes 30 characters", async () => {
		await debt("tag-long", "a".repeat(30));
	});

	test("one word, one debt", async () => {
		expect(await failure(() => debt("tag-dup", "examplecard"))).toMatch(/UNIQUE|constraint/i);
		expect(
			await failure(() => sqlRun("UPDATE debts SET tag = 'examplecard' WHERE id = 'tag-hyphen'")),
		).toMatch(/UNIQUE|constraint/i);
	});

	test("the family loan may have a tag like any other debt (MR-137)", async () => {
		await sqlRun("UPDATE debts SET tag = 'family' WHERE tracks_family_loan = 1");
		// The same shape and one-word-one-debt rules hold for it.
		expect(
			await failure(() => sqlRun("UPDATE debts SET tag = 'Family' WHERE tracks_family_loan = 1")),
		).toMatch(/debts_tag/);
		expect(
			await failure(() => sqlRun("UPDATE debts SET tag = 'examplecard' WHERE tracks_family_loan = 1")),
		).toMatch(/UNIQUE|constraint/i);
	});
});
