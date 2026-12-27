/**
 * The defined tag list's routes (MR-190 to MR-193): the list the pickers read (anyone signed in), and the Tags page's snapshot and
 * writes (the Admin only, `requireAdmin("tags")`, before the body is read). Core decides every write (`tagSaveCheck`,
 * `tagArchiveCheck`) on the Worker's own rows, so the words and the limits are the mock's; `tag-writes.ts` persists only what passed. A
 * check that doesn't pass is 200 data (`refused`, `stale`, `gone`) and writes nothing. Every write is idempotent on its `requestId` and
 * writes an audit line (who did it).
 */

import {
	TAG_STALE_WORDS,
	saleEventPickerTags,
	tagArchiveCheck,
	tagKey,
	tagSaveCheck,
	takenWordProblem,
} from "@home-budget/core";
import {
	definedTagsListSchema,
	pickerTagOf,
	tagArchiveBodySchema,
	tagArchiveResultSchema,
	tagSaveBodySchema,
	tagSaveResultSchema,
	tagsSnapshotSchema,
	type TagArchiveResult,
	type TagSaveResult,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import { requireAdmin } from "../auth.ts";
import type { AppEnv } from "../env.ts";
import { emptyQuery, idParam, validate } from "../schemas.ts";
import { loadHousehold } from "../load.ts";
import { loadSaleEventRows } from "../sale-events-data.ts";
import { loadTagRows, loadTagsForCheck, loadTagsSnapshot, tagWordsOf } from "../tags-data.ts";
import { persistNewTag, persistTagArchive, persistTagEdit, replayTag, tagIdFor } from "../tag-writes.ts";
import { smallBody } from "./pages.ts";

/** The order a picker lists tags in: by label (any case), then name. */
const byLabel = (a: { label: string; name: string }, b: { label: string; name: string }): number => {
	const x = a.label.toLowerCase();
	const y = b.label.toLowerCase();
	return x < y ? -1 : x > y ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
};

/**
 * The defined tag list: anyone signed in reads it for the pickers, the Tags page and its writes are the Admin's
 * (MR-190 to MR-193).
 */
export const tagRoutes = new Hono<AppEnv>()
	// What a picker reads: the tags on the list that aren't archived and whose word still means nothing else, without the admin's note.
	// A word that an envelope, a fund, a person, `#none` or any private envelope (the viewer's or not) has since taken is left out
	// without a reason: ticking it would write a word that already moves money (or names someone), so it is simply not offered.
	// Any signed-in person.
	.get("/tags", validate("query", emptyQuery), async (c) => {
		const db = c.get("db");
		const [rows, household, events] = await Promise.all([
			loadTagRows(db),
			loadHousehold(db),
			loadSaleEventRows(db),
		]);
		const words = tagWordsOf(household, c.get("viewer"), true);
		const free = rows.filter((r) => !r.archived && takenWordProblem(r.name, words) === undefined);
		const listed = free.sort(byLabel).map(pickerTagOf);
		// The sale events on now or coming are offered like any tag (MR-443), unless the list or another meaning already has the word.
		const taken = new Set(listed.map((t) => tagKey(t.name)));
		const sales = saleEventPickerTags(events, c.get("clock").today).filter(
			(t) => !taken.has(tagKey(t.name)) && takenWordProblem(t.name, words) === undefined,
		);
		return c.json(definedTagsListSchema.parse({ tags: [...listed, ...sales] }));
	})

	// The Tags page's data: every row, the words that already mean something, and the unknown words the notes use.
	.get("/tags/snapshot", requireAdmin("tags"), validate("query", emptyQuery), async (c) => {
		return c.json(tagsSnapshotSchema.parse(await loadTagsSnapshot(c.get("db"), c.get("viewer"))));
	})

	// Save a row (no `id` = a new one). A refusal is a 200 answer with core's words and writes nothing; a row that isn't there is
	// `gone`, and one that changed since the page read it is `stale`. A repeat of the request id gets the first answer and writes
	// once; the same id with other changes is a 409.
	.post("/tags", requireAdmin("tags"), smallBody, validate("json", tagSaveBodySchema), async (c) => {
		const { requestId, ...body } = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const request = JSON.stringify([
			"save",
			body.id ?? null,
			body.basis ?? null,
			body.name,
			body.label,
			body.note,
		]);
		const first = await replayTag(db, requestId, viewer, request, tagSaveResultSchema);
		if (first !== undefined) return c.json(first);

		const snapshot = await loadTagsForCheck(db, viewer);
		const checked = tagSaveCheck(snapshot, body);
		if (!checked.ok) {
			const answer: TagSaveResult =
				checked.kind === "refused"
					? { kind: "refused", errors: checked.errors, first: checked.first }
					: { kind: checked.kind, message: checked.message };
			return c.json(answer);
		}
		const { plan } = checked;
		const write = { requestId, request, viewer, clock };
		const again = async () => {
			const raced = await replayTag(db, requestId, viewer, request, tagSaveResultSchema);
			return raced === undefined ? undefined : c.json(raced);
		};
		const stale: TagSaveResult = { kind: "stale", message: TAG_STALE_WORDS };
		if (plan.kind === "same") {
			const same: TagSaveResult = { kind: "saved", id: plan.id, change: "same" };
			return c.json(same);
		}
		if (plan.kind === "create") {
			const created: TagSaveResult = { kind: "saved", id: tagIdFor(requestId), change: "created" };
			try {
				const id = await persistNewTag(db, { ...write, fields: plan.fields, answer: created });
				if (id !== undefined) return c.json(created);
				// Not written: a copy of this very press wrote it first, else another tab already added the word.
				const raced = await again();
				if (raced !== undefined) return raced;
				const clash: TagSaveResult = {
					kind: "refused",
					errors: { name: `#${plan.fields.name} is already on the list.` },
					first: "name",
				};
				return c.json(clash);
			} catch (error) {
				// Two copies of one press: the second insert is refused, and the first one's answer is the answer.
				const raced = await again();
				if (raced === undefined) throw error;
				return raced;
			}
		}
		const edited: TagSaveResult = { kind: "saved", id: plan.id, change: "edited" };
		const archived = snapshot.tags.find((r) => r.id === plan.id)?.archived ?? false;
		const done = await persistTagEdit(db, {
			...write,
			id: plan.id,
			before: plan.before,
			fields: plan.fields,
			archived,
			answer: edited,
		});
		if (done) return c.json(edited);
		const raced = await again();
		if (raced !== undefined) return raced;
		return c.json(stale);
	})

	// Archive a row, or restore it (`archived: false`): it leaves the pickers, never the history. Same request-id rules as a save.
	.post(
		"/tags/:id/archive",
		requireAdmin("tags"),
		smallBody,
		validate("param", idParam),
		validate("json", tagArchiveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis, archived } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = JSON.stringify(["archive", id, basis, archived]);
			const first = await replayTag(db, requestId, viewer, request, tagArchiveResultSchema);
			if (first !== undefined) return c.json(first);
			const checked = tagArchiveCheck(await loadTagsForCheck(db, viewer), { id, basis, archived });
			if (!checked.ok) {
				const answer: TagArchiveResult = { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			const answer: TagArchiveResult = { kind: "archived", archived, same: checked.same };
			if (checked.same) return c.json(answer);
			const done = await persistTagArchive(db, {
				id,
				requestId,
				request,
				viewer,
				clock,
				before: checked.before,
				archive: archived,
				answer,
			});
			if (done) return c.json(answer);
			const raced = await replayTag(db, requestId, viewer, request, tagArchiveResultSchema);
			const stale: TagArchiveResult = { kind: "stale", message: TAG_STALE_WORDS };
			return c.json(raced ?? stale);
		},
	);
