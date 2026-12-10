// One real call to Workers AI, to check the SHAPE of its reply (docs/bob.md, "The model"; the shape was confirmed by a live run on
// 2026-12-10, this re-checks it). It posts one tiny made-up question to Cloudflare's REST API with your own account id and API token, and
// prints key names and types, never the words. It deploys nothing and changes nothing; the call costs a few neurons.
//   read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID=<your account id>
//   npm run bob:smoke -w @home-budget/worker
// Both values are read from the environment only, never from an argument. Node 24 runs the TypeScript sources directly.
import { smoke } from "./bob-smoke-lib.ts";

const result = await smoke(process.env, fetch);
for (const message of result.messages) (result.exitCode === 0 ? console.log : console.error)(message);
process.exitCode = result.exitCode;
