import type { ChristmasPageView, ChristmasTick, GiftRowView } from "@home-budget/core";
import { useId } from "preact/hooks";
import { AppLink } from "../../components/AppLink.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { Chip } from "../../components/Chip.tsx";
import { Money } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import { PATHS } from "../../paths.ts";
import type { ChristmasUi } from "./christmas-ui.ts";
import { CHRISTMAS_WORDS as W } from "./christmas-words.ts";

type Group = ChristmasPageView["groups"][number];

const nameOf = (row: GiftRowView): string => `${row.item} for ${row.recipient}`;

/** The gift's web links, each named by its host and opened in a new tab. */
function Links({ row }: { row: GiftRowView }) {
	if (row.links.length === 0) return null;
	return (
		<ul class="christmas-links">
			{row.links.map((link) => (
				<li key={link.url}>
					<a href={link.url} target="_blank" rel="noopener noreferrer">
						{link.host}
						<span class="visually-hidden">
							{" "}
							for {row.item} {W.opensNewTab}
						</span>
					</a>
				</li>
			))}
		</ul>
	);
}

/** "Remove this …?" in the page, focus on the safe choice. */
export function Confirm({
	id,
	name,
	ask,
	words,
	ui,
	onYes,
}: {
	id: string;
	name: string;
	ask: string;
	words: string;
	ui: ChristmasUi;
	onYes: () => void;
}) {
	return (
		<div class="christmas-confirm">
			<p>
				<strong>{ask}</strong> {words}
			</p>
			<div class="christmas-actions">
				<span data-christmas-focus={`keep:${id}`}>
					<Button
						variant="secondary"
						label={`${W.removeKeep}: ${name}`}
						onPress={() => {
							ui.onCancelRemove(id);
						}}
					>
						{W.removeKeep}
					</Button>
				</span>
				<Button variant="danger" busy={ui.removing === id} label={`${W.removeYes}: ${name}`} onPress={onYes}>
					{W.removeYes}
				</Button>
			</div>
		</div>
	);
}

/** One wish: what it is, where to find it, what it costs and whether it is bought, with its buttons while the year is open. */
function GiftCard({ row, ui, level }: { row: GiftRowView; ui: ChristmasUi; level: "h3" | "h4" }) {
	const Heading = level;
	const headingId = useId();
	const name = nameOf(row);
	return (
		<li
			class="card christmas-card christmas-gift"
			aria-labelledby={headingId}
			data-bought={row.purchased ? "yes" : "no"}
		>
			<Heading id={headingId} class="christmas-name">
				{row.item}
			</Heading>
			<div class="christmas-chips">
				<Chip tone="neutral">{row.statusText}</Chip>
				<Chip tone="neutral">{row.buyerLabel}</Chip>
			</div>
			{(row.purchased || row.plannedCents !== undefined) && (
				<p class="christmas-figures">
					{row.purchased && (
						<span>
							{W.spent} <Money plain cents={row.costCents} />
						</span>
					)}
					{row.plannedCents !== undefined && (
						<span>
							{W.budget} <Money plain cents={row.plannedCents} />
						</span>
					)}
				</p>
			)}
			<Links row={row} />
			{row.store !== undefined && (
				<p class="christmas-muted">
					{W.store}: {row.store}
				</p>
			)}
			{row.fundName !== undefined && (
				<p class="christmas-muted">
					{W.paidFrom} {row.fundName}
				</p>
			)}
			{row.note !== undefined && <p class="christmas-muted">{row.note}</p>}
			{row.canChange &&
				(ui.confirmingRemove === row.id ? (
					<Confirm
						id={row.id}
						name={name}
						ask={W.removeAsk}
						words={W.removeWords}
						ui={ui}
						onYes={() => {
							ui.onRemove(row.id);
						}}
					/>
				) : (
					<div class="christmas-actions">
						<span data-christmas-focus={`toggle:${row.id}`}>
							<Button
								variant="secondary"
								busy={ui.toggling === row.id}
								label={`${row.purchased ? W.markNotBought : W.markBought}: ${name}`}
								onPress={() => {
									ui.onTick(row.id, "bought", !row.purchased);
								}}
							>
								{row.purchased ? W.markNotBought : W.markBought}
							</Button>
						</span>
						<span data-christmas-focus={`edit:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.edit}: ${name}`}
								onPress={() => {
									ui.onEdit(row.id);
								}}
							>
								{W.edit}
							</Button>
						</span>
						<span data-christmas-focus={`remove:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.remove}: ${name}`}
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

function Recipient({ group, ui }: { group: Group; ui: ChristmasUi }) {
	const id = useId();
	const labelledBy = useLabelledBy(id);
	const person = group.person;
	return (
		<section class="christmas-group" aria-labelledby={labelledBy}>
			<h3 id={id}>
				<span class="christmas-for">{W.for} </span>
				{group.recipient}
			</h3>
			<p class="christmas-muted">{group.text}</p>
			{group.canRemovePerson &&
				person !== undefined &&
				(ui.confirmingRemove === person.id ? (
					<Confirm
						id={person.id}
						name={group.recipient}
						ask={W.removePersonAsk}
						words={W.removePersonWords}
						ui={ui}
						onYes={() => {
							ui.onRemoveEntry("person", person.id);
						}}
					/>
				) : (
					<div class="christmas-actions" data-christmas-focus={`remove:${person.id}`}>
						<Button
							variant="secondary"
							label={`${W.removePerson}: ${group.recipient}`}
							onPress={() => {
								ui.onAskRemove(person.id);
							}}
						>
							{W.removePerson}
						</Button>
					</div>
				))}
			{group.gifts.length > 0 && (
				<ul class="christmas-list">
					{group.gifts.map((row) => (
						<GiftCard key={row.id} row={row} ui={ui} level="h4" />
					))}
				</ul>
			)}
		</section>
	);
}

function AddPerson({ ui }: { ui: ChristmasUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card christmas-budget-form" aria-labelledby={labelledBy}>
			<h3 id={titleId}>{W.addPersonHeading}</h3>
			<form
				class="christmas-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onAddPerson();
				}}
			>
				<div data-christmas-focus="field:person">
					<TextField
						label={W.personName}
						hint={W.personNameHint}
						value={ui.personForm.name}
						maxLength={60}
						error={ui.personForm.error}
						onInput={ui.onPersonName}
					/>
				</div>
				<div class="christmas-actions">
					<Button submit variant="secondary" busy={ui.saving}>
						{W.addPerson}
					</Button>
				</div>
			</form>
		</section>
	);
}

/** The gifts grouped by who they are for. */
export function Wishlist({ view, ui }: { view: ChristmasPageView; ui: ChristmasUi }) {
	const headingId = useId();
	const heading = useLabelledBy(headingId);
	const archivedId = useId();
	const archivedLabel = useLabelledBy(archivedId);
	const chosen = view.groups.filter((g) => g.recipient === ui.person);
	const groups = chosen.length === 0 ? view.groups : chosen;
	return (
		<>
			<section class="christmas-section" aria-labelledby={heading}>
				<h2 id={headingId}>{W.wishlistHeading}</h2>
				{view.groups.length > 1 && (
					<div class="christmas-year">
						<SelectField
							label={W.show}
							value={chosen.length === 0 ? "" : ui.person}
							options={[
								{ value: "", label: W.showAll },
								...view.groups.map((g) => ({ value: g.recipient, label: g.recipient })),
							]}
							onChange={ui.onPerson}
						/>
					</div>
				)}
				{view.canEdit && (
					<div data-christmas-focus="add">
						{view.full ? (
							<p class="christmas-muted">{W.fullWords}</p>
						) : (
							<Button onPress={ui.onAdd}>{W.add}</Button>
						)}
					</div>
				)}
				{view.empty ? (
					<div class="card christmas-empty">
						<h3>{W.emptyTitle}</h3>
						<p>{view.emptyText}</p>
					</div>
				) : (
					groups.map((group) => <Recipient key={group.recipient} group={group} ui={ui} />)
				)}
				{view.canEdit && <AddPerson ui={ui} />}
			</section>
			{view.archived.length > 0 && (
				<section class="christmas-section" aria-labelledby={archivedLabel}>
					<h2 id={archivedId}>{W.archivedHeading}</h2>
					<p class="christmas-muted">{W.archivedNote}</p>
					<ul class="christmas-list">
						{view.archived.map((row) => (
							<GiftCard key={row.id} row={row} ui={ui} level="h3" />
						))}
					</ul>
				</section>
			)}
		</>
	);
}

const TICKS: readonly {
	readonly tick: ChristmasTick;
	readonly label: string;
	readonly on: (row: GiftRowView) => boolean;
}[] = [
	{ tick: "bought", label: W.bought, on: (row) => row.purchased },
	{ tick: "wrapped", label: W.wrapped, on: (row) => row.wrapped },
	{ tick: "sent", label: W.sent, on: (row) => row.sent },
];

/** One line of the checklist: the same gift, with its prices and its three boxes. */
function ShopCard({ row, ui }: { row: GiftRowView; ui: ChristmasUi }) {
	const headingId = useId();
	return (
		<li class="card christmas-card christmas-gift" aria-labelledby={headingId}>
			<h4 id={headingId} class="christmas-name">
				{row.item}
			</h4>
			<p class="christmas-muted">{[row.store ?? W.noStore, row.buyerLabel, row.statusText].join(" · ")}</p>
			<p class="christmas-figures">
				<span>
					{W.budget} {row.plannedCents === undefined ? W.none : <Money plain cents={row.plannedCents} />}
				</span>
				<span>
					{W.actualLabel} {row.actualCents === undefined ? W.none : <Money plain cents={row.actualCents} />}
				</span>
				{row.differenceText !== undefined && <strong>{row.differenceText}</strong>}
			</p>
			<Links row={row} />
			{row.canChange ? (
				<>
					<div class="christmas-ticks">
						{TICKS.map((box) => (
							<CheckboxField
								key={box.tick}
								label={box.label}
								labelUnseen={nameOf(row)}
								checked={box.on(row)}
								onChange={(checked) => {
									ui.onTick(row.id, box.tick, checked);
								}}
							/>
						))}
					</div>
					<div class="christmas-actions" data-christmas-focus={`edit:${row.id}`}>
						<Button
							variant="secondary"
							label={`${W.edit}: ${nameOf(row)}`}
							onPress={() => {
								ui.onEdit(row.id);
							}}
						>
							{W.edit}
						</Button>
					</div>
				</>
			) : (
				<p>{TICKS.map((box) => `${box.label}: ${box.on(row) ? W.yes : W.no}`).join(" · ")}</p>
			)}
		</li>
	);
}

function ShopGroup({ group, ui }: { group: Group; ui: ChristmasUi }) {
	const id = useId();
	const labelledBy = useLabelledBy(id);
	return (
		<section class="christmas-group" aria-labelledby={labelledBy}>
			<h3 id={id}>
				<span class="christmas-for">{W.for} </span>
				{group.recipient}
			</h3>
			<p class="christmas-muted">{group.text}</p>
			<ul class="christmas-list">
				{group.gifts.map((row) => (
					<ShopCard key={row.id} row={row} ui={ui} />
				))}
			</ul>
		</section>
	);
}

/** The same gifts as a checklist for buying, wrapping and sending. */
export function ShopAndWrap({ view, ui }: { view: ChristmasPageView; ui: ChristmasUi }) {
	const headingId = useId();
	const heading = useLabelledBy(headingId);
	const groups = view.groups.filter((g) => g.gifts.length > 0);
	return (
		<section class="christmas-section" aria-labelledby={heading}>
			<h2 id={headingId}>{W.shopHeading}</h2>
			<p class="christmas-muted">{groups.length === 0 ? W.shopEmpty : W.shopIntro}</p>
			{!view.closed && (
				<p>
					<AppLink href={PATHS.receipts} class="christmas-receipts-link">
						{W.fromReceipt}
					</AppLink>
				</p>
			)}
			{groups.map((group) => (
				<ShopGroup key={group.recipient} group={group} ui={ui} />
			))}
		</section>
	);
}
