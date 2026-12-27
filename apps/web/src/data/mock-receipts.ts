/**
 * The mock of the Receipts page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but memory).
 * It answers what the Worker answers, with the SAME core code: a file is checked by `receiptFileProblem`, a save by `receiptSaveCheck`.
 * "Reading" a file always finds the same made-up receipt. The list starts as `?receipts=list|empty` says (`empty` when nothing is said).
 */

import {
	RECEIPT_WORDS,
	dateInZone,
	receiptChargesFor,
	receiptFileProblem,
	receiptSaveCheck,
	type Receipt,
} from "@home-budget/core";
import type {
	ReceiptFile,
	ReceiptReadBody,
	ReceiptReadResult,
	ReceiptRemoveBody,
	ReceiptRemoveResult,
	ReceiptSaveBody,
	ReceiptSaveResult,
	ReceiptsData,
	ReceiptUploadBody,
	ReceiptUploadResult,
} from "@home-budget/core/wire";
import {
	RECEIPT_PICTURE,
	receiptChargeFixtures,
	receiptFixtures,
	receiptReadingFixture,
	settings,
	type ReceiptScenario,
} from "@home-budget/mocks";
import { DataSourceError } from "./data-source.ts";

/** The Receipts page calls of the mock data source. */
export interface MockReceipts {
	receipts(): Promise<ReceiptsData>;
	uploadReceipt(body: ReceiptUploadBody): Promise<ReceiptUploadResult>;
	readReceipt(id: string, body: ReceiptReadBody): Promise<ReceiptReadResult>;
	saveReceipt(body: ReceiptSaveBody): Promise<ReceiptSaveResult>;
	removeReceipt(id: string, body: ReceiptRemoveBody): Promise<ReceiptRemoveResult>;
	receiptFile(id: string): Promise<ReceiptFile>;
}

const USED = "That request id was already used for something else. Make a new request.";

/** Builds the mock receipt store, seeded by the `?receipts=` switch. */
export function createMockReceipts(options: {
	readonly personId: string;
	readonly start: ReceiptScenario | undefined;
	readonly clock: Date;
	/** Whole days the public demo follows today by (0 for a scenario). */
	readonly days: number;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}): MockReceipts {
	const { personId, fail, days } = options;
	const today = dateInZone(options.clock, settings.timeZone);
	const charges = receiptChargeFixtures(days);
	const chargeIds = new Set(charges.map((c) => c.id));
	let list: readonly Receipt[] = receiptFixtures(options.start ?? "empty", days);
	const files = new Map<string, ReceiptFile>(
		list.flatMap((r) => (r.file === null ? [] : [[r.id, { type: r.file, data: RECEIPT_PICTURE }] as const])),
	);
	const seen = new Map<string, { readonly request: string; readonly id: string }>();
	let changes = 0;

	/** A new `basis` each time something changes. */
	const stamp = (): string => {
		changes += 1;
		return new Date(options.clock.getTime() + changes).toISOString();
	};
	const replay = (requestId: string, request: string): string | undefined => {
		const first = seen.get(requestId);
		if (first === undefined) return undefined;
		if (first.request !== request) throw new DataSourceError(USED, { status: 409 });
		return first.id;
	};
	const answer = <T>(work: () => T): Promise<T> => {
		const failed = fail();
		if (failed !== undefined) return failed;
		try {
			return Promise.resolve(work());
		} catch (error) {
			return Promise.reject(error instanceof Error ? error : new Error("mock"));
		}
	};
	const blank = (id: string, file: ReceiptFile["type"]): Receipt => ({
		id,
		status: "review",
		store: null,
		receiptNumber: null,
		boughtOn: null,
		totalCents: null,
		taxCents: null,
		lines: [],
		entryId: null,
		file,
		createdBy: personId,
		updatedAt: stamp(),
	});

	return {
		receipts: () =>
			answer(() => ({
				today,
				receipts: list,
				charges: receiptChargesFor(list, charges, today),
				storage: true,
			})),

		uploadReceipt: ({ requestId, type, data }) =>
			answer((): ReceiptUploadResult => {
				const first = replay(requestId, `${type} ${data}`);
				if (first !== undefined) return { kind: "added", id: first };
				const problem = receiptFileProblem(
					type,
					Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
				);
				if (problem !== undefined) return { kind: "refused", message: problem };
				const id = `receipt-${requestId}`;
				list = [...list, blank(id, type)];
				files.set(id, { type, data });
				seen.set(requestId, { request: `${type} ${data}`, id });
				return { kind: "added", id };
			}),

		readReceipt: (id) =>
			answer((): ReceiptReadResult => {
				const receipt = list.find((r) => r.id === id);
				if (receipt === undefined) return { kind: "gone", message: RECEIPT_WORDS.gone };
				if (receipt.status === "review" && receipt.store === null && receipt.totalCents === null) {
					const read = receiptReadingFixture(days);
					list = list.map((r) => (r.id === id ? { ...r, ...read, updatedAt: stamp() } : r));
				}
				return { kind: "read" };
			}),

		saveReceipt: ({ requestId, ...request }) =>
			answer((): ReceiptSaveResult => {
				const key = JSON.stringify(request);
				const first = replay(requestId, key);
				if (first !== undefined) return { kind: "saved", id: first };
				const current = list.find((r) => r.id === request.id);
				const checked = receiptSaveCheck(request, current, chargeIds);
				if (!checked.ok) {
					return checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message };
				}
				const id = request.id ?? `receipt-${requestId}`;
				const saved: Receipt = {
					id,
					status: "confirmed",
					store: request.store,
					receiptNumber: request.receiptNumber,
					boughtOn: request.boughtOn,
					totalCents: request.totalCents,
					taxCents: request.taxCents,
					lines: request.lines,
					entryId: request.entryId,
					file: current?.file ?? null,
					createdBy: current?.createdBy ?? personId,
					updatedAt: stamp(),
				};
				list = current === undefined ? [...list, saved] : list.map((r) => (r.id === id ? saved : r));
				seen.set(requestId, { request: key, id });
				return { kind: "saved", id };
			}),

		removeReceipt: (id, { requestId }) =>
			answer((): ReceiptRemoveResult => {
				if (replay(requestId, `remove ${id}`) !== undefined) return { kind: "removed" };
				if (!list.some((r) => r.id === id)) return { kind: "gone", message: RECEIPT_WORDS.gone };
				list = list.filter((r) => r.id !== id);
				seen.set(requestId, { request: `remove ${id}`, id });
				return { kind: "removed" };
			}),

		receiptFile: (id) =>
			answer(() => {
				const file = files.get(id);
				if (file === undefined) throw new DataSourceError("That file isn't there.", { status: 404 });
				return file;
			}),
	};
}
