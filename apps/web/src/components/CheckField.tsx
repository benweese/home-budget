import { Icon } from "./Icon.tsx";

export interface CheckFieldProps {
	/** What ticking it means, as the checkbox's visible name. */
	label: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
}

/**
 * One yes-or-no choice as a native checkbox: Space toggles it, a screen reader says "<label>, checkbox, checked", and the
 * whole choice is a 44px target (the real checkbox stretches over it, invisible; a drawn box with a tick shows the state, so
 * it is never colour alone). Shares its look with ChoiceField's radios.
 */
export function CheckField({ label, checked, onChange }: CheckFieldProps) {
	return (
		<label class="hb-choice hb-check">
			<input
				type="checkbox"
				checked={checked}
				onChange={(event) => {
					onChange(event.currentTarget.checked);
				}}
			/>
			<span class="hb-choice-mark hb-check-mark" aria-hidden="true">
				<Icon name="check" />
			</span>
			{label}
		</label>
	);
}
