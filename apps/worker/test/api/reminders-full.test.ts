import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { REMINDER_MAX_ACTIVE } from "@home-budget/core";
import { reminderSaveResultSchema } from "@home-budget/core/wire";
import { createDb } from "../../src/db/index.ts";
import { persistNewReminder } from "../../src/api/reminder-writes.ts";
import { call, seedApi } from "./helpers.ts";

seedApi();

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
				viewer: { id: "gomez", role: "admin" } as never,
				clock: { now: new Date("2026-12-03T15:00:00Z"), today: "2026-12-03" } as never,
				fields: { text: `Filler ${String(i)}`, date: "2026-12-30" as never },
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
		const clock = { now: new Date("2026-12-03T15:00:00Z"), today: "2026-12-03" } as never;
		expect(
			await persistNewReminder(db, {
				requestId: "fill-over",
				request: "[]",
				viewer: { id: "gomez", role: "admin" } as never,
				clock,
				fields: { text: "Over", date: "2026-12-30" as never },
				answer: {},
			}),
		).toBeUndefined();
	});
});
