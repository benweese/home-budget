import type { Ref } from "preact";
import { useId } from "preact/hooks";
import { Icon } from "./Icon.tsx";

/** The app's labelled one-line input. */
export interface TextFieldProps {
	label: string;
	/** The control's `id`, when a link has to point at it (the error summary's links); otherwise one is made. */
	id?: string;
	value: string;
	onInput: (value: string) => void;
	/** Extra help under the field, read out with it. */
	hint?: string;
	/** An error in words. Sets aria-invalid; the message sits in a live region so it's announced when it appears. */
	error?: string | undefined;
	inputMode?: "text" | "decimal" | "numeric" | "email" | "search" | "tel";
	autoComplete?: string;
	/** For text that is code, not words (a pasted token): no spell-check, no capital letters, no auto-correct. */
	verbatim?: boolean;
	/** The longest text the field takes (the browser stops typing there). */
	maxLength?: number;
	/** Lets the page move focus to the field (e.g. to the one that has an error). */
	inputRef?: Ref<HTMLInputElement> | undefined;
	/** The field shows its value and takes no typing (the hint says why, like "The bank sets this amount."). It stays focusable and is read out. */
	readOnly?: boolean;
	/**
	 * Names to type ahead with (the browser's own list under the field: `<input list>` and a `<datalist>`). Pass the array
	 * (empty while nothing matches) to turn it on: the field is then a combobox for good, so its role never flips as
	 * the list fills and empties. The words stay the person's own: the list only offers, and a typed name is just as good.
	 */
	suggestions?: readonly string[] | undefined;
}

/** A native input with its label, and its hint and error tied to it for a screen reader. */
export function TextField({
	label,
	id: idProp,
	value,
	onInput,
	hint,
	error,
	inputMode,
	autoComplete,
	verbatim = false,
	maxLength,
	inputRef,
	readOnly = false,
	suggestions,
}: TextFieldProps) {
	const made = useId();
	const id = idProp ?? made;
	const hintId = `${id}-hint`;
	const errorId = `${id}-error`;
	const listId = `${id}-list`;
	const describedBy = [hint ? hintId : "", error ? errorId : ""].filter(Boolean).join(" ") || undefined;
	return (
		<div class="hb-field">
			<label class="hb-label" for={id}>
				{label}
			</label>
			<input
				id={id}
				{...(inputRef === undefined ? {} : { ref: inputRef })}
				class="hb-input"
				type="text"
				value={value}
				onInput={(e) => {
					onInput(e.currentTarget.value);
				}}
				inputMode={inputMode}
				autoComplete={autoComplete}
				{...(verbatim ? { spellcheck: false, autoCapitalize: "off", autoCorrect: "off" } : {})}
				maxLength={maxLength}
				readOnly={readOnly}
				aria-readonly={readOnly ? "true" : undefined}
				aria-invalid={error ? "true" : undefined}
				aria-describedby={describedBy}
				list={suggestions === undefined ? undefined : listId}
			/>
			{suggestions !== undefined && (
				<datalist id={listId}>
					{suggestions.map((name) => (
						<option key={name} value={name} />
					))}
				</datalist>
			)}
			{hint && (
				<p id={hintId} class="hb-hint">
					{hint}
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
