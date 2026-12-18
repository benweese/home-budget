import type { RecapChoice, RecapOwnerChoice, RecapView as View } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useState } from "preact/hooks";
import { AvatarName } from "../../components/Avatar.tsx";
import { Banner } from "../../components/Banner.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { createRecapController, type LoadState } from "./recap-controller.ts";
import { RECAP_PAGE_WORDS as W } from "./recap-words.ts";

/** Money spent (a positive size) is money out, red with its minus. */
const Spent = ({ cents }: { readonly cents: number }) => <Money cents={-cents} />;

/** One figure: its label, then the figure. */
function Figure({ label, children }: { readonly label: string; readonly children: ComponentChildren }) {
	return (
		<div class="rc-figure">
			<dt>{label}</dt>
			<dd>{children}</dd>
		</div>
	);
}

interface RowProps {
	/** What the row is called: a name, or a person drawn with their avatar. */
	readonly name: ComponentChildren;
	readonly spentCents: number;
	/** The percent of the month it took, when the row says so. */
	readonly sharePercent?: number | undefined;
	readonly averageCents: number;
	/** core's words for the change; empty when there is nothing to set it against. */
	readonly changeText: string;
	readonly extra?: string | undefined;
}

/** A name with what it spent, then the words that set it against its average: the shape of every row. */
function Row({ name, spentCents, sharePercent, averageCents, changeText, extra }: RowProps) {
	const notes = [sharePercent === undefined ? "" : W.share(sharePercent), extra ?? "", changeText].filter(
		(part) => part !== "",
	);
	return (
		<li class="rc-row">
			<span class="rc-row-name">{name}</span>
			<span class="rc-row-amount">
				<Spent cents={spentCents} />
			</span>
			<span class="rc-row-note">
				{notes.length > 0 && `${notes.join(". ")}.`}
				{changeText !== "" && (
					<>
						{" "}
						{W.averageFigure}: <Spent cents={averageCents} />.
					</>
				)}
			</span>
		</li>
	);
}

function Section({
	heading,
	intro,
	children,
}: {
	readonly heading: string;
	readonly intro: string;
	readonly children: ComponentChildren;
}) {
	const titleId = useId();
	return (
		<section class="card rc-section" aria-labelledby={useLabelledBy(titleId)}>
			<h2 id={titleId}>{heading}</h2>
			<p class="rc-muted">{intro}</p>
			{children}
		</section>
	);
}

const personOf = (id: string, name: string) => ({ id, name, avatar: null });

function Summary({ view }: { readonly view: View }) {
	const titleId = useId();
	const { compare } = view;
	// A sentence that names a person is left out: a person is named on screen only beside their avatar, in the lists below.
	const sentences = view.sentences.filter((s) => !s.namesPerson);
	return (
		<section class="card rc-section" aria-labelledby={useLabelledBy(titleId)}>
			<h2 id={titleId}>{W.summaryHeading(view.label, view.current)}</h2>
			{sentences.map((s) => (
				<p key={s.kind} class={s.kind === "total" ? "rc-sentence" : "rc-line"}>
					{s.text}
				</p>
			))}
			<dl class="rc-figures rc-figures--big">
				<Figure label={W.spent}>
					<Spent cents={view.totalCents} />
				</Figure>
				{compare.state === "ok" && (
					<Figure label={W.averageIs(compare.averageLabel)}>
						<Spent cents={compare.averageCents} />
					</Figure>
				)}
				<Figure label={W.purchases}>{W.purchaseCount(view.count)}</Figure>
			</dl>
			<p class="rc-muted">{W.summaryHint}</p>
		</section>
	);
}

function Envelopes({ view }: { readonly view: View }) {
	const rows = view.envelopes.filter((row) => row.spentCents > 0 || row.averageCents > 0);
	return (
		<Section heading={W.envelopesHeading} intro={W.envelopesIntro}>
			{rows.length === 0 ? (
				<p>{W.envelopesEmpty}</p>
			) : (
				<ul class="rc-rows">
					{rows.map((row) => (
						<Row
							key={row.id}
							name={row.name}
							spentCents={row.spentCents}
							sharePercent={row.sharePercent}
							averageCents={row.averageCents}
							changeText={row.changeText}
						/>
					))}
				</ul>
			)}
		</Section>
	);
}

function Stores({ view }: { readonly view: View }) {
	const { otherStores, privateStore } = view;
	const empty = view.stores.length === 0 && otherStores === undefined && privateStore === undefined;
	return (
		<Section heading={W.storesHeading} intro={W.storesIntro}>
			{empty ? (
				<p>{W.storesEmpty}</p>
			) : (
				<ul class="rc-rows">
					{view.stores.map((row) => (
						<Row
							key={row.key}
							name={row.name}
							spentCents={row.spentCents}
							sharePercent={row.sharePercent}
							averageCents={row.averageCents}
							changeText={row.changeText}
							extra={W.purchasesOn(row.count)}
						/>
					))}
					{otherStores !== undefined && (
						<Row
							name={W.otherStores(otherStores.count)}
							spentCents={otherStores.spentCents}
							averageCents={otherStores.averageCents}
							changeText=""
						/>
					)}
					{privateStore !== undefined && privateStore.spentCents > 0 && (
						<Row
							name={W.privateStores}
							spentCents={privateStore.spentCents}
							sharePercent={privateStore.sharePercent}
							averageCents={privateStore.averageCents}
							changeText={privateStore.changeText}
							extra={W.privateStoresNote}
						/>
					)}
				</ul>
			)}
		</Section>
	);
}

function Flex({ view }: { readonly view: View }) {
	const { flex } = view;
	return (
		<Section heading={W.flexHeading} intro={W.flexIntro}>
			{flex.spentCents === 0 && flex.averageCents === 0 ? (
				<p>{W.flexEmpty}</p>
			) : (
				<ul class="rc-rows">
					<Row
						name={W.flexName}
						spentCents={flex.spentCents}
						sharePercent={flex.sharePercent}
						averageCents={flex.averageCents}
						changeText={flex.changeText}
						extra={W.purchasesOn(flex.count)}
					/>
				</ul>
			)}
		</Section>
	);
}

function Who({ view }: { readonly view: View }) {
	const rows = view.whoSpent.filter((row) => row.spentCents > 0 || row.averageCents > 0);
	return (
		<Section heading={W.whoHeading} intro={view.ownerId === null ? W.whoIntro : W.whoOnly}>
			{rows.length === 0 ? (
				<p>{W.whoEmpty}</p>
			) : (
				<ul class="rc-rows">
					{rows.map((row) => (
						<Row
							key={row.ownerId}
							name={row.person ? <AvatarName person={personOf(row.ownerId, row.name)} /> : row.name}
							spentCents={row.spentCents}
							sharePercent={row.sharePercent}
							averageCents={row.averageCents}
							changeText={row.changeText}
							extra={W.purchasesOn(row.count)}
						/>
					))}
				</ul>
			)}
		</Section>
	);
}

/** The recap of one month: the state notes, then the summary and the four sections. */
function Review({ view }: { readonly view: View }) {
	const limitId = useId();
	const shown = view.state === "ok";
	return (
		<>
			{view.state === "no-history" && (
				<Banner tone="info" title={W.noHistoryTitle}>
					<p>{W.noHistoryBody}</p>
				</Banner>
			)}
			{view.state === "nothing-spent" && (
				<Banner tone="info" title={W.nothingSpentTitle}>
					<p>{W.nothingSpentBody}</p>
				</Banner>
			)}
			{view.state !== "no-history" && view.coverage === "from-mid-month" && (
				<Banner tone="info" title={W.partialTitle}>
					<p>{W.partialBody}</p>
				</Banner>
			)}
			{view.state !== "no-history" && view.current && (
				<Banner tone="info" title={W.currentTitle}>
					<p>{W.currentBody(view.days, spanOf(view))}</p>
				</Banner>
			)}
			{view.state !== "no-history" && view.compare.state === "not-enough-history" && (
				<Banner tone="info" title={W.notEnoughTitle}>
					<p>{W.notEnoughBody}</p>
				</Banner>
			)}
			{shown && (
				<>
					<Summary view={view} />
					<Envelopes view={view} />
					<Stores view={view} />
					<Flex view={view} />
					<Who view={view} />
				</>
			)}
			<section class="rc-limit" aria-labelledby={useLabelledBy(limitId)}>
				<h2 id={limitId}>{W.cardLimitHeading}</h2>
				<p class="rc-muted">{view.cardLimitText}</p>
			</section>
		</>
	);
}

/** "Dec 1 to 10": the days the figures cover. */
const spanOf = (view: View): string =>
	`${view.label.split(" ").at(0)?.slice(0, 3) ?? ""} 1 to ${String(view.days)}`;

/** What the pure view takes: the state and what a person can do. `/gallery` and the tests draw every state from these. */
export interface RecapViewProps {
	readonly state: LoadState;
	/** The months that may be picked, newest first; left empty until a recap has come. */
	readonly choices: readonly RecapChoice[];
	/** The owners that may be picked; left empty until a recap has come. */
	readonly owners: readonly RecapOwnerChoice[];
	/** The month the picker shows. */
	readonly month: string | undefined;
	/** The owner the filter shows: none is everyone. */
	readonly ownerId: string | undefined;
	/** What a screen reader is told about the load (a polite status). */
	readonly status: string;
	readonly onMonth: (month: string) => void;
	readonly onOwner: (ownerId: string | null) => void;
	readonly onRetry: () => void;
}

function Filters({ choices, owners, month, ownerId, onMonth, onOwner }: RecapViewProps) {
	if (choices.length === 0) return null;
	const picked = owners.find((o) => o.id === ownerId);
	return (
		<div class="rc-filters">
			<div class="rc-filter">
				<SelectField
					label={W.monthLabel}
					hint={W.monthHint}
					value={month ?? ""}
					options={choices.map((c) => ({ value: c.month, label: W.monthOption(c.label, c.current) }))}
					onChange={onMonth}
				/>
			</div>
			<div class="rc-filter">
				<SelectField
					label={W.ownerLabel}
					hint={W.ownerHint}
					value={ownerId ?? ""}
					options={[{ value: "", label: W.everyone }, ...owners.map((o) => ({ value: o.id, label: o.name }))]}
					onChange={(value) => {
						onOwner(value === "" ? null : value);
					}}
				/>
				{picked?.person === true && (
					<p class="rc-showing">
						{W.showingOwner} <AvatarName person={personOf(picked.id, picked.name)} />
					</p>
				)}
			</div>
		</div>
	);
}

/** The page, pure: loading, an error with Try again, or one month's recap. */
export function RecapView(props: RecapViewProps) {
	const { state, status, onRetry } = props;
	return (
		<div class="rc">
			<h1 class="page-title">{W.title}</h1>
			<p class="rc-intro">{W.intro}</p>
			<Filters {...props} />
			<p class="visually-hidden rc-status" role="status">
				{status}
			</p>
			{state.kind === "ready" ? (
				<Review view={state.view} />
			) : (
				<LoadStatus
					state={state.kind}
					title={W.loadErrorTitle}
					message={state.kind === "error" ? state.message : W.loadErrorBody}
					onRetry={onRetry}
				/>
			)}
		</div>
	);
}

/** The page: reads last month on opening, and another month or owner when one is picked. */
export function RecapPage({ source }: { readonly source: DataSource }) {
	const [ctrl] = useState(() => createRecapController(source));
	useEffect(() => {
		void ctrl.load();
	}, [ctrl]);
	const state = ctrl.state.value;
	const month = state.kind === "ready" ? state.view.month : ctrl.asked.value.month;
	const ownerId = state.kind === "ready" ? (state.view.ownerId ?? undefined) : ctrl.asked.value.ownerId;
	return (
		<RecapView
			state={state}
			choices={ctrl.choices.value}
			owners={ctrl.owners.value}
			month={month}
			ownerId={ownerId}
			status={ctrl.status.value}
			onMonth={(m) => {
				void ctrl.pickMonth(m);
			}}
			onOwner={(o) => {
				void ctrl.pickOwner(o);
			}}
			onRetry={() => {
				void ctrl.retry();
			}}
		/>
	);
}
