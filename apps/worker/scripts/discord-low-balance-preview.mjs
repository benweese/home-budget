// Prints the low-balance alert as it would be posted, for the household in the LOCAL database, and sends nothing anywhere
// (no webhook is read, no audit line is written, nothing leaves this computer):
//   npm run db:reset:local -w @home-budget/worker      (once, to have the Addams household)
//   npm run discord:low-balance:preview -w @home-budget/worker [-- <floor in cents> [2026-12-03T15:00:00Z]]
// The floor is the Setting's value when left out (none in the seed: pass one, like 450000 for $4,500.00). The optional moment is the
// time to look from (the seed's Thursday is 2026-12-03T15:00:00Z); without one it is now.
// Node 22.18 or newer (the repo asks for 24) runs the TypeScript sources directly.
import { getPlatformProxy } from "wrangler";
import { previewLowBalance } from "../src/jobs/low-balance.ts";

const [floorArg, momentArg] = process.argv.slice(2);
let floorCents;
if (floorArg !== undefined) {
	if (!/^\d{1,12}$/.test(floorArg)) {
		console.log("The floor is whole cents, like 450000 for $4,500.00.");
		process.exit(1);
	}
	floorCents = Number(floorArg);
}
const now = momentArg === undefined ? new Date() : new Date(momentArg);
if (Number.isNaN(now.getTime())) {
	console.log("That isn't a moment I can read. Use something like 2026-12-03T15:00:00Z.");
	process.exit(1);
}

const platform = await getPlatformProxy({ configPath: "wrangler.jsonc" });
try {
	console.log(await previewLowBalance(platform.env, now, floorCents));
} finally {
	await platform.dispose();
}
