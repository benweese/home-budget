/**
 * The Taxes page's routes (MR-446 to MR-454): everyone signed in reads the household's tax years, checklist and result; only the
 * admin gets the numbers (a member's answer is stripped of every box value here, not just hidden by the page). Starting a year, typing
 * the result, setting a year aside, bringing it back, deleting it and every change to a form are the admin's (a member gets 403 before the body is read). The rules are core's (`taxesPage`,
 * `taxYearCheck`, `taxItemCheck`, `taxValuesCheck`, `taxResultCheck`, `moveTaxStatus`, `buildChecklist`); the writes are
 * `tax-writes.ts`. A check that doesn't pass is 200 data (`refused`, `stale`, `gone`) and writes nothing. The numbers are never logged.
 */

import {
	taxesQuerySchema,
	taxesResponseSchema,
	taxItemArchiveBodySchema,
	taxItemCreateBodySchema,
	taxItemEditBodySchema,
	taxItemStatusBodySchema,
	taxItemValuesBodySchema,
	taxPrefillBodySchema,
	taxPrefillResultSchema,
	taxYearAsideBodySchema,
	taxYearCreateBodySchema,
	taxYearEditBodySchema,
	taxYearResultBodySchema,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import { proposeTaxPrefill } from "../../bob/tax-prefill.ts";
import { requireAdmin } from "../auth.ts";
import type { AppEnv } from "../env.ts";
import { idParam, validate } from "../schemas.ts";
import { loadTaxesResponse } from "../tax-data.ts";
import {
	addTaxItem,
	archiveTaxItem,
	createTaxYear,
	deleteTaxYear,
	editTaxItem,
	editTaxYear,
	moveTaxItem,
	saveTaxValues,
	saveTaxYearResult,
	setTaxYearAside,
} from "../tax-writes.ts";
import { smallBody } from "./pages.ts";

/**
 * The Taxes page: anyone signed in reads (only the Admin gets the form numbers), the Admin writes (MR-446 to
 * MR-456).
 */
export const taxRoutes = new Hono<AppEnv>()
	// The page's data for this viewer, checked on the way out against the wire schema the page parses. `?year=` is the tax year to show
	// (the newest when left out).
	.get("/taxes", validate("query", taxesQuerySchema), async (c) => {
		const { year } = c.req.valid("query");
		const response = await loadTaxesResponse(c.get("db"), c.get("clock"), c.get("viewer"), year);
		return c.json(taxesResponseSchema.parse(response));
	})
	// Bob's suggestions for a year's childcare, NEST 529 and vehicle tax amounts. Admin only (403 first); it writes nothing: the page
	// fills a form's box only when the admin presses "Use this amount", and the form's own save checks it.
	.post(
		"/taxes/prefill",
		requireAdmin("taxes"),
		smallBody,
		validate("json", taxPrefillBodySchema),
		async (c) => {
			const result = await proposeTaxPrefill(
				c.env,
				{ db: c.get("db"), clock: c.get("clock"), viewer: c.get("viewer") },
				c.req.valid("json"),
			);
			// Checked on the way out against the schema the page parses with.
			return c.json(taxPrefillResultSchema.parse(result));
		},
	)
	.post(
		"/taxes/years",
		requireAdmin("taxes"),
		smallBody,
		validate("json", taxYearCreateBodySchema),
		async (c) => {
			const { requestId, taxYear, appointmentDate } = c.req.valid("json");
			return c.json(
				await createTaxYear(c.get("db"), c.get("clock"), c.get("viewer"), requestId, {
					taxYear,
					appointmentDate,
				}),
			);
		},
	)
	.patch(
		"/taxes/years",
		requireAdmin("taxes"),
		smallBody,
		validate("json", taxYearEditBodySchema),
		async (c) => {
			const { requestId, taxYear, basis, appointmentDate } = c.req.valid("json");
			return c.json(
				await editTaxYear(c.get("db"), c.get("clock"), c.get("viewer"), requestId, {
					taxYear,
					basis,
					appointmentDate,
				}),
			);
		},
	)
	.patch(
		"/taxes/years/result",
		requireAdmin("taxes"),
		smallBody,
		validate("json", taxYearResultBodySchema),
		async (c) => {
			const { requestId, taxYear, basis, result } = c.req.valid("json");
			return c.json(
				await saveTaxYearResult(c.get("db"), c.get("clock"), c.get("viewer"), requestId, {
					taxYear,
					basis,
					result,
				}),
			);
		},
	)
	.post(
		"/taxes/years/set-aside",
		requireAdmin("taxes"),
		smallBody,
		validate("json", taxYearAsideBodySchema),
		async (c) => {
			const { requestId, taxYear, basis } = c.req.valid("json");
			return c.json(
				await setTaxYearAside(c.get("db"), c.get("clock"), c.get("viewer"), requestId, "set-aside", {
					taxYear,
					basis,
				}),
			);
		},
	)
	.post(
		"/taxes/years/bring-back",
		requireAdmin("taxes"),
		smallBody,
		validate("json", taxYearAsideBodySchema),
		async (c) => {
			const { requestId, taxYear, basis } = c.req.valid("json");
			return c.json(
				await setTaxYearAside(c.get("db"), c.get("clock"), c.get("viewer"), requestId, "bring-back", {
					taxYear,
					basis,
				}),
			);
		},
	)
	.post(
		"/taxes/years/delete",
		requireAdmin("taxes"),
		smallBody,
		validate("json", taxYearAsideBodySchema),
		async (c) => {
			const { requestId, taxYear, basis } = c.req.valid("json");
			return c.json(
				await deleteTaxYear(c.get("db"), c.get("clock"), c.get("viewer"), requestId, { taxYear, basis }),
			);
		},
	)
	.post(
		"/taxes/items",
		requireAdmin("taxes"),
		smallBody,
		validate("json", taxItemCreateBodySchema),
		async (c) => {
			const { requestId, taxYear, item } = c.req.valid("json");
			return c.json(await addTaxItem(c.get("db"), c.get("clock"), c.get("viewer"), requestId, taxYear, item));
		},
	)
	.patch(
		"/taxes/items/:id",
		requireAdmin("taxes"),
		smallBody,
		validate("param", idParam),
		validate("json", taxItemEditBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis, item } = c.req.valid("json");
			return c.json(
				await editTaxItem(c.get("db"), c.get("clock"), c.get("viewer"), requestId, id, basis, item),
			);
		},
	)
	.patch(
		"/taxes/items/:id/status",
		requireAdmin("taxes"),
		smallBody,
		validate("param", idParam),
		validate("json", taxItemStatusBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis, to } = c.req.valid("json");
			return c.json(
				await moveTaxItem(c.get("db"), c.get("clock"), c.get("viewer"), requestId, id, basis, to),
			);
		},
	)
	.patch(
		"/taxes/items/:id/values",
		requireAdmin("taxes"),
		smallBody,
		validate("param", idParam),
		validate("json", taxItemValuesBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis, values } = c.req.valid("json");
			return c.json(
				await saveTaxValues(c.get("db"), c.get("clock"), c.get("viewer"), requestId, id, basis, values),
			);
		},
	)
	.post(
		"/taxes/items/:id/archive",
		requireAdmin("taxes"),
		smallBody,
		validate("param", idParam),
		validate("json", taxItemArchiveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis } = c.req.valid("json");
			return c.json(await archiveTaxItem(c.get("db"), c.get("clock"), c.get("viewer"), requestId, id, basis));
		},
	);
