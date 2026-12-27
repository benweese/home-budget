import type { Ref } from "preact";
import { useId } from "preact/hooks";
import { Icon } from "./Icon.tsx";

/** A labelled multi-line box for free words. */
export interface TextAreaFieldProps {
	label: string;
	id?: string;
	value: string;
	onInput: (value: string) => void;
	/** Extra help under the field, read out with it (a counter can be part of it). */
	hint?: string;
	/** An error in words. Sets aria-invalid; the message sits in a live region so it's announced when it appears. */
	error?: string | undefined;
	/** The longest text the field takes (the browser stops typing there). */
	maxLength?: number;
	/** How many lines tall it starts (it grows by the person's own text size, never fixed in pixels). */
	rows?: number;
	/** The ids of other elements on the page that are read with the field (a note above it, say), after its hint. */
	describedBy?: string | undefined;
	/**
	 * A line a screen reader is told when it changes, in a polite live region that is always on the page (so a change is
	 * announced). Leave it empty when there is nothing to say; change it only when it matters, never on each key.
	 */
	announce?: string | undefined;
	/** Lets the page move focus to the field. */
	textareaRef?: Ref<HTMLTextAreaElement> | undefined;
}

/**
 * A native multi-line text field with a visible label, a hint under it (read with the field) and an error line, the same
 * shape as {@link TextField}. For words, not for pasted code, so the browser may spell-check it.
 */
export function TextAreaField({
	label,
	id: idProp,
	value,
	onInput,
	hint,
	error,
	maxLength,
	rows = 6,
	describedBy: alsoDescribedBy,
	announce,
	textareaRef,
}: TextAreaFieldProps) {
	const made = useId();
	const id = idProp ?? made;
	const hintId = `${id}-hint`;
	const errorId = `${id}-error`;
	const describedBy =
		[hint ? hintId : "", alsoDescribedBy ?? "", error ? errorId : ""].filter(Boolean).join(" ") || undefined;
	return (
		<div class="hb-field">
			<label class="hb-label" for={id}>
				{label}
			</label>
			<textarea
				id={id}
				{...(textareaRef === undefined ? {} : { ref: textareaRef })}
				class="hb-input hb-textarea"
				rows={rows}
				value={value}
				maxLength={maxLength}
				onInput={(e) => {
					onInput(e.currentTarget.value);
				}}
				aria-invalid={error ? "true" : undefined}
				aria-describedby={describedBy}
			/>
			{hint && (
				<p id={hintId} class="hb-hint">
					{hint}
				</p>
			)}
			{announce !== undefined && (
				<p class="visually-hidden" aria-live="polite">
					{announce}
				</p>
			)}
			<p class="hb-error" aria-live="polite">
				{error && (
					<span id={errorId} class="hb-error-text">
						<Icon name="alert" />
						{error}
					</span>
				)}
			</p>
		</div>
	);
}
