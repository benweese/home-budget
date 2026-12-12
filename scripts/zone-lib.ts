/**
 * The logic behind `scripts/zone.mjs`: which zone (green, yellow or red) a changed path is in, and the highest zone of a
 * pull request. The map is `docs/ZONES.md`: this file reads its tables, so the document and CI can't drift apart.
 *
 * - A row is a table line `| red | \`pattern\` | why |` (zone, one pattern in backticks, a reason).
 * - A pattern is a path from the repo root: `*` is any characters inside one folder, `**` crosses folders, `{a,b}` is
 *   either. `dir/**` matches everything under `dir`.
 * - A path that several rows match takes the highest of their zones (red over yellow over green): there is no row
 *   order to get wrong. A path no row matches is yellow and is reported as unmapped.
 *
 * `parseZoneMap`, `zoneOf` and `summarize` are pure; `changedFiles` is the only part that runs git.
 */
import { execFileSync } from "node:child_process";

export const ZONES = ["green", "yellow", "red"] as const;
export type Zone = (typeof ZONES)[number];

export interface ZoneRow {
	readonly zone: Zone;
	readonly pattern: string;
	readonly why: string;
}

const isZone = (word: string): word is Zone => (ZONES as readonly string[]).includes(word);

/** The rows of the map in `ZONES.md`, in file order. Any other line is ignored. */
export function parseZoneMap(markdown: string): ZoneRow[] {
	const rows: ZoneRow[] = [];
	for (const line of markdown.split("\n")) {
		const match = /^\|\s*(green|yellow|red)\s*\|\s*`([^`]+)`\s*\|\s*(.*?)\s*\|\s*$/.exec(line);
		const zone = match?.[1];
		const pattern = match?.[2];
		if (zone === undefined || pattern === undefined || !isZone(zone)) continue;
		rows.push({ zone, pattern, why: match?.[3] ?? "" });
	}
	return rows;
}

/** A pattern as a regular expression over the whole path. */
export function globToRegExp(pattern: string): RegExp {
	let source = "";
	let depth = 0;
	for (let i = 0; i < pattern.length; i++) {
		const char = pattern.charAt(i);
		if (char === "*" && pattern.charAt(i + 1) === "*") {
			// `**/` also matches nothing, so `a/**/b` matches `a/b`.
			if (pattern.charAt(i + 2) === "/") {
				source += "(?:.*/)?";
				i += 2;
			} else {
				source += ".*";
				i += 1;
			}
		} else if (char === "*") {
			source += "[^/]*";
		} else if (char === "{") {
			depth += 1;
			source += "(?:";
		} else if (char === "}" && depth > 0) {
			depth -= 1;
			source += ")";
		} else if (char === "," && depth > 0) {
			source += "|";
		} else {
			source += char.replace(/[.+?^$()|[\]\\]/g, "\\$&");
		}
	}
	if (depth !== 0) throw new Error(`zone pattern "${pattern}" has a { without its }`);
	// eslint-disable-next-line security/detect-non-literal-regexp -- every special character in the pattern is escaped above
	return new RegExp(`^${source}$`);
}

export interface PathZone {
	readonly path: string;
	readonly zone: Zone;
	/** The rows that matched, highest zone first; empty when the path is unmapped. */
	readonly rows: readonly ZoneRow[];
	readonly mapped: boolean;
}

const rank = (zone: Zone): number => ZONES.indexOf(zone);

export function zoneOf(path: string, map: readonly ZoneRow[]): PathZone {
	const rows = map
		.filter((row) => globToRegExp(row.pattern).test(path))
		.sort((a, b) => rank(b.zone) - rank(a.zone));
	const top = rows.at(0);
	return { path, zone: top?.zone ?? "yellow", rows, mapped: top !== undefined };
}

export interface ZoneSummary {
	/** The highest zone of any path; green when there are no paths. */
	readonly zone: Zone;
	readonly byZone: Readonly<Record<Zone, readonly PathZone[]>>;
	/** Paths no row matched (counted as yellow): a sign the map needs a row. */
	readonly unmapped: readonly string[];
}

export function summarize(paths: readonly string[], map: readonly ZoneRow[]): ZoneSummary {
	const zones = paths.map((path) => zoneOf(path, map));
	const inZone = (zone: Zone): PathZone[] => zones.filter((z) => z.zone === zone);
	const byZone = { green: inZone("green"), yellow: inZone("yellow"), red: inZone("red") };
	const top = ZONES.toReversed().find((zone) => inZone(zone).length > 0) ?? "green";
	return { zone: top, byZone, unmapped: zones.filter((z) => !z.mapped).map((z) => z.path) };
}

const ICON = new Map<Zone, string>([
	["green", "🟢"],
	["yellow", "🟡"],
	["red", "🔴"],
]);
const VERB = new Map<Zone, string>([
	["green", "skim; merge when CI is green"],
	["yellow", "read the tests first, then the code"],
	["red", "read everything; draft PR with a question and a rollback"],
]);

/** The Markdown for the job summary: the highest zone, then the files per zone with the row that put them there. */
export function formatSummary(summary: ZoneSummary): string {
	const lines = [
		`## ${ICON.get(summary.zone) ?? ""} Zone: ${summary.zone}`,
		"",
		`${VERB.get(summary.zone) ?? ""} (see docs/ZONES.md).`,
		"",
	];
	for (const [zone, items] of Object.entries(summary.byZone).toReversed()) {
		if (!isZone(zone) || items.length === 0) continue;
		lines.push(`### ${ICON.get(zone) ?? ""} ${zone} (${String(items.length)})`, "");
		for (const item of items) {
			const why = item.rows.at(0)?.why;
			lines.push(`- \`${item.path}\`${why === undefined || why === "" ? "" : `: ${why}`}`);
		}
		lines.push("");
	}
	if (summary.unmapped.length > 0) {
		lines.push(
			`Not on the map (counted as yellow): ${summary.unmapped.map((p) => `\`${p}\``).join(", ")}. Add a row to docs/ZONES.md.`,
			"",
		);
	}
	return lines.join("\n");
}

/** The paths a branch changes against `base` (NUL-separated, so a name with odd characters stays whole), renames as two paths (so moving a file out of a red folder still counts). */
export function changedFiles(cwd: string, base: string): string[] {
	const out = execFileSync("git", ["diff", "--name-only", "-z", "--no-renames", `${base}...HEAD`], {
		cwd,
		encoding: "utf8",
	});
	return out.split("\0").filter((line) => line !== "");
}
