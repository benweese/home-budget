import type { Ref } from "preact";
import { useId } from "preact/hooks";
import { Icon } from "./Icon.tsx";

/** One entry of a {@link SelectField}. */
export interface SelectOption {
	value: string;
	label: string;
}

/** A native select, for lists too long to show as radio buttons. */
export interface SelectFieldProps {
	label: string;
	/** The control's `id`, when a link has to point at it (the error summary's links); otherwise one is made. */
	id?: string;
	value: string;
	options: readonly SelectOption[];
	onChange: (value: string) => void;
	hint?: string;
	/** An error in words. Sets aria-invalid; the message sits in a live region so it's announced when it appears. */
	error?: string | undefined;
	/** Lets the page move focus to the field (e.g. to the one that has an error). */
	selectRef?: Ref<HTMLSelectElement> | undefined;
	/** The field takes no choice now (the hint says why). A disabled select is skipped by the keyboard, so never the only way to a result. */
	disabled?: boolean;
}

/** A native select: the platform picker on iPhone, full keyboard and screen-reader support everywhere. */
export function SelectField({
	label,
	id: idProp,
	value,
	options,
	onChange,
	hint,
	error,
	selectRef,
	disabled = false,
}: SelectFieldProps) {
	const made = useId();
	const id = idProp ?? made;
	const hintId = `${id}-hint`;
	const errorId = `${id}-error`;
	const describedBy = [hint ? hintId : "", error ? errorId : ""].filter(Boolean).join(" ") || undefined;
	return (
		<div class="hb-field">
			<label class="hb-label" for={id}>
				{label}
			</label>
			<select
				id={id}
				{...(selectRef === undefined ? {} : { ref: selectRef })}
				class="hb-select"
				value={value}
				disabled={disabled}
				onChange={(e) => {
					onChange(e.currentTarget.value);
				}}
				aria-invalid={error ? "true" : undefined}
				aria-describedby={describedBy}
			>
				{options.map((o) => (
					<option key={o.value} value={o.value}>
						{o.label}
					</option>
				))}
			</select>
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
