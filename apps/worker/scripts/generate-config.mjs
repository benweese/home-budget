// Writes apps/worker/wrangler.generated.jsonc, the Wrangler config for the demo or production Worker, from the
// environment (D1_DATABASE_ID, TEAM_DOMAIN, POLICY_AUD) and --mode demo|production. The file is gitignored: it holds
// a deployment's own ids. All the checks are in generate-config-lib.ts. See docs/deploy.md.
//   D1_DATABASE_ID=… TEAM_DOMAIN=… POLICY_AUD=… npm run config:generate -w @home-budget/worker -- --mode demo
// Node 24 runs the TypeScript sources directly.
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { generate } from "./generate-config-lib.ts";

const result = generate(process.argv.slice(2), process.env, {
	defaultOut: new URL("../wrangler.generated.jsonc", import.meta.url).pathname,
	readExisting: (file) => {
		try {
			return readFileSync(file, "utf8");
		} catch (error) {
			if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
			throw error;
		}
	},
	write: (file, text) => {
		// Readable by its owner only, even when an older copy was looser.
		writeFileSync(file, text, { mode: 0o600 });
		chmodSync(file, 0o600);
	},
});
for (const message of result.messages) (result.exitCode === 0 ? console.log : console.error)(message);
process.exit(result.exitCode);
