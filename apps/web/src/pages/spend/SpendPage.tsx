import {
	formatDay,
	formatMoney,
	type PartnerHome,
	type RecentRow,
	type RecentlyAdded as RecentlyAddedData,
} from "@home-budget/core";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { HelpLinks } from "../../components/HelpLinks.tsx";
import { Money } from "../../components/Money.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { AskBobDock } from "../bob/AskBobDock.tsx";
import { SetupBanner } from "../setup/SetupBanner.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { CheckForm } from "./CheckForm.tsx";
import { EnvelopeCards } from "./EnvelopeCards.tsx";
import { MoveMoney } from "./MoveMoney.tsx";
import { NeedsNote } from "./NeedsNote.tsx";
import { RecentlyAdded } from "./RecentlyAdded.tsx";
import { Result } from "./Result.tsx";
import { createSpendController, type SpendController } from "./spend-controller.ts";
import { updatedLine } from "./words.ts";

/** "Undo" in the Added message: takes back the entry just written. */
function UndoButton({ ctrl, row }: { ctrl: SpendController; row: RecentRow }) {
	const busy = ctrl.undoing.value === row.entryId;
	return (
		<div class="spend-actions">
			<Button
				variant="secondary"
				busy={busy}
				label={`${busy ? "Undoing" : "Undo adding"} ${row.label}, ${formatMoney(Math.abs(row.amountCents))}`}
				onPress={() => {
					void ctrl.undo(row.entryId, "notice");
				}}
			>
				{busy ? "Undoing…" : "Undo"}
			</Button>
		</div>
	);
}

/** What happened to the last Add it: said in words, in a status region that exists before the words arrive. */
function Notice({ ctrl, recent }: { ctrl: SpendController; recent: RecentlyAddedData }) {
	const notice = ctrl.notice.value;
	const box = useRef<HTMLDivElement>(null);
	// Undo is offered only while the list still says this entry can be taken back (it may have been undone, locked or changed since).
	const undoRow =
		notice?.kind === "added" && notice.undoEntryId !== undefined
			? recent.rows.find((r) => r.entryId === notice.undoEntryId && r.canUndo)
			: undefined;
	useLayoutEffect(() => {
		// Add it's button is gone once the entry is written: keep the keyboard where the news is.
		if (ctrl.noticeSeq.value > 0) box.current?.focus();
	}, [ctrl.noticeSeq.value]);
	return (
		<div ref={box} tabIndex={-1} role="status" class="spend-notice-box">
			{notice?.kind === "added" && (
				<Banner tone="good" title={notice.text}>
					{undoRow !== undefined && <UndoButton ctrl={ctrl} row={undoRow} />}
				</Banner>
			)}
			{notice?.kind === "undone" && <Banner tone="good" title={notice.text} />}
			{notice?.kind === "undo-refused" && <Banner tone="caution" title={notice.text} />}
			{notice?.kind === "changed" && <Banner tone="caution" title={notice.text} />}
			{notice?.kind === "problem" && (
				<Banner tone="bad" title="Nothing was added">
					<ul class="spend-problems">
						{notice.problems.map((p) => (
							<li key={p}>{p}</li>
						))}
					</ul>
				</Banner>
			)}
		</div>
	);
}

function Payday({ home }: { home: PartnerHome }) {
	return (
		<section class="card spend-payday" aria-labelledby="spend-payday-title">
			<h2 id="spend-payday-title">Next payday</h2>
			{home.nextPayday === undefined ? (
				<p>Not set up yet.</p>
			) : (
				<p class="hb-amount">
					{formatDay(home.nextPayday.date)},{" "}
					<span class="spend-payday-amount">
						<Money cents={home.nextPayday.cents} />
					</span>
				</p>
			)}
			<p class="hb-amount spend-checking">
				Checking today:{" "}
				<span class="spend-payday-amount">
					<Money cents={home.checkingCents} />
				</span>
				{home.freshness.asOfText !== undefined && (
					<span class="spend-asof"> ({home.freshness.asOfText})</span>
				)}
			</p>
		</section>
	);
}

function Ready({
	ctrl,
	home,
	recent,
}: {
	ctrl: SpendController;
	home: PartnerHome;
	recent: RecentlyAddedData;
}) {
	const checked = ctrl.checked.value;
	return (
		<>
			{home.banner !== undefined && (
				<Banner tone="caution" title={home.banner.text}>
					<p>The cards below show the last numbers we have.</p>
				</Banner>
			)}
			<p class="page-updated spend-updated">{updatedLine(home.freshness.updated)}</p>
			<div class="spend-top">
				<Payday home={home} />
				<section class="card spend-envelopes-card" aria-labelledby="spend-envelopes-title">
					{/* The cards load folded on a phone (the toggle opens them, per visit): the answer and the numbers that decide it
					    (Result: the envelope's "left after this") stay on screen, and the Open line says what is held back. */}
					<EnvelopeCards home={home} titleId="spend-envelopes-title" />
				</section>
			</div>
			<div class="spend-main">
				<CheckForm ctrl={ctrl} home={home} />
				{checked !== undefined && <Result ctrl={ctrl} checked={checked} />}
				<Notice ctrl={ctrl} recent={recent} />
			</div>
			<div class="spend-side">
				<MoveMoney
					ctrl={ctrl}
					form={home.moveForm}
					askAdmin={home.viewer.isAdmin ? undefined : home.admin.name}
				/>
				<NeedsNote ctrl={ctrl} home={home} />
			</div>
			{/* Last on a phone (and in the focus order); on a wide screen it spans both columns, on a row under them. */}
			<RecentlyAdded ctrl={ctrl} recent={recent} />
		</>
	);
}

/**
 * Partner's page: "Can I spend this?", the envelopes, the next payday and the payments that need a note. It reads
 * and writes only through the `source` it is given (the mock now, the API later).
 */
export function SpendPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createSpendController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	const state = ctrl.load.value;
	return (
		<div class="spend">
			<h1 class="page-title">Can I spend this?</h1>
			<AskBobDock
				source={source}
				onSaved={() => {
					void ctrl.changedElsewhere();
				}}
			/>
			<SetupBanner source={source} />
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message={state.kind === "error" ? state.message : ""}
				onRetry={() => {
					void ctrl.start();
				}}
			/>
			{state.kind === "ready" && <Ready ctrl={ctrl} home={state.home} recent={state.recent} />}
			<HelpLinks />
		</div>
	);
}
