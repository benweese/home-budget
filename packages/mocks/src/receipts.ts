/**
 * The Addams household's made-up receipts (MR-502 to MR-506): one waiting to be checked, one saved and attached to its charge, one that
 * doesn't add up, and the charges they can be attached to. Every store and amount is invented.
 */

import {
	addDays,
	parseIsoDate,
	type Receipt,
	type ReceiptCharge,
	type ReceiptReading,
} from "@home-budget/core";

export type ReceiptScenario = "empty" | "list";

const day = (date: string, days: number) => addDays(parseIsoDate(date), days);

export function receiptChargeFixtures(days = 0): readonly ReceiptCharge[] {
	return [
		{ id: "charge-toys", date: day("2026-12-01", days), amountCents: -3_250, label: "Spooky Toys" },
		{ id: "charge-apothecary", date: day("2026-11-28", days), amountCents: -1_899, label: "Old Apothecary" },
		{ id: "charge-hardware", date: day("2026-11-30", days), amountCents: -4_210, label: "Crypt Hardware" },
	];
}

export function receiptFixtures(start: ReceiptScenario, days = 0): readonly Receipt[] {
	if (start === "empty") return [];
	const at = (date: string): string => `${day(date, days)}T18:00:00.000Z`;
	return [
		{
			id: "receipt-toys",
			status: "confirmed",
			store: "Spooky Toys",
			receiptNumber: "ST-204",
			boughtOn: day("2026-12-01", days),
			totalCents: 3_250,
			taxCents: 250,
			lines: [
				{ description: "Headless doll", cents: 2_200 },
				{ description: "Train set rails", cents: 800 },
			],
			entryId: "charge-toys",
			file: "image/png",
			createdBy: "morticia",
			updatedAt: at("2026-12-01"),
		},
		{
			id: "receipt-apothecary",
			status: "confirmed",
			store: "Old Apothecary",
			receiptNumber: null,
			boughtOn: day("2026-11-28", days),
			totalCents: 1_899,
			taxCents: null,
			lines: [{ description: "Bath salts", cents: 1_500 }],
			entryId: null,
			file: null,
			createdBy: "gomez",
			updatedAt: at("2026-11-28"),
		},
		{
			id: "receipt-hardware",
			status: "review",
			store: "Crypt Hardware",
			receiptNumber: "CH-31",
			boughtOn: day("2026-11-30", days),
			totalCents: 4_210,
			taxCents: 310,
			lines: [
				{ description: "Rope, 50 ft", cents: 2_400 },
				{ description: "Shovel", cents: 1_500 },
			],
			entryId: null,
			file: "image/png",
			createdBy: "morticia",
			updatedAt: at("2026-11-30"),
		},
	];
}

/** What the mock "reads" off any file sent to it. */
export function receiptReadingFixture(days = 0): ReceiptReading {
	return {
		store: "Crypt Hardware",
		receiptNumber: "CH-31",
		boughtOn: day("2026-11-30", days),
		totalCents: 4_210,
		taxCents: 310,
		lines: [
			{ description: "Rope, 50 ft", cents: 2_400 },
			{ description: "Shovel", cents: 1_500 },
		],
	};
}

/** A one-pixel picture, so a kept "photo" has something to draw. */
export const RECEIPT_PICTURE =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
