/**
 * The Christmas page's routes (MR-491 to MR-495): one season's data, a gift saved or removed, a budget set, for anyone signed in; closing
 * a season is the admin's (a Member gets 403 before the body is read). Core decides every write (`christmasSaveCheck` and the others) on
 * the Worker's own rows, so the words and the limits are the page's; `christmas-writes.ts` persists only what passed. A check that doesn't
 * pass is 200 data (`refused`, `stale`, `gone`, `closed`, `full`) and writes nothing. Every write is idempotent on its `requestId`;
 * what was asked is kept only as a hash, so no words of a gift reach the audit log.
 */

import {
	activeBuyerIds,
	christmasBudgetCheck,
	christmasBuyerArchiveCheck,
	christmasBuyerSaveCheck,
	christmasCloseCheck,
	christmasEntryRemoveCheck,
	christmasEntrySaveCheck,
	christmasRemoveCheck,
	christmasSaveCheck,
	CHRISTMAS_BUYER_STALE_WORDS,
	CHRISTMAS_CLOSED_WORDS,
	CHRISTMAS_FULL_WORDS,
	CHRISTMAS_STALE_WORDS,
} from "@home-budget/core";
import {
	christmasBudgetBodySchema,
	christmasBudgetResultSchema,
	christmasBuyerArchiveBodySchema,
	christmasBuyerArchiveResultSchema,
	christmasBuyerBodySchema,
	christmasBuyerResultSchema,
	christmasCloseBodySchema,
	christmasCloseResultSchema,
	christmasDataSchema,
	christmasEntryBodySchema,
	christmasEntryRemoveBodySchema,
	christmasEntryRemoveResultSchema,
	christmasEntryResultSchema,
	christmasQuerySchema,
	christmasRemoveBodySchema,
	christmasRemoveResultSchema,
	christmasSaveBodySchema,
	christmasSaveResultSchema,
	type ChristmasBudgetResult,
	type ChristmasBuyerArchiveResult,
	type ChristmasBuyerResult,
	type ChristmasCloseResult,
	type ChristmasEntryRemoveResult,
	type ChristmasEntryResult,
	type ChristmasRemoveResult,
	type ChristmasSaveResult,
} from "@home-budget/core/wire";
import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import * as t from "../../db/schema.ts";
import { requireAdmin } from "../auth.ts";
import {
	buyersOf,
	entryRowsOf,
	fundsFor,
	giftAsSeen,
	loadChristmas,
	seasonRowsOf,
} from "../christmas-data.ts";
import {
	buyerIdFor,
	entryIdFor,
	giftIdFor,
	persistBudget,
	persistBuyerArchive,
	persistBuyerEdit,
	persistNewBuyer,
	persistClose,
	persistEntryEdit,
	persistEntryRemove,
	persistGiftEdit,
	persistGiftRemove,
	persistNewEntry,
	persistNewGift,
	replayChristmas,
} from "../christmas-writes.ts";
import { sha256 } from "../debt-writes.ts";
import type { AppEnv } from "../env.ts";
import { loadHousehold } from "../load.ts";
import { tagWordsOf } from "../tags-data.ts";
import { idParam, validate } from "../schemas.ts";
import { privacyFor } from "../privacy.ts";
import { bodyLimit } from "hono/body-limit";
import { errorBody } from "../errors.ts";
import { smallBody } from "./pages.ts";

/** A gift carries up to ten links, and a change carries the page's copy of them too, so these bodies may be larger. */
const giftBody = bodyLimit({
	maxSize: 64 * 1024,
	onError: (c) => c.json(errorBody("payload_too_large", "That request is too large."), 413),
});

/**
 * The Christmas page: anyone signed in reads and edits an open season; closing it and the buyer list are the
 * Admin's (MR-491 to MR-495).
 */
export const christmasRoutes = new Hono<AppEnv>()
	// The page's data for one season (the next Christmas when no `?year=`), checked on the way out against the wire schema.
	.get("/christmas", validate("query", christmasQuerySchema), async (c) => {
		const { year } = c.req.valid("query");
		const data = await loadChristmas(c.get("db"), c.get("clock"), c.get("viewer"), year);
		return c.json(christmasDataSchema.parse(data));
	})

	// Save a gift (no `id` = a new one). A refusal is a 200 answer with core's words and writes nothing.
	.post("/christmas/gifts", giftBody, validate("json", christmasSaveBodySchema), async (c) => {
		const { requestId, ...body } = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const request = await sha256(JSON.stringify(["save", body]));
		const first = await replayChristmas(db, requestId, viewer, request, christmasSaveResultSchema);
		if (first !== undefined) return c.json(first);

		const season = await seasonRowsOf(db, body.year);
		const household = await loadHousehold(db, { entriesFrom: clock.today });
		const fundIds = new Set(fundsFor(household.envelopes, viewer).map((f) => f.id));
		// A gift whose fund is another person's private one is sent with an opaque id: the same id sent back keeps the fund it has.
		const privacy = privacyFor(household, viewer);
		const storedFund = season.gifts.find((g) => g.id === body.id)?.fundId;
		const keepsHidden =
			storedFund !== undefined && privacy.hides(storedFund) && body.fundId === privacy.id(storedFund);
		const asked = keepsHidden ? { ...body, fundId: storedFund } : body;
		const checked = christmasSaveCheck(
			season,
			fundIds,
			activeBuyerIds(await buyersOf(db)),
			asked,
			clock.today,
			giftAsSeen(privacy),
		);
		if (!checked.ok) {
			const answer: ChristmasSaveResult =
				checked.kind === "refused"
					? { kind: "refused", errors: checked.errors, first: checked.first }
					: { kind: checked.kind, message: checked.message };
			return c.json(answer);
		}
		const { plan } = checked;
		const write = { requestId, request, viewer, clock };
		const again = async () => {
			const raced = await replayChristmas(db, requestId, viewer, request, christmasSaveResultSchema);
			return raced === undefined ? undefined : c.json(raced);
		};
		if (plan.kind === "same") {
			const same: ChristmasSaveResult = { kind: "saved", id: plan.id, change: "same" };
			return c.json(same);
		}
		if (plan.kind === "create") {
			const created: ChristmasSaveResult = { kind: "saved", id: giftIdFor(requestId), change: "created" };
			try {
				const id = await persistNewGift(db, { ...write, fields: plan.fields, answer: created });
				if (id !== undefined) return c.json(created);
				const raced = await again();
				if (raced !== undefined) return raced;
				// Not written and no earlier copy of this press: the list filled up, or the year closed, between the check and the insert.
				const now = await seasonRowsOf(db, body.year);
				const refusal: ChristmasSaveResult = now.closed
					? { kind: "closed", message: CHRISTMAS_CLOSED_WORDS }
					: { kind: "full", message: CHRISTMAS_FULL_WORDS };
				return c.json(refusal);
			} catch (error) {
				const raced = await again();
				if (raced === undefined) throw error;
				return raced;
			}
		}
		const edited: ChristmasSaveResult = { kind: "saved", id: plan.id, change: "edited" };
		const done = await persistGiftEdit(db, {
			...write,
			id: plan.id,
			before: plan.before,
			fields: plan.fields,
			answer: edited,
		});
		if (done) return c.json(edited);
		const raced = await again();
		if (raced !== undefined) return raced;
		const stale: ChristmasSaveResult = { kind: "stale", message: CHRISTMAS_STALE_WORDS };
		return c.json(stale);
	})

	// Remove (archive) a gift: it leaves the list and the counts, never the history.
	.post(
		"/christmas/gifts/:id/remove",
		giftBody,
		validate("param", idParam),
		validate("json", christmasRemoveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, year, basis } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = await sha256(JSON.stringify(["remove", id, year, basis]));
			const first = await replayChristmas(db, requestId, viewer, request, christmasRemoveResultSchema);
			if (first !== undefined) return c.json(first);
			const household = await loadHousehold(db, { entriesFrom: clock.today });
			const checked = christmasRemoveCheck(
				await seasonRowsOf(db, year),
				{ id, basis },
				giftAsSeen(privacyFor(household, viewer)),
			);
			if (!checked.ok) {
				const answer: ChristmasRemoveResult = { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			const answer: ChristmasRemoveResult = { kind: "removed" };
			const done = await persistGiftRemove(db, {
				id,
				requestId,
				request,
				viewer,
				clock,
				before: checked.before,
				answer,
			});
			if (done) return c.json(answer);
			const raced = await replayChristmas(db, requestId, viewer, request, christmasRemoveResultSchema);
			const stale: ChristmasRemoveResult = { kind: "stale", message: CHRISTMAS_STALE_WORDS };
			return c.json(raced ?? stale);
		},
	)

	// Add to or change one of the other lists (MR-498, MR-520, MR-521). A refusal is a 200 answer with core's words and writes nothing.
	.post("/christmas/entries", giftBody, validate("json", christmasEntryBodySchema), async (c) => {
		const { requestId, ...body } = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const request = await sha256(JSON.stringify(["entry", body]));
		const replay = () => replayChristmas(db, requestId, viewer, request, christmasEntryResultSchema);
		const first = await replay();
		if (first !== undefined) return c.json(first);
		const checked = christmasEntrySaveCheck(await entryRowsOf(db, clock, body.year), body);
		if (!checked.ok) {
			const answer: ChristmasEntryResult =
				checked.kind === "refused"
					? { kind: "refused", errors: checked.errors, first: checked.first }
					: { kind: checked.kind, message: checked.message };
			return c.json(answer);
		}
		const { plan } = checked;
		if (plan.kind === "same") {
			const same: ChristmasEntryResult = { kind: "saved", id: plan.id, change: "same" };
			return c.json(same);
		}
		const write = { requestId, request, viewer, clock, year: body.year };
		if (plan.kind === "edit") {
			const edited: ChristmasEntryResult = { kind: "saved", id: plan.id, change: "edited" };
			if (await persistEntryEdit(db, { ...write, ...plan, answer: edited })) return c.json(edited);
			const raced = await replay();
			const stale: ChristmasEntryResult = { kind: "stale", message: CHRISTMAS_STALE_WORDS };
			return c.json(raced ?? stale);
		}
		const created: ChristmasEntryResult = { kind: "saved", id: entryIdFor(requestId), change: "created" };
		const id = await persistNewEntry(db, {
			...write,
			entry: plan.entry,
			sentYear: plan.sentYear,
			answer: created,
		});
		if (id !== undefined) return c.json(created);
		// Not written: an earlier copy of this press, or the year closed or the list filled up in between.
		const raced = await replay();
		const stale: ChristmasEntryResult = { kind: "stale", message: CHRISTMAS_STALE_WORDS };
		return c.json(raced ?? stale);
	})

	// Remove (archive) an entry of one of the other lists.
	.post(
		"/christmas/entries/:id/remove",
		giftBody,
		validate("param", idParam),
		validate("json", christmasEntryRemoveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, list, year, basis } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = await sha256(JSON.stringify(["entry-remove", id, list, year, basis]));
			const replay = () => replayChristmas(db, requestId, viewer, request, christmasEntryRemoveResultSchema);
			const first = await replay();
			if (first !== undefined) return c.json(first);
			const checked = christmasEntryRemoveCheck(await entryRowsOf(db, clock, year), { list, id, basis });
			if (!checked.ok) {
				const answer: ChristmasEntryRemoveResult = { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			const answer: ChristmasEntryRemoveResult = { kind: "removed" };
			const done = await persistEntryRemove(db, {
				id,
				year,
				requestId,
				request,
				viewer,
				clock,
				before: checked.before,
				sentYear: checked.sentYear,
				answer,
			});
			if (done) return c.json(answer);
			const raced = await replay();
			const stale: ChristmasEntryRemoveResult = { kind: "stale", message: CHRISTMAS_STALE_WORDS };
			return c.json(raced ?? stale);
		},
	)

	// Set a season's budget for one buyer.
	.put("/christmas/budgets", smallBody, validate("json", christmasBudgetBodySchema), async (c) => {
		const { requestId, year, buyer, cents } = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const request = await sha256(JSON.stringify(["budget", year, buyer, cents]));
		const first = await replayChristmas(db, requestId, viewer, request, christmasBudgetResultSchema);
		if (first !== undefined) return c.json(first);
		const season = await seasonRowsOf(db, year);
		const stored = await db
			.select()
			.from(t.christmasBudgets)
			.where(eq(t.christmasBudgets.year, year))
			.orderBy(asc(t.christmasBudgets.buyer));
		const checked = christmasBudgetCheck(
			season,
			stored.map((b) => ({ buyer: b.buyer, cents: b.cents })),
			activeBuyerIds(await buyersOf(db)),
			buyer,
			cents,
		);
		if (!checked.ok) {
			const answer: ChristmasBudgetResult = { kind: checked.kind, message: checked.message };
			return c.json(answer);
		}
		const answer: ChristmasBudgetResult = { kind: "saved", same: checked.same };
		if (checked.same) return c.json(answer);
		const done = await persistBudget(db, { year, buyer, cents, requestId, request, viewer, clock, answer });
		if (done) return c.json(answer);
		const raced = await replayChristmas(db, requestId, viewer, request, christmasBudgetResultSchema);
		const closed: ChristmasBudgetResult = { kind: "closed", message: CHRISTMAS_CLOSED_WORDS };
		return c.json(raced ?? closed);
	})

	// The buyer list is the admin's (MR-580, MR-581). A tag is checked against the words as the admin reads them.
	.post(
		"/christmas/buyers",
		requireAdmin("christmasBuyers"),
		smallBody,
		validate("json", christmasBuyerBodySchema),
		async (c) => {
			const { requestId, ...body } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = await sha256(JSON.stringify(["buyer", body]));
			const replay = () => replayChristmas(db, requestId, viewer, request, christmasBuyerResultSchema);
			const first = await replay();
			if (first !== undefined) return c.json(first);
			const [buyers, household] = await Promise.all([
				buyersOf(db),
				loadHousehold(db, { entriesFrom: clock.today }),
			]);
			const checked = christmasBuyerSaveCheck(buyers, tagWordsOf(household, viewer, false), body);
			if (!checked.ok) {
				const answer: ChristmasBuyerResult =
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			const { plan, warnings } = checked;
			const answer: ChristmasBuyerResult = {
				kind: "saved",
				id: plan.kind === "create" ? buyerIdFor(requestId) : plan.id,
				change: plan.kind === "create" ? "created" : plan.kind === "edit" ? "edited" : "same",
				warnings: [...warnings],
			};
			if (plan.kind === "same") return c.json(answer);
			const write = { requestId, request, viewer, clock, answer };
			const done =
				plan.kind === "create"
					? await persistNewBuyer(db, { ...write, name: plan.name, tag: plan.tag })
					: await persistBuyerEdit(db, { ...write, ...plan });
			if (done) return c.json(answer);
			// Not written: an earlier copy of this press, or the list changed in between.
			const raced = await replay();
			const stale: ChristmasBuyerResult = { kind: "stale", message: CHRISTMAS_BUYER_STALE_WORDS };
			return c.json(raced ?? stale);
		},
	)

	// Remove (archive) or restore a buyer. Nothing recorded under it changes.
	.post(
		"/christmas/buyers/:id/archive",
		requireAdmin("christmasBuyers"),
		smallBody,
		validate("param", idParam),
		validate("json", christmasBuyerArchiveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis, archived } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = await sha256(JSON.stringify(["buyer-archive", id, basis, archived]));
			const replay = () => replayChristmas(db, requestId, viewer, request, christmasBuyerArchiveResultSchema);
			const first = await replay();
			if (first !== undefined) return c.json(first);
			const checked = christmasBuyerArchiveCheck(await buyersOf(db), { id, basis, archived });
			if (!checked.ok) {
				const answer: ChristmasBuyerArchiveResult = { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			const answer: ChristmasBuyerArchiveResult = { kind: "saved" };
			if (checked.same) return c.json(answer);
			const done = await persistBuyerArchive(db, {
				id,
				archived,
				requestId,
				request,
				viewer,
				clock,
				answer,
			});
			if (done) return c.json(answer);
			const raced = await replay();
			const stale: ChristmasBuyerArchiveResult = { kind: "stale", message: CHRISTMAS_BUYER_STALE_WORDS };
			return c.json(raced ?? stale);
		},
	)

	// Close a season (admin): bought gifts stay, the rest are archived, and the year is read-only from then on.
	.post(
		"/christmas/close",
		requireAdmin("christmasClose"),
		smallBody,
		validate("json", christmasCloseBodySchema),
		async (c) => {
			const { requestId, year } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = await sha256(JSON.stringify(["close", year]));
			const first = await replayChristmas(db, requestId, viewer, request, christmasCloseResultSchema);
			if (first !== undefined) return c.json(first);
			const checked = christmasCloseCheck(await seasonRowsOf(db, year));
			if (!checked.ok) {
				const answer: ChristmasCloseResult = { kind: "already", message: checked.message };
				return c.json(answer);
			}
			const answer: ChristmasCloseResult = {
				kind: "closed",
				keptCount: checked.keptCount,
				archivedCount: checked.archivedCount,
				words: checked.words,
			};
			const done = await persistClose(db, {
				year,
				keptCount: checked.keptCount,
				archivedCount: checked.archivedCount,
				requestId,
				request,
				viewer,
				clock,
				answer,
			});
			if (done) return c.json(answer);
			const raced = await replayChristmas(db, requestId, viewer, request, christmasCloseResultSchema);
			const already: ChristmasCloseResult = { kind: "already", message: CHRISTMAS_CLOSED_WORDS };
			return c.json(raced ?? already);
		},
	);
