import type { LedgerNavButton, LedgerView } from "@home-budget/core";
import { useId, useState } from "preact/hooks";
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

/** The bar above the days that steps and jumps through the Ledger. */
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

/** The day-stepping buttons repeated under the days. */
export interface LedgerNavBottomProps {
	view: LedgerView;
	onGo: (date: IsoDate) => void;
}

/**
 * The same two moves again under the days, so a long Ledger doesn't need a trip back to the top: earlier and later, a
 * week on a wide screen (five columns) and a day on a phone, exactly what the top bar's arrows do. Their words differ from
 * the top bar's ("Earlier day", not "Day before") so each button has one name on the page; an end of the ledger says why in
 * words beside the button, as the top bar does (a button that does nothing and says nothing leaves a sighted reader guessing).
 */
export function LedgerNavBottom({ view, onGo }: LedgerNavBottomProps) {
	const { nav } = view;
	return (
		<div class="ledger-nav-bottom">
			<div class="ledger-bottom-wide">
				<NavButton
					button={nav.lastWeek}
					label="Earlier week"
					icon={{ name: "left", side: "before" }}
					onGo={onGo}
				/>
				<NavButton
					button={nav.nextWeek}
					label="Later week"
					icon={{ name: "right", side: "after" }}
					onGo={onGo}
				/>
			</div>
			<div class="ledger-bottom-narrow">
				<NavButton
					button={nav.dayBefore}
					label="Earlier day"
					icon={{ name: "left", side: "before" }}
					onGo={onGo}
				/>
				<NavButton
					button={nav.dayAfter}
					label="Later day"
					icon={{ name: "right", side: "after" }}
					onGo={onGo}
				/>
			</div>
		</div>
	);
}
