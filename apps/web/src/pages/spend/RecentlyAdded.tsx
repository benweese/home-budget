import { formatMoney, type RecentlyAdded as RecentData, type RecentRow } from "@home-budget/core";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { AvatarName } from "../../components/Avatar.tsx";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { Notice, SpendController } from "./spend-controller.ts";

/** What the list's status box says about the last press: the Undo went through, was refused, or never reached the server. */
function NoticeBanner({ notice }: { notice: Notice }) {
	if (notice.kind === "undone") return <Banner tone="good" title={notice.text} />;
	if (notice.kind === "undo-refused") return <Banner tone="caution" title={notice.text} />;
	if (notice.kind === "problem") {
		return (
			<Banner tone="bad" title="Nothing was undone">
				<ul class="spend-problems">
					{notice.problems.map((p) => (
						<li key={p}>{p}</li>
					))}
				</ul>
			</Banner>
		);
	}
	return null;
}

function Row({ row, busy, onUndo }: { row: RecentRow; busy: boolean; onUndo: (entryId: string) => void }) {
	return (
		<li class="spend-recent-row">
			<p class="spend-recent-main">
				<span class="spend-recent-label">{row.label}</span>
				<span class="spend-recent-amount">
					<Money cents={row.amountCents} flow />
				</span>
			</p>
			<p class="spend-recent-meta">
				{row.dayText}
				<span aria-hidden="true"> · </span>
				{row.envelope ?? "No envelope"}
			</p>
			<p class="spend-recent-meta">
				<span>Added {row.addedText} by </span>
				<AvatarName person={row.addedBy} />
			</p>
			{row.canUndo ? (
				<Button
					variant="secondary"
					busy={busy}
					label={`${busy ? "Undoing" : "Undo"} ${row.label}, ${formatMoney(Math.abs(row.amountCents))}`}
					onPress={() => {
						onUndo(row.entryId);
					}}
				>
					{busy ? "Undoing…" : "Undo"}
				</Button>
			) : (
				<p class="spend-recent-reason">{row.undoWords}</p>
			)}
		</li>
	);
}

/** The "Recently added" rows and their Undo. */
export interface RecentListProps {
	readonly recent: RecentData;
	/** The list is being read again (after an add or an Undo). The rows stay. */
	readonly loading: boolean;
	/** Why the list couldn't be read again, in words; the rows shown may be out of date. */
	readonly error: string | undefined;
	/** The entry whose Undo is on its way. */
	readonly undoing: string | undefined;
	/** What the last Undo from this list said, and a count that goes up each time (so focus moves to it). */
	readonly notice: Notice | undefined;
	readonly noticeSeq: number;
	readonly onUndo: (entryId: string) => void;
	readonly onRetry: () => void;
	/** The card's heading level: 2 on the page, 3 where it sits under another heading (the gallery). */
	readonly headingLevel?: 2 | 3;
}

/**
 * "Recently added": what the household added through the app lately, newest first. A row offers Undo only while core
 * says it can be taken back; otherwise the reason is written beside it. The status box exists before its words and takes
 * focus after an Undo (the pressed button is gone with its row).
 */
export function RecentList(props: RecentListProps) {
	const { recent, loading, error, undoing, notice, noticeSeq } = props;
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const Heading = props.headingLevel === 3 ? "h3" : "h2";
	const box = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (noticeSeq > 0) box.current?.focus();
	}, [noticeSeq]);
	return (
		<section class="card spend-recent" aria-labelledby={labelledBy}>
			<Heading id={titleId}>Recently added</Heading>
			<p class="spend-recent-intro">What the household added here in the last two weeks.</p>
			{/* Announced: the box is on the page before its words. Notices and the error both land in it. */}
			<div ref={box} tabIndex={-1} role="status" class="spend-notice-box">
				{notice !== undefined && <NoticeBanner notice={notice} />}
				{error !== undefined && (
					<Banner tone="bad" title="Couldn't update the list">
						<p>{error} The list below may be out of date.</p>
						<Button onPress={props.onRetry}>Try again</Button>
					</Banner>
				)}
			</div>
			{/* Not announced: it comes and goes with every refresh, including the one after Add it. */}
			{loading && <p class="spend-recent-loading">Updating the list…</p>}
			{recent.rows.length === 0 ? (
				<p class="spend-recent-empty">
					Nothing added lately. What you add shows up here for two weeks, with Undo while it can still be
					taken back.
				</p>
			) : (
				<ul class="spend-recent-rows">
					{recent.rows.map((row) => (
						<Row key={row.entryId} row={row} busy={undoing === row.entryId} onUndo={props.onUndo} />
					))}
				</ul>
			)}
		</section>
	);
}

/** The list on Partner's page, wired to the page's controller. */
export function RecentlyAdded({ ctrl, recent }: { ctrl: SpendController; recent: RecentData }) {
	return (
		<RecentList
			recent={recent}
			loading={ctrl.recentLoading.value}
			error={ctrl.recentError.value}
			undoing={ctrl.undoing.value}
			notice={ctrl.listNotice.value}
			noticeSeq={ctrl.listNoticeSeq.value}
			onUndo={(entryId) => {
				void ctrl.undo(entryId, "list");
			}}
			onRetry={() => {
				void ctrl.reloadRecent();
			}}
		/>
	);
}
