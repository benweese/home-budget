import { describe, expect, test } from "vitest";
import {
	buildForecast,
	dateInZone,
	occurrenceForm,
	ruleAmountQuestion,
	ruleAmountRequest,
} from "@home-budget/core";
import {
	ledgerSnapshotSchema,
	occurrenceAnswerSchema,
	recurringSaveResultSchema,
	recurringSnapshotSchema,
} from "@home-budget/core/wire";
import { call, NOW, seedApi } from "./helpers.ts";

seedApi();

// "Update the recurring amount from now on?" (MR-256): the Yes is the Recurring page's own save, from the date's own day, and the
// date then stops reading as changed, because the rule says what it said.
describe("Yes, update the recurring amount (MR-256)", () => {
	test("changes the rule from the date on, with the page's own save, and the date reads as the rule again", async () => {
		const today = dateInZone(new Date(NOW), "America/New_York");
		const ledger = async () =>
			ledgerSnapshotSchema.parse(await (await call("/api/snapshot/ledger", { as: "gomez" })).json());
		const lines = async () => {
			const snapshot = await ledger();
			const forecast = buildForecast({ ...snapshot.ledger, today });
			return forecast.days.flatMap((day) =>
				day.lines.flatMap((line) => (line.kind === "recurring" ? [{ date: day.date, line }] : [])),
			);
		};
		const page = recurringSnapshotSchema.parse(
			await (await call("/api/recurring/snapshot", { as: "gomez" })).json(),
		);
		const pick = (await lines()).find(
			(l) =>
				l.line.amountCents < 0 &&
				l.line.paycheck === undefined &&
				!l.line.itemId.startsWith("mortgage") &&
				page.items.some((i) => i.id === l.line.itemId && i.setAside !== true),
		);
		if (pick === undefined) throw new Error("The seed has no bill on both lists.");
		const record = page.items.find((i) => i.id === pick.line.itemId);
		if (record === undefined) throw new Error("unreachable");
		const ref = { itemId: pick.line.itemId, scheduled: pick.line.scheduled };
		const size = Math.abs(pick.line.amountCents) + 3_300;
		const typed = `${String(Math.floor(size / 100))}.${String(size % 100).padStart(2, "0")}`;

		// 1. This date alone: the amount is a change, and the question is asked.
		const edited = occurrenceAnswerSchema.parse(
			await (
				await call("/api/ledger/occurrences/edit", {
					as: "gomez",
					method: "POST",
					body: {
						...ref,
						amountText: typed,
						name: pick.line.name,
						date: pick.date,
						requestId: "update-rule-1-00",
					},
				})
			).json(),
		);
		expect(edited).toMatchObject({ ok: true, kind: "edit" });
		const changed = (await lines()).find(
			(l) => l.line.scheduled === ref.scheduled && l.line.itemId === ref.itemId,
		);
		expect(changed?.line.rule).toBeDefined();
		expect(changed?.line.amountCents).toBe(-size);
		const snapshot = await ledger();
		const form = occurrenceForm(snapshot, ref, new Date(NOW));
		expect(form && ruleAmountQuestion(form, typed)).toMatchObject({ newCents: size });

		// 2. Yes: the Recurring page's save, from the date's own day.
		const request = ruleAmountRequest(record, size, ref.scheduled, page.today);
		const saved = recurringSaveResultSchema.parse(
			await (
				await call("/api/recurring", {
					as: "gomez",
					method: "POST",
					body: { ...request, requestId: "update-rule-2-00" },
				})
			).json(),
		);
		expect(saved).toMatchObject({ kind: "saved", change: "changed" });

		// 3. The new rule is a new row with its own id, so the old row's change for this date no longer applies: the date reads the rule.
		expect(saved.kind === "saved" ? saved.id : "").not.toBe(ref.itemId);
		const after = (await lines()).find(
			(l) =>
				l.line.scheduled === ref.scheduled && l.line.itemId !== ref.itemId && l.line.name === pick.line.name,
		);
		expect(after?.line.amountCents).toBe(-size);
		expect(after?.line.rule).toBeUndefined();
		expect(
			(await lines()).some((l) => l.line.itemId === ref.itemId && l.line.scheduled === ref.scheduled),
		).toBe(false);
		// Later dates follow the rule too.
		const later = (await lines()).filter((l) => l.line.name === pick.line.name && l.date > pick.date);
		for (const one of later) expect(one.line.amountCents).toBe(-size);
		// The old row ended the day before and a new one began: the page lists both.
		const pageAfter = recurringSnapshotSchema.parse(
			await (await call("/api/recurring/snapshot", { as: "gomez" })).json(),
		);
		expect(pageAfter.items.filter((i) => i.name === record.name).length).toBeGreaterThanOrEqual(2);
	});

	test("a Member is refused the Recurring page's save", async () => {
		const response = await call("/api/recurring", {
			as: "morticia",
			method: "POST",
			body: { requestId: "update-rule-member-00" },
		});
		expect(response.status).toBe(403);
	});
});
