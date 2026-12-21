import { beforeAll, describe, expect, test } from "vitest";
import * as t from "../../src/db/schema.ts";
import { seedAddams } from "../../src/db/seed.ts";
import { failure, sqlRun, testDb } from "./helpers.ts";

const db = testDb();
const TS = "2026-12-04T09:00:00.000Z";

const reminder = (over: Partial<typeof t.reminders.$inferInsert> = {}): typeof t.reminders.$inferInsert => ({
	id: `reminder-${crypto.randomUUID().slice(0, 12)}`,
	text: "Cancel the trial",
	dueOn: "2026-12-28",
	doneAt: null,
	notifiedAt: null,
	createdBy: "morticia",
	createdAt: TS,
	archivedAt: null,
	...over,
});

beforeAll(async () => {
	await seedAddams(db);
	await db.insert(t.reminders).values(reminder({ id: "reminder-seed" }));
});

describe("the reminders table", () => {
	test("holds only what the rules allow", async () => {
		const bad: Partial<typeof t.reminders.$inferInsert>[] = [
			{ text: "   " },
			{ text: "x".repeat(201) },
			{ dueOn: "2026-02-30" },
			{ dueOn: "tomorrow" },
			{ doneAt: "yesterday" },
			{ notifiedAt: "2026-12-04" },
			{ createdAt: "yesterday" },
			{ archivedAt: "later" },
			{ createdBy: "nobody" },
		];
		for (const over of bad) {
			expect(
				await failure(() => db.insert(t.reminders).values(reminder(over))),
				JSON.stringify(over),
			).toMatch(/constraint|FOREIGN KEY/i);
		}
		expect(
			await failure(() =>
				sqlRun(
					`INSERT INTO reminders (id, text, due_on, created_by, created_at) VALUES ('r-null', 'x', NULL, 'gomez', '${TS}')`,
				),
			),
		).toMatch(/constraint/i);
		await db.insert(t.reminders).values(reminder({ text: "x".repeat(200) }));
	});

	test("is never deleted or replaced, and its keys never change", async () => {
		expect(await failure(() => sqlRun(`DELETE FROM reminders`))).toMatch(/archived, never deleted/);
		expect(await failure(() => db.insert(t.reminders).values(reminder({ id: "reminder-seed" })))).toMatch(
			/never replaced|constraint/i,
		);
		expect(
			await failure(() => sqlRun(`UPDATE reminders SET id = 'other' WHERE id = 'reminder-seed'`)),
		).toMatch(/never changes/);
		expect(
			await failure(() => sqlRun(`UPDATE reminders SET created_by = 'gomez' WHERE id = 'reminder-seed'`)),
		).toMatch(/never change/);
	});

	test("is ticked, pinged and changed in place, and archived once", async () => {
		await sqlRun(`UPDATE reminders SET text = 'New words', due_on = '2026-12-30' WHERE id = 'reminder-seed'`);
		await sqlRun(`UPDATE reminders SET done_at = '${TS}' WHERE id = 'reminder-seed'`);
		await sqlRun(`UPDATE reminders SET done_at = NULL, notified_at = '${TS}' WHERE id = 'reminder-seed'`);
		await sqlRun(`UPDATE reminders SET notified_at = NULL WHERE id = 'reminder-seed'`);
		await sqlRun(`UPDATE reminders SET archived_at = '${TS}' WHERE id = 'reminder-seed'`);
		expect(
			await failure(() => sqlRun(`UPDATE reminders SET archived_at = NULL WHERE id = 'reminder-seed'`)),
		).toMatch(/stays removed/);
	});
});
