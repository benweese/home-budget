// Prints a stub login token for the local Worker (`npm run dev:worker`, AUTH_MODE=stub).
//   npm run dev:token -- gomez      (the Admin)
//   npm run dev:token -- morticia   (the Member)
//   npm run dev:token -- gomez --curl /api/me      (a ready curl command)
// Run from apps/worker (the npm script does). Node 24 runs the TypeScript sources directly.
import { DEV_LOGINS } from "../src/dev/logins.ts";
import { stubToken } from "../src/dev/stub-token.ts";

const [person, flag, path] = process.argv.slice(2);
const subject = Object.entries(DEV_LOGINS).find(([id]) => id === person)?.[1];
if (subject === undefined) {
	console.error(`Usage: npm run dev:token -- <${Object.keys(DEV_LOGINS).join(" | ")}> [--curl /api/path]`);
	process.exit(1);
}
const token = stubToken(subject);
if (flag === "--curl") {
	console.log(`curl -s -H 'Cf-Access-Jwt-Assertion: ${token}' 'http://localhost:8787${path ?? "/api/me"}'`);
} else {
	console.log(token);
}
