import { FLAG_SEVERITY_WORDS, formatDay, formatMoney, type Flag, type FlagsView } from "@home-budget/core";
import { useId } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { Chip } from "../../components/Chip.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { FlagsController, FlagsLoad } from "./flags-controller.ts";
import { useFlagFocus } from "./use-flag-focus.ts";

/** The name a Dismiss button gives a screen reader: it starts with the visible word and tells two flags of one kind apart. */
export const dismissLabel = (flag: Flag): string =>
	flag.amountCents === 0
		? `Dismiss: ${flag.title}, ${formatDay(flag.date)}`
		: `Dismiss: ${flag.title}, ${formatMoney(Math.abs(flag.amountCents))}, ${formatDay(flag.date)}`;

/** One flag: how much it matters in words, what it is, why, the amount, and Dismiss. */
function FlagItem({ flag, flags }: { flag: Flag; flags: FlagsController }) {
	const busy = flags.busy.value.has(flag.id);
	return (
		<li class={`flag-item flag-item--${flag.severity}`}>
			<p class="flag-top">
				<Chip
					tone={flag.severity === "low" ? "neutral" : "caution"}
					icon={flag.severity === "low" ? "info" : "alert"}
				>
					{FLAG_SEVERITY_WORDS[flag.severity]}
				</Chip>
				{/* A flag about no money (a canary token was caught) has no amount to show. */}
				{flag.amountCents !== 0 && (
					<span class="flag-amount">
						<Money cents={flag.amountCents} flow />
					</span>
				)}
			</p>
			<h3 class="flag-title">{flag.title}</h3>
			<p class="flag-reason">{flag.reason}</p>
			<p class="flag-actions">
				<Button
					variant="secondary"
					label={dismissLabel(flag)}
					busy={busy}
					buttonRef={(element) => {
						element?.setAttribute("data-flag-item", flag.id);
					}}
					onPress={() => {
						void flags.dismiss(flag);
					}}
				>
					Dismiss
				</Button>
			</p>
		</li>
	);
}

/** A dismissed flag, with the way back. */
export function UndoLine({ flags, id, text }: { flags: FlagsController; id: string; text: string }) {
	const busy = flags.busy.value.has(id);
	return (
		<li class="flag-undo">
			<span>{text}</span>
			<Button
				variant="secondary"
				label={`Undo. ${text}`}
				busy={busy}
				buttonRef={(element) => {
					element?.setAttribute("data-flag-undo", id);
				}}
				onPress={() => {
					void flags.undo(id);
				}}
			>
				Undo
			</Button>
		</li>
	);
}

export interface FlagsBodyProps {
	readonly load: FlagsLoad;
	readonly flags: FlagsController;
}

/** What the card says for each state of the read. */
export function FlagsBody({ load, flags }: FlagsBodyProps) {
	if (load.kind === "loading") return <p role="status">Checking for flags…</p>;
	if (load.kind === "error") {
		return (
			<div class="flag-error" role="alert">
				<p>{load.message}</p>
				<Button
					onPress={() => {
						void flags.start();
					}}
				>
					Try again
				</Button>
			</div>
		);
	}
	return <FlagsReady view={load.view} flags={flags} />;
}

function FlagsReady({ view, flags }: { view: FlagsView; flags: FlagsController }) {
	const lines = flags.dismissedLines.value;
	const failure = flags.failure.value;
	return (
		<>
			{failure !== undefined && (
				<p class="flag-failure" role="alert">
					<Icon name="alert" />
					<span>{failure.text}</span>
				</p>
			)}
			{view.flags.length === 0 ? (
				<div class="flag-empty">
					<p class="flag-empty-words">
						<Icon name="check" />
						<span>{view.emptyText}</span>
					</p>
					<p class="dash-widget-sub">{view.checkedText}</p>
				</div>
			) : (
				<>
					<ul class="flag-list">
						{view.flags.map((flag) => (
							<FlagItem key={flag.id} flag={flag} flags={flags} />
						))}
					</ul>
					{view.moreCount > 0 && (
						<p class="flag-more">{`And ${String(view.moreCount)} more. Dismiss one to see the next.`}</p>
					)}
					<p class="dash-widget-sub">{view.checkedText}</p>
				</>
			)}
			{lines.length > 0 && (
				<ul class="flag-undo-list" aria-label="Dismissed just now">
					{lines.map((line) => (
						<UndoLine key={line.flag.id} flags={flags} id={line.flag.id} text={line.text} />
					))}
				</ul>
			)}
		</>
	);
}

/** The dashboard's Flags card. A controller of its own page is handed in (the dashboard's, the gallery's). */
export function FlagsCard({ flags }: { flags: FlagsController }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	useFlagFocus(flags);
	const load = flags.load.value;
	return (
		<section class="card dash-flags" aria-labelledby={labelledBy}>
			<h2 id={titleId}>Flags</h2>
			<FlagsBody load={load} flags={flags} />
			<p class="visually-hidden" role="status">
				{flags.say.value}
			</p>
		</section>
	);
}
