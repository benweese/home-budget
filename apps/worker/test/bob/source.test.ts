import { describe, expect, test } from "vitest";

const sources = import.meta.glob("../../src/**/*.ts", { query: "?raw", import: "default", eager: true });

/** A source file's code, without its comments. */
const code = (text: unknown): string =>
	typeof text === "string" ? text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "") : "";

const named = (file: string): string => file.replace("../../src/", "");
const bobFiles = Object.entries(sources).filter(
	([file]) => named(file).startsWith("bob/") || named(file) === "api/routes/bob.ts",
);

describe("Bob's source", () => {
	test("reads Bob's files", () => {
		expect(bobFiles.map(([file]) => named(file)).sort()).toEqual([
			"api/routes/bob.ts",
			"bob/act.ts",
			"bob/ai.ts",
			"bob/ask.ts",
			"bob/canary.ts",
			"bob/cleanup.ts",
			"bob/neurons.ts",
			"bob/proposals.ts",
			"bob/tax-prefill.ts",
			"bob/usage.ts",
		]);
	});

	test("has no console call at all: a log line could hold a question or an answer", () => {
		for (const [file, text] of bobFiles) expect(code(text), named(file)).not.toMatch(/\bconsole\b/);
	});

	test("only src/bob/ai.ts reads the AI binding (src/api/env.ts only declares it)", () => {
		const readers = Object.entries(sources)
			.filter(([, text]) => /\.AI\b|\bAI\.run\b/.test(code(text)))
			.map(([file]) => named(file));
		expect(readers).toEqual(["bob/ai.ts"]);
	});

	test("never changes or removes a usage row", () => {
		for (const [file, text] of bobFiles) {
			expect(code(text), named(file)).not.toMatch(/onConflict|\bREPLACE\b|\.update\(|\.delete\(/);
		}
	});

	test("the usage log keeps counts and ids only: exactly these columns, none for a question or an answer", () => {
		const schema = code(sources["../../src/db/schema.ts"]);
		const table = /export const bobAsks[\s\S]*?\n\);/.exec(schema)?.[0] ?? "";
		const columns = [...table.matchAll(/\b(?:text|integer)\("([a-z_]+)"/g)].map((m) => m[1]);
		expect(columns).toEqual([
			"id",
			"asked_on",
			"asked_at",
			"person_id",
			"channel",
			"kind",
			"neurons",
			"model_calls",
		]);
	});
});
