// Prints the low-balance alert as it would be posted, for the household in the LOCAL database, and sends nothing anywhere
// (no webhook is read, no audit line is written, nothing leaves this computer):
//   npm run db:reset:local -w @home-budget/worker      (once, to have the Addams household)
//   npm run discord:low-balance:preview -w @home-budget/worker [-- <cushion in cents> [2026-12-03T15:00:00Z]]
// The cushion is the Settings value when left out; pass one, like 450000 for $4,500.00, to see a dip. The optional moment is the
// time to look from (the seed's Thursday is 2026-12-03T15:00:00Z); without one it is now.
// Node 22.18 or newer (the repo asks for 24) runs the TypeScript sources directly.
import { getPlatformProxy } from "wrangler";
import { previewLowBalance } from "../src/jobs/low-balance.ts";

const [cushionArg, momentArg] = process.argv.slice(2);
let cushionCents;
if (cushionArg !== undefined) {
	if (!/^\d{1,12}$/.test(cushionArg)) {
		console.log("The cushion is whole cents, like 450000 for $4,500.00.");
		process.exit(1);
	}
	cushionCents = Number(cushionArg);
}
const now = momentArg === undefined ? new Date() : new Date(momentArg);
if (Number.isNaN(now.getTime())) {
	console.log("That isn't a moment I can read. Use something like 2026-12-03T15:00:00Z.");
	process.exit(1);
}

const platform = await getPlatformProxy({ configPath: "wrangler.jsonc" });
try {
	console.log(await previewLowBalance(platform.env, now, cushionCents));
} finally {
	await platform.dispose();
}
