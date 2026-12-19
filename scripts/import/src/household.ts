/**
 * The household file: the facts the spreadsheet keeps in its script or in someone's head, so a download can't carry
 * them: who the people are, the bank's words on a statement line, the money movement words, the last 4 of the
 * checking account. A JSON file kept outside every repo (see `household.example.json` for the shape, with made-up
 * values). Every part is optional; what is missing is reported, never guessed.
 */

import { MOVEMENT_KINDS, type MovementKind } from "@home-budget/core";
import type { HouseholdFacts } from "@home-budget/core/import";
import { z } from "zod";

const kind = z.custom<MovementKind>(
	(v) => typeof v === "string" && MOVEMENT_KINDS.some((k) => k === v),
	"not a money movement kind",
);
/** True when the runtime knows the name as a time zone (America/Chicago style). */
function isTimeZone(name: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: name });
		return true;
	} catch {
		return false;
	}
}

const words = z.array(z.string().min(1)).max(200);

const schema = z
	.object({
		timeZone: z.string().min(1).refine(isTimeZone, "not a time zone name").optional(),
		people: z
			.array(
				z
					.object({
						id: z.string().regex(/^[a-z][a-z0-9-]*$/),
						name: z.string().min(1),
						tag: z.string().regex(/^[a-z][a-z0-9_-]*$/i),
						role: z.enum(["admin", "member"]).optional(),
					})
					.strict(),
			)
			.max(50),
		ownerNames: z.record(z.string(), z.string()).optional(),
		virtualCardOwner: z.string().optional(),
		// No longer read: the family loan is a debt on the Debts page now. Accepted so an older file still loads.
		familyLoanOwedCents: z.number().int().optional(),
		mortgageWords: words.optional(),
		paycheckWords: words.optional(),
		bankLineWords: z
			.object({
				virtualCard: z.object({ start: z.string(), marker: z.string() }).strict(),
				debitLeads: words,
				cardWord: z.string(),
				placeCodes: words,
				transferWords: words,
			})
			.strict()
			.optional(),
		moneyMovements: z
			.array(
				z
					.object({
						match: z.string().min(1),
						in: kind.optional(),
						out: kind.optional(),
						person: z.string().optional(),
					})
					.strict(),
			)
			.max(500)
			.optional(),
		checkingLast4: z
			.string()
			.regex(/^\d{4}$/)
			.optional(),
		tagAliases: z.record(z.string(), z.array(z.string())).optional(),
	})
	.strict();

export interface HouseholdParse {
	readonly household?: HouseholdFacts;
	readonly problems: string[];
}

/** Reads the household file's text. Problems are plain sentences that never repeat a value from the file. */
export function parseHousehold(text: string): HouseholdParse {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return { problems: ["The household file isn't valid JSON."] };
	}
	const r = schema.safeParse(raw);
	if (!r.success) {
		return {
			problems: r.error.issues.map((i) => `The household file: ${i.path.join(".") || "(top)"}: ${i.message}`),
		};
	}
	const v = r.data;
	const household: HouseholdFacts = {
		people: v.people.map((p) => ({
			id: p.id,
			name: p.name,
			tag: p.tag,
			...(p.role === undefined ? {} : { role: p.role }),
		})),
		...(v.timeZone === undefined ? {} : { timeZone: v.timeZone }),
		...(v.ownerNames === undefined ? {} : { ownerNames: v.ownerNames }),
		...(v.virtualCardOwner === undefined ? {} : { virtualCardOwner: v.virtualCardOwner }),
		...(v.mortgageWords === undefined ? {} : { mortgageWords: v.mortgageWords }),
		...(v.paycheckWords === undefined ? {} : { paycheckWords: v.paycheckWords }),
		...(v.bankLineWords === undefined ? {} : { bankLineWords: v.bankLineWords }),
		...(v.moneyMovements === undefined
			? {}
			: {
					moneyMovements: v.moneyMovements.map((m) => ({
						match: m.match,
						...(m.in === undefined ? {} : { moneyIn: m.in }),
						...(m.out === undefined ? {} : { moneyOut: m.out }),
						...(m.person === undefined ? {} : { personId: m.person }),
					})),
				}),
		...(v.checkingLast4 === undefined ? {} : { checkingLast4: v.checkingLast4 }),
		...(v.tagAliases === undefined ? {} : { tagAliases: v.tagAliases }),
	};
	return { household, problems: [] };
}
