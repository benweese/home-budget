/**
 * The Receipts page's states for `/gallery`: each is the pure `ReceiptsView` on made-up receipts (read through core's own view model, so
 * the words are the real ones), with the form and the notices set by hand. Kept out of `Gallery.tsx` so that file stays a list. Nothing
 * here is real data (and no mock import: the gallery is in every build).
 */

import {
	RECEIPT_GIFT_WORDS,
	RECEIPT_WORDS,
	parseIsoDate,
	receiptFormFor,
	receiptGiftPicks,
	receiptGiftsView,
	receiptsPage,
	type ChristmasGift,
	type Receipt,
	type ReceiptCharge,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import type { GiftsPanel } from "./pages/receipts/receipt-gifts-controller.ts";
import type { ReceiptForm } from "./pages/receipts/receipts-controller.ts";
import { ReceiptsView, type ReceiptsUi } from "./pages/receipts/ReceiptsPage.tsx";
import { RECEIPTS_WORDS as W } from "./pages/receipts/receipts-words.ts";

const none = (): void => undefined;
const FOCUS = { id: "status", seq: 0 } as const;
const d = parseIsoDate;

const ui = (over: Partial<ReceiptsUi> = {}): ReceiptsUi => ({
	form: undefined,
	adding: false,
	saving: false,
	notice: undefined,
	confirmingRemove: undefined,
	busyId: undefined,
	stale: false,
	gifts: undefined,
	marking: false,
	onGifts: none,
	onGiftPick: none,
	onGiftsMark: none,
	onGiftsRetry: none,
	onGiftsClose: none,
	onFile: none,
	onType: none,
	onCheck: none,
	onReadAgain: none,
	onField: none,
	onLine: none,
	onAddLine: none,
	onRemoveLine: none,
	onSave: none,
	onCancel: none,
	onGoToField: none,
	onAskRemove: none,
	onCancelRemove: none,
	onRemove: none,
	onRefresh: none,
	...over,
});

const CHARGES: readonly ReceiptCharge[] = [
	{ id: "c1", date: d("2026-12-01"), amountCents: -3_250, label: "Spooky Toys" },
	{ id: "c2", date: d("2026-11-30"), amountCents: -4_210, label: "Crypt Hardware" },
];

/** Made-up receipts: one to check, one nobody has read, one saved and attached, one that doesn't add up. */
const fixtures = (): readonly Receipt[] => [
	{
		id: "p1",
		status: "review",
		store: "Crypt Hardware",
		receiptNumber: "CH-31",
		boughtOn: d("2026-11-30"),
		totalCents: 4_210,
		taxCents: 310,
		lines: [
			{ description: "Rope, 50 ft", cents: 2_400 },
			{ description: "Shovel", cents: 1_500 },
		],
		entryId: null,
		file: "image/png",
		createdBy: "morticia",
		updatedAt: "2026-11-30T18:00:00.000Z",
	},
	{
		id: "p2",
		status: "review",
		store: null,
		receiptNumber: null,
		boughtOn: null,
		totalCents: null,
		taxCents: null,
		lines: [],
		entryId: null,
		file: "application/pdf",
		createdBy: "gomez",
		updatedAt: "2026-11-29T18:00:00.000Z",
	},
	{
		id: "p3",
		status: "confirmed",
		store: "Spooky Toys",
		receiptNumber: "ST-204",
		boughtOn: d("2026-12-01"),
		totalCents: 3_250,
		taxCents: 250,
		lines: [
			{ description: "Headless doll", cents: 2_200 },
			{ description: "Train set rails", cents: 800 },
		],
		entryId: "c1",
		file: "image/png",
		createdBy: "morticia",
		updatedAt: "2026-12-01T18:00:00.000Z",
	},
	{
		id: "p4",
		status: "confirmed",
		store: "Old Apothecary of the Long and Winding Alley Behind the Cemetery",
		receiptNumber: null,
		boughtOn: d("2026-11-28"),
		totalCents: 1_899,
		taxCents: null,
		lines: [{ description: "Bath salts", cents: 1_500 }],
		entryId: null,
		file: null,
		createdBy: "gomez",
		updatedAt: "2026-11-28T18:00:00.000Z",
	},
];

/** A one-pixel picture: the gallery shows where the photo goes, not a real receipt. */
const PIXEL =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function page(
	receipts: readonly Receipt[],
	over: Partial<ReceiptsUi> = {},
	storage = true,
): ComponentChildren {
	return (
		<div class="receipts">
			<h2>{W.title}</h2>
			<ReceiptsView
				state="ready"
				message=""
				view={receiptsPage(receipts, CHARGES)}
				charges={CHARGES}
				today={d("2026-12-03")}
				storage={storage}
				ui={ui(over)}
				focus={FOCUS}
				onRetry={none}
			/>
		</div>
	);
}

const unready = (state: "loading" | "error", message: string): ComponentChildren => (
	<div class="receipts">
		<h2>{W.title}</h2>
		<ReceiptsView
			state={state}
			message={message}
			view={undefined}
			charges={[]}
			today={d("2026-12-03")}
			storage={false}
			ui={ui()}
			focus={FOCUS}
			onRetry={none}
		/>
	</div>
);

function formFor(receipt: Receipt | undefined, over: Partial<ReceiptForm> = {}): ReceiptForm {
	return {
		input: receiptFormFor(receipt),
		errors: {},
		status: receipt?.status,
		picture: { kind: "none" },
		...over,
	};
}

const gift = (id: string, item: string, over: Partial<ChristmasGift> = {}): ChristmasGift => ({
	id,
	year: 2026,
	recipient: "Wednesday",
	item,
	links: [],
	wrapped: false,
	sent: false,
	archived: false,
	...over,
});

/** The panel for the saved toy receipt, on a made-up gift list; `marked` = one gift already came from it. */
function giftsPanel(receipt: Receipt, gifts: readonly ChristmasGift[], marked = false): GiftsPanel {
	const receiptOf = new Map(marked ? [["g-done", { receiptId: receipt.id, line: "" }]] : []);
	const all = marked
		? [...gifts, gift("g-done", "Music box", { purchasedOn: d("2026-12-01"), actualCents: 1_200 })]
		: gifts;
	const view = receiptGiftsView(
		receipt,
		{ year: 2026, closed: false, gifts: all, receiptOf },
		d("2026-12-03"),
	);
	return view.kind === "ready"
		? {
				receiptId: receipt.id,
				kind: "ready",
				data: view.data,
				picks: receiptGiftPicks(view.data),
				errors: {},
			}
		: { receiptId: receipt.id, kind: "refused", message: view.message };
}

const GIFTS: readonly ChristmasGift[] = [
	gift("g-doll", "Headless doll"),
	gift("g-rails", "Model train track"),
	gift(
		"g-long",
		"A very long gift name that has to wrap on a narrow phone without pushing anything sideways",
		{
			recipient: "Pugsley",
			purchasedOn: d("2026-11-29"),
		},
	),
];

function giftStates(
	list: readonly Receipt[],
	saved: Receipt,
): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const open = giftsPanel(saved, GIFTS, true);
	const picked: GiftsPanel =
		open.kind === "ready"
			? {
					...open,
					picks: open.picks.map((p, i) =>
						i === 0 ? { ...p, giftId: "g-doll" } : { ...p, giftId: "g-doll", price: "" },
					),
					errors: {
						"line-1-gift": RECEIPT_GIFT_WORDS.twice,
						"line-1-price": RECEIPT_GIFT_WORDS.price,
					},
				}
			: open;
	const receiptId = saved.id;
	return [
		{
			title: "Receipts: gifts, reading the list",
			node: page(list, { gifts: { receiptId, kind: "loading" } }),
		},
		{ title: "Receipts: gifts, nothing picked yet", node: page(list, { gifts: open }) },
		{ title: "Receipts: gifts, picked with mistakes", node: page(list, { gifts: picked }) },
		{
			title: "Receipts: gifts, on the way",
			node: page(list, {
				gifts: picked,
				marking: true,
				notice: { kind: "working", title: W.giftsSaving },
			}),
		},
		{ title: "Receipts: gifts, none left", node: page(list, { gifts: giftsPanel(saved, []) }) },
		{
			title: "Receipts: gifts, the season is closed",
			node: page(list, {
				gifts: {
					receiptId,
					kind: "refused",
					message: "Christmas 2026 is closed, so its gifts can't change.",
				},
			}),
		},
		{
			title: "Receipts: gifts, the list couldn't be read",
			node: page(list, { gifts: { receiptId, kind: "failed", message: W.unreadable } }),
		},
		{
			title: "Receipts: gifts marked",
			node: page(list, { notice: { kind: "saved", title: W.giftsMarked(2), christmas: true } }),
		},
	];
}

/** Every `/gallery` state of the Receipts page: the list, Bob reading, checking or typing a receipt, marking gifts and failures. */
export function receiptsStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const list = fixtures();
	const [toCheck, , saved] = list;
	const checking = formFor(toCheck, { picture: { kind: "ready", type: "image/png", url: PIXEL } });
	const typed: ReceiptForm = formFor(undefined);
	return [
		{ title: "Receipts: loading", node: unready("loading", "") },
		{
			title: "Receipts: error with Try again",
			node: unready("error", "Check the connection and try again."),
		},
		{ title: "Receipts: none yet", node: page([]) },
		{ title: "Receipts: nowhere to keep photos", node: page([], {}, false) },
		{ title: "Receipts: to check and saved", node: page(list) },
		{ title: "Receipts: nothing waiting", node: page(list.filter((r) => r.status === "confirmed")) },
		{ title: "Receipts: Remove asking first", node: page(list, { confirmingRemove: "p3" }) },
		{
			title: "Receipts: Bob is reading one",
			node: page(list, { adding: true, notice: { kind: "working", title: W.reading } }),
		},
		{
			title: "Receipts: the model is resting",
			node: page(list, {
				notice: { kind: "refused", title: "I'm resting for now. You can type the receipt in." },
			}),
		},
		{ title: "Receipts: saved", node: page(list, { notice: { kind: "saved", title: W.savedNotice } }) },
		{
			title: "Receipts: a save that failed",
			node: page(list, { notice: { kind: "problem", title: W.problemSave } }),
		},
		{ title: "Receipts: the list may be out of date", node: page(list, { stale: true }) },
		{ title: "Receipts: checking what was read, with the photo", node: page(list, { form: checking }) },
		{
			title: "Receipts: lines that don't add up",
			node: page(list, {
				form: {
					...checking,
					input: { ...checking.input, total: "45.00" },
					errors: { gap: RECEIPT_WORDS.gap },
				},
			}),
		},
		{
			title: "Receipts: a PDF to download",
			node: page(list, {
				form: formFor(list.at(1), {
					picture: { kind: "ready", type: "application/pdf", url: "data:application/pdf;base64,JVBERi0=" },
				}),
			}),
		},
		{
			title: "Receipts: the photo is loading",
			node: page(list, { form: formFor(saved, { picture: { kind: "loading" } }) }),
		},
		{
			title: "Receipts: the photo couldn't be loaded",
			node: page(list, { form: formFor(saved, { picture: { kind: "failed" } }) }),
		},
		{ title: "Receipts: typing one in", node: page(list, { form: typed }) },
		{
			title: "Receipts: every mistake",
			node: page(list, {
				form: {
					...typed,
					input: { ...typed.input, lines: [{ description: "", amount: "nope" }] },
					errors: {
						store: RECEIPT_WORDS.store,
						number: RECEIPT_WORDS.number,
						date: RECEIPT_WORDS.date,
						total: RECEIPT_WORDS.total,
						tax: RECEIPT_WORDS.tax,
						"line-0-description": RECEIPT_WORDS.lineText,
						"line-0-amount": RECEIPT_WORDS.lineAmount,
						entry: RECEIPT_WORDS.entry,
					},
				},
			}),
		},
		{
			title: "Receipts: a save on its way",
			node: page(list, { form: checking, saving: true, notice: { kind: "working", title: W.saving } }),
		},
		...(saved === undefined ? [] : giftStates(list, saved)),
	];
}
