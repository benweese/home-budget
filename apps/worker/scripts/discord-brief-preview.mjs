// Prints the morning brief as it would be posted, for the household in the LOCAL database, and sends nothing anywhere
// (no webhook is read, no audit line is written, nothing leaves this computer):
//   npm run db:reset:local -w @home-budget/worker      (once, to have the Addams household)
//   npm run discord:brief:preview -w @home-budget/worker [-- 2026-12-03T15:00:00Z]
// The optional argument is the moment to build it for (the seed's Thursday is 2026-12-03T15:00:00Z); without one it is now.
// Node 22.18 or newer (the repo asks for 24) runs the TypeScript sources directly.
import { getPlatformProxy } from "wrangler";
import { loadBrief } from "../src/discord/brief.ts";

const given = process.argv[2];
const now = given === undefined ? new Date() : new Date(given);
if (Number.isNaN(now.getTime())) {
	console.log("That isn't a moment I can read. Use something like 2026-12-03T15:00:00Z.");
	process.exit(1);
}

const platform = await getPlatformProxy({ configPath: "wrangler.jsonc" });
try {
	const text = await loadBrief(platform.env, now);
	console.log(
		text ??
			"No brief: the numbers can't be read yet (the bank hasn't reported checking, or the local database isn't set up: run db:reset:local).",
	);
	process.exitCode = text === undefined ? 1 : 0;
} finally {
	await platform.dispose();
}
