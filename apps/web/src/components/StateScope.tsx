import { createContext } from "preact";
import { useContext } from "preact/hooks";

/**
 * Where one component is shown several times on a page (the gallery shows each state of a view), every copy's named
 * landmark would have the same name, and a screen reader's landmark list could not tell them apart (axe rule
 * `landmark-unique`). A scope is the id of a visible caption: a landmark inside it is named by its own heading and then
 * that caption ("Recently added" + "Empty"). Outside a scope (every real page) the name is the heading alone.
 */
export const StateScope = createContext<string | undefined>(undefined);

/** The `aria-labelledby` value for a landmark named by the heading `titleId`, plus the scope's caption when there is one. */
export function useLabelledBy(titleId: string): string {
	const scope = useContext(StateScope);
	return scope === undefined ? titleId : `${titleId} ${scope}`;
}
