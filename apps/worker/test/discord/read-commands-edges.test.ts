import { envelopesPage } from "@home-budget/core";
import { envelopesSnapshotSchema } from "@home-budget/core/wire";
import { describe, expect, test } from "vitest";
import { MAX_REPLY_CHARS } from "../../src/discord/ask-bob.ts";
import { COULDNT_READ, NO_BALANCE, NO_FUNDS } from "../../src/discord/read-commands.ts";
import { call, seedApi, sql } from "../api/helpers.ts";
import { NOW, ask, brokenDb } from "./support.ts";

seedApi();

// Rows are never deleted (a database rule), so each test here leaves its mark: they are written to run in this order.

const row = (
	id: string,
	name: string,
	tag: string,
	kind = "budget",
	start = "2026-12-01",
	end = "2026-12-31",
) =>
	`('${id}', '${name}', '${tag}', '${kind}', 'custom', '${start}', '${end}', 5000, 0, 0, 'morticia', '2026-12-01T00:00:00Z')`;
const insertEnvelopes = (...rows: string[]) =>
	sql(
		`INSERT INTO envelopes (id, name, tag, kind, cadence, custom_start, custom_end, custom_cents, private, built_in, created_by, created_at) VALUES ${rows.join(",")}`,
	);

describe("/funds", () => {
	test("says what savings owes once a fund has been spent from, in the Envelopes page's words", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-951', '2026-12-02', -4000, 'charged', 'typed', 0, 'Gift #festergift', 'morticia', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) SELECT 'entry-951', 0, id, 4000 FROM envelopes WHERE kind = 'fund'`,
		);
		const res = await call("/api/envelope-editor", { as: "morticia", now: NOW.toISOString() });
		const page = envelopesPage(envelopesSnapshotSchema.parse(await res.json()));
		const row = [...page.open, ...page.closed].find((r) => r.chips.includes("Fund"));
		const owed = row?.facts.find((f) => f.term === "Owed to checking");
		expect(owed?.text).toBe("−$40.00");
		const reply = await ask("funds");
		expect(reply.content).toBe(
			"What's in each fund, and what savings owes checking:\n• Uncle Fester's gift: Started with $250.00, $210.00 left, Owed to checking −$40.00.",
		);
	});

	test("a closed fund says so and gives the settlement line; a fund that is over says what to move", async () => {
		await insertEnvelopes(
			row("old-fund", "Old fund", "oldfund", "fund", "2026-10-01", "2026-11-30"),
			row("two-fund", "Second fund", "secondfund", "fund", "2026-12-01", "2026-12-31"),
		);
		await sql(`UPDATE envelopes SET closed_on = '2026-12-02' WHERE id = 'two-fund'`);
		const reply = await ask("funds");
		const lines = reply.content.split("\n");
		expect(lines).toContain(
			"• Uncle Fester's gift: Started with $250.00, $210.00 left, Owed to checking −$40.00.",
		);
		expect(lines.some((l) => l.startsWith("• Old fund: "))).toBe(true);
		expect(lines.find((l) => l.startsWith("• Second fund (closed): "))).toContain("Nothing to settle.");
	});
});

describe("/funds, when checking is ahead", () => {
	test("says so when more came back from savings than was paid out", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-952', '2026-12-03', 10000, 'charged', 'typed', 0, 'Back from savings #festergift', 'morticia', 'morticia', '2026-12-03T12:00:00Z', '2026-12-03T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) SELECT 'entry-952', 0, id, 10000 FROM envelopes WHERE tag = 'fester-gift' OR name LIKE 'Uncle Fester%'`,
		);
		const line = (await ask("funds")).content.split("\n").find((l) => l.startsWith("• Uncle Fester's gift"));
		expect(line).toBe(
			"• Uncle Fester's gift: Started with $250.00, $210.00 left, Checking is ahead by $60.00.",
		);
	});
});

describe("/envelopes, when an envelope is over", () => {
	test("says so in words as well as with the minus sign", async () => {
		await sql(
			`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
			 VALUES ('entry-953', '2026-12-02', -20000, 'charged', 'typed', 0, 'Big shop #groceries', 'morticia', 'morticia', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
		);
		await sql(
			`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) SELECT 'entry-953', 0, id, 20000 FROM envelopes WHERE tag = 'groceries'`,
		);
		const line = (await ask("envelopes")).content.split("\n").find((l) => l.startsWith("• Groceries"));
		expect(line).toBe("• Groceries: \u2212$72.40 left (over its amount, of $245.00)");
	});
});

describe("selecting an envelope", () => {
	test("two envelopes with one name: asks for the tag instead of guessing", async () => {
		await insertEnvelopes(row("twin", "groceries", "twin"));
		const reply = await ask("spend", { amount: 5, envelope: "Groceries" });
		expect(reply.ephemeral).toBe(true);
		expect(reply.content).toBe(`More than one envelope fits "Groceries". Use its #tag instead.`);
		expect((await ask("spend", { amount: 5, envelope: "#twin" })).content).toContain("from groceries?");
	});
});

describe("long lists fit one message", () => {
	test("/envelopes with a hundred envelopes ends '…and N more' under 2000 characters", async () => {
		await insertEnvelopes(
			...Array.from({ length: 100 }, (_, i) =>
				row(
					`many-${String(i)}`,
					`Envelope number ${String(i)} with a rather long name`,
					`many${"a".repeat(i % 9)}${String(i)}`,
				),
			),
		);
		const reply = await ask("envelopes");
		expect(reply.content.length).toBeLessThanOrEqual(MAX_REPLY_CHARS);
		expect(reply.content).toMatch(/…and \d+ more$/);
		expect(reply.content.startsWith("What's left in each open envelope")).toBe(true);
		const unknown = await ask("spend", { amount: 5, envelope: "nope" });
		expect(unknown.content.length).toBeLessThanOrEqual(MAX_REPLY_CHARS);
	});
});

describe("when nothing can be read or there is nothing to list", () => {
	const failing = brokenDb("the database is down");

	test("a database that fails is one private apology (no detail), for each reading command", async () => {
		for (const [name, options] of [
			["balance", {}],
			["envelopes", {}],
			["funds", {}],
			["spend", { amount: 5 }],
			["spend", { amount: 5, envelope: "Groceries" }],
		] as const) {
			const reply = await ask(name, options, failing);
			expect(reply.content, name).toBe(COULDNT_READ);
			expect(reply.ephemeral, name).toBe(true);
			expect(reply.content).not.toMatch(/database|down|Error/);
		}
	});

	test("a bank that hasn't reported checking yet says so, privately", async () => {
		await sql(`UPDATE accounts SET balance_cents = NULL WHERE role = 'checking'`);
		for (const [name, options] of [
			["balance", {}],
			["envelopes", {}],
			["spend", { amount: 5 }],
		] as const) {
			const reply = await ask(name, options);
			expect(reply.content, name).toBe(NO_BALANCE);
			expect(reply.ephemeral, name).toBe(true);
		}
		// The funds list doesn't need the forecast.
		expect((await ask("funds")).ephemeral).toBe(false);
		await sql(`UPDATE accounts SET balance_cents = 482150 WHERE role = 'checking'`);
	});

	test("with every custom envelope archived: no funds, and only the weekly ones to pick", async () => {
		await sql(`UPDATE envelopes SET archived_at = '2026-11-01T00:00:00Z' WHERE built_in = 0`);
		expect((await ask("funds")).content).toBe(NO_FUNDS);
		const spend = await ask("spend", { amount: 5, envelope: "Fester" });
		expect(spend.content).toBe(
			`I couldn't find an envelope called "Fester". You can pick: Eating out, Groceries, Shopping.`,
		);
		expect(spend.ephemeral).toBe(true);
	});
});
