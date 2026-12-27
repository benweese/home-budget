/**
 * The Tags page on the wire (MR-190): the snapshot the page reads, the write requests (save, archive or restore) and what they
 * answer. A refused save carries the same per-field words as `tagFormCheck`, because the Worker runs the same check on its own rows;
 * a refusal, a stale page and a row that is gone are answers, not errors. The same list, without the admin's extras, is what the
 * pickers read (`DefinedTagsList`).
 */

import { z } from "zod";
import {
	TAG_LABEL_MAX,
	TAG_NAME_MAX,
	TAG_NOTE_MAX,
	type DefinedTag,
	type PickerTag,
	type TagWord,
	type UnlistedTag,
	pickerTagOf,
} from "./defined-tags.ts";
import type { TagFormField, TagSaveRequest, TagsSnapshot } from "./tags-page.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const definedTagSchema: z.ZodType<DefinedTag> = z.object({
	id: z.string(),
	name: z.string(),
	label: z.string(),
	note: z.string(),
	archived: z.boolean(),
});

const tagWordSchema: z.ZodType<TagWord> = z.object({
	tag: z.string(),
	kind: z.enum(["envelope", "fund", "owner", "debt", "hidden"]),
});

const unlistedSchema: z.ZodType<UnlistedTag> = z.object({ name: z.string(), count: z.number().int().min(1) });

/** The admin's page: every row (archived too), the words that already mean something and the unknown words notes use. */
export const tagsSnapshotSchema: z.ZodType<TagsSnapshot> = z.object({
	tags: z.array(definedTagSchema),
	words: z.array(tagWordSchema),
	unlisted: z.array(unlistedSchema),
});

export { pickerTagOf, type PickerTag };

const pickerTagSchema: z.ZodType<PickerTag> = z.strictObject({
	id: z.string(),
	name: z.string(),
	label: z.string(),
	archived: z.boolean(),
});

/** What a picker reads (any signed-in person): the tags on the list that aren't archived, in the order the list shows them. */
export interface DefinedTagsList {
	readonly tags: readonly PickerTag[];
}

/** Checks the answer of `GET /api/tags`. */
export const definedTagsListSchema: z.ZodType<DefinedTagsList> = z.object({
	tags: z.array(pickerTagSchema),
});

/** A save: the row's fields and the press's id, so a retry writes once. */
export interface TagSaveBody extends TagSaveRequest {
	readonly requestId: string;
}

/** Checks the body of `POST /api/tags` (admin only). */
export const tagSaveBodySchema: z.ZodType<TagSaveBody> = z.strictObject({
	// A new row's id is made from this one (the Worker adds a prefix), and an id is at most 64 characters long.
	requestId: z.string().min(1).max(50),
	id: z.exactOptional(z.string().min(1).max(100)),
	basis: z.exactOptional(z.string().min(1).max(500)),
	name: z.string().max(TAG_NAME_MAX * 2),
	label: z.string().max(TAG_LABEL_MAX * 2),
	note: z.string().max(TAG_NOTE_MAX * 2),
});

/** Archiving (`archived: true`) or restoring (`false`) a row: the row is named in the path. */
export interface TagArchiveBody {
	readonly requestId: string;
	readonly basis: string;
	readonly archived: boolean;
}

/** Checks the body of `POST /api/tags/:id/archive` (admin only). */
export const tagArchiveBodySchema: z.ZodType<TagArchiveBody> = z.strictObject({
	requestId: z.string().min(1).max(100),
	basis: z.string().min(1).max(500),
	archived: z.boolean(),
});

const FIELDS = ["name", "label", "note"] as const satisfies readonly TagFormField[];
const fieldSchema = z.enum(FIELDS);

/** What a save did; `same` wrote nothing. */
export type TagChange = "created" | "edited" | "same";

/** A save's answer; a refusal, a stale page and a missing row are not errors. */
export type TagSaveResult =
	| { readonly kind: "saved"; readonly id: string; readonly change: TagChange }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<TagFormField, string>>>;
			readonly first: TagFormField;
	  }
	| { readonly kind: "stale"; readonly message: string }
	| { readonly kind: "gone"; readonly message: string };

/** Checks a {@link TagSaveResult}. */
export const tagSaveResultSchema: z.ZodType<TagSaveResult> = z.union([
	z.object({ kind: z.literal("saved"), id: z.string(), change: z.enum(["created", "edited", "same"]) }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(fieldSchema, z.string()),
		first: fieldSchema,
	}),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** What an archive or restore answers. */
export type TagArchiveResult =
	| { readonly kind: "archived"; readonly archived: boolean; readonly same: boolean }
	| { readonly kind: "stale"; readonly message: string }
	| { readonly kind: "gone"; readonly message: string };

/** Checks a {@link TagArchiveResult}. */
export const tagArchiveResultSchema: z.ZodType<TagArchiveResult> = z.union([
	z.object({ kind: z.literal("archived"), archived: z.boolean(), same: z.boolean() }),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);
