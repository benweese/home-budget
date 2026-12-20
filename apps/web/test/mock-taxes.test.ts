import { demoNow } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import { MOCK_TAXES_STARTS, mockOptionsFromSearch } from "../src/data/mock-options.ts";

const member = (over = {}) => createMockDataSource({ as: "member", now: demoNow, ...over });
const admin = (over = {}) => createMockDataSource({ as: "admin", now: demoNow, ...over });

let n = 0;
const rid = (): string => `mock-tax-${String((n += 1)).padStart(4, "0")}`;
const plan = (label: string, over = {}) => ({
	formKind: "nest-529" as const,
	label,
	holder: "household",
	whereItLives: "",
	...over,
});
const SENTINEL = 7_654_321;
const nest = { kind: "nest-529" as const, accountOwnerLabel: "Test Owner", amountCents: 50_000 };

describe("the mock's Taxes (the Worker's own core checks, in memory)", () => {
	it("both people read the same forms, only the admin gets the numbers, and only the admin's page can edit", async () => {
		const [a, m] = await Promise.all([admin().taxes(), member().taxes()]);
		expect(a.page.canEdit).toBe(true);
		expect(m.page.canEdit).toBe(false);
		expect(m.snapshot.year?.items.map((i) => i.id)).toEqual(a.snapshot.year?.items.map((i) => i.id));
		expect(a.snapshot.year?.items.find((i) => i.id === "tax-item-201")?.values).toBeDefined();
		expect(m.snapshot.year?.items.find((i) => i.id === "tax-item-201")).not.toHaveProperty("values");
		expect(m.snapshot.year?.priorItems?.some((i) => i.values !== undefined)).toBe(false);
		expect(m.page.worksheet).toBeNull();
		expect(a.page.worksheet).not.toBeNull();
		expect(JSON.stringify(m)).not.toMatch(/wagesCents|"values"|84,500|84500/u);
		expect(m.page.items).toEqual(a.page.items);
		expect(a.snapshot.years).toEqual([2025, 2024]);
		expect(a.snapshot.year?.taxYear).toBe(2025);
		expect(a.snapshot.year?.priorItems).toHaveLength(8);
	});

	it("every scenario reads, and the switch's values are the ones the web task uses", async () => {
		expect(MOCK_TAXES_STARTS).toEqual(["list", "none", "empty", "done", "owed", "aside", "old"]);
		const none = await member({ taxes: "none" }).taxes();
		expect(none.snapshot.years).toEqual([]);
		expect(none.page.empty).toBe(true);
		expect(none.yearMeta).toBeNull();
		const empty = await member({ taxes: "empty" }).taxes();
		expect(empty.snapshot.years).toEqual([2025]);
		expect(empty.snapshot.year?.items).toEqual([]);
		const done = await member({ taxes: "done" }).taxes();
		expect(done.page.counts).toMatchObject({ expected: 0, received: 0, entered: 8, total: 8 });
		expect(done.snapshot.years).toEqual([2025]);
		expect(done.snapshot.year?.priorItems).toHaveLength(8);
		expect(done.snapshot.year?.appointmentDate).toBeUndefined();
	});

	it("the admin types the result, a member reads it, and the scenarios start with one or without", async () => {
		const source = admin();
		const first = await source.taxes();
		expect(first.snapshot.year?.result).toBeUndefined();
		const saved = await source.saveTaxYearResult({
			requestId: rid(),
			taxYear: 2025,
			basis: first.yearMeta?.basis ?? "",
			result: { kind: "refund", cents: 142_500 },
		});
		expect(saved.result).toBe("saved");
		const after = await source.taxes();
		expect(after.page.resultText).toBe("Refund: $1,425.00");
		expect(source.taxAudit().at(-1)).toBe("update tax-year-2025 result");
		// A save moves the year's basis on: the press that read the old one is stale, and typing is not clearing under one request id.
		const oldBasis = first.yearMeta?.basis ?? "";
		expect(after.yearMeta?.basis).not.toBe(oldBasis);
		const late = await source.saveTaxYearResult({
			requestId: rid(),
			taxYear: 2025,
			basis: oldBasis,
			result: null,
		});
		expect(late.result).toBe("stale");
		const same = rid();
		const typedAgain = after.yearMeta?.basis ?? "";
		await source.saveTaxYearResult({
			requestId: same,
			taxYear: 2025,
			basis: typedAgain,
			result: { kind: "refund", cents: 5 },
		});
		const clash = await source
			.saveTaxYearResult({ requestId: same, taxYear: 2025, basis: typedAgain, result: null })
			.then(
				() => undefined,
				(e: unknown) => e,
			);
		expect(clash instanceof DataSourceError && clash.status).toBe(409);
		expect(JSON.stringify(source.taxAudit())).not.toMatch(/1425|142500|142_500/u);
		expect((await member({ taxes: "owed" }).taxes()).page.result).toMatchObject({
			kind: "owed",
			cents: 38_000,
		});
		expect((await member({ taxes: "done" }).taxes()).page.resultText).toBe("Refund: $1,425.00");
		expect((await member().taxes()).page.resultText).toBe("Result of the return: not known yet.");
		const error = await member()
			.saveTaxYearResult({
				requestId: rid(),
				taxYear: 2025,
				basis: "y1",
				result: { kind: "owed", cents: 1 },
			})
			.then(
				() => undefined,
				(e: unknown) => e,
			);
		expect(error instanceof DataSourceError && error.status).toBe(403);
	});

	it("the address switch picks a scenario, and anything else is ignored", () => {
		expect(mockOptionsFromSearch("?mock=1&taxes=done", true)).toMatchObject({ taxes: "done" });
		expect(mockOptionsFromSearch("?taxes=none", true)).toMatchObject({ taxes: "none" });
		expect(mockOptionsFromSearch("?taxes=bogus", true)).not.toHaveProperty("taxes");
		expect(mockOptionsFromSearch("?taxes=done", false)).not.toHaveProperty("taxes");
	});

	it("a Member's write is a 403 and writes nothing", async () => {
		const source = member();
		const error = await source.addTaxItem({ requestId: rid(), taxYear: 2025, item: plan("Sneaky") }).then(
			() => undefined,
			(e: unknown) => e,
		);
		expect(error).toBeInstanceOf(DataSourceError);
		expect(error instanceof DataSourceError && error.status).toBe(403);
		expect(source.taxAudit()).toEqual([]);
	});

	it("the 'error' scenario rejects every read and write", async () => {
		const source = admin({ scenario: "error" });
		await expect(source.taxes()).rejects.toBeInstanceOf(DataSourceError);
		await expect(source.startTaxYear({ requestId: rid(), taxYear: 2026 })).rejects.toBeInstanceOf(
			DataSourceError,
		);
	});

	it("a form's id comes from the request id, a repeat answers the same and the same id for something else is a 409", async () => {
		const source = admin();
		const request = rid();
		const first = await source.addTaxItem({ requestId: request, taxYear: 2025, item: plan("Twice") });
		expect(first).toMatchObject({ result: "saved", itemId: `tax-item-${request}` });
		expect(await source.addTaxItem({ requestId: request, taxYear: 2025, item: plan("Twice") })).toEqual(
			first,
		);
		expect((await source.taxes()).snapshot.year?.items.filter((i) => i.label === "Twice")).toHaveLength(1);
		const error = await source
			.addTaxItem({ requestId: request, taxYear: 2025, item: plan("Twice", { formKind: "childcare" }) })
			.then(
				() => undefined,
				(e: unknown) => e,
			);
		expect(error instanceof DataSourceError && error.status).toBe(409);
	});

	it("a change needs the form's basis, which counts up with each change", async () => {
		const source = admin();
		const request = rid();
		await source.addTaxItem({ requestId: request, taxYear: 2025, item: plan("Basis") });
		const id = `tax-item-${request}`;
		expect((await source.taxes()).items[id]?.basis).toBe("v1");
		expect(
			(await source.editTaxItem(id, { requestId: rid(), basis: "v1", item: plan("Basis Two") })).result,
		).toBe("saved");
		expect((await source.taxes()).items[id]?.basis).toBe("v2");
		expect((await source.moveTaxItem(id, { requestId: rid(), basis: "v1", to: "received" })).result).toBe(
			"stale",
		);
		expect((await source.moveTaxItem(id, { requestId: rid(), basis: "v2", to: "received" })).result).toBe(
			"saved",
		);
		expect((await source.saveTaxValues(id, { requestId: rid(), basis: "v3", values: nest })).result).toBe(
			"saved",
		);
		expect((await source.moveTaxItem(id, { requestId: rid(), basis: "v4", to: "entered" })).result).toBe(
			"saved",
		);
		expect((await source.removeTaxItem(id, { requestId: rid(), basis: "v5" })).result).toBe("saved");
		expect((await source.removeTaxItem(id, { requestId: rid(), basis: "v6" })).result).toBe("gone");
	});

	it("the audit holds ids and words, never a number, a name or a note", async () => {
		const source = admin();
		const request = rid();
		await source.addTaxItem({
			requestId: request,
			taxYear: 2025,
			item: plan("Zebra Quartz", { whereItLives: "Sentinel Folder" }),
		});
		const id = `tax-item-${request}`;
		await source.saveTaxValues(id, {
			requestId: rid(),
			basis: "v1",
			values: { ...nest, amountCents: SENTINEL, accountOwnerLabel: "Zebra" },
		});
		await source.moveTaxItem(id, { requestId: rid(), basis: "v2", to: "received" });
		await source.startTaxYear({ requestId: rid(), taxYear: 2026 });
		await source.editTaxYear({ requestId: rid(), taxYear: 2026, basis: "y1", appointmentDate: "2027-02-01" });
		expect(source.taxAudit()).toEqual([
			`create ${id}`,
			`update ${id} values`,
			`update ${id} status`,
			expect.stringMatching(/^create tax-year-mock-tax-/u),
			"update tax-year-2026",
		]);
		const audit = JSON.stringify(source.taxAudit());
		for (const word of [String(SENTINEL), "Zebra", "Sentinel", "2027"]) expect(audit).not.toContain(word);
	});

	it("a new year is copied from the newest earlier year, the first year starts empty, and a year not yet started shows none", async () => {
		const source = admin({ taxes: "none" });
		expect((await source.startTaxYear({ requestId: rid(), taxYear: 2024 })).result).toBe("saved");
		expect((await source.taxes(2024)).snapshot.year?.items).toEqual([]);
		const withItems = admin();
		const started = await withItems.startTaxYear({ requestId: rid(), taxYear: 2026 });
		expect(started).toMatchObject({ result: "saved", taxYear: 2026 });
		const items = (await withItems.taxes(2026)).snapshot.year?.items ?? [];
		expect(items).toHaveLength(9);
		expect(items.every((i) => i.status === "expected" && i.carriedFrom && i.values === undefined)).toBe(true);
		expect((await withItems.taxes(2030)).snapshot.year).toBeUndefined();
	});

	it("the public demo moves the appointment with today", async () => {
		const base = await admin().taxes();
		const later = new Date(demoNow.getTime() + 14 * 86_400_000);
		const moved = await createMockDataSource({ as: "admin", followToday: later }).taxes();
		expect(base.snapshot.year?.appointmentDate).toBe("2026-12-12");
		expect(moved.snapshot.year?.appointmentDate).toBe("2026-12-26");
	});

	it("a change may keep the form's own name, and the numbers are saved as core tidies them", async () => {
		const source = admin();
		const request = rid();
		await source.addTaxItem({ requestId: request, taxYear: 2025, item: plan("Same Name") });
		const id = `tax-item-${request}`;
		const kept = await source.editTaxItem(id, {
			requestId: rid(),
			basis: "v1",
			item: plan("Same Name", { holder: "gomez", whereItLives: "Filen" }),
		});
		expect(kept.result).toBe("saved");
		const padded = { ...nest, accountOwnerLabel: "  Test Owner  " };
		expect((await source.saveTaxValues(id, { requestId: rid(), basis: "v2", values: padded })).result).toBe(
			"saved",
		);
		const item = (await source.taxes()).snapshot.year?.items.find((i) => i.id === id);
		expect(item).toMatchObject({ label: "Same Name", holder: "gomez", whereItLives: "Filen", values: nest });
	});

	it("a new year's forms each get their own id from the request id", async () => {
		const source = admin();
		const request = rid();
		await source.startTaxYear({ requestId: request, taxYear: 2026 });
		const ids = ((await source.taxes(2026)).snapshot.year?.items ?? []).map((i) => i.id);
		expect(new Set(ids).size).toBe(9);
		expect(ids.every((id) => id.startsWith(`tax-item-${request}-`))).toBe(true);
	});

	it("a year kept only for comparison (the 'done' household's 2024) is not on the list: it can't be changed or added to", async () => {
		const source = admin({ taxes: "done" });
		const edit = await source.editTaxYear({
			requestId: rid(),
			taxYear: 2024,
			basis: "y1",
			appointmentDate: "",
		});
		expect(edit.result).toBe("gone");
		const add = await source.addTaxItem({ requestId: rid(), taxYear: 2024, item: plan("Hidden") });
		expect(add.result).toBe("gone");
		expect((await source.taxes()).snapshot.years).toEqual([2025]);
	});
});

describe("the mock sets a year aside, brings it back and deletes it like the Worker (MR-455, MR-456)", () => {
	const basisOf = async (source: ReturnType<typeof admin>, year: number): Promise<string> => {
		const response = await source.taxes(year);
		const basis = response.yearMeta?.basis;
		if (basis === undefined) throw new Error("no basis");
		return basis;
	};

	it("a set-aside year is read-only, is listed apart, and a form write on it is refused with the aside words", async () => {
		const source = admin({ taxes: "aside" });
		const shown = await source.taxes(2024);
		expect(shown.snapshot.archivedYears).toContain(2024);
		expect(shown.snapshot.years).not.toContain(2024);
		const refused = await source.addTaxItem({
			requestId: rid(),
			taxYear: 2024,
			item: plan("Aside plan"),
		});
		expect(refused.result).toBe("refused");
		expect(source.taxAudit()).toEqual([]);
	});

	it("every write on a set-aside year's form is refused with the aside words, and nothing is written", async () => {
		const source = admin({ taxes: "aside" });
		const shown = await source.taxes(2024);
		const item = shown.snapshot.year?.items.find((i) => i.formKind === "nest-529");
		if (item === undefined) throw new Error("no 529 form in the set-aside year");
		const basis = shown.items[item.id]?.basis ?? "x";
		const yearBasis = shown.yearMeta?.basis ?? "x";
		const answers = [
			await source.editTaxItem(item.id, { requestId: rid(), basis, item: plan("Changed") }),
			await source.moveTaxItem(item.id, { requestId: rid(), basis, to: "received" }),
			await source.saveTaxValues(item.id, { requestId: rid(), basis, values: nest }),
			await source.removeTaxItem(item.id, { requestId: rid(), basis }),
			await source.editTaxYear({
				requestId: rid(),
				taxYear: 2024,
				basis: yearBasis,
				appointmentDate: "2025-02-05",
			}),
			await source.saveTaxYearResult({
				requestId: rid(),
				taxYear: 2024,
				basis: yearBasis,
				result: null,
			}),
		];
		for (const answer of answers) expect(answer.result).toBe("refused");
		expect(source.taxAudit()).toEqual([]);
	});

	it("setting aside and bringing back move the year between the lists and write one content-free line each", async () => {
		const source = admin();
		const basis = await basisOf(source, 2025);
		const away = await source.setTaxYearAside({ requestId: rid(), taxYear: 2025, basis });
		expect(away.result).toBe("saved");
		const list = await source.taxes();
		expect(list.snapshot.archivedYears).toContain(2025);
		const back = await source.bringTaxYearBack({
			requestId: rid(),
			taxYear: 2025,
			basis: await basisOf(source, 2025),
		});
		expect(back.result).toBe("saved");
		expect((await source.taxes()).snapshot.years).toContain(2025);
		expect(source.taxAudit()).toEqual(["archive tax-year-2025", "restore tax-year-2025"]);
	});

	it("a stale basis is answered stale and nothing is written", async () => {
		const source = admin({ taxes: "aside" });
		const result = await source.bringTaxYearBack({ requestId: rid(), taxYear: 2024, basis: "old" });
		expect(result.result).toBe("stale");
		expect(source.taxAudit()).toEqual([]);
	});

	it("only a set-aside year more than 4 tax years old can be deleted, and the delete leaves a tombstone with no figures", async () => {
		const young = admin({ taxes: "aside" });
		const tooYoung = await young.deleteTaxYear({
			requestId: rid(),
			taxYear: 2024,
			basis: await basisOf(young, 2024),
		});
		expect(tooYoung.result).toBe("refused");
		expect((await young.taxes(2024)).snapshot.archivedYears).toContain(2024);

		const old = admin({ taxes: "old" });
		const gone = await old.deleteTaxYear({
			requestId: rid(),
			taxYear: 2019,
			basis: await basisOf(old, 2019),
		});
		expect(gone.result).toBe("saved");
		expect((await old.taxes()).snapshot.archivedYears).not.toContain(2019);
		expect(old.taxAudit()).toEqual(["delete tax-year-2019"]);
	});

	it("a live year can't be deleted, and a Member can't do any of the three", async () => {
		const source = admin();
		const live = await source.deleteTaxYear({
			requestId: rid(),
			taxYear: 2025,
			basis: await basisOf(source, 2025),
		});
		expect(live.result).toBe("refused");
		const m = member({ taxes: "old" });
		const body = { requestId: rid(), taxYear: 2019, basis: "x" };
		await expect(m.setTaxYearAside(body)).rejects.toBeInstanceOf(DataSourceError);
		await expect(m.bringTaxYearBack(body)).rejects.toBeInstanceOf(DataSourceError);
		await expect(m.deleteTaxYear(body)).rejects.toBeInstanceOf(DataSourceError);
	});
});
