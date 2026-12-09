import { LEDGER_BOTTOM_NAV_WORDS, type LedgerNavButton, type LedgerView } from "@home-budget/core";
import { useId, useRef, useState } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { DateField } from "../../components/DateField.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { IsoDate } from "@home-budget/core";

/** One of the day buttons: core's label and, when it can't go anywhere, why (shown, or only linked when `quiet`). */
function NavButton({
	button,
	label,
	icon,
	onGo,
	quiet = false,
}: {
	button: LedgerNavButton;
	label: string;
	icon?: { name: "left" | "right"; side: "before" | "after" };
	onGo: (date: IsoDate) => void;
	/** The reason is not drawn (it only says "you are already here") but a screen reader still hears it. */
	quiet?: boolean;
}) {
	const reasonId = useId();
	const content = (
		<>
			{icon?.side === "before" && <Icon name={icon.name} />}
			{label}
			{icon?.side === "after" && <Icon name={icon.name} />}
		</>
	);
	if (quiet && !button.available) {
		return (
			<span class="hb-button-wrap">
				<button
					type="button"
					class="hb-button hb-button--secondary"
					aria-disabled="true"
					aria-describedby={reasonId}
				>
					{content}
				</button>
				<span id={reasonId} class="visually-hidden">
					{button.reason}
				</span>
			</span>
		);
	}
	return (
		<Button
			variant="secondary"
			{...(button.available ? {} : { unavailableReason: button.reason ?? "Not available." })}
			onPress={() => {
				if (button.focusDate !== undefined) onGo(button.focusDate);
			}}
		>
			{content}
		</Button>
	);
}

/** "Pick a day": what is typed is held here, and only a press of Show (or Enter) goes to that day. */
function PickDay({
	view,
	onPick,
	onType,
	pickError,
}: {
	view: LedgerView;
	onPick: (value: string) => void;
	onType: () => void;
	pickError?: string | undefined;
}) {
	const { pick } = view.nav;
	const [typed, setTyped] = useState<string>(pick.value);
	return (
		<form
			class="ledger-pick"
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				onPick(typed);
			}}
		>
			<DateField
				label={pick.label}
				value={typed}
				min={pick.min}
				max={pick.max}
				error={pickError}
				onInput={(value) => {
					setTyped(value);
					onType();
				}}
			/>
			<Button submit variant="secondary">
				<Icon name="calendar" /> Show this day
			</Button>
		</form>
	);
}

export interface LedgerNavProps {
	view: LedgerView;
	onGo: (date: IsoDate) => void;
	onPick: (value: string) => void;
	onType: () => void;
	pickError?: string | undefined;
}

/**
 * Moving between days. A wide screen (60rem and up) has Last week / Next week (five columns), the range and Back to today;
 * a phone has Yesterday / Today / Tomorrow (Day before / Day after away from today). Both are in the page and CSS shows one
 * (the other is `display: none`, so a screen reader meets one). "Pick a day" is a native date field with a Show button, so
 * typing a date doesn't move focus until it is asked for. An end of the ledger makes its button unavailable, with the reason
 * beside it.
 */
export function LedgerNav({ view, onGo, onPick, onType, pickError }: LedgerNavProps) {
	const { nav } = view;
	return (
		<div class="ledger-nav">
			<div class="ledger-nav-wide">
				<NavButton
					button={nav.lastWeek}
					label={nav.lastWeek.label}
					icon={{ name: "left", side: "before" }}
					onGo={onGo}
				/>
				<p class="ledger-range">{nav.rangeText}</p>
				<NavButton
					button={nav.nextWeek}
					label={nav.nextWeek.label}
					icon={{ name: "right", side: "after" }}
					onGo={onGo}
				/>
				<NavButton button={nav.today} label={nav.today.desktopLabel} onGo={onGo} quiet />
			</div>
			<div class="ledger-nav-narrow">
				<NavButton
					button={nav.dayBefore}
					label={nav.dayBefore.label}
					icon={{ name: "left", side: "before" }}
					onGo={onGo}
				/>
				<NavButton button={nav.today} label={nav.today.label} onGo={onGo} quiet />
				<NavButton
					button={nav.dayAfter}
					label={nav.dayAfter.label}
					icon={{ name: "right", side: "after" }}
					onGo={onGo}
				/>
			</div>
			<PickDay key={nav.pick.value} view={view} onPick={onPick} onType={onType} pickError={pickError} />
		</div>
	);
}

export interface LedgerBottomNavProps {
	view: LedgerView;
	/** Given the day and the button pressed, so the page can leave focus on it instead of moving it to the day's heading. */
	onGo: (date: IsoDate, pressed: HTMLButtonElement | null) => void;
}

/**
 * The second pair of day buttons, under the days, so a phone can page days without going back to the top: an arrow and
 * "Previous day" / "Next day" (the same buttons as the top bar's Day before / Day after, with fixed words so each name
 * finds one button). A wide screen has "Previous 5 days" / "Next 5 days" (the top bar's Last week / Next week). Both are in
 * the page and CSS shows one (the other is `display: none`). An end of the ledger makes its button unavailable, with the
 * reason beside it, as at the top. No money or date maths: core's buttons are used as they are, only the words differ.
 */
export function LedgerBottomNav({ view, onGo: go }: LedgerBottomNavProps) {
	const { nav } = view;
	// The button pressed, noted as the press starts (before the button's own handler runs), so the page can leave focus on it.
	const pressed = useRef<HTMLButtonElement | null>(null);
	const onGo = (date: IsoDate): void => {
		go(date, pressed.current);
	};
	return (
		<div
			class="ledger-bottom-nav"
			onClickCapture={(event) => {
				pressed.current = event.target instanceof Element ? event.target.closest("button") : null;
			}}
		>
			<div class="ledger-bottom-day">
				<NavButton
					button={nav.dayBefore}
					label={LEDGER_BOTTOM_NAV_WORDS.previousDay}
					icon={{ name: "left", side: "before" }}
					onGo={onGo}
				/>
				<NavButton
					button={nav.dayAfter}
					label={LEDGER_BOTTOM_NAV_WORDS.nextDay}
					icon={{ name: "right", side: "after" }}
					onGo={onGo}
				/>
			</div>
			<div class="ledger-bottom-week">
				<NavButton
					button={nav.lastWeek}
					label={LEDGER_BOTTOM_NAV_WORDS.previousDays}
					icon={{ name: "left", side: "before" }}
					onGo={onGo}
				/>
				<NavButton
					button={nav.nextWeek}
					label={LEDGER_BOTTOM_NAV_WORDS.nextDays}
					icon={{ name: "right", side: "after" }}
					onGo={onGo}
				/>
			</div>
		</div>
	);
}
