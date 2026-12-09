/**
 * What the Envelopes page works out about its editor that no one component owns: whether one is open, whether it covers the list
 * (a phone), where focus goes when it opens, and which row it is open on. The rows, the words and every rule are core's.
 */

import type { Editing, MoneyForm } from "./envelopes-controller.ts";

/** What the page holds that makes an editor: the add / edit form and a fund's money form. Only whether each is there matters. */
export interface EditorParts {
	readonly editing: Editing | undefined;
	readonly money: MoneyForm | undefined;
}

/** An editor (the form or the money form) is open. */
export function editorOpen(parts: EditorParts): boolean {
	return parts.editing !== undefined || parts.money !== undefined;
}

/**
 * Below 56rem an open editor takes the whole screen in place of the list (Back or Cancel returns to it); from 56rem it sits beside the
 * table or under it and the list stays.
 */
export function coversList(table: boolean, open: boolean): boolean {
	return !table && open;
}

/** Where focus goes when an editor opens: the open form's or money form's heading. None while nothing is open. */
export function editorFocusTarget(parts: EditorParts): "form-heading" | "money-heading" | undefined {
	if (parts.money !== undefined) return "money-heading";
	if (parts.editing !== undefined) return "form-heading";
	return undefined;
}

/** The id of the envelope an editor is open on (its form, or its money form); none for a new envelope or while nothing is open. */
export function editedId(parts: EditorParts): string | undefined {
	if (parts.money !== undefined) return parts.money.id;
	return parts.editing?.kind === "edit" ? parts.editing.id : undefined;
}
