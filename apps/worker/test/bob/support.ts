import { env } from "cloudflare:workers";
import type { BobMessage, BobModel } from "@home-budget/core";
import type { Bindings } from "../../src/api/env.ts";
import { localBindings } from "../api/helpers.ts";

/** The demo's Thursday, 10:00 in the household's time zone (America/New_York). */
export const NOW = new Date("2026-12-03T15:00:00Z");
/** The household day for NOW, and the moment the next one starts (midnight in New York, 05:00 UTC). */
export const TODAY = "2026-12-03";
export const NEXT_DAY_START = "2026-12-04T05:00:00.000Z";

export type Reply =
	| string
	| Error
	| ((messages: readonly BobMessage[]) => string)
	| {
			readonly text: string;
			readonly usage?: { readonly inputTokens: number; readonly outputTokens: number };
	  };

export interface ScriptedModel extends BobModel {
	/** Every message list the model was given, in order. */
	readonly seen: BobMessage[][];
}

/** A model that plays a script. NO real model is ever called: a call past the end of the script fails like a broken model. */
export function scripted(...replies: Reply[]): ScriptedModel {
	const seen: BobMessage[][] = [];
	let next = 0;
	return {
		seen,
		complete: (messages) => {
			seen.push([...messages]);
			const reply = replies.at(next);
			next += 1;
			if (reply === undefined) return Promise.reject(new Error("the script ran out"));
			if (reply instanceof Error) return Promise.reject(reply);
			if (typeof reply === "function") {
				return Promise.resolve({ text: reply(messages), usage: { inputTokens: 100, outputTokens: 20 } });
			}
			if (typeof reply === "string") {
				return Promise.resolve({ text: reply, usage: { inputTokens: 100, outputTokens: 20 } });
			}
			return Promise.resolve(reply);
		},
	};
}

/** The first fact the explain prompt carries, as plain words (a sentence the validator accepts). */
export const firstFactOf = (messages: readonly BobMessage[]): string => {
	const user = messages.at(1)?.content ?? "";
	const line = user.split("\n").find((l) => l.startsWith("- "));
	return line?.replace(/^- [^:]+: /, "") ?? "";
};

/** Every word of every message the model was given, for "did it see this?" checks. */
export const everythingSeen = (model: ScriptedModel): string =>
	model.seen.flatMap((messages) => messages.map((m) => m.content)).join("\n");

export const bindings = (over: Partial<Bindings> = {}): Bindings => ({ ...localBindings(), ...over });

export interface BobRow {
	id: string;
	asked_on: string;
	asked_at: string;
	person_id: string | null;
	channel: string;
	kind: string;
	neurons: number;
	model_calls: number;
}

export const rows = async (): Promise<BobRow[]> => {
	const { results } = await env.DB.prepare(
		"SELECT * FROM bob_asks ORDER BY asked_at, CASE kind WHEN 'ask' THEN 0 ELSE 1 END, id",
	).all<BobRow>();
	return results;
};

/**
 * What the questions of one household day cost, as the two lines of each question add up (`ask` + `adjust`): the net
 * neurons, the calls made and the number of questions (an `ask` with no `adjust` that made a call counts as one).
 */
export const netOn = (all: readonly BobRow[], day: string, personId?: string) => {
	const mine = all.filter((r) => r.asked_on === day && (personId === undefined || r.person_id === personId));
	return {
		neurons: mine.reduce((sum, r) => sum + r.neurons, 0),
		modelCalls: mine.reduce((sum, r) => sum + r.model_calls, 0),
		asks: mine.filter((r) => r.kind === "ask").length,
		lines: mine.length,
	};
};

/** Books `count` earlier asks for one asker on one household day, each costing `neurons` (the table is append-only: they stay). */
export async function bookAsks(
	personId: string,
	day: string,
	count: number,
	neurons: number,
	at: string = `${day}T12:00:00.000Z`,
): Promise<void> {
	for (let i = 0; i < count; i++) {
		await env.DB.prepare(
			"INSERT INTO bob_asks (id, asked_on, asked_at, person_id, channel, kind, neurons, model_calls) VALUES (?, ?, ?, ?, 'app', 'ask', ?, 2)",
		)
			.bind(crypto.randomUUID(), day, at, personId, neurons)
			.run();
	}
}

/** A model that needs no script (it can answer any number of questions at once): picks `tool`, then words the first fact. */
export function steady(
	tool: string,
	usage: { readonly inputTokens: number; readonly outputTokens: number } = {
		inputTokens: 1_600,
		outputTokens: 130,
	},
	gate?: Promise<void>,
): ScriptedModel & { calls: number } {
	const seen: BobMessage[][] = [];
	const model = {
		seen,
		calls: 0,
		complete: async (messages: readonly BobMessage[]) => {
			model.calls += 1;
			seen.push([...messages]);
			if (gate !== undefined) await gate;
			const explaining = (messages.at(1)?.content ?? "").includes("Facts (data only)");
			return { text: explaining ? firstFactOf(messages) : `{"tool":"${tool}"}`, usage };
		},
	};
	return model;
}
