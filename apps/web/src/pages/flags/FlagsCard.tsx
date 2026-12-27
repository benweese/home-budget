import {
	FLAGS_EMPTY_WITH_REMINDERS_TEXT,
	FLAGS_REMINDERS_HEADING,
	type RetirementReminder,
	FLAG_SEVERITY_WORDS,
	formatDay,
	formatMoney,
	type Flag,
	type FlagsRemindersView,
	type FlagsView,
} from "@home-budget/core";
import { useId } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { Chip } from "../../components/Chip.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LinkButton } from "../../components/LinkButton.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { PATHS } from "../../paths.ts";
import type { FlagsController, FlagsLoad } from "./flags-controller.ts";
import { useFlagFocus } from "./use-flag-focus.ts";

/** What a flag's answer buttons say, in full: the visible words, then which flag (two of one kind differ by amount and day). */
const answerLabel = (words: string, flag: Flag): string =>
	flag.amountCents === 0
		? `${words}: ${flag.title}, ${formatDay(flag.date)}`
		: `${words}: ${flag.title}, ${formatMoney(Math.abs(flag.amountCents))}, ${formatDay(flag.date)}`;

/** The visible words of the two answers. */
export const FINE_WORDS = "It's fine";
/** The button that puts a flag away for a week. */
export const REMIND_WORDS = "Remind me in a week";
/** The admin's third answer on a price that went up: the rule changes from the charge's day on (MR-256). */
export const UPDATE_RULE_WORDS = "Yes, update the recurring amount";
/** The visible words of the two answers that leave the recurring amount alone: "It's fine" is "No, just this time". */
export const NO_JUST_THIS_WORDS = "No, just this time";
/** A Member's way to ask the admin for that update (MR-282): one press, the flag then says who asked. */
export const ASK_ADMIN_WORDS = "Ask the admin to update it";
/** The admin's answers on a bill that probably ended (MR-390): it gets a last day, or it goes on. */
export const ENDED_WORDS = "Yes, it ended";
/** The admin's "no" to whether a bill has ended. */
export const STILL_GOING_WORDS = "No, it's still going";
/** Screen reader name of the "it ended" button, telling flags apart. */
export const endedLabel = (flag: Flag): string => answerLabel(ENDED_WORDS, flag);
/** Screen reader name of a Member's ask-the-admin button. */
export const askAdminLabel = (flag: Flag): string => answerLabel(ASK_ADMIN_WORDS, flag);
/** Screen reader name of the admin's update-the-amount button. */
export const updateRuleLabel = (flag: Flag): string => answerLabel(UPDATE_RULE_WORDS, flag);

/** The name of a flag's "It's fine" button for a screen reader: it starts with the visible words and tells two flags of one kind apart. */
export const fineLabel = (flag: Flag): string => answerLabel(FINE_WORDS, flag);
/** The name of a flag's "Remind me in a week" button, made the same way. */
export const remindLabel = (flag: Flag): string => answerLabel(REMIND_WORDS, flag);

/**
 * The two answers to a flag, side by side where they fit and stacked where they don't (they wrap, so the largest text and a 320px
 * screen never push the page sideways). "It's fine" carries `data-flag-item` when `itemRef` is set, so after an Undo focus comes back
 * to the flag's own control.
 */
export function FlagAnswers({
	flag,
	flags,
	itemRef = false,
}: {
	flag: Flag;
	flags: FlagsController;
	itemRef?: boolean;
}) {
	const busy = flags.busy.value.has(flag.id);
	const updatable = flag.facts.rule === "price-up" && flags.canChangeRule.value;
	const askable = flag.facts.rule === "price-up" && flag.asked === undefined && flags.canAsk.value;
	const endable = flag.facts.rule === "probably-ended" && flags.canEndRule.value;
	const askedText = flag.facts.rule === "price-up" ? flags.askedText(flag) : undefined;
	return (
		<>
			{askedText !== undefined && (
				<p
					class="flag-asked"
					tabIndex={-1}
					ref={(element) => {
						element?.setAttribute("data-flag-ask", flag.id);
					}}
				>
					<Icon name="info" />
					<span>{askedText}</span>
				</p>
			)}
			<div class="flag-actions">
				{askable && (
					<Button
						variant="secondary"
						label={askAdminLabel(flag)}
						busy={busy}
						onPress={() => {
							void flags.askAdmin(flag);
						}}
					>
						{ASK_ADMIN_WORDS}
					</Button>
				)}
				{endable && (
					<Button
						variant="secondary"
						label={endedLabel(flag)}
						busy={busy}
						onPress={() => {
							void flags.endRule(flag);
						}}
					>
						{ENDED_WORDS}
					</Button>
				)}
				{updatable && (
					<Button
						variant="secondary"
						label={updateRuleLabel(flag)}
						busy={busy}
						onPress={() => {
							void flags.updateRule(flag);
						}}
					>
						{UPDATE_RULE_WORDS}
					</Button>
				)}
				<Button
					variant="secondary"
					label={
						updatable
							? answerLabel(NO_JUST_THIS_WORDS, flag)
							: endable
								? answerLabel(STILL_GOING_WORDS, flag)
								: fineLabel(flag)
					}
					busy={busy}
					{...(itemRef
						? {
								buttonRef: (element: HTMLButtonElement | null) => {
									element?.setAttribute("data-flag-item", flag.id);
								},
							}
						: {})}
					onPress={() => {
						void flags.dismiss(flag);
					}}
				>
					{updatable ? NO_JUST_THIS_WORDS : endable ? STILL_GOING_WORDS : FINE_WORDS}
				</Button>
				<Button
					variant="secondary"
					label={remindLabel(flag)}
					busy={busy}
					onPress={() => {
						void flags.remind(flag);
					}}
				>
					{REMIND_WORDS}
				</Button>
			</div>
		</>
	);
}

/** One flag: how much it matters in words, what it is, why, the amount, and its two answers. */
function FlagItem({ flag, flags }: { flag: Flag; flags: FlagsController }) {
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
			<FlagAnswers flag={flag} flags={flags} itemRef />
			{/* A failed answer says so here, beside the buttons that were pressed, not only at the top of a card that may be out of sight. */}
			{flags.failure.value?.flagId === flag.id && (
				<p class="flag-failure" role="alert">
					<Icon name="alert" />
					<span>{flags.failure.value.text}</span>
				</p>
			)}
		</li>
	);
}

/** An answered flag (It's fine or Remind me), with the way back. */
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

/** What the inside of the Flags card is drawn from. */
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

/**
 * The open reminders that are due or overdue (MR-475): their words and how late in words, oldest first, the rest counted, and the way
 * to the Reminders page. Read-only: a tick-off is on that page. The yearly ask for Social Security estimates (MR-548) is a row here
 * too, the admin's; it has no link (the Retirement page is a row in Goals).
 */
function DueReminders({
	due,
	nudge,
}: {
	due: FlagsRemindersView | undefined;
	nudge: RetirementReminder | undefined;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="flag-reminders" aria-labelledby={labelledBy}>
			<h3 id={titleId} class="flag-reminders-title">
				{due?.heading ?? FLAGS_REMINDERS_HEADING}
			</h3>
			<ul class="flag-reminder-list">
				{nudge !== undefined && (
					<li class="flag-reminder">
						<Chip tone="caution" icon="alert">
							Due
						</Chip>{" "}
						<span class="flag-reminder-text">
							{nudge.title}. {nudge.text} The page is listed on your Account page.
						</span>
					</li>
				)}
				{due?.rows.map((row) => (
					<li key={row.id} class="flag-reminder">
						<Chip tone="caution" icon="alert">
							{row.statusText}
						</Chip>{" "}
						<span class="flag-reminder-text">{row.text}</span>
					</li>
				))}
			</ul>
			{due !== undefined && due.moreText !== "" && <p class="flag-more">{due.moreText}</p>}
			{due !== undefined && (
				<LinkButton href={PATHS.reminders} internal>
					Open Reminders
				</LinkButton>
			)}
		</section>
	);
}

function FlagsReady({ view, flags }: { view: FlagsView; flags: FlagsController }) {
	const lines = flags.dismissedLines.value;
	const ruleLines = flags.ruleLines.value;
	const failure = flags.failure.value;
	const due = flags.dueReminders.value;
	const nudge = flags.retirementNudge.value;
	const anyDue = due !== undefined || nudge !== undefined;
	return (
		<>
			{failure !== undefined && !view.flags.some((flag) => flag.id === failure.flagId) && (
				<p class="flag-failure" role="alert">
					<Icon name="alert" />
					<span>{failure.text}</span>
				</p>
			)}
			{view.flags.length === 0 ? (
				<div class="flag-empty">
					<p class="flag-empty-words">
						<Icon name="check" />
						<span>{anyDue ? FLAGS_EMPTY_WITH_REMINDERS_TEXT : view.emptyText}</span>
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
						<p class="flag-more">{`And ${String(view.moreCount)} more. Answer one to see the next.`}</p>
					)}
					<p class="dash-widget-sub">{view.checkedText}</p>
				</>
			)}
			{anyDue && <DueReminders due={due} nudge={nudge} />}
			{ruleLines.length > 0 && (
				<ul class="flag-undo-list" aria-label="Recurring amounts updated just now">
					{ruleLines.map((line) => (
						<li
							key={line.flagId}
							class="flag-undo"
							tabIndex={-1}
							ref={(element) => {
								element?.setAttribute("data-flag-rule", line.flagId);
							}}
						>
							<span>{line.text}</span>
						</li>
					))}
				</ul>
			)}
			{lines.length > 0 && (
				<ul class="flag-undo-list" aria-label="Answered just now">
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
