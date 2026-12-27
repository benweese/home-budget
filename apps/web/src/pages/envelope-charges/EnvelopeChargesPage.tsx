import { ENVELOPE_NOT_FOUND_WORDS, envelopeCharges } from "@home-budget/core";
import type {
	EnvelopeChargeFigure,
	EnvelopeChargeLine,
	EnvelopeCharges,
	EnvelopeChargesReady,
	IsoDate,
	LedgerSnapshot,
} from "@home-budget/core";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { AppLink } from "../../components/AppLink.tsx";
import { AvatarName } from "../../components/Avatar.tsx";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";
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

/** What a correction line's Undo needs: the press, and whether one is on its way. */
export interface UndoCorrection {
	readonly onUndo: (correctionId: string) => void;
	readonly busy: boolean;
}

function Line({ line, undo }: { line: EnvelopeChargeLine; undo: UndoCorrection | undefined }) {
	const correctionId = line.correctionId;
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
			{correctionId !== undefined && undo !== undefined && (
				<span class="envc-undo">
					<Button
						variant="secondary"
						busy={undo.busy}
						label={W.undoLabel(line.name, line.dayText)}
						onPress={() => {
							undo.onUndo(correctionId);
						}}
					>
						{W.undo}
					</Button>
				</span>
			)}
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

function Lines({ lines, undo }: { lines: readonly EnvelopeChargeLine[]; undo: UndoCorrection | undefined }) {
	return (
		<ul class="envc-lines">
			{lines.map((line) => (
				<Line key={line.id} line={line} undo={undo} />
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

/** What one envelope's charges are drawn from: a week at a time for a weekly envelope, the whole period otherwise. */
export interface EnvelopeChargesViewProps {
	readonly charges: EnvelopeChargesReady;
	/** Steps to another week (the first day of it). */
	readonly onWeek: (start: IsoDate) => void;
	/** The admin's Undo on a fund's correction lines; left out for everyone else (no button is drawn). */
	readonly undo?: UndoCorrection;
	/** What the last Undo said, announced as a status. */
	readonly said?: string;
}

/**
 * One envelope's charges: the period and its figures, then the lines counted in them, then the lines that are not. Pure
 * (all words come from core's view model), so `/gallery` and the tests show every state.
 */
export function EnvelopeChargesView({ charges, onWeek, undo, said }: EnvelopeChargesViewProps) {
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
				<h2 id={summaryId}>{charges.periodLabel}</h2>
				<WeekSwitch view={charges} onWeek={onWeek} />
				{charges.cadence === "weekly" && (
					<p class="envc-period" role="status">
						{charges.periodText}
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
			<p class="envc-muted envc-said" role="status" tabIndex={-1}>
				{said}
			</p>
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
								<Lines lines={charges.lines} undo={undo} />
							</>
						)}
					</section>
					{charges.notCounted.length > 0 && (
						<section class="card envc-list" aria-labelledby={apartLabel}>
							<h2 id={apartId}>{W.notCounted}</h2>
							<p class="envc-muted">{W.notCountedIntro}</p>
							<Lines lines={charges.notCounted} undo={undefined} />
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
	undo,
	said,
}: {
	snapshot: LedgerSnapshot;
	now: Date;
	envelopeId: string;
	undo?: UndoCorrection;
	said?: string;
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
				<EnvelopeChargesView
					charges={result}
					onWeek={setWeekOf}
					{...(undo === undefined ? {} : { undo })}
					{...(said === undefined ? {} : { said })}
				/>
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
		async () => ({
			snapshot: await source.ledgerSnapshot(),
			now: source.now(),
			role: (await source.session()).role,
		}),
		[source],
	);
	const [state, retry] = useLoaded(load);
	const [busy, setBusy] = useState(false);
	const [said, setSaid] = useState<string | undefined>(undefined);
	/** What was read again after an Undo: the page stays as it is meanwhile, so the button, the status and focus are not lost. */
	const [fresh, setFresh] = useState<Awaited<ReturnType<typeof load>> | undefined>(undefined);
	const root = useRef<HTMLDivElement>(null);
	// One request id per correction, kept until it is answered, so a retry of the same press writes once.
	const ids = useRef(new Map<string, string>());
	const onUndo = useCallback(
		(correctionId: string): void => {
			if (busy) return;
			const requestId = ids.current.get(correctionId) ?? newRequestId();
			ids.current.set(correctionId, requestId);
			setBusy(true);
			setSaid(W.undoing);
			source.undoFundCorrection(envelopeId, correctionId, { requestId }).then(
				(result) => {
					ids.current.delete(correctionId);
					load().then(
						(value) => {
							setFresh(value);
							setSaid(result.message);
							setBusy(false);
						},
						() => {
							setSaid(`${result.message} ${W.undoNotReread}`);
							setBusy(false);
						},
					);
				},
				(error: unknown) => {
					// An answer with a status (a 409, a 403) is final: the next press is a new one.
					if (error instanceof DataSourceError && error.status !== undefined)
						ids.current.delete(correctionId);
					setBusy(false);
					setSaid(error instanceof DataSourceError && error.message !== "" ? error.message : W.undoFailed);
				},
			);
		},
		[busy, envelopeId, load, source],
	);
	// What an Undo said is where focus goes once it is answered (the button it was pressed on may be gone).
	useEffect(() => {
		if (said === undefined || busy) return;
		root.current?.querySelector<HTMLElement>(".envc-said")?.focus();
	}, [said, busy, fresh]);
	const shown = fresh ?? (state.kind === "ready" ? state.value : undefined);
	return (
		<div class="envc" ref={root}>
			{shown !== undefined ? (
				<EnvelopeChargesBody
					snapshot={shown.snapshot}
					now={shown.now}
					envelopeId={envelopeId}
					{...(shown.role === "admin" ? { undo: { onUndo, busy } } : {})}
					{...(said === undefined ? {} : { said })}
				/>
			) : (
				<>
					<h1 class="page-title">{W.loadingTitle}</h1>
					<LoadStatus state={state.kind} title={W.loadError} message={W.loadErrorMessage} onRetry={retry} />
				</>
			)}
		</div>
	);
}
