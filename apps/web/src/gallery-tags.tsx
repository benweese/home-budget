/**
 * The Tags page's states for `/gallery`: each is the pure `TagsView` on made-up data (not the demo household's: the real build must
 * not carry it), read through core's own view model, so the words are the real ones, with the form, the Archive question and the
 * notices set by hand. Kept out of `Gallery.tsx` so that file stays a list.
 */

import { tagBasis, tagFormFor, tagsPage, type DefinedTag, type TagsSnapshot } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { TagsView, type TagsUi } from "./pages/tags/TagsPage.tsx";
import { BLANK_FORM, type TagFormValues } from "./pages/tags/tags-controller.ts";
import { TAGS_WORDS as W } from "./pages/tags/tags-words.ts";

/** Made-up words that already mean something in notes. */
const WORDS: TagsSnapshot["words"] = [
	{ tag: "produce", kind: "envelope" },
	{ tag: "treats", kind: "envelope" },
	{ tag: "birthday", kind: "fund" },
	{ tag: "alex", kind: "owner" },
];
const ROWS: readonly DefinedTag[] = [
	{
		id: "t-1",
		name: "bill",
		label: "Bill",
		note: "Rent, power and the like: it comes due.",
		archived: false,
	},
	{
		id: "t-2",
		name: "subscription",
		label: "Subscription",
		note: "Streaming and boxes that renew.",
		archived: false,
	},
	{ id: "t-3", name: "gift", label: "Gift", note: "", archived: false },
	{ id: "t-4", name: "old-fees", label: "Old fees", note: "Not used any more.", archived: true },
];
const UNLISTED: TagsSnapshot["unlisted"] = [
	{ name: "pumpkins", count: 3 },
	{ name: "road-trip", count: 1 },
];
const LIST: TagsSnapshot = { tags: ROWS, words: WORDS, unlisted: UNLISTED };
const BARE: TagsSnapshot = { tags: ROWS, words: WORDS, unlisted: [] };
const EMPTY: TagsSnapshot = { tags: [], words: WORDS, unlisted: [] };
const ONE: TagsSnapshot = { tags: ROWS.slice(0, 1), words: WORDS, unlisted: [] };
const ALL_ARCHIVED: TagsSnapshot = { tags: ROWS.slice(3), words: WORDS, unlisted: [] };
/** A tag whose word became an envelope's tag after it was added. */
const PROBLEMS: TagsSnapshot = {
	tags: [...ROWS, { id: "t-5", name: "produce", label: "Produce", note: "", archived: false }],
	words: WORDS,
	unlisted: [],
};

const UI: TagsUi = {
	filter: "",
	show: "all",
	editing: undefined,
	editingRow: undefined,
	form: BLANK_FORM,
	errors: {},
	saving: false,
	confirmingArchive: undefined,
	changing: undefined,
	notice: undefined,
	stale: false,
	onFilter: () => {},
	onShow: () => {},
	onShowProblems: () => {},
	onClearSearch: () => {},
	onShowAll: () => {},
	onShowArchived: () => {},
	onGoToField: () => {},
	onAdd: () => {},
	onAddFor: () => {},
	onEdit: () => {},
	onField: () => {},
	onSave: () => {},
	onCancel: () => {},
	onAskArchive: () => {},
	onCancelArchive: () => {},
	onArchive: () => {},
	onRestore: () => {},
	onRefresh: () => {},
};
const FOCUS = { id: "status", seq: 0 } as const;

/** The page in one state: `snapshot` is the list, `ui` what is typed and said, `layout` the compact list (a phone) or the table with the form beside it (from 56rem). */
function view(
	snapshot: TagsSnapshot,
	ui: Partial<TagsUi> = {},
	layout: "list" | "table" = "list",
): ComponentChildren {
	const merged = { ...UI, ...ui };
	const page = tagsPage(snapshot, { filter: merged.filter, show: merged.show });
	// The row the form is open on, worded from the whole list, as the page's controller does.
	const open = merged.editing;
	const editingRow =
		open?.kind === "edit"
			? [...tagsPage(snapshot).rows, ...tagsPage(snapshot, { show: "archived" }).rows].find(
					(row) => row.id === open.id,
				)
			: undefined;
	return (
		<TagsView
			state="ready"
			message=""
			view={page}
			layout={layout}
			ui={{ ...merged, editingRow }}
			focus={FOCUS}
			onRetry={() => {}}
		/>
	);
}

/** The form open on `values` (for the row `id` when given). */
function editor(
	snapshot: TagsSnapshot,
	values: Partial<TagFormValues>,
	id?: string,
	ui: Partial<TagsUi> = {},
	layout: "list" | "table" = "list",
): ComponentChildren {
	const row = snapshot.tags.find((t) => t.id === id);
	return view(
		snapshot,
		{
			editing: row === undefined ? { kind: "new" } : { kind: "edit", id: row.id, basis: tagBasis(row) },
			form: { ...BLANK_FORM, ...(row === undefined ? {} : tagFormFor(row)), ...values },
			...ui,
		},
		layout,
	);
}

/**
 * A state drawn in the wide layout (a table, a panel beside or under the list) is wider than a phone's screen, and the gallery shows it
 * at any width: it sits in a labelled region that scrolls sideways on its own, so the page itself never does. (The real page only
 * draws the wide layout from 56rem, so it never needs this.)
 */
const scrolled = (caption: string, shown: ComponentChildren): ComponentChildren => (
	<div class="gallery-scroll" role="region" tabIndex={0} aria-label={`${caption}, scrolls sideways`}>
		{shown}
	</div>
);

const NEW_TAG = { name: "pets", label: "Pets", note: "Food, vet and the like." } as const;

/** Every state, in the order the gallery shows them: a caption and the page in that state. */
export const tagsStates = (): readonly (readonly [string, ComponentChildren])[] =>
	// Every caption starts with the page's name: a landmark's name is its caption plus its heading.
	tagsStatesRaw().map(([title, node]): readonly [string, ComponentChildren] => {
		const caption = `Tags page: ${title}`;
		return [caption, /\btable\b|56rem/.test(title) ? scrolled(caption, node) : node];
	});

const tagsStatesRaw = (): readonly (readonly [string, ComponentChildren])[] => [
	["The list, with words from notes to add", view(LIST)],
	["The list as a table (from 56rem)", view(LIST, {}, "table")],
	["The list with the archived tags shown", view(BARE, { show: "archived" })],
	["No tags yet", view(EMPTY)],
	["Rows that need fixing", view(PROBLEMS)],
	["Show: Needs fixing, nothing to fix", view(BARE, { show: "fixing" })],
	["Show: Archived, none archived", view(ONE, { show: "archived" })],
	["Every tag is archived", view(ALL_ARCHIVED)],
	["A filter with some rows", view(BARE, { filter: "bill" })],
	["A filter that finds nothing", view(BARE, { filter: "zzzz" })],
	["The add form, nothing typed yet", editor(BARE, {})],
	[
		"The add form, every field wrong",
		editor(BARE, { name: "Eating Out", note: "n".repeat(250) }, undefined, {
			errors: {
				name: "Use lowercase letters, digits and hyphens only, starting with a letter and with no hyphen at the end, like bill or eating-out.",
				label: "Enter the label people will read, like Subscription.",
				note: "Use at most 200 characters.",
			},
		}),
	],
	[
		"The add form, a word that already means something",
		editor(BARE, { name: "produce", label: "Produce" }, undefined, {
			errors: { name: "#produce is already an envelope's tag, and that meaning stays. Pick another word." },
		}),
	],
	["The add form, ready to save", editor(BARE, NEW_TAG)],
	["The add form, from a word in notes", editor(LIST, { name: "pumpkins" })],
	["The change form, the name fixed", editor(BARE, { label: "Bills" }, "t-1")],
	["The change form beside the table (from 56rem)", editor(BARE, {}, "t-2", {}, "table")],
	[
		"The add form, a change on its way",
		editor(BARE, NEW_TAG, undefined, {
			saving: true,
			notice: { kind: "working", title: W.workingSave, lines: [] },
		}),
	],
	["After saving", view(BARE, { notice: { kind: "saved", title: W.saved("#pets"), lines: [] } })],
	[
		"After a refusal from the server",
		editor(BARE, NEW_TAG, undefined, {
			errors: { name: "Server words for the name." },
			notice: { kind: "refused", title: W.refusedTitle, lines: [W.refusedBody] },
		}),
	],
	["Archive asking first, in the form", editor(BARE, {}, "t-3", { confirmingArchive: "t-3" })],
	["An archived tag, with Restore in the form", editor(BARE, {}, "t-4", {}, "list")],
	[
		"After archiving",
		view(BARE, {
			notice: { kind: "archived", title: W.archived("#gift"), lines: [W.archivedBody] },
		}),
	],
	[
		"After restoring",
		view(BARE, {
			notice: { kind: "archived", title: W.restored("#old-fees"), lines: [W.restoredBody] },
		}),
	],
	[
		"A tag that changed since it was opened",
		view(BARE, {
			notice: {
				kind: "gone",
				title: W.staleNoticeTitle,
				lines: ["That tag changed since you opened it, so nothing was saved. The list has been read again."],
			},
		}),
	],
	[
		"A call that failed",
		view(BARE, { notice: { kind: "problem", title: W.problemTitle, lines: [W.unreachable] } }),
	],
	["The list may be out of date", view(BARE, { stale: true })],
	[
		"Loading",
		<TagsView state="loading" message="" view={undefined} ui={UI} focus={FOCUS} onRetry={() => {}} />,
	],
	[
		"An error",
		<TagsView
			state="error"
			message={W.unreadable}
			view={undefined}
			ui={UI}
			focus={FOCUS}
			onRetry={() => {}}
		/>,
	],
];
