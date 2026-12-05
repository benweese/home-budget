import { describe, expect, test } from "vitest";
import { partnerHome } from "@home-budget/core";
import { partnerSnapshotSchema } from "@home-budget/core/wire";
import { call, client, NOW, ok, seedApi, sql } from "./helpers.ts";

seedApi();

// The seed's "today" is Thu 2026-12-03, in the envelope week Tue Dec 1 - Mon Dec 7. A charge spent on Wed Dec 2 that the
// bank pull has rolled to Fri Dec 4 (after today) still counts in this week's Groceries: the roll state keeps the day it
// was spent. A second one with no roll state has no known spend day, so it waits for its own day.
const charge = async (id: string, date: string, status: string, cents: number): Promise<void> => {
	await sql(
		`INSERT INTO entries (id, date, amount_cents, status, source, confirmed, note, owner, created_by, created_at, updated_at)
		 VALUES ('${id}', '${date}', -${String(cents)}, '${status}', 'typed', 0, '${id}', 'gomez', 'gomez', '2026-12-02T12:00:00Z', '2026-12-02T12:00:00Z')`,
	);
	await sql(
		`INSERT INTO entry_parts (entry_id, position, envelope_id, cents) VALUES ('${id}', 0, 'groceries', ${String(cents)})`,
	);
};

describe("a charge the bank pull rolled forward", () => {
	test("counts in the week it was spent in, in every page that reads envelopes", async () => {
		const before = await client("morticia").api.envelopes.$get({ query: {} });
		const groceries = (body: Awaited<ReturnType<typeof before.json>>) =>
			"envelopes" in body ? body.envelopes.find((e) => e.id === "groceries") : undefined;
		expect(groceries(ok(before, await before.json()))).toMatchObject({
			spentCents: 11_740,
			leftCents: 12_760,
		});

		await charge("roll-1", "2026-12-04", "charged", 5_000);
		await sql(`INSERT INTO roll_state (entry_id, origin) VALUES ('roll-1', '2026-12-02')`);
		await charge("roll-2", "2026-12-04", "charged", 700);

		const res = await client("morticia").api.envelopes.$get({ query: {} });
		// 5,000 counts (spent Wed Dec 2); the 700 with no roll state is still after today.
		expect(groceries(ok(res, await res.json()))).toMatchObject({
			spentCents: 11_740 + 5_000,
			leftCents: 12_760 - 5_000,
			reserveCents: 12_760 - 5_000,
		});

		// Partner's page reads the same snapshot: the card says what is left.
		const snapshot = partnerSnapshotSchema.parse(
			await (await call("/api/snapshot/partner", { as: "morticia" })).json(),
		);
		expect(snapshot.ledger.entries.find((e) => e.id === "roll-1")).toMatchObject({ spentOn: "2026-12-02" });
		expect(snapshot.ledger.entries.find((e) => e.id === "roll-2")?.spentOn).toBeUndefined();
		const card = partnerHome(snapshot, new Date(NOW)).envelopes.cards.find((c) => c.id === "groceries");
		expect(card).toMatchObject({ leftCents: 12_760 - 5_000 });

		// The forecast holds what is left once, on the Friday: the rolled charge counts as the charge, not again as left.
		const forecast = await client("morticia").api.forecast.$get({ query: { days: "3" } });
		const friday = ok(forecast, await forecast.json()).days.find((d) => d.date === "2026-12-04");
		expect(friday?.lines.filter((l) => l.kind === "reserve" && l.refId === "groceries")).toEqual([
			expect.objectContaining({ amountCents: -(12_760 - 5_000) }),
		]);
	});

	test("a Planned line never moves: the roll state doesn't pull it into an earlier day", async () => {
		await charge("roll-3", "2026-12-05", "planned", 900);
		await sql(`INSERT INTO roll_state (entry_id, origin) VALUES ('roll-3', '2026-12-02')`);
		const res = await client("morticia").api.envelopes.$get({ query: {} });
		const groceries = ok(res, await res.json()).envelopes.find((e) => e.id === "groceries");
		// Still 11,740 + 5,000 from the first test: the planned 900 counts only from its own day.
		expect(groceries?.spentCents).toBe(11_740 + 5_000);
	});

	test("a roll-state row with only a vanish day has no origin: the line counts on its own day", async () => {
		await charge("roll-4", "2026-12-02", "charged", 400);
		await sql(`INSERT INTO roll_state (entry_id, vanished_on) VALUES ('roll-4', '2026-12-01')`);
		const snapshot = partnerSnapshotSchema.parse(
			await (await call("/api/snapshot/partner", { as: "morticia" })).json(),
		);
		const line = snapshot.ledger.entries.find((e) => e.id === "roll-4");
		expect(line).toBeDefined();
		expect(line?.spentOn).toBeUndefined();
	});
});
