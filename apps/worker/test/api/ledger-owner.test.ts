import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { OWNER_CARD_DECIDES, OWNER_UNKNOWN } from "@home-budget/core";
import { call, seedApi, type Who } from "./helpers.ts";

seedApi();

let counter = 0;
const requestId = (): string => `owner-request-${String((counter += 1)).padStart(4, "0")}`;

const Answer = z.looseObject({
	ok: z.boolean().optional(),
	kind: z.string().optional(),
	message: z.string().optional(),
	entryId: z.string().optional(),
	undoId: z.string().optional(),
});

const send = async (path: string, as: Who, method: string, body: Record<string, unknown>) => {
	const res = await call(path, { as, method, body: { ...body, requestId: requestId() } });
	return { status: res.status, answer: Answer.parse(await res.json()) };
};

const fields = (note: string, over: Record<string, unknown> = {}) => ({
	amountText: "5.00",
	note,
	date: "2026-12-03",
	envelopeId: "shopping",
	private: false,
	...over,
});

const add = (as: Who, note: string, over: Record<string, unknown> = {}) =>
	send("/api/ledger/transactions", as, "POST", { direction: "out", ...fields(note, over) });

const edit = (as: Who, id: string, note: string, over: Record<string, unknown> = {}) =>
	send(`/api/ledger/transactions/${id}`, as, "PATCH", fields(note, { status: "charged", ...over }));

const stored = async (id: string) =>
	env.DB.prepare("SELECT owner, created_by, status FROM entries WHERE id = ?").bind(id).first();

const lastAudit = async (id: string) =>
	env.DB.prepare("SELECT actor_id, before, after FROM audit_log WHERE record_id = ? ORDER BY id DESC LIMIT 1")
		.bind(id)
		.first<{ actor_id: string; before: string | null; after: string | null }>();

describe("whose a Ledger transaction is", () => {
	test("an add can be for the other person, and its maker stays the one signed in", async () => {
		const { answer } = await add("gomez", "Owner add", { ownerId: "morticia" });
		expect(answer.ok).toBe(true);
		expect(await stored(String(answer.entryId))).toMatchObject({ owner: "morticia", created_by: "gomez" });
	});

	test("an add with nobody picked is the adder's, as before", async () => {
		const { answer } = await add("morticia", "Owner default");
		expect(await stored(String(answer.entryId))).toMatchObject({ owner: "morticia" });
	});

	test("refuses an add for someone who isn't in the household, writing nothing", async () => {
		const { status, answer } = await add("gomez", "Owner stranger", { ownerId: "lurch" });
		expect(status).toBe(200);
		expect(answer.ok).toBe(false);
		expect(JSON.stringify(answer)).toContain(OWNER_UNKNOWN);
		const row = await env.DB.prepare("SELECT 1 FROM entries WHERE note = 'Owner stranger'").first();
		expect(row).toBeNull();
	});

	test("an edit changes it either way, logs who it was, and Undo puts it back", async () => {
		const made = await add("gomez", "Owner edit");
		const id = String(made.answer.entryId);
		const { answer } = await edit("morticia", id, "Owner edit", { ownerId: "morticia" });
		expect(answer.ok).toBe(true);
		expect(await stored(id)).toMatchObject({ owner: "morticia", created_by: "gomez" });
		const audit = await lastAudit(id);
		expect(audit?.actor_id).toBe("morticia");
		expect(JSON.parse(audit?.before ?? "{}")).toMatchObject({ owner: "gomez" });
		expect(JSON.parse(audit?.after ?? "{}")).toMatchObject({ owner: "morticia" });

		const undo = await send(`/api/ledger/undo/${String(answer.undoId)}`, "morticia", "POST", {});
		expect(undo.answer.kind).toBe("undone");
		expect(await stored(id)).toMatchObject({ owner: "gomez" });
	});

	test("an edit that doesn't name an owner leaves it", async () => {
		const made = await add("gomez", "Owner kept", { ownerId: "morticia" });
		const id = String(made.answer.entryId);
		await edit("gomez", id, "Owner kept", { amountText: "6.00" });
		expect(await stored(id)).toMatchObject({ owner: "morticia" });
	});

	test("is closed once the line is pending", async () => {
		const made = await add("gomez", "Owner pending");
		const id = String(made.answer.entryId);
		await edit("gomez", id, "Owner pending", { status: "pending" });
		const { answer } = await edit("gomez", id, "Owner pending", { status: "pending", ownerId: "morticia" });
		expect(answer).toMatchObject({ ok: false, kind: "refused", message: OWNER_CARD_DECIDES });
		expect(await stored(id)).toMatchObject({ owner: "gomez" });
	});
});
