/**
 * The mock of the Tags page's list (dev and tests only: nothing here is real, and nothing is stored anywhere but memory). It answers
 * what the Worker answers: a save is checked again by core's `tagSaveCheck` and an archive by `tagArchiveCheck` on the mock's own
 * rows (a form that isn't good comes back `refused` with core's words, a row that changed since it was read comes back `stale`, one
 * that isn't there `gone`), and Archive keeps the row (it leaves the pickers; nothing is deleted). The same request id answers the same
 * way and writes once. The words that already mean something and the unknown words stay as seeded; the list starts as
 * `?tags=list|empty|problems` says. The pickers' read (`definedTags`) is open to a Member; the page's own calls reject 403 for one, like
 * every admin-only call.
 */

import {
	tagArchiveCheck,
	tagSaveCheck,
	takenWordProblem,
	type DefinedTag,
	type TagsSnapshot,
	type TagWord,
} from "@home-budget/core";
import {
	pickerTagOf,
	type DefinedTagsList,
	type TagArchiveBody,
	type TagArchiveResult,
	type TagSaveBody,
	type TagSaveResult,
} from "@home-budget/core/wire";
import { tagsSnapshot, type TagsScenario } from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

/** The Tags page and tag picker calls of the mock data source. */
export interface MockTags {
	definedTags(): Promise<DefinedTagsList>;
	tagsSnapshot(): Promise<TagsSnapshot>;
	saveTag(body: TagSaveBody): Promise<TagSaveResult>;
	archiveTag(id: string, body: TagArchiveBody): Promise<TagArchiveResult>;
	/** Every row, an archived one too, for tests to look at. */
	allTags(): readonly DefinedTag[];
}

const NOT_FOR_YOU = "Only the admin can use the Tags page.";

const byLabel = (a: DefinedTag, b: DefinedTag): number => {
	const x = a.label.toLowerCase();
	const y = b.label.toLowerCase();
	return x < y ? -1 : x > y ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
};

/** Builds the mock tag list for one viewer, seeded by the `?tags=` switch. */
export function createMockTags(
	role: Role,
	start: TagsScenario | undefined,
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	fail: () => Promise<never> | undefined,
	/** The debts' tags (MR-484): a word a debt holds means the debt, as the Worker's words say. */
	debtTags: () => readonly { readonly tag: string }[] = () => [],
): MockTags {
	const seed = tagsSnapshot(start ?? "list");
	let rows: readonly DefinedTag[] = seed.tags;
	/** Answers by request id, kept only for a press that wrote (a refusal, a stale row or a "gone" can be pressed again). */
	const seenSaves = new Map<string, TagSaveResult>();
	const seenArchives = new Map<string, TagArchiveResult>();
	let made = 0;
	const guard = (): Promise<never> | undefined =>
		role === "admin" ? fail() : Promise.reject(new DataSourceError(NOT_FOR_YOU, { status: 403 }));
	const words = (): TagsSnapshot["words"] => [
		...seed.words,
		...debtTags().map((d): TagWord => ({ tag: d.tag, kind: "debt" })),
	];
	const read = (): TagsSnapshot => ({ ...seed, words: words(), tags: rows });

	return {
		definedTags: () =>
			fail() ??
			Promise.resolve({
				// Like the Worker: a word that has come to mean something else is not offered, with no reason.
				tags: rows
					.filter((r) => !r.archived && takenWordProblem(r.name, words()) === undefined)
					.sort(byLabel)
					.map(pickerTagOf),
			}),
		tagsSnapshot: () => guard() ?? Promise.resolve(read()),
		saveTag: (body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenSaves.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const { requestId, ...request } = body;
			const checked = tagSaveCheck(read(), request);
			if (!checked.ok) {
				return Promise.resolve(
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message },
				);
			}
			const { plan } = checked;
			let result: TagSaveResult;
			if (plan.kind === "same") {
				result = { kind: "saved", id: plan.id, change: "same" };
			} else if (plan.kind === "create") {
				made += 1;
				const id = `tag-new-${String(made)}`;
				rows = [...rows, { id, ...plan.fields, archived: false }];
				result = { kind: "saved", id, change: "created" };
			} else {
				rows = rows.map((r) =>
					r.id === plan.id ? { ...r, label: plan.fields.label, note: plan.fields.note } : r,
				);
				result = { kind: "saved", id: plan.id, change: "edited" };
			}
			seenSaves.set(requestId, result);
			return Promise.resolve(result);
		},
		archiveTag: (id, body) => {
			const blocked = guard();
			if (blocked !== undefined) return blocked;
			const first = seenArchives.get(body.requestId);
			if (first !== undefined) return Promise.resolve(first);
			const checked = tagArchiveCheck(read(), { id, basis: body.basis, archived: body.archived });
			if (!checked.ok) return Promise.resolve({ kind: checked.kind, message: checked.message });
			if (!checked.same) rows = rows.map((r) => (r.id === id ? { ...r, archived: body.archived } : r));
			const result: TagArchiveResult = { kind: "archived", archived: body.archived, same: checked.same };
			seenArchives.set(body.requestId, result);
			return Promise.resolve(result);
		},
		allTags: () => rows,
	};
}
