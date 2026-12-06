import { ENVELOPE_NOT_FOUND_WORDS, envelopeCharges } from "@home-budget/core";
import type {
	EnvelopeChargeFigure,
	EnvelopeChargeLine,
	EnvelopeCharges,
	EnvelopeChargesReady,
	IsoDate,
	LedgerSnapshot,
} from "@home-budget/core";
import { useCallback, useId, useMemo, useState } from "preact/hooks";
import { AppLink } from "../../components/AppLink.tsx";
import { AvatarName } from "../../components/Avatar.tsx";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import { useLoaded } from "../../use-loaded.ts";
import { CHARGES_WORDS as W } from "./envelope-charges-words.ts";

/** An amount: its sign is in the text (a minus for money out, nothing for money in), the colour is the second signal. */
function Money({ text, flow }: { text: string; flow: "out" | "in" | undefined }) {
	if (flow === undefined) return <span class="hb-amount">{text}</span>;
	return (
		<span class={`hb-amount envc-money envc-money--${flow}`}>
			<span class="visually-hidden">{flow === "out" ? W.moneyOut : W.moneyIn}</span>
			{text}
		</span>
	);
}

function Line({ line }: { line: EnvelopeChargeLine }) {
	return (
		<li class={`envc-line${line.counted ? "" : " envc-line--apart"}`}>
			<span class="envc-day">{line.dayText}</span>
			<span class="envc-name">
				{line.name}
				{line.withheld && <span class="visually-hidden"> (the description is private)</span>}
			</span>
			<span class="envc-who">{line.owner !== undefined && <AvatarName person={line.owner} />}</span>
			<span class="envc-status">
				{line.statusWord}
				{line.kind !== "spent" && <span class="envc-kind">{line.kindWord}</span>}
			</span>
			<span class="envc-amount">
				<Money text={line.amountText} flow={line.direction} />
			</span>
			{(line.notCountedWhy !== undefined || line.notes.length > 0) && (
				<span class="envc-notes">
					{line.notCountedWhy !== undefined && <span>{line.notCountedWhy}</span>}
					{line.notes.map((note) => (
						<span key={note}>{note}</span>
					))}
				</span>
			)}
		</li>
	);
}

function Lines({ lines }: { lines: readonly EnvelopeChargeLine[] }) {
	return (
		<ul class="envc-lines">
			{lines.map((line) => (
				<Line key={line.id} line={line} />
			))}
		</ul>
	);
}

function Figure({ figure }: { figure: EnvelopeChargeFigure }) {
	return (
		<div class="envc-figure">
			<dt>{figure.label}</dt>
			<dd>
				<Money text={figure.text} flow={figure.flow} />
			</dd>
		</div>
	);
}

/** The week buttons: Previous and Next, native, kept in place (and `aria-disabled` with their reason) at each end. */
function WeekSwitch({ view, onWeek }: { view: EnvelopeChargesReady; onWeek: (start: IsoDate) => void }) {
	const week = view.week;
	if (week === undefined) return null;
	const { previous, next } = week;
	return (
		<div class="envc-weeks" role="group" aria-label={W.weekGroup}>
			<Button
				variant="secondary"
				{...(previous === undefined ? { unavailableReason: week.previousReason ?? "" } : {})}
				onPress={() => {
					if (previous !== undefined) onWeek(previous);
				}}
			>
				{W.previous}
			</Button>
			<Button
				variant="secondary"
				{...(next === undefined ? { unavailableReason: W.nextReason } : {})}
				onPress={() => {
					if (next !== undefined) onWeek(next);
				}}
			>
				{W.next}
			</Button>
		</div>
	);
}

export interface EnvelopeChargesViewProps {
	readonly charges: EnvelopeChargesReady;
	/** Steps to another week (the first day of it). */
	readonly onWeek: (start: IsoDate) => void;
}

/**
 * One envelope's charges: the period and its figures, then the lines counted in them, then the lines that are not. Pure
 * (all words come from core's view model), so `/gallery` and the tests show every state.
 */
export function EnvelopeChargesView({ charges, onWeek }: EnvelopeChargesViewProps) {
	const summaryId = useId();
	const countedId = useId();
	const apartId = useId();
	const summaryLabel = useLabelledBy(summaryId);
	const countedLabel = useLabelledBy(countedId);
	const apartLabel = useLabelledBy(apartId);
	const over = charges.over;
	return (
		<>
			<section class="card envc-summary" aria-labelledby={summaryLabel}>
				<h2 id={summaryId}>
					{charges.periodLabel}
					{charges.cadence === "weekly" && <span class="envc-period">{charges.periodText}</span>}
				</h2>
				<WeekSwitch view={charges} onWeek={onWeek} />
				{charges.cadence === "weekly" && (
					<p class="visually-hidden" role="status">
						{W.showing(charges.periodText, charges.periodLabel)}
					</p>
				)}
				<p class={`envc-left${over ? " envc-left--over" : ""}`}>
					{over && <Icon name="alert" />}
					<span class="hb-amount">{charges.leftText}</span>
				</p>
				<dl class="envc-figures">
					{charges.figures.map((figure) => (
						<Figure key={figure.label} figure={figure} />
					))}
				</dl>
				{charges.closedText !== undefined && <p class="envc-muted">{charges.closedText}</p>}
				{charges.heldBackText !== undefined && <p class="envc-muted">{W.heldBack(charges.heldBackText)}</p>}
			</section>
			{charges.linesHidden ? (
				<Banner tone="info" title={W.privateTitle}>
					<p>{W.privateBody(charges.makerName)}</p>
				</Banner>
			) : (
				<>
					<section class="card envc-list" aria-labelledby={countedLabel}>
						<h2 id={countedId}>{charges.fund ? W.countedFund : W.counted}</h2>
						{charges.lines.length === 0 ? (
							<p class="envc-muted">{charges.emptyText}</p>
						) : (
							<>
								<p class="envc-muted">{W.countedIntro}</p>
								<Lines lines={charges.lines} />
							</>
						)}
					</section>
					{charges.notCounted.length > 0 && (
						<section class="card envc-list" aria-labelledby={apartLabel}>
							<h2 id={apartId}>{W.notCounted}</h2>
							<p class="envc-muted">{W.notCountedIntro}</p>
							<Lines lines={charges.notCounted} />
						</section>
					)}
				</>
			)}
		</>
	);
}

/** What the page says for an envelope that isn't there (or is archived). */
export function EnvelopeNotFound() {
	return (
		<>
			<Banner tone="info" title="There's no envelope at this address.">
				<p>{ENVELOPE_NOT_FOUND_WORDS}</p>
			</Banner>
			<AppLink href={PATHS.envelopes} class="hb-footer-link">
				{W.toEnvelopes}
			</AppLink>
		</>
	);
}

/** The page for one loaded snapshot: picks the week to show and lets the buttons change it. */
export function EnvelopeChargesBody({
	snapshot,
	now,
	envelopeId,
}: {
	snapshot: LedgerSnapshot;
	now: Date;
	envelopeId: string;
}) {
	const [weekOf, setWeekOf] = useState<IsoDate | undefined>(undefined);
	const result: EnvelopeCharges = useMemo(
		() => envelopeCharges(snapshot, now, envelopeId, weekOf),
		[snapshot, now, envelopeId, weekOf],
	);
	return (
		<>
			<h1 class="page-title">{result.kind === "ready" ? result.name : W.notFoundTitle}</h1>
			{result.kind === "ready" ? (
				<EnvelopeChargesView charges={result} onWeek={setWeekOf} />
			) : (
				<EnvelopeNotFound />
			)}
		</>
	);
}

/**
 * One envelope's charges, read from the Lynx Ledger's snapshot (it carries every entry, who it belongs to, and what is
 * Private, already withheld for this person). The envelope is the address's id; no money maths here.
 */
export function EnvelopeChargesPage({ source, envelopeId }: { source: DataSource; envelopeId: string }) {
	const load = useCallback(
		async () => ({ snapshot: await source.ledgerSnapshot(), now: source.now() }),
		[source],
	);
	const [state, retry] = useLoaded(load);
	return (
		<div class="envc">
			{state.kind === "ready" ? (
				<EnvelopeChargesBody snapshot={state.value.snapshot} now={state.value.now} envelopeId={envelopeId} />
			) : (
				<>
					<h1 class="page-title">{W.loadingTitle}</h1>
					<LoadStatus state={state.kind} title={W.loadError} message={W.loadErrorMessage} onRetry={retry} />
				</>
			)}
		</div>
	);
}
