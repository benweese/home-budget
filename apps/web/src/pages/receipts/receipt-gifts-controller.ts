/**
 * Marking gifts bought from a receipt (MR-507), as signals: the panel for one receipt, what was picked and the press. It reads and writes
 * only through a {@link DataSource}; which gifts may be picked and what is wrong with a pick is core's. The Receipts controller owns it,
 * so the notice and where focus goes are the page's.
 */

import { batch, signal } from "@preact/signals";
import {
	receiptGiftPicks,
	receiptGiftsFormCheck,
	RECEIPT_GIFT_WORDS,
	type ReceiptGiftErrors,
	type ReceiptGiftPickInput,
	type ReceiptGiftsData,
} from "@home-budget/core";
import { ERROR_SUMMARY_FROM } from "../../components/list-kit.ts";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { RECEIPTS_WORDS as W } from "./receipts-words.ts";

/** The gifts panel of one receipt: reading, failed, refused by the server, or ready with the picks. */
export type GiftsPanel = { readonly receiptId: string } & (
	| { readonly kind: "loading" }
	| { readonly kind: "failed"; readonly message: string }
	| { readonly kind: "refused"; readonly message: string }
	| {
			readonly kind: "ready";
			readonly data: ReceiptGiftsData;
			readonly picks: readonly ReceiptGiftPickInput[];
			readonly errors: ReceiptGiftErrors;
	  }
);

/** What the Receipts page says about a press; also the shape of the Receipts controller's own notices. */
export interface GiftsNotice {
	readonly kind: "working" | "saved" | "refused" | "problem";
	readonly title: string;
	/** Offers the way to the Christmas list. */
	readonly christmas?: true;
}

/**
 * What the Receipts controller lends the gifts panel. `requestFor` gives a press's request id, which is kept for a retry
 * until `answered`.
 */
export interface GiftsHost {
	readonly source: DataSource;
	readonly requestFor: (key: string) => string;
	readonly answered: (key: string) => void;
	readonly say: (notice: GiftsNotice | undefined) => void;
	readonly moveFocus: (id: string) => void;
	/** Reads the receipts list again (a receipt changed or went). */
	readonly refresh: () => Promise<void>;
}

const messageOf = (error: unknown, fallback: string): string =>
	error instanceof DataSourceError && error.message !== "" ? error.message : fallback;

/** What the panel held before it was read again. */
interface Held {
	/** The receipt's last change then. */
	readonly basis: string;
	readonly picks: readonly ReceiptGiftPickInput[];
}

/**
 * The picks of a fresh read. What was picked and typed is kept for items whose gift is still offered, and only while the receipt is the
 * same one: a changed receipt's items may have moved or changed price.
 */
function keeping(data: ReceiptGiftsData, held: Held | undefined): readonly ReceiptGiftPickInput[] {
	const offered = new Set(data.gifts.map((g) => g.id));
	const same = held?.basis === data.basis ? held.picks : [];
	const earlier = new Map(same.map((p) => [p.line, p]));
	return receiptGiftPicks(data).map((pick) => {
		const old = earlier.get(pick.line);
		return old !== undefined && offered.has(old.giftId) ? old : pick;
	});
}

/** The signals and actions of the panel that marks a receipt's items as bought gifts (MR-507). */
export function createReceiptGiftsController(host: GiftsHost) {
	const { source, say, moveFocus } = host;
	const panel = signal<GiftsPanel | undefined>(undefined);
	const marking = signal(false);
	/** Counts reads, so only the newest one is shown. */
	let reads = 0;

	const read = async (receiptId: string, held?: Held): Promise<void> => {
		reads += 1;
		const mine = reads;
		let next: GiftsPanel;
		try {
			const result = await source.receiptGifts(receiptId);
			next =
				result.kind === "ready"
					? { receiptId, kind: "ready", data: result.data, picks: keeping(result.data, held), errors: {} }
					: { receiptId, kind: "refused", message: result.message };
		} catch (error) {
			next = { receiptId, kind: "failed", message: messageOf(error, W.unreadable) };
		}
		if (mine === reads && panel.value?.receiptId === receiptId) panel.value = next;
	};

	const open = async (receiptId: string): Promise<void> => {
		batch(() => {
			panel.value = { receiptId, kind: "loading" };
			say(undefined);
		});
		moveFocus("gifts-heading");
		await read(receiptId);
	};

	const retry = async (): Promise<void> => {
		const current = panel.value;
		if (current?.kind !== "failed") return;
		await open(current.receiptId);
	};

	/** Not while a press is on its way: its answer belongs to this panel. */
	const close = (): void => {
		const current = panel.value;
		if (current === undefined || marking.value) return;
		panel.value = undefined;
		moveFocus(`gifts:${current.receiptId}`);
	};

	const change = (line: number, part: "giftId" | "price", value: string): void => {
		const current = panel.value;
		if (current?.kind !== "ready") return;
		const prefix = `line-${String(line)}-`;
		panel.value = {
			...current,
			picks: current.picks.map((p) => (p.line === line ? { ...p, [part]: value } : p)),
			// Changing a gift also answers "already picked" and "pick one" wherever they show.
			errors: Object.fromEntries(
				Object.entries(current.errors).filter(([key, message]) =>
					part === "price"
						? key !== `${prefix}price`
						: !key.startsWith(prefix) &&
							message !== RECEIPT_GIFT_WORDS.twice &&
							message !== RECEIPT_GIFT_WORDS.none,
				),
			),
		};
	};

	const mark = async (): Promise<void> => {
		const current = panel.value;
		if (current?.kind !== "ready" || marking.value) return;
		const checked = receiptGiftsFormCheck(current.data, current.picks);
		if (!checked.ok) {
			panel.value = { ...current, errors: checked.errors };
			moveFocus(
				Object.keys(checked.errors).length >= ERROR_SUMMARY_FROM ? "summary" : `field:${checked.first}`,
			);
			return;
		}
		const { receiptId } = current;
		const key = `gifts:${receiptId}:${JSON.stringify(checked.request)}`;
		marking.value = true;
		say({ kind: "working", title: W.giftsSaving });
		try {
			const result = await source.markReceiptGifts(receiptId, {
				basis: checked.request.basis,
				picks: [...checked.request.picks],
				requestId: host.requestFor(key),
			});
			host.answered(key);
			if (result.kind === "marked") {
				batch(() => {
					panel.value = undefined;
					say({ kind: "saved", title: W.giftsMarked(result.count), christmas: true });
				});
				moveFocus("status");
				return;
			}
			say({ kind: "refused", title: result.message });
			if (result.kind === "gone") {
				panel.value = undefined;
				await host.refresh();
			} else {
				await host.refresh();
				await read(receiptId, { basis: current.data.basis, picks: current.picks });
			}
			moveFocus("status");
		} catch (error) {
			say({ kind: "problem", title: messageOf(error, W.problemGifts) });
			moveFocus("status");
		} finally {
			marking.value = false;
		}
	};

	return { panel, marking, open, retry, close, change, mark };
}
