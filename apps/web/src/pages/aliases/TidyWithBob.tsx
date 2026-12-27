/**
 * "Tidy up with Bob" on the Aliases page (MR-212 to MR-214): Bob's model proposes which aliases and bank names are one place; the
 * admin reads each group as a card (a box to tick, the name to fix, what is in it in words, a way to skip it), then applies the
 * ticked ones after a plain summary. Nothing is applied until then, and nothing about the suggestions is saved.
 *
 * `TidyView` is pure (plain props, so `/gallery` and the tests show every state: idle, running, resting, unavailable, junk, nothing
 * to tidy, the proposals, checking, the summary, applying, done, and done with some groups left undone). `TidyWithBob` is the view
 * wired to its controller. Focus: after a press whose button goes away, focus lands on the status box or the next heading (never lost).
 */

import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	createTidyController,
	type Outcome,
	type TidyBatch,
	type TidyFocus,
	type TidyPhase,
} from "./tidy-controller.ts";
import type { CardView } from "./tidy-cards.ts";
import { TIDY_WORDS as W } from "./tidy-words.ts";

/** What the ticked groups would change in all, shown before the admin applies them. */
export interface TidyTotals {
	readonly groups: number;
	readonly archives: number;
	readonly spellings: number;
	readonly creates: number;
}

/** What "Tidy up with Bob" is showing and what its buttons do. */
export interface TidyUi {
	readonly phase: TidyPhase;
	readonly cards: readonly CardView[];
	readonly batch: TidyBatch | undefined;
	/** Set when checking the ticked groups could not run (the proposals stay). */
	readonly problem: string | undefined;
	readonly totals: TidyTotals;
	readonly focus: TidyFocus;
	readonly onStart: () => void;
	readonly onName: (id: string, name: string) => void;
	readonly onTick: (id: string, ticked: boolean) => void;
	readonly onTickAll: (ticked: boolean) => void;
	readonly onSkip: (id: string) => void;
	readonly onApply: () => void;
	readonly onBack: () => void;
	readonly onConfirm: () => void;
	readonly onContinue: () => void;
	readonly onNext: () => void;
	readonly onClose: () => void;
}

const statusLine = (phase: TidyPhase): string => {
	switch (phase.kind) {
		case "running":
			return phase.next ? W.runningNext : W.running;
		case "checking":
			return W.checking;
		case "applying":
			return W.applying(phase.at, phase.of);
		default:
			return "";
	}
};

function Actions({ children }: { children: ComponentChildren }) {
	return <div class="tidy-actions">{children}</div>;
}

function Intro() {
	return (
		<div class="tidy-intro">
			<p>{W.intro}</p>
			<p>{W.sends}</p>
			<p>{W.onlyProposes}</p>
			<p class="tidy-muted">{W.allowance}</p>
		</div>
	);
}

function ProblemBanner({ phase }: { phase: Extract<TidyPhase, { kind: "resting" | "problem" }> }) {
	if (phase.kind === "resting") {
		return (
			<Banner tone="info" title={W.restingTitle}>
				<p>{phase.text}</p>
			</Banner>
		);
	}
	const title =
		phase.why === "unavailable"
			? W.unavailableTitle
			: phase.why === "junk"
				? W.junkTitle
				: W.unreachableTitle;
	return (
		<Banner tone="caution" title={title}>
			<p>{phase.text}</p>
		</Banner>
	);
}

function Card({ card, ui }: { card: CardView; ui: TidyUi }) {
	const headingId = useId();
	return (
		<li class="tidy-card" aria-labelledby={headingId}>
			<h4 id={headingId} class="tidy-card-heading" tabIndex={-1} data-tidy-focus={`card:${card.id}`}>
				{card.heading}
			</h4>
			<div class="tidy-members">
				<p class="tidy-members-label">{W.membersLabel}</p>
				<ul>
					{card.members.map((member, index) => (
						<li key={index}>{member.text}</li>
					))}
				</ul>
				{card.onlyBank && <p class="tidy-muted">{W.onlyBank}</p>}
			</div>
			<TextField
				label={W.nameLabel}
				value={card.name}
				onInput={(value) => {
					ui.onName(card.id, value);
				}}
				hint={W.nameHint}
				maxLength={80}
			/>
			{card.disagree !== undefined && (
				<Banner tone="caution" title={card.disagree.title}>
					<p>{card.disagree.body}</p>
				</Banner>
			)}
			{card.problem !== undefined && <p class="tidy-problem">{card.problem}</p>}
			<CheckboxField
				label={W.merge}
				labelUnseen={`${card.heading}: ${card.name}`}
				checked={card.ticked}
				onChange={(value) => {
					ui.onTick(card.id, value);
				}}
			/>
			<Button
				variant="secondary"
				label={W.skipLabel(card.name)}
				onPress={() => {
					ui.onSkip(card.id);
				}}
			>
				{W.skip}
			</Button>
		</li>
	);
}

function Proposals({ ui }: { ui: TidyUi }) {
	const ticked = ui.cards.filter((card) => card.ticked).length;
	// A group whose aliases disagree is never ticked by the button: the admin checks it and ticks it.
	const tickable = ui.cards.filter((card) => card.disagree === undefined);
	const held = ui.cards.length - tickable.length;
	const allTicked =
		(tickable.length > 0 && tickable.every((card) => card.ticked)) || (tickable.length === 0 && ticked > 0);
	return (
		<div class="tidy-block">
			<h3 class="tidy-subheading" tabIndex={-1} data-tidy-focus="heading">
				{W.proposalsTitle(ui.cards.length)}
			</h3>
			<p>{W.proposalsLead}</p>
			{ui.batch !== undefined && (
				<p class="tidy-muted">
					{W.batchLine(ui.batch.looked, ui.batch.remaining)}
					{ui.batch.remaining > 0 && ` ${W.batchMore}`}
				</p>
			)}
			{ui.batch !== undefined && ui.batch.dropped > 0 && (
				<p class="tidy-muted">{W.dropped(ui.batch.dropped)}</p>
			)}
			{ui.problem !== undefined && (
				<Banner tone="caution" title={W.unreachableTitle} live>
					<p>{ui.problem}</p>
				</Banner>
			)}
			<p class="tidy-muted">{W.factsNote}</p>
			{(tickable.length > 0 || ticked > 0) && (
				<Actions>
					<Button
						variant="secondary"
						onPress={() => {
							ui.onTickAll(!allTicked);
						}}
					>
						{allTicked ? W.untickAll : W.tickAll}
					</Button>
				</Actions>
			)}
			{held > 0 && <p class="tidy-muted">{W.tickAllHeld(held)}</p>}
			<ul class="tidy-cards">
				{ui.cards.map((card) => (
					<Card key={card.id} card={card} ui={ui} />
				))}
			</ul>
			<Actions>
				<span data-tidy-focus="apply">
					<Button onPress={ui.onApply} {...(ticked === 0 ? { unavailableReason: W.applyReason } : {})}>
						{W.apply}
					</Button>
				</span>
				<Button variant="secondary" onPress={ui.onClose}>
					{W.throwAway}
				</Button>
			</Actions>
		</div>
	);
}

function Confirm({ ui }: { ui: TidyUi }) {
	if (ui.phase.kind !== "confirm") return null;
	const ok = ui.phase.items.flatMap((item) => (item.plan.ok ? [{ item, plan: item.plan }] : []));
	const refused = ui.phase.items.flatMap((item) =>
		item.plan.ok ? [] : [{ item, reason: item.plan.reason }],
	);
	return (
		<div class="tidy-block">
			<h3 class="tidy-subheading" tabIndex={-1} data-tidy-focus="heading">
				{W.confirmHeading}
			</h3>
			{ok.length === 0 ? (
				<p>{W.confirmNothing}</p>
			) : (
				<>
					<p class="tidy-summary">
						{W.confirmSummary(ui.totals.archives, ui.totals.spellings, ui.totals.creates)}
					</p>
					<p class="tidy-muted">{W.confirmEarlier}</p>
					<h4 class="tidy-list-heading">{W.confirmCountHeading(ok.length)}</h4>
					<ul class="tidy-confirm-list">
						{ok.map(({ item, plan }) => (
							<li key={item.id}>
								<strong>{W.confirmGroup(item.name)}</strong>
								<ul>
									{plan.lines.map((line, index) => (
										<li key={index}>{line}</li>
									))}
								</ul>
							</li>
						))}
					</ul>
				</>
			)}
			{refused.length > 0 && (
				<>
					<h4 class="tidy-list-heading">{W.confirmRefusedHeading}</h4>
					<ul class="tidy-confirm-list">
						{refused.map(({ item, reason }) => (
							<li key={item.id}>
								<strong>{W.confirmGroup(item.name)}</strong>
								<p class="tidy-problem">{reason}</p>
							</li>
						))}
					</ul>
				</>
			)}
			<Actions>
				{ok.length > 0 && (
					<Button onPress={ui.onConfirm}>{ok.length === 1 ? W.confirmYesOne : W.confirmYes}</Button>
				)}
				<Button variant="secondary" onPress={ui.onBack}>
					{W.back}
				</Button>
			</Actions>
		</div>
	);
}

const outcomeLine = (outcome: Outcome): string => {
	switch (outcome.status) {
		case "done":
			return W.outcomeDone(outcome.name, outcome.archived, outcome.added, outcome.created);
		case "partial":
			return W.outcomePartial(outcome.name, outcome.reason ?? "", outcome.leftover ?? []);
		case "failed":
			return W.outcomeFailed(outcome.name, outcome.reason ?? "");
		case "not-tried":
			return W.outcomeNotTried(outcome.name);
	}
};

function Applied({ ui, outcomes }: { ui: TidyUi; outcomes: readonly Outcome[] }) {
	const done = outcomes.filter((o) => o.status === "done" || o.status === "partial");
	const trouble = outcomes.some((o) => o.status !== "done");
	const archives = done.reduce((sum, o) => sum + o.archived, 0);
	const spellings = done.reduce((sum, o) => sum + o.added, 0);
	const creates = done.filter((o) => o.created).length;
	return (
		<div class="tidy-block">
			<h3 class="tidy-subheading" tabIndex={-1} data-tidy-focus="heading">
				{trouble ? W.appliedTitleProblem : W.appliedTitle}
			</h3>
			<p class="tidy-summary">
				{done.length === 0 ? W.nothingDone : W.appliedSummary(done.length, archives, spellings, creates)}
			</p>
			<ul class="tidy-confirm-list">
				{outcomes.map((outcome) => (
					<li key={outcome.id}>{outcomeLine(outcome)}</li>
				))}
			</ul>
			{trouble && (
				<Banner tone="caution" title={W.appliedTitleProblem}>
					<p>{W.problemBanner}</p>
				</Banner>
			)}
			<Actions>
				{ui.cards.length > 0 ? (
					<Button onPress={ui.onContinue}>{W.moreLeft}</Button>
				) : (
					ui.batch?.next !== undefined && <Button onPress={ui.onNext}>{W.nextBatch}</Button>
				)}
				<Button variant="secondary" onPress={ui.onClose}>
					{W.close}
				</Button>
			</Actions>
		</div>
	);
}

/** The view, from plain props (so `/gallery` and the tests can show every state). */
export function TidyView({ ui }: { ui: TidyUi }) {
	const titleId = useId();
	const root = useRef<HTMLElement>(null);
	const { phase } = ui;
	useLayoutEffect(() => {
		if (ui.focus.seq === 0) return;
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-tidy-focus]") ?? []).find(
			(el) => el.dataset["tidyFocus"] === ui.focus.id,
		);
		// A button sits in a wrapper (its target): the focus goes to the button inside it. The headings and the status box take it themselves.
		const inner =
			target?.matches("[tabindex]") === true ? target : target?.querySelector<HTMLElement>("button");
		(inner ?? target)?.focus();
	}, [ui.focus.id, ui.focus.seq]);
	const line = statusLine(phase);
	const startOnly = phase.kind === "idle" || phase.kind === "resting" || phase.kind === "problem";
	return (
		<section class="tidy" aria-labelledby={useLabelledBy(titleId)} ref={root}>
			<h2 id={titleId} class="tidy-title">
				{W.heading}
			</h2>
			{phase.kind === "idle" && <Intro />}
			<div class="tidy-status" role="status" tabIndex={-1} data-tidy-focus="status">
				{line !== "" && <p>{line}</p>}
				{(phase.kind === "resting" || phase.kind === "problem") && <ProblemBanner phase={phase} />}
				{phase.kind === "nothing" && (
					<Banner tone="info" title={W.nothingTitle}>
						<p>{ui.batch === undefined || ui.cards.length > 0 ? W.nothingBody : W.nothingLeft}</p>
						{ui.batch !== undefined && ui.batch.remaining === 0 && <p>{W.allDone}</p>}
					</Banner>
				)}
			</div>
			{startOnly && (
				<Actions>
					<span data-tidy-focus="start">
						<Button onPress={ui.onStart} variant={phase.kind === "idle" ? "primary" : "secondary"}>
							{phase.kind === "idle" ? W.start : W.tryAgain}
						</Button>
					</span>
				</Actions>
			)}
			{phase.kind === "nothing" && (
				<Actions>
					{ui.batch?.next !== undefined && <Button onPress={ui.onNext}>{W.nextBatch}</Button>}
					<Button variant="secondary" onPress={ui.onClose}>
						{W.close}
					</Button>
				</Actions>
			)}
			{phase.kind === "proposals" && <Proposals ui={ui} />}
			{phase.kind === "confirm" && <Confirm ui={ui} />}
			{phase.kind === "applied" && <Applied ui={ui} outcomes={phase.outcomes} />}
		</section>
	);
}

/**
 * The section, wired to its controller. `onChanged` runs after something was written, so the page reads its list again.
 */
export function TidyWithBob({
	source,
	onChanged,
}: {
	source: DataSource;
	onChanged: () => void | Promise<void>;
}) {
	const [ctrl] = useState(() => createTidyController(source, onChanged));
	const ui: TidyUi = {
		phase: ctrl.phase.value,
		cards: ctrl.views(),
		batch: ctrl.batchInfo.value,
		problem: ctrl.batchProblem.value,
		totals: ctrl.totals(),
		focus: ctrl.focusTarget.value,
		onStart: () => {
			void ctrl.start();
		},
		onName: ctrl.setName,
		onTick: ctrl.setTicked,
		onTickAll: ctrl.tickAll,
		onSkip: ctrl.skip,
		onApply: () => {
			void ctrl.check();
		},
		onBack: ctrl.back,
		onConfirm: () => {
			void ctrl.confirm();
		},
		onContinue: ctrl.continueAfter,
		onNext: () => {
			void ctrl.nextBatch();
		},
		onClose: ctrl.close,
	};
	return <TidyView ui={ui} />;
}
