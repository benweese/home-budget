import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, test } from "vitest";
import type { ReceiptsData, ReceiptSaveResult } from "@home-budget/core/wire";
import type { BobAi } from "../../src/bob/ai.ts";
import { createDb } from "../../src/db/index.ts";
import * as t from "../../src/db/schema.ts";
import type { ReceiptAi } from "../../src/receipts/reader.ts";
import { call, json, seedApi, type CallOptions, type Who } from "./helpers.ts";

seedApi();
const db = createDb(env.DB);

// A tiny "photo": the JPEG start bytes and a little more.
const JPEG = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3));
const PDF = btoa("%PDF-1.7 made up");

const READ = JSON.stringify({
	store: "Spooky Toys",
	number: "ST-204",
	date: "2026-12-01",
	total: "21.50",
	tax: "1.50",
	lines: [
		{ description: "Doll", amount: "15.00" },
		{ description: "Rope", amount: "5.00" },
	],
});

interface Sent {
	readonly model: string;
	readonly inputs: unknown;
}

const fakeAi = (reply: string | Error, markdown = "SPOOKY TOYS total 21.50") => {
	const sent: Sent[] = [];
	const files: string[] = [];
	// `unknown` inputs: one function then fits both Bob's shape of the binding and the reader's.
	const run = (model: string, inputs: unknown): Promise<unknown> => {
		sent.push({ model, inputs });
		if (reply instanceof Error) return Promise.reject(reply);
		return Promise.resolve({ choices: [{ message: { content: reply } }], usage: { neurons: 40.2 } });
	};
	const toMarkdown: ReceiptAi["toMarkdown"] = ({ name }) => {
		files.push(name);
		return Promise.resolve({ format: "markdown", data: markdown });
	};
	const ai: BobAi & ReceiptAi = { run, toMarkdown };
	return { ai, sent, files, run };
};

let serial = 0;
const requestId = (): string => `req-${String(++serial)}`;

const send = (path: string, body: unknown, options: CallOptions = {}) =>
	json(path, { as: "morticia", method: "POST", body, ...options });

const list = async (as: Who = "morticia"): Promise<ReceiptsData> =>
	(await json("/api/receipts", { as })).body as ReceiptsData;

const upload = async (data = JPEG, type = "image/jpeg", as: Who = "morticia"): Promise<string> => {
	const { body } = await send("/api/receipts/upload", { requestId: requestId(), type, data }, { as });
	expect(body).toMatchObject({ kind: "added" });
	return (body as { id: string }).id;
};

const typed = (over: Record<string, unknown> = {}) => ({
	requestId: requestId(),
	store: "Spooky Toys",
	receiptNumber: null,
	boughtOn: "2026-12-01",
	totalCents: 2150,
	taxCents: 150,
	lines: [{ description: "Doll", cents: 2000 }],
	entryId: null,
	acceptGap: false,
	...over,
});

const auditText = async (): Promise<string> =>
	JSON.stringify(await db.select().from(t.auditLog).where(eq(t.auditLog.tableName, "receipts")));

beforeAll(async () => {
	await db.insert(t.entries).values([
		{
			id: "charge-toys",
			date: "2026-12-02",
			amountCents: -2150,
			status: "posted",
			source: "typed",
			note: "Spooky Toys",
			owner: "household",
			createdBy: "gomez",
			createdAt: "2026-12-02T12:00:00.000Z",
			updatedAt: "2026-12-02T12:00:00.000Z",
		},
		{
			id: "charge-secret",
			date: "2026-12-02",
			amountCents: -2100,
			status: "posted",
			source: "typed",
			note: "Surprise for you",
			owner: "household",
			privateBy: "gomez",
			createdBy: "gomez",
			createdAt: "2026-12-02T12:00:00.000Z",
			updatedAt: "2026-12-02T12:00:00.000Z",
		},
	]);
});

describe("sending a file", () => {
	test("needs a login", async () => {
		expect((await call("/api/receipts")).status).toBe(401);
		expect((await call("/api/receipts/upload", { method: "POST", body: {} })).status).toBe(401);
	});

	test("stores the file under receipts/ and lists it as waiting to be checked", async () => {
		const id = await upload();
		const data = await list();
		expect(data.storage).toBe(true);
		expect(data.receipts.find((r) => r.id === id)).toMatchObject({
			status: "review",
			store: null,
			lines: [],
			file: "image/jpeg",
		});
		expect(await env.BACKUPS.head(`receipts/${id}.jpg`)).not.toBeNull();
		const file = await json(`/api/receipts/${id}/file`, { as: "gomez" });
		expect(file.body).toEqual({ type: "image/jpeg", data: JPEG });
	});

	test("a repeat of the press adds one, and the same id for another file is refused", async () => {
		const body = { requestId: requestId(), type: "image/jpeg", data: JPEG };
		const first = await send("/api/receipts/upload", body);
		const again = await send("/api/receipts/upload", body);
		expect(again.body).toEqual(first.body);
		const other = await send("/api/receipts/upload", { ...body, type: "application/pdf", data: PDF });
		expect(other.status).toBe(409);
		expect((await send("/api/receipts/upload", body, { as: "gomez" })).status).toBe(409);
	});

	test("refuses a file that isn't what it says, and one that isn't base64", async () => {
		const before = (await list()).receipts.length;
		for (const data of [btoa("<svg onload=alert(1)>"), "not base64!"]) {
			const { body } = await send("/api/receipts/upload", {
				requestId: requestId(),
				type: "image/jpeg",
				data,
			});
			expect(body).toMatchObject({ kind: "refused" });
		}
		expect((await list()).receipts).toHaveLength(before);
	});

	test("says so where there is no bucket", async () => {
		const bindings = { BACKUPS: undefined };
		const { body } = await send(
			"/api/receipts/upload",
			{ requestId: requestId(), type: "image/jpeg", data: JPEG },
			{ bindings },
		);
		expect(body).toMatchObject({ kind: "refused" });
		expect((await json("/api/receipts", { as: "gomez", bindings })).body).toMatchObject({ storage: false });
	});
});

describe("reading", () => {
	const read = async (id: string, bindings: Parameters<typeof send>[2]) =>
		(await send(`/api/receipts/${id}/read`, { requestId: requestId() }, bindings)).body;

	test("sends the photo to the model and saves a draft, once", async () => {
		const id = await upload();
		const fake = fakeAi(READ);
		expect(await read(id, { bindings: { AI: fake.ai } })).toEqual({ kind: "read" });
		expect(await read(id, { bindings: { AI: fake.ai } })).toEqual({ kind: "read" });
		expect(fake.sent).toHaveLength(1);
		expect(JSON.stringify(fake.sent[0]?.inputs)).toContain(`data:image/jpeg;base64,${JPEG}`);
		expect((await list()).receipts.find((r) => r.id === id)).toMatchObject({
			status: "review",
			store: "Spooky Toys",
			receiptNumber: "ST-204",
			boughtOn: "2026-12-01",
			totalCents: 2150,
			taxCents: 150,
			lines: [
				{ description: "Doll", cents: 1500 },
				{ description: "Rope", cents: 500 },
			],
			entryId: null,
		});
		const booked = await db.select().from(t.bobAsks);
		expect(booked.reduce((sum, row) => sum + row.neurons, 0)).toBe(41);
		expect(await auditText()).not.toContain("Spooky");
	});

	test("turns a PDF into text first", async () => {
		const id = await upload(PDF, "application/pdf");
		const fake = fakeAi(READ);
		expect(await read(id, { bindings: { AI: fake.ai } })).toEqual({ kind: "read" });
		expect(fake.files).toEqual(["receipt.pdf"]);
		expect(JSON.stringify(fake.sent[0]?.inputs)).toContain("SPOOKY TOYS total 21.50");
	});

	test("says unread for no model, junk, a failed call and a PDF with no text, and keeps the receipt", async () => {
		const id = await upload();
		expect(await read(id, {})).toMatchObject({ kind: "unread" });
		expect(await read(id, { bindings: { AI: fakeAi("no idea").ai } })).toMatchObject({ kind: "unread" });
		expect(await read(id, { bindings: { AI: fakeAi(new Error("down")).ai } })).toMatchObject({
			kind: "unread",
		});
		const scan = await upload(PDF, "application/pdf");
		const blank = fakeAi(READ, "  ");
		expect(await read(scan, { bindings: { AI: blank.ai } })).toMatchObject({ kind: "unread" });
		expect(blank.sent).toHaveLength(0);
		expect((await list()).receipts.find((r) => r.id === id)).toMatchObject({ store: null, lines: [] });
		expect(await read("receipt-nothing", {})).toMatchObject({ kind: "gone" });
	});

	test("rests when the day's allowance is used up, without calling the model", async () => {
		const id = await upload();
		const fake = fakeAi(READ);
		const outcome = await read(id, { bindings: { AI: fake.ai, BOB_DAILY_NEURON_CAP: "0" } });
		expect(outcome).toMatchObject({ kind: "resting" });
		expect(fake.sent).toHaveLength(0);
	});
});

describe("saving what a person checked", () => {
	const save = async (body: unknown, as: Who = "morticia"): Promise<ReceiptSaveResult> =>
		(await send("/api/receipts", body, { as })).body as ReceiptSaveResult;

	test("types one in, attaches it to a charge, and offers the charges", async () => {
		const body = typed({ entryId: "charge-toys", lines: [{ description: "Doll", cents: 2000 }] });
		const result = await save(body);
		expect(result).toMatchObject({ kind: "saved" });
		expect(await save(body)).toEqual(result);
		const data = await list();
		expect(data.receipts.filter((r) => r.entryId === "charge-toys")).toHaveLength(1);
		expect(data.charges.map((c) => c.id)).toContain("charge-toys");
		expect((await save({ ...body, totalCents: 1 })) as unknown).toMatchObject({ error: {} });
	});

	test("checks a draft, and refuses a page that is behind", async () => {
		const id = await upload();
		const draft = (await list()).receipts.find((r) => r.id === id);
		const basis = draft?.updatedAt ?? "";
		const later = { as: "morticia" as const, now: "2026-12-03T16:00:00Z" };
		const good = await send("/api/receipts", typed({ id, basis }), later);
		expect(good.body).toEqual({ kind: "saved", id });
		expect((await list()).receipts.find((r) => r.id === id)).toMatchObject({ status: "confirmed" });
		expect(await save(typed({ id, basis }))).toMatchObject({ kind: "stale" });
		expect(await save(typed({ id: "receipt-nothing", basis }))).toMatchObject({ kind: "gone" });
	});

	test("asks about totals that don't add up and a charge that isn't there", async () => {
		const short = typed({ totalCents: 3000 });
		expect(await save(short)).toMatchObject({ kind: "refused", first: "gap" });
		expect(await save({ ...short, acceptGap: true })).toMatchObject({ kind: "saved" });
		expect(await save(typed({ entryId: "nope" }))).toMatchObject({ kind: "refused", first: "entry" });
	});

	test("holds back a receipt on another person's private charge, file and all", async () => {
		const id = await upload(JPEG, "image/jpeg", "gomez");
		const basis = (await list("gomez")).receipts.find((r) => r.id === id)?.updatedAt;
		const saved = await send("/api/receipts", typed({ id, basis, entryId: "charge-secret" }), {
			as: "gomez",
			now: "2026-12-03T17:00:00Z",
		});
		expect(saved.body).toMatchObject({ kind: "saved" });
		const hers = await list("morticia");
		expect(hers.receipts.map((r) => r.id)).not.toContain(id);
		expect(hers.charges.map((c) => c.id)).not.toContain("charge-secret");
		expect((await json(`/api/receipts/${id}/file`, { as: "morticia" })).status).toBe(404);
		expect((await json(`/api/receipts/${id}/file`, { as: "gomez" })).status).toBe(200);
		expect((await send(`/api/receipts/${id}/remove`, { requestId: requestId() })).body).toMatchObject({
			kind: "gone",
		});
		expect(await save(typed({ entryId: "charge-secret" }))).toMatchObject({
			kind: "refused",
			first: "entry",
		});
	});

	test("removes by archiving: gone from the list and the file route, the row kept", async () => {
		const id = await upload();
		const press = { requestId: requestId() };
		expect((await send(`/api/receipts/${id}/remove`, press)).body).toEqual({ kind: "removed" });
		expect((await send(`/api/receipts/${id}/remove`, press)).body).toEqual({ kind: "removed" });
		expect((await send(`/api/receipts/${id}/remove`, { requestId: requestId() })).body).toMatchObject({
			kind: "gone",
		});
		expect((await list()).receipts.map((r) => r.id)).not.toContain(id);
		expect((await json(`/api/receipts/${id}/file`, { as: "morticia" })).status).toBe(404);
		const rows = await db.select().from(t.receipts).where(eq(t.receipts.id, id));
		expect(rows).toHaveLength(1);
		expect(rows[0]?.archivedAt).not.toBeNull();
		await expect(db.delete(t.receipts).where(eq(t.receipts.id, id))).rejects.toThrow();
	});

	test("a charge that is removed leaves the receipt, not attached", async () => {
		const result = await save(typed({ entryId: "charge-toys", store: "Second" }));
		await db
			.update(t.entries)
			.set({ archivedAt: "2026-12-03T18:00:00.000Z" })
			.where(eq(t.entries.id, "charge-toys"));
		const data = await list();
		expect(data.receipts.find((r) => r.id === (result as { id: string }).id)?.entryId).toBeNull();
	});

	test("a private charge that is removed keeps its receipt from the other person, file and all", async () => {
		for (const [charge, remove] of [
			["gone-archived", "archive"],
			["gone-deleted", "delete"],
		] as const) {
			await db.insert(t.entries).values({
				id: charge,
				date: "2026-12-02",
				amountCents: -900,
				// Only a line that hasn't posted can be hard-deleted.
				status: remove === "delete" ? "charged" : "posted",
				source: "typed",
				note: "Surprise",
				owner: "household",
				privateBy: "gomez",
				createdBy: "gomez",
				createdAt: "2026-12-02T12:00:00.000Z",
				updatedAt: "2026-12-02T12:00:00.000Z",
			});
			const id = await upload(JPEG, "image/jpeg", "gomez");
			const basis = (await list("gomez")).receipts.find((r) => r.id === id)?.updatedAt;
			const saved = await send("/api/receipts", typed({ id, basis, entryId: charge }), {
				as: "gomez",
				now: "2026-12-03T17:00:00Z",
			});
			expect(saved.body).toMatchObject({ kind: "saved" });
			if (remove === "delete") await db.delete(t.entries).where(eq(t.entries.id, charge));
			else {
				await db
					.update(t.entries)
					.set({ archivedAt: "2026-12-03T18:00:00.000Z" })
					.where(eq(t.entries.id, charge));
			}
			expect((await list("morticia")).receipts.map((r) => r.id)).not.toContain(id);
			expect((await json(`/api/receipts/${id}/file`, { as: "morticia" })).status).toBe(404);
			expect((await list("gomez")).receipts.find((r) => r.id === id)?.entryId).toBeNull();
		}
	});

	test("what a person saves while the model is reading is kept", async () => {
		const id = await upload();
		const basis = (await list()).receipts.find((r) => r.id === id)?.updatedAt;
		const fake = fakeAi('{"store":"Model Mart","total":"9.99"}');
		const ai: BobAi & ReceiptAi = {
			...fake.ai,
			run: async (model: string, inputs: unknown) => {
				await send("/api/receipts", typed({ id, basis, store: "Typed Store" }), {
					now: "2026-12-03T17:00:00Z",
				});
				return fake.run(model, inputs);
			},
		};
		await send(`/api/receipts/${id}/read`, { requestId: requestId() }, { bindings: { AI: ai } });
		expect((await list()).receipts.find((r) => r.id === id)).toMatchObject({
			store: "Typed Store",
			status: "confirmed",
		});
	});
});
