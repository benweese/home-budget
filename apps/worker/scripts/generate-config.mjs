// Writes apps/worker/wrangler.generated.jsonc, the Wrangler config for the demo or production Worker, from the
// environment (D1_DATABASE_ID, TEAM_DOMAIN, POLICY_AUD) and --mode demo|production. The file is gitignored: it holds
// a deployment's own ids. All the checks are in generate-config-lib.ts. See docs/deploy.md.
// `--out <name>.generated.jsonc` is for tests only: wrangler resolves main, assets and migrations relative to the config
// file, so a deploy config belongs in apps/worker (the default).
//   D1_DATABASE_ID=… TEAM_DOMAIN=… POLICY_AUD=… npm run config:generate -w @home-budget/worker -- --mode demo
// Node 24 runs the TypeScript sources directly.
import { chmodSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generate } from "./generate-config-lib.ts";

const result = generate(process.argv.slice(2), process.env, {
	defaultOut: fileURLToPath(new URL("../wrangler.generated.jsonc", import.meta.url)),
	readExisting: (file) => {
		// lstat, not stat: a link (even a dangling one, which would make writeFileSync create its target) is refused.
		const stat = lstatSync(file, { throwIfNoEntry: false });
		if (stat === undefined) return undefined;
		if (stat.isSymbolicLink()) throw Object.assign(new Error("symbolic link"), { code: "SYMLINK" });
		return readFileSync(file, "utf8");
	},
	write: (file, text) => {
		// Readable by its owner only, even when an older copy was looser.
		writeFileSync(file, text, { mode: 0o600 });
		chmodSync(file, 0o600);
	},
});
for (const message of result.messages) (result.exitCode === 0 ? console.log : console.error)(message);
process.exit(result.exitCode);
