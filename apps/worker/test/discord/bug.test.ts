import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { COMMAND_ENTRIES, COMMAND_DEFINITIONS } from "../../src/discord/definitions.ts";
import { EMPTY_REPORT, LONG_REPORT, findHandler, handledNames } from "../../src/discord/commands.ts";
import { discordReporterKey, reportFromDiscord } from "../../src/discord/bug.ts";
import { localBindings, seedApi } from "../api/helpers.ts";
import { INTERACTION_TOKEN, command, send, sentBody } from "./helpers.ts";
import { makeKeys, type TestKeys } from "./keys.ts";

seedApi();

// Made-up values, built from parts.
const TOKEN = ["github", "pat", "x".repeat(30)].join("_");
const REPO = "example-owner/example-repo";
const on = { BUG_REPORT_TOKEN: TOKEN, BUG_REPORT_REPO: REPO };
const USER = "7".repeat(18);
// Far ahead on purpose: the route tests above file a report on the real clock, and a fixed date near today would count that
// line inside the hour window and trip the limit.
const NOW = new Date("2099-12-20T10:00:00.000Z");

let keys: TestKeys;
beforeAll(async () => {
	keys = await makeKeys();
});
afterEach(() => {
	vi.restoreAllMocks();
});

/** GitHub answers 201 with `number`; Discord's follow-up edit and any webhook answer 200. */
const urlOf = (input: string | URL | Request): string =>
	typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

function network(number = 77, github = 201) {
	return vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
		const url = urlOf(input);
		return Promise.resolve(
			url.startsWith("https://api.github.com/")
				? Response.json({ number }, { status: github })
				: new Response("{}", { status: 200 }),
		);
	});
}
const githubCalls = (spy: ReturnType<typeof network>) =>
	spy.mock.calls.filter(([url]) => urlOf(url).startsWith("https://api.github.com/"));
const followUps = (spy: ReturnType<typeof network>) =>
	spy.mock.calls.filter(([url]) => urlOf(url).startsWith("https://discord.com/api/v10/webhooks/"));

const Reply = z.object({
	type: z.number(),
	data: z.object({ content: z.string().optional(), flags: z.number().optional() }).optional(),
});
const Patched = z.object({ content: z.string(), allowed_mentions: z.unknown() });

describe("the /bug command is registered once, with one text option", () => {
	test("the definition", () => {
		const bug = COMMAND_DEFINITIONS.find((d) => d.name === "bug");
		expect(bug).toMatchObject({
			type: 1,
			options: [{ type: 3, name: "text", required: true, min_length: 1, max_length: 1000 }],
		});
		expect(bug?.description.length).toBeLessThanOrEqual(100);
		expect(bug?.options?.[0]?.description.length).toBeLessThanOrEqual(100);
	});
	test("it has a handler and a help line that says not to type account numbers", () => {
		expect(handledNames()).toContain("bug");
		expect(findHandler("bug")).toBeDefined();
		expect(COMMAND_ENTRIES.find((e) => e.definition.name === "bug")?.help).toContain(
			"Don't type account numbers or amounts",
		);
	});
});

describe("/bug through the interaction route", () => {
	test("it answers 'thinking', files one issue as role discord and posts the logged line into the message", async () => {
		const spy = network(77);
		const { res, settle } = await send(
			keys,
			{
				...command("bug", { text: "The envelope cards are blank. Cost $12.50." }),
				member: { user: { id: USER } },
			},
			{ bindings: { ...on } },
		);
		expect(Reply.parse(await res.json())).toMatchObject({ type: 5 });
		await settle();
		const issue = z
			.object({ title: z.string(), body: z.string(), labels: z.array(z.string()) })
			.parse(sentBody({ mock: { calls: githubCalls(spy) } }));
		expect(issue.body).toContain("- **Role:** discord");
		expect(issue.body).toContain("- **Sent from:** Discord /bug");
		expect(issue.body).toContain("Cost [amount].");
		expect(issue.labels).toEqual(["bug", "from-app"]);
		const patch = Patched.parse(sentBody({ mock: { calls: followUps(spy) } }));
		expect(patch.content).toContain("#77");
		expect(patch.content).not.toContain("blank");
		expect(patch.allowed_mentions).toEqual({ parse: [] });
		expect(followUps(spy)[0]?.[0]).toContain(INTERACTION_TOKEN);
	});

	test("not set up: the reply says so and nothing goes to GitHub", async () => {
		const spy = network();
		const { res, settle } = await send(keys, command("bug", { text: "It broke" }));
		expect(Reply.parse(await res.json()).type).toBe(5);
		await settle();
		expect(githubCalls(spy)).toHaveLength(0);
		expect(Patched.parse(sentBody({ mock: { calls: followUps(spy) } })).content).toBe(
			"Reporting a problem isn't set up yet.",
		);
	});

	test("blank text and over-long text are refused at once and privately", async () => {
		network();
		for (const [text, expected] of [
			["   ", EMPTY_REPORT],
			["x".repeat(1001), LONG_REPORT],
		] as const) {
			const { res } = await send(keys, command("bug", { text }), { bindings: { ...on } });
			const reply = Reply.parse(await res.json());
			expect(reply).toMatchObject({ type: 4, data: { content: expected, flags: 64 } });
		}
	});

	test("a command with no text option is refused privately", async () => {
		const { res } = await send(keys, command("bug"), { bindings: { ...on } });
		expect(Reply.parse(await res.json())).toMatchObject({
			type: 4,
			data: { content: EMPTY_REPORT, flags: 64 },
		});
	});

	test("another server gets nothing filed", async () => {
		const spy = network();
		const { res } = await send(keys, command("bug", { text: "It broke" }, "9".repeat(18)), {
			bindings: { ...on },
		});
		expect(Reply.parse(await res.json()).data?.flags).toBe(64);
		expect(githubCalls(spy)).toHaveLength(0);
	});
});

describe("reportFromDiscord", () => {
	const env = { ...localBindings(), ...on };

	test("logged, then each user's limit counts on its own", async () => {
		const spy = network(5);
		for (let i = 0; i < 5; i += 1) {
			const at = new Date(NOW.getTime() + i * 60_000);
			expect(await reportFromDiscord(env, `Problem ${String(i)}`, at, USER)).toContain("#5");
		}
		expect(await reportFromDiscord(env, "One too many", NOW, USER)).toBe(
			"You've sent a few reports already. Try again in about an hour.",
		);
		expect(githubCalls(spy)).toHaveLength(5);
		// Another Discord user is not held back by the first.
		expect(await reportFromDiscord(env, "Mine", NOW, "8".repeat(18))).toContain("#5");
	});

	test("GitHub failing is one plain line, and nothing throws", async () => {
		network(1, 500);
		expect(await reportFromDiscord(env, "Anything", new Date("2099-12-21T10:00:00Z"), USER)).toBe(
			"The report couldn't be logged just now. Nothing was saved. Try again in a bit.",
		);
		vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("down"));
		expect(await reportFromDiscord(env, "Anything", new Date("2099-12-22T10:00:00Z"), USER)).toContain(
			"couldn't be logged",
		);
	});

	test("words that are all cleaned away are asked for again", async () => {
		const spy = network();
		const reply = await reportFromDiscord(
			env,
			["123", "456"].join(""),
			new Date("2026-12-23T10:00:00Z"),
			USER,
		);
		expect(reply).toContain("Nothing was left");
		expect(githubCalls(spy)).toHaveLength(0);
	});

	test("the reporter's key is the Discord id when it is one", () => {
		expect(discordReporterKey(USER)).toBe(`discord-${USER}`);
		expect(discordReporterKey("not an id")).toBe("discord");
		expect(discordReporterKey(undefined)).toBe("discord");
	});
});
