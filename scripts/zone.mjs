// Which zone is this change in? Reads the map in docs/ZONES.md (logic in zone-lib.ts) and prints the highest zone of
//   node scripts/zone.mjs                     the files this branch changes against origin/main (or $ZONE_BASE)
//   node scripts/zone.mjs <path> [<path>...]  the paths you name
// Under CI ($GITHUB_OUTPUT / $GITHUB_STEP_SUMMARY set) it also writes `zone=<green|yellow|red>` and the per-file
// breakdown. It labels nothing itself: the workflow (.github/workflows/zone.yml) does that. No network; reads git only.
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { changedFiles, formatSummary, parseZoneMap, summarize } from "./zone-lib.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const map = parseZoneMap(readFileSync(path.join(root, "docs", "ZONES.md"), "utf8"));
if (map.length === 0) {
	console.error("docs/ZONES.md has no zone rows: the table format changed?");
	process.exit(2);
}

const named = process.argv.slice(2);
const files = named.length > 0 ? named : changedFiles(root, process.env.ZONE_BASE ?? "origin/main");
const summary = summarize(files, map);
const text = formatSummary(summary);
console.log(text);

if (process.env.GITHUB_OUTPUT !== undefined)
	appendFileSync(process.env.GITHUB_OUTPUT, `zone=${summary.zone}\n`);
if (process.env.GITHUB_STEP_SUMMARY !== undefined)
	appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
