/**
 * Bob, for anyone signed in (Member and Admin): a question in, an answer out, and the suggested questions for the asker's
 * role. A question that Bob refuses, can't answer or is too tired to answer is still a 200 (the answer says which); only a
 * body that doesn't fit is a 400. The asker is ALWAYS the session's person: the body names no one. `askBob` (`src/bob/ask.ts`)
 * does the work and never throws; nothing about the question or the answer is logged or stored.
 */

import { bobChipsFor } from "@home-budget/core";
import {
	bobAnswerSchema,
	bobAskBodySchema,
	bobProposalIdSchema,
	bobProposalResultSchema,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import { askBob } from "../../bob/ask.ts";
import { cancelProposal, confirmProposal } from "../../bob/proposals.ts";
import { z } from "zod";
import type { AppEnv } from "../env.ts";
import { askWait, tooFast } from "../rate-limit.ts";
import { emptyQuery, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

const proposalParam = z.object({ id: bobProposalIdSchema });

/** Asking Bob, his suggested questions, and confirming or cancelling what he proposed; anyone signed in. */
export const bobRoutes = new Hono<AppEnv>()
	// The suggested questions for the asker's role, so the page and the demo offer the same list (core's `bobChipsFor`).
	.get("/bob/chips", validate("query", emptyQuery), (c) =>
		c.json({ chips: bobChipsFor(c.get("viewer").role).map((chip) => ({ id: chip.id, label: chip.label })) }),
	)

	// A question (a body over 16 KB is a 413 before it is read; a question is at most 500 characters).
	.post("/bob", smallBody, validate("json", bobAskBodySchema), async (c) => {
		const { question } = c.req.valid("json");
		// A burst of questions is told to wait before any place is booked or the model is called (rate-limit.ts).
		const wait = await askWait(c.get("db"), c.get("viewer").id, c.get("clock").now);
		if (wait !== undefined) return tooFast(c, "ask", wait);
		const answer = await askBob(
			c.env,
			{ asker: c.get("viewer"), question, channel: "app" },
			c.get("clock").now,
		);
		// Checked on the way out against the schema the page parses with.
		return c.json(bobAnswerSchema.parse(answer));
	})

	// Confirm or cancel what Bob proposed (ADR 0030). The body is empty: the id in the path is all a button sends, and the
	// proposal holds the rest. Only the person it was made for can confirm it, and only from the app. A refusal is a 200 answer.
	.post("/bob/proposals/:id/confirm", validate("param", proposalParam), async (c) => {
		const { id } = c.req.valid("param");
		const answer = await confirmProposal(c.get("db"), c.get("clock"), c.get("viewer"), "app", id);
		return c.json(bobProposalResultSchema.parse(answer));
	})
	.post("/bob/proposals/:id/cancel", validate("param", proposalParam), async (c) => {
		const { id } = c.req.valid("param");
		const answer = await cancelProposal(c.get("db"), c.get("clock"), c.get("viewer"), "app", id);
		return c.json(bobProposalResultSchema.parse(answer));
	});
