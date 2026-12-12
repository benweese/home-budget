/**
 * Is the built app older than the code it was built from? `npm run app:a11y` serves `apps/web/dist`, so after an edit
 * and before a rebuild it checks the OLD page and passes or fails for the wrong reason. `staleReason` is the pure
 * decision; `newestSource` reads the files.
 */
import { readdirSync, statSync } from "node:fs";
import path from "node:path";

/** What the web build is made from, relative to the repo root (a folder is read recursively). */
export const BUILD_INPUTS = [
	"apps/web/src",
	"apps/web/public",
	"apps/web/index.html",
	"apps/web/vite.config.ts",
	"packages/core/src",
	"packages/mocks/src",
	"packages/ui-tokens/src",
	"package-lock.json",
] as const;

const isTestFile = (name: string): boolean => /\.test\.[a-z]+$/.test(name);

/** The newest modification time (ms) of any build input, and which file it was; undefined when there is none. */
export function newestSource(
	root: string,
	inputs: readonly string[] = BUILD_INPUTS,
): { file: string; mtimeMs: number } | undefined {
	let newest: { file: string; mtimeMs: number } | undefined;
	const visit = (absolute: string): void => {
		let info;
		try {
			info = statSync(absolute);
		} catch {
			return;
		}
		if (info.isDirectory()) {
			for (const entry of readdirSync(absolute)) {
				if (entry === "node_modules" || entry === "dist") continue;
				visit(path.join(absolute, entry));
			}
		} else if (
			!isTestFile(path.basename(absolute)) &&
			(newest === undefined || info.mtimeMs > newest.mtimeMs)
		) {
			newest = { file: path.relative(root, absolute), mtimeMs: info.mtimeMs };
		}
	};
	for (const input of inputs) visit(path.join(root, input));
	return newest;
}

/** Why the build can't be trusted, or undefined when it is newer than every input. */
export function staleReason(
	build: { mtimeMs: number } | undefined,
	source: { file: string; mtimeMs: number } | undefined,
): string | undefined {
	if (build === undefined)
		return "there is no build (apps/web/dist/index.html): run `npm run app:build` first";
	if (source !== undefined && source.mtimeMs > build.mtimeMs) {
		return `${source.file} changed after the build was made: run \`npm run app:build\` again`;
	}
	return undefined;
}

/** The build's own time: its index.html (the last file the build writes the page's name into). */
export function buildTime(root: string): { mtimeMs: number } | undefined {
	try {
		return { mtimeMs: statSync(path.join(root, "apps/web/dist/index.html")).mtimeMs };
	} catch {
		return undefined;
	}
}
