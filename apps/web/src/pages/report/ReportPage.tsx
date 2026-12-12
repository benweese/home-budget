import { BUG_REPORT_LIMITS, scrubReportPage } from "@home-budget/core";
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextAreaField } from "../../components/TextAreaField.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { useLoaded } from "../../use-loaded.ts";
import {
	createReportController,
	type FocusTarget,
	type Phase,
	type ReportController,
} from "./report-controller.ts";
import { REPORT_WORDS as W } from "./report-words.ts";

/** Everything the page shows besides whether reporting is on, and what a press does. */
export interface ReportUi {
	readonly text: string;
	readonly page: string;
	/** A mistake on the words field. */
	readonly error: string | undefined;
	readonly phase: Phase;
	readonly focus: FocusTarget;
	readonly onText: (text: string) => void;
	readonly onPage: (page: string) => void;
	readonly onSend: () => void;
	readonly onAnother: () => void;
}

/** What the last press said, in one box that is in the page before it has words (so it is announced) and takes focus after a press. */
function StatusBox({ phase }: { phase: Phase }) {
	return (
		<div tabIndex={-1} role="status" class="report-status" data-report-focus="status">
			{phase.kind === "sending" && <p class="report-working">{W.sendingStatus}</p>}
			{phase.kind === "sent" && (
				<Banner tone="good" title={W.sentTitle}>
					<p>{W.sent(phase.number)}</p>
				</Banner>
			)}
			{phase.kind === "limit" && (
				<Banner tone="caution" title={W.limitTitle}>
					<p>{W.limitBody}</p>
				</Banner>
			)}
			{phase.kind === "busy" && (
				<Banner tone="caution" title={W.busyTitle}>
					<p>{phase.message}</p>
					<p>{W.keptWords}</p>
				</Banner>
			)}
			{phase.kind === "failed" && (
				<Banner tone="bad" title={W.failedTitle}>
					<p>{W.failedBody}</p>
					<p>{W.keptWords}</p>
				</Banner>
			)}
			{phase.kind === "unreachable" && (
				<Banner tone="bad" title={W.unreachableTitle}>
					<p>{W.unreachableBody}</p>
				</Banner>
			)}
		</div>
	);
}

/**
 * Reporting is not set up: said in words with nothing to press. It is the same focusable status box as after a press, so when a
 * send finds reporting off while the form is open, focus lands on these words instead of being lost.
 */
function Resting() {
	return (
		<div tabIndex={-1} role="status" class="report-status" data-report-focus="status">
			<Banner tone="info" title={W.offTitle}>
				<p>{W.offBody}</p>
			</Banner>
		</div>
	);
}

/**
 * The page below its heading, from plain props (so `/gallery` and the tests show every state). `on` is whether the Worker can file
 * reports at all; with it off there is no form, only the resting words. `demo` adds the line that nothing is sent anywhere.
 */
export function ReportView({ on, demo, ui }: { on: boolean; demo: boolean; ui: ReportUi }) {
	const titleId = useId();
	const noteId = useId();
	const labelled = useLabelledBy(titleId);
	const textRef = useRef<HTMLTextAreaElement>(null);
	const root = useRef<HTMLElement>(null);
	// Focus moves when the controller says so: not on first draw (seq 0).
	useLayoutEffect(() => {
		if (ui.focus.seq === 0 || ui.focus.id === "none") return;
		if (ui.focus.id === "text") textRef.current?.focus();
		else root.current?.querySelector<HTMLElement>('[data-report-focus="status"]')?.focus();
	}, [ui.focus]);

	const resting = !on || ui.phase.kind === "off";
	const sent = ui.phase.kind === "sent";
	const sending = ui.phase.kind === "sending";
	return (
		<section ref={root} class="card card--form report-card" aria-labelledby={labelled}>
			<h2 id={titleId} class="visually-hidden">
				{W.title}
			</h2>
			<p class="report-note">{W.intro}</p>
			<p id={noteId} class="report-privacy">
				<strong>{W.privacy}</strong> {W.privacyMore}
			</p>
			{demo && <Banner tone="info" title={W.demoNote} />}
			{resting ? (
				<Resting />
			) : (
				<>
					<StatusBox phase={ui.phase} />
					{sent ? (
						<div class="report-actions">
							<Button onPress={ui.onAnother}>{W.another}</Button>
						</div>
					) : (
						<form
							class="report-form"
							noValidate
							onSubmit={(event) => {
								event.preventDefault();
								ui.onSend();
							}}
						>
							<TextAreaField
								label={W.textLabel}
								value={ui.text}
								onInput={ui.onText}
								hint={W.counter(ui.text.length)}
								describedBy={noteId}
								announce={W.counterAnnounce(ui.text.length)}
								error={ui.error}
								maxLength={BUG_REPORT_LIMITS.maxChars}
								textareaRef={textRef}
							/>
							<TextField
								label={W.pageLabel}
								hint={W.pageHint}
								value={ui.page}
								onInput={ui.onPage}
								maxLength={BUG_REPORT_LIMITS.maxPageChars}
								autoComplete="off"
								verbatim
							/>
							<div class="report-actions">
								<Button submit busy={sending}>
									{sending ? W.sending : W.send}
								</Button>
							</div>
						</form>
					)}
				</>
			)}
		</section>
	);
}

/** The view wired to a controller. */
function ReportBody({ ctrl, on, demo }: { ctrl: ReportController; on: boolean; demo: boolean }) {
	return (
		<ReportView
			on={on}
			demo={demo}
			ui={{
				text: ctrl.text.value,
				page: ctrl.page.value,
				error: ctrl.error.value,
				phase: ctrl.phase.value,
				focus: ctrl.focusTarget.value,
				onText: (value) => {
					ctrl.setText(value);
				},
				onPage: (value) => {
					ctrl.setPage(value);
				},
				onSend: () => {
					void ctrl.send();
				},
				onAnother: () => {
					ctrl.another();
				},
			}}
		/>
	);
}

/**
 * The page a report is about when the page opens: the first part of the page the person came from (core's `scrubReportPage`, the
 * same cleaning the Worker does), or nothing when they didn't come from one of the app's pages.
 */
export function prefillPage(cameFrom: string | undefined): string {
	const page = scrubReportPage(cameFrom);
	return page === "unknown" ? "" : page;
}

/**
 * Report a problem: both people use it. It asks the Worker whether reporting is set up (a resting note when it is not), then
 * shows the words field, the page the person came from and Send. A sent report says the number it was logged under and is never
 * shown back; the words are kept in the box only until they are sent.
 */
export function ReportPage({
	source,
	cameFrom,
	demo,
}: {
	source: DataSource;
	/** The path of the page the person was on before this one, if any. */
	cameFrom?: string | undefined;
	demo: boolean;
}) {
	const load = useRef(() => source.bugReportStatus()).current;
	const [status, retry] = useLoaded(load);
	const [ctrl] = useState(() => createReportController(source, { initialPage: prefillPage(cameFrom) }));
	return (
		<div class="report">
			<h1 class="page-title">{W.title}</h1>
			{status.kind === "ready" ? (
				<ReportBody ctrl={ctrl} on={status.value.on} demo={demo} />
			) : (
				<LoadStatus state={status.kind} title={W.loadError} message={W.loadErrorBody} onRetry={retry} />
			)}
		</div>
	);
}
