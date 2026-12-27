/** The panel that marks gifts bought from one receipt (MR-507): a picker for each item, and a price for each one picked. */

import { formatMoney, receiptGiftOptions, type ReceiptRowView } from "@home-budget/core";
import { useId } from "preact/hooks";
import { AppLink } from "../../components/AppLink.tsx";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import { PATHS } from "../../paths.ts";
import type { GiftsPanel } from "./receipt-gifts-controller.ts";
import type { ReceiptsUi } from "./ReceiptsPage.tsx";
import { RECEIPTS_WORDS as W } from "./receipts-words.ts";

function Back({ ui }: { ui: ReceiptsUi }) {
	return (
		<div class="receipts-actions">
			<Button variant="secondary" onPress={ui.onGiftsClose}>
				{W.giftsBack}
			</Button>
		</div>
	);
}

function Ready({
	ui,
	panel,
	idOf,
}: {
	ui: ReceiptsUi;
	panel: Extract<GiftsPanel, { kind: "ready" }>;
	idOf: (field: string) => string;
}) {
	const { data, picks, errors } = panel;
	const itemOf = new Map(data.lines.map((line, i) => [line.index, String(i + 1)]));
	const items = picks.flatMap((pick) =>
		(["gift", "price"] as const).flatMap((part) => {
			const key = `line-${String(pick.line)}-${part}`;
			const message = errors[key];
			if (message === undefined) return [];
			return [{ key, fieldId: idOf(key), message: `${W.item} ${itemOf.get(pick.line) ?? ""}: ${message}` }];
		}),
	);
	const byLine = new Map(picks.map((pick) => [pick.line, pick]));
	return (
		<>
			{data.marked.length > 0 && (
				<div>
					<h3>{W.giftsMarkedHeading}</h3>
					<ul class="receipts-marked">
						{data.marked.map((words, i) => (
							<li key={i} class="receipts-text">
								{words}
							</li>
						))}
					</ul>
				</div>
			)}
			{data.lines.length === 0 || data.gifts.length === 0 ? (
				<>
					<p>{data.lines.length === 0 ? W.giftsAllMarked : W.giftsNone(data.year)}</p>
					<p>
						<AppLink href={PATHS.christmas} class="receipts-download">
							{W.christmasLink}
						</AppLink>
					</p>
					<Back ui={ui} />
				</>
			) : (
				<form
					class="receipts-fields"
					noValidate
					onSubmit={(event) => {
						event.preventDefault();
						ui.onGiftsMark();
					}}
				>
					<p class="receipts-muted">{W.giftsIntro}</p>
					<ErrorSummary
						level={3}
						items={items}
						onPick={ui.onGoToField}
						focusAttrs={{ "data-receipts-focus": "summary" }}
					/>
					{data.lines.map((line, i) => {
						const pick = byLine.get(line.index);
						const gift = `line-${String(line.index)}-gift`;
						const price = `line-${String(line.index)}-price`;
						return (
							<fieldset class="receipts-line" key={line.index}>
								<legend class="receipts-text">
									{`${W.item} ${String(i + 1)}: ${line.description}, ${formatMoney(line.cents)}`}
								</legend>
								<div data-receipts-focus={`field:${gift}`}>
									<SelectField
										id={idOf(gift)}
										label={W.giftPick}
										value={pick?.giftId ?? ""}
										options={receiptGiftOptions(data, line.index)}
										error={errors[gift]}
										onChange={(value) => {
											ui.onGiftPick(line.index, "giftId", value);
										}}
									/>
								</div>
								{pick !== undefined && pick.giftId !== "" && (
									<div data-receipts-focus={`field:${price}`}>
										<TextField
											id={idOf(price)}
											label={W.giftPrice}
											hint={data.addsUp ? W.giftPriceHint : W.giftPriceTyped}
											value={pick.price}
											inputMode="decimal"
											error={errors[price]}
											onInput={(value) => {
												ui.onGiftPick(line.index, "price", value);
											}}
										/>
									</div>
								)}
							</fieldset>
						);
					})}
					<div class="receipts-actions">
						<Button submit busy={ui.marking}>
							{W.giftsSave}
						</Button>
						<Button variant="secondary" busy={ui.marking} onPress={ui.onGiftsClose}>
							{W.cancel}
						</Button>
					</div>
				</form>
			)}
		</>
	);
}

/** The open gift-marking panel, if any, for one receipt. */
export function ReceiptGiftsView({ ui, row }: { ui: ReceiptsUi; row: ReceiptRowView | undefined }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const panel = ui.gifts;
	if (panel === undefined) return null;
	const idOf = (field: string): string => `${titleId}-${field}`;
	return (
		<section class="card card--form receipts-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-receipts-focus="gifts-heading">
				{W.giftsHeading}
			</h2>
			{row !== undefined && <p class="receipts-muted receipts-text">{`${row.title}, ${row.dateText}`}</p>}
			{/* One status that stays put, so each change to it is read out. */}
			<div role="status" class="receipts-gifts-status">
				{panel.kind === "loading" && <p>{W.giftsLoading}</p>}
				{panel.kind === "refused" && <Banner tone="caution" title={panel.message} />}
				{panel.kind === "ready" && (
					<p>
						<strong>{W.giftsFor(panel.data.year)}</strong>
					</p>
				)}
			</div>
			{panel.kind === "failed" && (
				<>
					<Banner tone="bad" title={W.giftsFailed} live>
						{panel.message}
					</Banner>
					<div class="receipts-actions">
						<Button onPress={ui.onGiftsRetry}>{W.giftsRetry}</Button>
						<Button variant="secondary" onPress={ui.onGiftsClose}>
							{W.giftsBack}
						</Button>
					</div>
				</>
			)}
			{panel.kind === "refused" && <Back ui={ui} />}
			{panel.kind === "ready" && <Ready ui={ui} panel={panel} idOf={idOf} />}
		</section>
	);
}
