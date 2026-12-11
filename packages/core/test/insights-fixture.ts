/**
 * Reads an Insights golden fixture (`fixtures/insights/<name>.input.json`) into core's types. The JSON is compact (cents, parts
 * as pairs); this turns it into the real input and checks every day on the way, so a typo in a fixture fails loudly.
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { z } from "zod";
import {
	MOVEMENT_KINDS,
	parseIsoDate,
	type Envelope,
	type ForecastEntry,
	type InsightsInput,
	type LedgerEntryFacts,
} from "../src/index.ts";

const day = z.string().transform((value) => parseIsoDate(value));

const envelopeJson = z.strictObject({
	id: z.string(),
	name: z.string(),
	tag: z.string(),
	kind: z.enum(["budget", "fund"]),
	private: z.boolean(),
	createdBy: z.string(),
	builtIn: z.boolean(),
	weekly: z.number().int().optional(),
	custom: z.strictObject({ start: day, end: day, cents: z.number().int() }).optional(),
	closedOn: day.optional(),
});

const entryJson = z.strictObject({
	id: z.string(),
	date: day,
	cents: z.number().int(),
	status: z.enum(["planned", "charged", "pending", "posted"]),
	note: z.string(),
	parts: z.array(z.tuple([z.string(), z.number().int()])),
	spentOn: day.optional(),
	fundReturn: z.literal(true).optional(),
	mortgage: z.enum(["set-aside", "borrow", "payback"]).optional(),
});

const factsJson = z.strictObject({
	entryId: z.string(),
	movement: z.boolean().optional(),
	privateBy: z.string().optional(),
});

const fixtureJson = z.strictObject({
	viewerId: z.string(),
	timeZone: z.string(),
	now: z.string(),
	months: z.number().int().optional(),
	historyStart: day.optional(),
	envelopes: z.array(envelopeJson),
	entries: z.array(entryJson),
	facts: z.array(factsJson),
	aliases: z.array(
		z.strictObject({ match: z.string(), merchant: z.string(), envelopeId: z.string().optional() }),
	),
	movements: z.array(
		z.strictObject({
			match: z.string(),
			moneyIn: z.enum(MOVEMENT_KINDS).optional(),
			moneyOut: z.enum(MOVEMENT_KINDS).optional(),
		}),
	),
});

const WORDS = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ", "NY"],
	transferWords: ["transfer"],
};

const dir = new URL("./fixtures/insights/", import.meta.url);

export interface LoadedFixture {
	readonly input: InsightsInput;
	readonly now: Date;
	readonly months: number | undefined;
}

function envelopeOf(json: z.infer<typeof envelopeJson>): Envelope {
	const { weekly, custom, closedOn, ...rest } = json;
	const cadence: Envelope["cadence"] =
		custom === undefined
			? { kind: "weekly", amounts: [{ from: parseIsoDate("2026-01-01"), cents: weekly ?? 0 }] }
			: { kind: "custom", start: custom.start, end: custom.end, cents: custom.cents };
	return { ...rest, cadence, ...(closedOn === undefined ? {} : { closedOn }) };
}

export function loadFixture(name: string): LoadedFixture {
	const json = fixtureJson.parse(JSON.parse(readFileSync(new URL(`${name}.input.json`, dir), "utf8")));
	const entries: ForecastEntry[] = json.entries.map((e) => ({
		id: e.id,
		date: e.date,
		amountCents: e.cents,
		status: e.status,
		note: e.note,
		parts: e.parts.map(([envelopeId, cents]) => ({ envelopeId, cents })),
		...(e.spentOn === undefined ? {} : { spentOn: e.spentOn }),
		...(e.fundReturn === undefined ? {} : { fundReturn: e.fundReturn }),
		...(e.mortgage === undefined ? {} : { mortgage: e.mortgage }),
	}));
	const entryFacts: LedgerEntryFacts[] = json.facts.map((f) => ({
		entryId: f.entryId,
		source: "bank",
		confirmed: true,
		...(f.movement === undefined ? {} : { movement: f.movement }),
		...(f.privateBy === undefined ? {} : { privateBy: f.privateBy }),
	}));
	return {
		now: new Date(json.now),
		months: json.months,
		input: {
			viewerId: json.viewerId,
			timeZone: json.timeZone,
			envelopes: json.envelopes.map(envelopeOf),
			entries,
			entryFacts,
			aliases: json.aliases.map((a) => ({
				match: a.match,
				merchant: a.merchant,
				...(a.envelopeId === undefined ? {} : { envelopeId: a.envelopeId }),
			})),
			movements: json.movements.map((m) => ({
				match: m.match,
				...(m.moneyIn === undefined ? {} : { moneyIn: m.moneyIn }),
				...(m.moneyOut === undefined ? {} : { moneyOut: m.moneyOut }),
			})),
			words: WORDS,
			...(json.historyStart === undefined ? {} : { historyStart: json.historyStart }),
		},
	};
}

/** The expected view for a fixture: `<name>.expected.json`; `WRITE_GOLDEN=1` writes it from the current output to be reviewed. */
export function expectedPath(name: string): URL {
	return new URL(`${name}.expected.json`, dir);
}

export function readExpected(name: string, actual: unknown): unknown {
	const path = expectedPath(name);
	if (process.env["WRITE_GOLDEN"] === "1") {
		writeFileSync(path, `${JSON.stringify(actual, null, "\t")}\n`);
	}
	if (!existsSync(path))
		throw new Error(`No ${name}.expected.json: write it with WRITE_GOLDEN=1 and review it`);
	return JSON.parse(readFileSync(path, "utf8"));
}
