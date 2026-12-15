import { describe, expect, test, vi } from "vitest";
import type { Bindings } from "../../src/api/env.ts";
import type { askBob } from "../../src/bob/ask.ts";
import {
	HOUSEHOLD_ASKER,
	MAX_REPLY_CHARS,
	askBobForDiscord,
	fitToDiscord,
	inWords,
	withLink,
} from "../../src/discord/ask-bob.ts";
import { localBindings } from "../api/helpers.ts";

const NOW = new Date("2026-12-03T15:00:00Z");
const env: Bindings = localBindings();
const answering = (answer: Awaited<ReturnType<typeof askBob>>) =>
	vi.fn<typeof askBob>(() => Promise.resolve(answer));

describe("askBobForDiscord", () => {
	test("asks as the household's made-up member, never an admin, on the Discord channel", async () => {
		const ask = answering({ kind: "answer", text: "ok" });
		await askBobForDiscord(env, "How are we doing?", NOW, ask);
		expect(ask).toHaveBeenCalledWith(
			env,
			{ asker: HOUSEHOLD_ASKER, question: "How are we doing?", channel: "discord" },
			NOW,
		);
		expect(HOUSEHOLD_ASKER).toEqual({ id: "discord-household", name: "Household", role: "member" });
	});

	test("an answer, a refusal and an unavailable are their own plain text", async () => {
		for (const kind of ["answer", "refused", "unavailable"] as const) {
			expect(await askBobForDiscord(env, "q", NOW, answering({ kind, text: `text for ${kind}` }))).toBe(
				`text for ${kind}`,
			);
		}
	});

	test("a resting Bob says when he is back", async () => {
		const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
		const rest = (resetsAt: string) =>
			askBobForDiscord(env, "q", NOW, answering({ kind: "resting", text: "Bob is resting.", resetsAt }));
		expect(await rest(at(30 * 60_000))).toBe("Bob is resting.\nBob should be back in about 30 minutes.");
		expect(await rest(at(2 * 3_600_000))).toBe("Bob is resting.\nBob should be back in about 2 hours.");
		expect(await rest("not a time")).toBe("Bob is resting.");
	});

	test("blank text and a thrown error are a short apology", async () => {
		const apology = "Bob couldn't answer just now. Try again in a bit.";
		expect(await askBobForDiscord(env, "q", NOW, answering({ kind: "answer", text: "  " }))).toBe(apology);
		expect(
			await askBobForDiscord(
				env,
				"q",
				NOW,
				vi.fn<typeof askBob>(() => Promise.reject(new Error("boom"))),
			),
		).toBe(apology);
	});
});

describe("an answer with a link", () => {
	const link = { label: "Open in What if", path: "/what-if?raise=5" };

	test("the plain text ends with the link line: the path inside the app, no made-up address", async () => {
		const text = await askBobForDiscord(env, "q", NOW, answering({ kind: "answer", text: "Words.", link }));
		expect(text).toBe("Words.\nOpen in What if: `/what-if?raise=5`");
		expect(text).not.toContain("http");
	});

	test("a long answer is cut to leave room for the link, which is never the part that is cut", () => {
		const long = "x".repeat(MAX_REPLY_CHARS + 500);
		const out = withLink(long, { kind: "answer", text: long, link });
		expect(out.endsWith("\nOpen in What if: `/what-if?raise=5`")).toBe(true);
		expect(out.endsWith("`")).toBe(true);
		expect(out).toContain("…\nOpen");
	});

	test("the path is in backticks so underscores are not italics, and a link as long as the message is dropped", () => {
		const under = { label: "Open", path: "/what-if?raise_cents=5&cut_env=a_b" };
		expect(withLink("W", { kind: "answer", text: "W", link: under })).toBe(
			"W\nOpen: `/what-if?raise_cents=5&cut_env=a_b`",
		);
		const huge = { label: "Open", path: `/what-if?x=${"1".repeat(2_050)}` };
		const out = withLink("Words", { kind: "answer", text: "Words", link: huge });
		expect(out).toBe("Words");
		const near = { label: "Open", path: `/what-if?x=${"1".repeat(1_975)}` };
		const nearOut = withLink("Words ".repeat(50), { kind: "answer", text: "Words ".repeat(50), link: near });
		expect(nearOut.length).toBeLessThanOrEqual(MAX_REPLY_CHARS);
		expect(nearOut.endsWith(`\`${near.path}\``)).toBe(true);
	});

	test("an answer without a link, and any other kind, is only the text cut to fit", () => {
		expect(withLink("a", { kind: "answer", text: "a" })).toBe("a");
		expect(withLink("a", { kind: "refused", text: "a" })).toBe("a");
		expect(withLink("y".repeat(2_001), { kind: "unavailable", text: "" })).toHaveLength(MAX_REPLY_CHARS);
	});

	test("the text exactly filling what is left is not cut", () => {
		const tail = `\n${link.label}: \`${link.path}\``;
		const exact = "z".repeat(MAX_REPLY_CHARS - tail.length);
		const out = withLink(exact, { kind: "answer", text: exact, link });
		expect(out).toBe(`${exact}${tail}`);
		expect(out).toHaveLength(MAX_REPLY_CHARS);
	});
});

describe("fitToDiscord", () => {
	test("leaves 2000 characters alone and cuts 2001 to 2000 ending in an ellipsis", () => {
		expect(MAX_REPLY_CHARS).toBe(2000);
		expect(fitToDiscord("a".repeat(2000))).toBe("a".repeat(2000));
		const cut = fitToDiscord("a".repeat(2001));
		expect(cut).toBe(`${"a".repeat(1999)}…`);
	});

	test("never leaves half a character at the cut", () => {
		const text = `${"a".repeat(1998)}😀😀`;
		const cut = fitToDiscord(text);
		// Compared as a yes/no so a failure never has to print half a character.
		expect(cut === `${"a".repeat(1998)}…`).toBe(true);
		expect(cut.length).toBeLessThanOrEqual(2000);
	});

	test("drops a trailing high surrogate (D800 to DBFF) and keeps any other last character", () => {
		const cutAt = (last: string) => fitToDiscord(`${"a".repeat(1998)}${last}${"b".repeat(5)}`);
		for (const high of ["\ud800", "\udbff"]) {
			expect(cutAt(high) === `${"a".repeat(1998)}…`, high.charCodeAt(0).toString(16)).toBe(true);
		}
		for (const kept of ["\ud7ff", "\udc00", "z"]) {
			expect(cutAt(kept) === `${"a".repeat(1998)}${kept}…`, kept.charCodeAt(0).toString(16)).toBe(true);
		}
	});
});

describe("inWords", () => {
	const after = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();
	test.each([
		[-30, "in a minute or so"],
		[0, "in a minute or so"],
		[1, "in a minute or so"],
		[2, "in about 2 minutes"],
		[59, "in about 59 minutes"],
		[60, "in about an hour"],
		[89, "in about an hour"],
		[91, "in about 2 hours"],
		[23 * 60, "in about 23 hours"],
		[24 * 60, "in about a day"],
		[3 * 24 * 60, "in about 3 days"],
	])("%i minutes ahead reads %j", (minutes, words) => {
		expect(inWords(after(minutes), NOW)).toBe(words);
	});

	test("a part of a minute counts as a whole one (it is never promised too early)", () => {
		expect(inWords(new Date(NOW.getTime() + 90_000).toISOString(), NOW)).toBe("in about 2 minutes");
		expect(inWords(new Date(NOW.getTime() + 61_000).toISOString(), NOW)).toBe("in about 2 minutes");
	});

	test("something that isn't a time reads as nothing", () => {
		expect(inWords("soon", NOW)).toBeUndefined();
	});
});
