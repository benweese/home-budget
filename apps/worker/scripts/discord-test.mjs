// Posts one test message to the Discord channel, to check a webhook before (or after) setting it as the Worker's secret.
// The address comes from the environment, never from an argument (so it stays out of your shell history's arguments and
// this file); nothing is printed but what happened:
//   read -rs DISCORD_WEBHOOK_URL && export DISCORD_WEBHOOK_URL && npm run discord:test -w @home-budget/worker
// Node 22.18 or newer (the repo asks for 24) runs the TypeScript sources directly.
import { sendNotice } from "../src/notify/discord.ts";

const answers = new Map([
	["sent", "Sent. Look for the message in the channel."],
	["off", "DISCORD_WEBHOOK_URL isn't set in this shell. Nothing was sent."],
	[
		"bad-url",
		"That isn't a Discord webhook address (it should look like https://discord.com/api/webhooks/<number>/<long token>). Nothing was sent.",
	],
	[
		"failed",
		"Discord didn't take it (a deleted webhook, a wrong token, a rate limit or no network). Make a new webhook and try again.",
	],
]);

const result = await sendNotice(process.env.DISCORD_WEBHOOK_URL, {
	level: "ok",
	text: "Test message from Budget Bob. If you can read this, the Discord webhook works.",
});
console.log(answers.get(result));
process.exitCode = result === "sent" ? 0 : 1;
