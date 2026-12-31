import { useLayoutEffect } from "preact/hooks";
import type { FlagsController } from "./flags-controller.ts";

/**
 * Moves focus after an answer ("It's fine" or "Remind me in a week") or an Undo, to the control named by
 * `data-flag-undo="<id>"` (the Undo of an answered flag), `data-flag-rule="<id>"` (the line that says a recurring amount was updated), `data-flag-ask="<id>"` (the line that says the admin was asked), `data-flag-failure="<id>"` (the words of a press whose row has gone) or `data-flag-item="<id>"` (the flag's own control, once it is back). A press that took its own button away would otherwise drop focus
 * to the page. Call it once per page that draws flags.
 */
export function useFlagFocus(flags: FlagsController | undefined): void {
	const target = flags?.focus.value;
	useLayoutEffect(() => {
		if (target === undefined) return;
		const name =
			target.where === "undo"
				? "data-flag-undo"
				: target.where === "rule"
					? "data-flag-rule"
					: target.where === "ask"
						? "data-flag-ask"
						: target.where === "failure"
							? "data-flag-failure"
							: "data-flag-item";
		for (const element of document.querySelectorAll<HTMLElement>(`[${name}]`)) {
			if (element.getAttribute(name) === target.flagId) {
				element.focus();
				return;
			}
		}
	}, [target]);
}
