import type { ChristmasBuyerRowView, ChristmasPageView } from "@home-budget/core";
import { useId } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { ChristmasUi } from "./christmas-ui.ts";
import { CHRISTMAS_WORDS as W } from "./christmas-words.ts";
import { Confirm } from "./Gifts.tsx";

/** One buyer on the list: its name, and for the admin its Ledger tag with Change and Remove. */
function BuyerItem({ row, admin, ui }: { row: ChristmasBuyerRowView; admin: boolean; ui: ChristmasUi }) {
	const headingId = useId();
	return (
		<li class="card christmas-card" aria-labelledby={headingId}>
			<h3 id={headingId} class="christmas-name">
				{row.name}
			</h3>
			{admin && <p class="christmas-muted">{row.tag === undefined ? W.noTag : W.tagIs(row.tag)}</p>}
			{admin &&
				(ui.confirmingRemove === row.id ? (
					<Confirm
						id={row.id}
						name={row.name}
						ask={W.removeBuyerAsk}
						words={W.removeBuyerWords}
						ui={ui}
						onYes={() => {
							ui.onBuyerRemoved(row.id, true);
						}}
					/>
				) : (
					<div class="christmas-actions">
						<span data-christmas-focus={`edit:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.edit}: ${row.name}`}
								onPress={() => {
									ui.onEditBuyer(row.id);
								}}
							>
								{W.edit}
							</Button>
						</span>
						<span data-christmas-focus={`remove:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.remove}: ${row.name}`}
								onPress={() => {
									ui.onAskRemove(row.id);
								}}
							>
								{W.remove}
							</Button>
						</span>
					</div>
				))}
		</li>
	);
}

/** The people who buy gifts (MR-580, MR-581): the admin adds, changes, removes and restores them; a Member reads the names. */
export function Buyers({ view, ui }: { view: ChristmasPageView; ui: ChristmasUi }) {
	const headingId = useId();
	const heading = useLabelledBy(headingId);
	const removedId = useId();
	const removedLabel = useLabelledBy(removedId);
	const active = view.buyers.filter((b) => !b.archived);
	const removed = view.buyers.filter((b) => b.archived);
	const admin = view.canEditBuyers;
	return (
		<>
			<section class="christmas-section" aria-labelledby={heading}>
				<h2 id={headingId}>{W.buyersHeading}</h2>
				<p class="christmas-muted">{admin ? W.buyersIntro : W.buyersIntroMember}</p>
				{admin && (
					<div data-christmas-focus="add">
						<Button onPress={ui.onAddBuyer}>{W.addBuyer}</Button>
					</div>
				)}
				{active.length === 0 ? (
					<p>{W.buyersEmpty}</p>
				) : (
					<ul class="christmas-list">
						{active.map((row) => (
							<BuyerItem key={row.id} row={row} admin={admin} ui={ui} />
						))}
					</ul>
				)}
			</section>
			{admin && removed.length > 0 && (
				<section class="christmas-section" aria-labelledby={removedLabel}>
					<h2 id={removedId}>{W.removedBuyersHeading}</h2>
					<p class="christmas-muted">{W.removedBuyersNote}</p>
					<ul class="christmas-list">
						{removed.map((row) => (
							<li key={row.id} class="card christmas-card">
								<p class="christmas-name">{row.name}</p>
								<div class="christmas-actions">
									<Button
										variant="secondary"
										label={`${W.restore}: ${row.name}`}
										onPress={() => {
											ui.onBuyerRemoved(row.id, false);
										}}
									>
										{W.restore}
									</Button>
								</div>
							</li>
						))}
					</ul>
				</section>
			)}
		</>
	);
}

/** The add and change form of a buyer. It covers the page, like the gift's. */
export function BuyerFormView({ ui }: { ui: ChristmasUi }) {
	const form = ui.buyerForm;
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (form === undefined) return null;
	const editing = form.id !== undefined;
	const idOf = (field: string): string => `${titleId}-${field}`;
	const items = (["name", "tag"] as const).flatMap((field) => {
		const message = form.errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	return (
		<section class="card card--form christmas-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-christmas-focus="form-heading">
				{editing ? W.editBuyer : W.addBuyer}
			</h2>
			<form
				class="christmas-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveBuyer();
				}}
			>
				<ErrorSummary
					level={3}
					items={items}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-christmas-focus": "summary" }}
				/>
				<div data-christmas-focus="field:name">
					<TextField
						id={idOf("name")}
						label={W.buyerName}
						hint={W.buyerNameHint}
						value={form.name}
						maxLength={30}
						error={form.errors.name}
						onInput={(name) => {
							ui.onBuyerInput("name", name);
						}}
					/>
				</div>
				<div data-christmas-focus="field:tag">
					<TextField
						id={idOf("tag")}
						label={W.buyerTag}
						hint={W.buyerTagHint}
						value={form.tag}
						maxLength={60}
						error={form.errors.tag}
						onInput={(tag) => {
							ui.onBuyerInput("tag", tag);
						}}
					/>
				</div>
				<div class="christmas-actions">
					<Button submit busy={ui.saving}>
						{editing ? W.saveChanges : W.save}
					</Button>
					<Button variant="secondary" onPress={ui.onCancelBuyer}>
						{W.cancel}
					</Button>
				</div>
			</form>
		</section>
	);
}
