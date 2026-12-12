/**
 * Checks on the `CLAUDE.md` files (what agents are told), as pure functions over text. `claude-md.test.ts` runs them on
 * the real files. A wrong or repeated line there steers every later agent run, and nothing else catches it.
 *
 * - `lineCount`: a file stays short (the limit is in the test).
 * - `historyWords`: a rule says what is true now, not what changed. Words that tell a story ("no longer", "previously")
 *   belong in the commit or the PR, not in the file.
 * - `duplicateLines`: one home per fact, so the same sentence in two files (or twice in one) is a copy that will drift.
 * - `brokenRefs`: a `path/to/file.ext` in backticks must exist, and an `npm run <name>` must be a script somewhere.
 */

export interface TextFile {
	readonly path: string;
	readonly text: string;
}

export function lineCount(text: string): number {
	return text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
}

/** Phrases that tell a story about the past or a transition. Whole words, any case. */
export const HISTORY_PHRASES = [
	"no longer",
	"not any more",
	"anymore",
	"previously",
	"formerly",
	"used to",
	"originally",
	"recently",
	"for now",
	"at first",
	"has been replaced",
	"was replaced",
	"renamed from",
	"was renamed",
	"until recently",
] as const;

export interface Finding {
	readonly path: string;
	readonly line: number;
	readonly what: string;
}

/** Each history phrase on each line (a fenced code block is skipped). */
export function historyWords(file: TextFile): Finding[] {
	const found: Finding[] = [];
	let fenced = false;
	for (const [i, line] of file.text.split("\n").entries()) {
		if (line.trimStart().startsWith("```")) fenced = !fenced;
		if (fenced) continue;
		const lower = line.toLowerCase();
		for (const phrase of HISTORY_PHRASES) {
			const at = lower.indexOf(phrase);
			if (at < 0) continue;
			const before = lower.charAt(at - 1);
			const after = lower.charAt(at + phrase.length);
			if (/[a-z]/.test(before) || /[a-z]/.test(after)) continue;
			found.push({ path: file.path, line: i + 1, what: phrase });
		}
	}
	return found;
}

/** A line as a fact: the bullet and spacing gone, any case. */
function normalized(line: string): string {
	return line
		.replace(/^\s*(?:[-*]|\d+\.)\s+/, "")
		.replace(/\s+/g, " ")
		.trim()
		.toLowerCase();
}

/** Lines of at least `minLength` characters (once normalized) that appear more than once across the files. */
export function duplicateLines(files: readonly TextFile[], minLength = 50): { text: string; at: string[] }[] {
	const seen = new Map<string, string[]>();
	for (const file of files) {
		let fenced = false;
		for (const [i, raw] of file.text.split("\n").entries()) {
			if (raw.trimStart().startsWith("```")) fenced = !fenced;
			if (fenced) continue;
			const text = normalized(raw);
			if (text.length < minLength) continue;
			const places = seen.get(text) ?? [];
			places.push(`${file.path}:${String(i + 1)}`);
			seen.set(text, places);
		}
	}
	return [...seen].filter(([, at]) => at.length > 1).map(([text, at]) => ({ text, at }));
}

const FILE_EXTENSIONS = "md|ts|tsx|mjs|json|jsonc|yml|yaml|sql|html|css";

/** The repo paths a text names in backticks (`dir/file.ext`; globs and placeholders are skipped), with their line. */
export function namedPaths(file: TextFile): { line: number; path: string }[] {
	const found: { line: number; path: string }[] = [];
	const pattern = new RegExp(`\`((?:[A-Za-z0-9_.-]+/)+[A-Za-z0-9_.-]+\\.(?:${FILE_EXTENSIONS}))\``, "g");
	for (const [i, line] of file.text.split("\n").entries()) {
		for (const match of line.matchAll(pattern)) {
			const path = match[1];
			if (path !== undefined) found.push({ line: i + 1, path });
		}
	}
	return found;
}

/** The `npm run <name>` commands a text names in backticks, with their line. */
export function namedScripts(file: TextFile): { line: number; name: string }[] {
	const found: { line: number; name: string }[] = [];
	for (const [i, line] of file.text.split("\n").entries()) {
		for (const match of line.matchAll(/npm run ([A-Za-z0-9:_-]+)/g)) {
			const name = match[1];
			if (name !== undefined) found.push({ line: i + 1, name });
		}
	}
	return found;
}

/**
 * Paths that do not exist and scripts that are not defined. A path is looked up from the repo root, from the folder of
 * the file that names it (`dirOf`) and from that folder's `src`, so `docs/x.md`, a sibling `x.md` and `api/x.ts` (as the
 * Worker's guide writes it) all work. `localOnly` names files that exist on a machine but are not committed.
 */
export function brokenRefs(
	file: TextFile,
	exists: (path: string) => boolean,
	scripts: ReadonlySet<string>,
	dirOf: (path: string) => string,
	localOnly: ReadonlySet<string> = new Set(),
): Finding[] {
	const found: Finding[] = [];
	const dir = dirOf(file.path);
	for (const { line, path } of namedPaths(file)) {
		if (localOnly.has(path)) continue;
		const tries = dir === "" ? [path] : [path, `${dir}/${path}`, `${dir}/src/${path}`];
		if (!tries.some((candidate) => exists(candidate)))
			found.push({ path: file.path, line, what: `no file ${path}` });
	}
	for (const { line, name } of namedScripts(file)) {
		if (!scripts.has(name)) found.push({ path: file.path, line, what: `no npm script "${name}"` });
	}
	return found;
}
