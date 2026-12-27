/**
 * The mock of marking gifts bought from a receipt (MR-507; dev, the demo and tests only). It reads the receipts and the Christmas mocks'
 * own rows and checks with the SAME core code as the Worker. The same request id answers the same and writes once.
 */

import {
	RECEIPT_WORDS,
	receiptGiftsCheck,
	receiptGiftsView,
	receiptGiftYear,
	type ReceiptGiftsView,
	type ReceiptGiftSeason,
} from "@home-budget/core";
import type { ReceiptGiftsBody, ReceiptGiftsResult, ReceiptGiftsSaveResult } from "@home-budget/core/wire";
import { DataSourceError } from "./data-source.ts";
import type { MockChristmas } from "./mock-christmas.ts";
import type { MockReceipts } from "./mock-receipts.ts";

/** The receipt-to-gifts calls of the mock data source. */
export interface MockReceiptGifts {
	receiptGifts(id: string): Promise<ReceiptGiftsResult>;
	markReceiptGifts(id: string, body: ReceiptGiftsBody): Promise<ReceiptGiftsSaveResult>;
}

const USED = "That request id was already used for something else. Make a new request.";

/** Links the mock receipts to the mock Christmas list. */
export function createMockReceiptGifts(options: {
	readonly receipts: MockReceipts;
	readonly christmas: MockChristmas;
}): MockReceiptGifts {
	const { receipts, christmas } = options;
	const seen = new Map<string, { readonly request: string; readonly count: number }>();

	const rows = async (
		id: string,
	): Promise<{ view: ReceiptGiftsView; season: ReceiptGiftSeason } | undefined> => {
		const data = await receipts.receipts();
		const receipt = data.receipts.find((r) => r.id === id);
		if (receipt === undefined) return undefined;
		const season = christmas.receiptGiftSeason(receiptGiftYear(receipt.boughtOn ?? data.today));
		return { view: receiptGiftsView(receipt, season, data.today), season };
	};
	const gone = { kind: "gone", message: RECEIPT_WORDS.gone } as const;

	return {
		receiptGifts: async (id) => (await rows(id))?.view ?? gone,
		markReceiptGifts: async (id, { requestId, ...body }) => {
			const request = JSON.stringify([id, body]);
			const now = await rows(id);
			const first = seen.get(requestId);
			if (first !== undefined) {
				if (first.request !== request) throw new DataSourceError(USED, { status: 409 });
				return { kind: "marked", count: first.count };
			}
			if (now === undefined) return gone;
			const checked = receiptGiftsCheck(now.view, now.season.gifts, body);
			if (!checked.ok) return { kind: checked.kind, message: checked.message };
			christmas.markReceiptGifts(now.season.year, id, checked.changes);
			seen.set(requestId, { request, count: checked.changes.length });
			return { kind: "marked", count: checked.changes.length };
		},
	};
}
