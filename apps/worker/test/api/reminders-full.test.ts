import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { REMINDER_MAX_ACTIVE, parseIsoDate } from "@home-budget/core";
import { reminderSaveResultSchema } from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import { persistNewReminder } from "../../src/api/reminder-writes.ts";
import type { Clock, Viewer } from "../../src/api/env.ts";
import { call, seedApi } from "./helpers.ts";

seedApi();

const viewer: Viewer = { id: "gomez", name: "Gomez", role: "admin" };
const clock: Clock = {
	now: new Date("2026-12-03T15:00:00Z"),
	today: parseIsoDate("2026-12-03"),
	timeZone: "America/Chicago",
	overridden: false,
};
const fields = (text: string) => ({ text, date: parseIsoDate("2026-12-30") });

const count = async (): Promise<number> =>
	(await env.DB.prepare("SELECT COUNT(*) AS n FROM reminders").first<{ n: number }>())?.n ?? -1;

describe("the cap", () => {
	test("the list is capped: a full list refuses another, in core and in the insert", async () => {
		const have = await count();
		const db = createDb(env.DB);
		for (let i = have; i < REMINDER_MAX_ACTIVE; i++) {
			const id = await persistNewReminder(db, {
				requestId: `fill-${String(i)}`,
				request: "[]",
				viewer,
				clock,
				fields: fields(`Filler ${String(i)}`),
				answer: {},
			});
			expect(id).toBeDefined();
		}
		const res = await call("/api/reminders", {
			as: "gomez",
			method: "POST",
			body: { requestId: "over-the-cap", text: "One more", date: "2026-12-28" },
		});
		expect(reminderSaveResultSchema.parse(await res.json())).toMatchObject({ kind: "full" });
		expect(
			await persistNewReminder(db, {
				requestId: "fill-over",
				request: "[]",
				viewer,
				clock,
				fields: fields("Over"),
				answer: {},
			}),
		).toBeUndefined();
	});
});
