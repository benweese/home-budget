/**
 * The Tags page (MR-190 to MR-193): the admin's defined tag list, with a form to add one or change its label and note, and
 * Archive / Restore (nothing is deleted). Pure: a plain-JSON {@link TagsSnapshot} comes in, the page's words and the checks go out.
 * The Worker runs the same checks on its own rows before it writes, so a refusal reads the same on the page and from the server.
 * A tag's name is what a note writes after `#`, so it never changes once saved; the label and the note can.
 */

import {
	TAG_LABEL_MAX,
	TAG_NOTE_MAX,
	labelKey,
	tagNameProblem,
	takenWordProblem,
	tidyTagLabel,
	tidyTagName,
	wordOwnerText,
	type DefinedTag,
	type TagWord,
	type UnlistedTag,
} from "./defined-tags.ts";
import { tagKey } from "./tags.ts";

/** What the page reads: every row (archived too), the words that already mean something, and the unknown words the notes use. */
export interface TagsSnapshot {
	readonly tags: readonly DefinedTag[];
	readonly words: readonly TagWord[];
	readonly unlisted: readonly UnlistedTag[];
}

/** The text that says what a person last saw of a row: a save that finds the row different is stale. */
export function tagBasis(tag: Pick<DefinedTag, "name" | "label" | "note" | "archived">): string {
	return JSON.stringify([tag.name, tag.label, tag.note, tag.archived]);
}

/** Said when the row is no longer there. */
export const TAG_GONE_WORDS = "That tag isn't there any more. The list has been read again.";
/** Said when the row changed after the page read it. */
export const TAG_STALE_WORDS =
	"That tag changed since you opened it, so nothing was saved. The list has been read again: look at it, then change it again.";

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------------------------------

/** On the list, or archived. */
export type TagStatus = "listed" | "archived";

/** One row of the Tags page. */
export interface TagRowView {
	readonly id: string;
	/** "#bill": what a note writes. */
	readonly title: string;
	readonly name: string;
	readonly label: string;
	readonly note: string;
	readonly status: TagStatus;
	/** "On the list" / "Archived". */
	readonly statusText: string;
	/** Plain-words problems with the row. Empty = fine. */
	readonly problems: readonly string[];
}

/** An unknown word the notes use, as the page offers it. */
export interface UnlistedView {
	readonly name: string;
	readonly title: string;
	/** "Used in 3 notes." */
	readonly usedText: string;
	/** The button's accessible name. */
	readonly addLabel: string;
}

/** The Show filter's choices. */
export type TagsShow = "all" | "fixing" | "archived";

/**
 * `rows`: draw them. `empty`: the list has no tags at all. `no-match`: the search hides every row. `none-fixing`: the list has rows but none
 * needs fixing. `none-archived`: none is archived. `all-archived`: every tag is archived and "All" shows only the ones on the list.
 */
export type TagsListKind = "rows" | "empty" | "no-match" | "none-fixing" | "none-archived" | "all-archived";

/** The admin's Tags page (MR-193). */
export interface TagsPage {
	readonly rows: readonly TagRowView[];
	readonly kind: TagsListKind;
	/** "3 tags." / "No tags yet." / "Showing 2 of 3." */
	readonly countText: string;
	/** "1 needs fixing." or "". The whole list, whatever the search. */
	readonly problemText: string;
	readonly archivedCount: number;
	/** True when Find only left out some of the rows the choice could show. */
	readonly searching: boolean;
	readonly unlisted: readonly UnlistedView[];
}

/** Find words and the Show filter. */
export interface TagsPageOptions {
	readonly filter?: string;
	readonly show?: TagsShow;
}

/** The words of a filter: lower case, split on anything that is not a letter or digit. */
const filterWords = (text: string): string[] =>
	text
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((w) => w !== "");

/** What is wrong with a row on the list: its word now means something else, and that older meaning wins in notes. */
function problemsOf(tag: DefinedTag, words: readonly TagWord[]): string[] {
	if (tag.archived) return [];
	const key = tagKey(tag.name);
	const same = words.find((w) => tagKey(w.tag) === key);
	if (same === undefined) return [];
	return [
		`Its word is now ${wordOwnerText(same.kind)}, and that meaning wins in notes, so this tag does nothing. Archive it.`,
	];
}

/** Builds the Tags page, sorted by label, with each row's problems. */
export function tagsPage(snapshot: TagsSnapshot, options: TagsPageOptions = {}): TagsPage {
	const show = options.show ?? "all";
	const views = snapshot.tags
		.map((tag): TagRowView => ({
			id: tag.id,
			title: `#${tag.name}`,
			name: tag.name,
			label: tag.label,
			note: tag.note,
			status: tag.archived ? "archived" : "listed",
			statusText: tag.archived ? "Archived" : "On the list",
			problems: problemsOf(tag, snapshot.words),
		}))
		.sort((x, y) => compareText(x.label.toLowerCase(), y.label.toLowerCase()) || compareText(x.name, y.name));
	const words = filterWords(options.filter ?? "");
	const byWords = (v: TagRowView): boolean => {
		if (words.length === 0) return true;
		const hay = filterWords(`${v.name} ${v.label} ${v.note}`);
		return words.every((w) => hay.some((h) => h.includes(w)));
	};
	const archivedCount = views.filter((v) => v.status === "archived").length;
	const listed = views.length - archivedCount;
	const fixing = views.filter((v) => v.problems.length > 0).length;
	const found = views.filter(byWords);
	const keep = (v: TagRowView): boolean =>
		show === "archived"
			? v.status === "archived"
			: show === "fixing"
				? v.problems.length > 0
				: v.status === "listed";
	const rows = found.filter(keep);
	// Find can only leave out rows the choice would show: compare with the rows of the whole list the choice keeps.
	const base = views.filter(keep).length;
	const searching = rows.length < base;
	let kind: TagsListKind = "rows";
	if (views.length === 0) kind = "empty";
	else if (found.length === 0) kind = "no-match";
	else if (rows.length === 0) {
		kind = show === "fixing" ? "none-fixing" : show === "archived" ? "none-archived" : "all-archived";
	}
	const countText =
		views.length === 0
			? "No tags yet."
			: show === "archived"
				? `Showing ${String(rows.length)} of ${plural(archivedCount, "archived tag", "archived tags")}.`
				: show === "fixing"
					? `Showing ${String(rows.length)} of ${String(listed)}.`
					: words.length === 0
						? `${plural(listed, "tag", "tags")}.`
						: `Showing ${String(rows.length)} of ${String(listed)}.`;
	return {
		rows,
		kind,
		countText,
		problemText: fixing === 0 ? "" : `${String(fixing)} ${fixing === 1 ? "needs" : "need"} fixing.`,
		archivedCount,
		searching,
		unlisted: snapshot.unlisted.map((u) => ({
			name: u.name,
			title: `#${u.name}`,
			usedText: `Used in ${plural(u.count, "note", "notes")}.`,
			addLabel: `Add to the tag list: #${u.name}`,
		})),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------------------------------

/** A field of the tag form. */
export type TagFormField = "name" | "label" | "note";

/** The fields in the order the form shows them: the first with a mistake gets focus. */
export const TAG_FIELD_ORDER: readonly TagFormField[] = ["name", "label", "note"];

/** The form's mistakes by field. */
export type TagErrors = Readonly<Partial<Record<TagFormField, string>>>;

/** What was typed. `id` and `basis` are set when changing a row. */
export interface TagFormInput {
	readonly id?: string;
	readonly basis?: string;
	readonly name: string;
	readonly label: string;
	readonly note: string;
}

/** The write: the row's fields, tidied. `id` and `basis` name the row to change (none = a new row). */
export type TagSaveRequest = TagFormInput;

/** The Add form as it opens. */
export const tagBlankForm = (): TagFormInput => ({ name: "", label: "", note: "" });

/** The form filled from a saved row (the page adds `id` and `basis`). */
export const tagFormFor = (tag: DefinedTag): TagFormInput => ({
	name: tag.name,
	label: tag.label,
	note: tag.note,
});

/** The request to send, or the mistakes. */
export type TagFormCheck =
	| { readonly ok: true; readonly request: TagSaveRequest }
	| { readonly ok: false; readonly errors: TagErrors; readonly first: TagFormField };

/** Words for a label that reads like a word that already means something. */
function labelWordProblem(label: string, words: readonly TagWord[]): string | undefined {
	const key = labelKey(label);
	const same = words.find((w) => tagKey(w.tag) === key);
	if (same === undefined && key !== "none") return undefined;
	return "Those words match a tag that already means something in notes (an envelope, a fund or a person), so a note would read it that way. Use other words.";
}

/**
 * Checks the form against the list before anything is sent: each mistake on its own field (a name that isn't a lowercase slug, one that
 * is already on the list or means something else, a name changed on a saved tag, a label that is missing or already used, a note that
 * is too long). A good form comes back as the request to send.
 */
export function tagFormCheck(snapshot: TagsSnapshot, input: TagFormInput): TagFormCheck {
	const mistakes = new Map<TagFormField, string>();
	const name = tidyTagName(input.name);
	const label = tidyTagLabel(input.label);
	const note = input.note.trim();
	const current = input.id === undefined ? undefined : snapshot.tags.find((t) => t.id === input.id);
	const others = snapshot.tags.filter((t) => t.id !== input.id);

	if (current !== undefined) {
		if (name !== current.name) {
			mistakes.set(
				"name",
				"A tag's name can't change, because notes already write it. Change the label, or archive this tag and add a new one.",
			);
		}
	} else {
		const problem = tagNameProblem(name);
		const twin = others.find((t) => tagKey(t.name) === tagKey(name));
		// Another tag's label is the same word to a note (`#gift` reads as the tag labelled "Gift"), so it can't be a new name either.
		const labelTwin = others.find((t) => labelKey(t.label) === labelKey(name));
		if (problem !== undefined) mistakes.set("name", problem);
		else if (twin === undefined && labelTwin !== undefined) {
			mistakes.set("name", `Another tag already uses those words (#${labelTwin.name}).`);
		} else if (twin !== undefined) {
			mistakes.set(
				"name",
				twin.archived
					? `An archived tag already has the name #${twin.name}. Restore it instead.`
					: `#${twin.name} is already on the list.`,
			);
		} else {
			const taken = takenWordProblem(name, snapshot.words);
			if (taken !== undefined) mistakes.set("name", taken);
		}
	}

	if (label === "") mistakes.set("label", "Enter the label people will read, like Subscription.");
	else if (label.length > TAG_LABEL_MAX)
		mistakes.set("label", `Use at most ${String(TAG_LABEL_MAX)} characters.`);
	else if (labelKey(label) === "") mistakes.set("label", "Use at least one letter or digit.");
	else {
		const key = labelKey(label);
		const twin = others.find((t) => labelKey(t.label) === key || tagKey(t.name) === tagKey(key));
		if (twin !== undefined) mistakes.set("label", `Another tag already uses those words (#${twin.name}).`);
		// A label that only repeats a name already marked wrong adds no second mistake.
		else if (!(mistakes.has("name") && key === tagKey(name))) {
			const taken = labelWordProblem(label, snapshot.words);
			if (taken !== undefined) mistakes.set("label", taken);
		}
	}

	if (note.length > TAG_NOTE_MAX) mistakes.set("note", `Use at most ${String(TAG_NOTE_MAX)} characters.`);

	const first = TAG_FIELD_ORDER.find((f) => mistakes.has(f));
	if (first !== undefined) return { ok: false, errors: Object.fromEntries(mistakes), first };
	return {
		ok: true,
		request: {
			...(input.id === undefined ? {} : { id: input.id }),
			...(input.basis === undefined ? {} : { basis: input.basis }),
			name,
			label,
			note,
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Save, archive and restore
// ---------------------------------------------------------------------------------------------------------------

/** A row without its id. */
export type TagFields = Pick<DefinedTag, "name" | "label" | "note">;

/** What a save does: add a row, change one where it is, or nothing (nothing is different). */
export type TagPlan =
	| { readonly kind: "create"; readonly fields: TagFields }
	| { readonly kind: "edit"; readonly id: string; readonly before: TagFields; readonly fields: TagFields }
	| { readonly kind: "same"; readonly id: string };

/** What a save does, or why not; the Worker persists the plan. */
export type TagSaveCheck =
	| { readonly ok: true; readonly plan: TagPlan }
	| { readonly ok: false; readonly kind: "refused"; readonly errors: TagErrors; readonly first: TagFormField }
	| { readonly ok: false; readonly kind: "stale"; readonly message: string }
	| { readonly ok: false; readonly kind: "gone"; readonly message: string };

const fieldsOf = (tag: TagFields): TagFields => ({ name: tag.name, label: tag.label, note: tag.note });

/** Decides what a save does and whether it may: the row must still be as the person saw it, and the form must be good against the list as it is now. */
export function tagSaveCheck(snapshot: TagsSnapshot, request: TagSaveRequest): TagSaveCheck {
	const current = request.id === undefined ? undefined : snapshot.tags.find((t) => t.id === request.id);
	if (request.id !== undefined && current === undefined)
		return { ok: false, kind: "gone", message: TAG_GONE_WORDS };
	if (current !== undefined && request.basis !== tagBasis(current)) {
		return { ok: false, kind: "stale", message: TAG_STALE_WORDS };
	}
	const checked = tagFormCheck(snapshot, request);
	if (!checked.ok) return { ok: false, kind: "refused", errors: checked.errors, first: checked.first };
	const fields = fieldsOf(checked.request);
	if (current === undefined) return { ok: true, plan: { kind: "create", fields } };
	const before = fieldsOf(current);
	if (tagBasis({ ...before, archived: false }) === tagBasis({ ...fields, archived: false })) {
		return { ok: true, plan: { kind: "same", id: current.id } };
	}
	return { ok: true, plan: { kind: "edit", id: current.id, before, fields } };
}

/** Archiving a row (`archived: true`) or restoring it (`false`). The row stays either way. */
export interface TagArchiveRequest {
	readonly id: string;
	readonly basis: string;
	readonly archived: boolean;
}

/** Whether an archive or restore may happen; `same` means nothing to write. */
export type TagArchiveCheck =
	| { readonly ok: true; readonly before: TagFields; readonly same: boolean }
	| { readonly ok: false; readonly kind: "stale"; readonly message: string }
	| { readonly ok: false; readonly kind: "gone"; readonly message: string };

/** Decides an archive or restore: the row must still be as the page read it. */
export function tagArchiveCheck(snapshot: TagsSnapshot, request: TagArchiveRequest): TagArchiveCheck {
	const current = snapshot.tags.find((t) => t.id === request.id);
	if (current === undefined) return { ok: false, kind: "gone", message: TAG_GONE_WORDS };
	if (request.basis !== tagBasis(current)) return { ok: false, kind: "stale", message: TAG_STALE_WORDS };
	return { ok: true, before: fieldsOf(current), same: current.archived === request.archived };
}
