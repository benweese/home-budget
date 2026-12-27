import type { ComponentChildren, Ref } from "preact";
import { useId } from "preact/hooks";

/** The app's one button. When it can't act it stays focusable and says why. */
export interface ButtonProps {
	children: ComponentChildren;
	/** Called on click, Enter or Space, but never while the button is unavailable. A submit button may leave it out. */
	onPress?: () => void;
	/** Makes it the form's submit button (Enter in a field presses it); the form's own handler does the work. */
	submit?: boolean;
	/** A longer name for screen readers when the visible words repeat (e.g. "Save"). It must start with the visible words. */
	label?: string;
	/** `danger` is for the one button that deletes something for good: red text and outline, never filled. */
	variant?: "primary" | "secondary" | "danger";
	/** A press is being handled: the button says so to assistive tech (`aria-disabled`) and ignores presses, with no reason shown. */
	busy?: boolean;
	/**
	 * Why the button can't act yet. When set, the button stays focusable but is `aria-disabled`, the reason is
	 * shown next to it (linked with aria-describedby), and presses do nothing. There's no greyed-out disabled
	 * style: it can't be focused, gives no reason and fails contrast.
	 */
	unavailableReason?: string;
	/** The id of a visible or screen-reader-only hint that goes with the button (read after its name). */
	describedBy?: string;
	/** For a button that shows which of a group is chosen: said as pressed or not. */
	pressed?: boolean;
	/** Lets the page move focus to the button (e.g. back to it after Cancel). */
	buttonRef?: Ref<HTMLButtonElement> | undefined;
}

/** Every button in the app: it ignores presses while busy or unavailable, and shows the reason when there is one. */
export function Button({
	children,
	onPress,
	submit = false,
	label,
	variant = "primary",
	busy = false,
	unavailableReason,
	describedBy,
	pressed,
	buttonRef,
}: ButtonProps) {
	const reasonId = useId();
	const unavailable = unavailableReason !== undefined && unavailableReason !== "";
	return (
		<span class="hb-button-wrap">
			<button
				type={submit ? "submit" : "button"}
				class={`hb-button hb-button--${variant}`}
				aria-label={label}
				aria-pressed={pressed}
				{...(buttonRef === undefined ? {} : { ref: buttonRef })}
				aria-disabled={unavailable || busy ? "true" : undefined}
				aria-describedby={
					unavailable ? (describedBy === undefined ? reasonId : `${reasonId} ${describedBy}`) : describedBy
				}
				onClick={(event) => {
					if (unavailable || busy) {
						event.preventDefault();
						return;
					}
					onPress?.();
				}}
			>
				{children}
			</button>
			{unavailable && (
				<span id={reasonId} class="hb-button-reason">
					{unavailableReason}
				</span>
			)}
		</span>
	);
}
