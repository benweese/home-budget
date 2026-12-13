import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { dateInZone, parseIsoDate, type IsoDate } from "@home-budget/core";
import type { StoredEntry } from "../../src/db/map.ts";
import { createDb } from "../../src/db/index.ts";
import { loadHousehold } from "../../src/api/load.ts";
import { forecastRecurringOf, householdForecast } from "../../src/api/model.ts";
import { householdSettings } from "../../src/db/settings.ts";
import { NOW, seedApi } from "./helpers.ts";

seedApi();

const today = () => dateInZone(new Date(NOW), "America/New_York");

// A variable bill plans what the bank last posted for it (MR-255). The household is read from the seed and changed in memory only.
describe("the Worker hands a variable bill's last posted charge to the forecast (MR-255)", () => {
	const setup = async () => {
		const household = await loadHousehold(createDb(env.DB));
		const item = household.recurring.find(
			(r) => r.amountCents < 0 && r.paycheck === undefined && !r.name.toLowerCase().includes("mortgage"),
		);
		const model = household.entries.find((e) => e.status === "posted" && e.amountCents < 0);
		if (item === undefined || model === undefined) throw new Error("The seed has no bill or posted charge.");
		const variable = {
			...household,
			recurring: household.recurring.map((r) =>
				r.id === item.id ? { ...r, kind: "variable bill" as const } : r,
			),
		};
		// A charge shaped like a stored one, with none of the links a bank charge does not have.
		const charge = (
			id: string,
			cents: number,
			date: IsoDate,
			status: StoredEntry["status"] = "posted",
		): StoredEntry => {
			const made: { -readonly [K in keyof StoredEntry]: StoredEntry[K] } = {
				...model,
				id,
				amountCents: cents,
				date,
				status,
				note: item.name,
			};
			delete made.recurringId;
			delete made.scheduledDate;
			delete made.movementKind;
			delete made.merchant;
			delete made.fundReturn;
			return made;
		};
		return { household: variable, item, charge };
	};

	test("a variable bill carries the newest posted charge, and a fixed one does not", async () => {
		const { household, item, charge } = await setup();
		const now = today();
		const withCharges = {
			...household,
			entries: [
				...household.entries,
				charge("lastcharge-old", item.amountCents - 100, parseIsoDate("2026-10-01")),
				charge("lastcharge-new", item.amountCents - 700, parseIsoDate("2026-11-01")),
				charge("lastcharge-unposted", item.amountCents - 900, parseIsoDate("2026-11-02"), "charged"),
			],
		};
		const settings = householdSettings(withCharges.settingRows, now);
		const variable = forecastRecurringOf(withCharges, settings, now).find((r) => r.id === item.id);
		expect(variable?.lastActualCents).toBe(item.amountCents - 700);
		// Without today (the flags read it this way) nothing is added.
		expect(forecastRecurringOf(withCharges, settings).find((r) => r.id === item.id)).not.toHaveProperty(
			"lastActualCents",
		);
		const fixed = {
			...withCharges,
			recurring: withCharges.recurring.map((r) => ({ ...r, kind: "fixed" as const })),
		};
		expect(forecastRecurringOf(fixed, settings, now).find((r) => r.id === item.id)).not.toHaveProperty(
			"lastActualCents",
		);
		// The planned line follows the charge.
		const forecast = householdForecast(withCharges, now);
		const line = forecast.days
			.flatMap((d) => d.lines)
			.find((l) => l.kind === "recurring" && l.itemId === item.id);
		expect(line).toMatchObject({
			amountCents: item.amountCents - 700,
			lastCharge: { ruleCents: item.amountCents },
		});
	});

	test("a variable bill with nothing posted for it plans its rule's amount", async () => {
		const { household, item } = await setup();
		const now = today();
		const forecast = householdForecast(household, now);
		const line = forecast.days
			.flatMap((d) => d.lines)
			.find((l) => l.kind === "recurring" && l.itemId === item.id);
		expect(line).toMatchObject({ amountCents: item.amountCents });
		expect(line).not.toHaveProperty("lastCharge");
	});
});
