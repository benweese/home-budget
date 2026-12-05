import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const root = resolve(import.meta.dirname, "..");
export const read = (file: string): string => readFileSync(resolve(root, file), "utf8");
/**
 * A page with its whitespace squeezed (runs to one space, none between tags or before a closing bracket), so
 * the checks read the markup, not how Prettier happened to wrap it.
 */
export const readHtml = (file: string): string =>
	read(file).replace(/\s+/g, " ").replace(/ >/g, ">").replace(/> </g, "><").replace(/ \/>/g, "/>");
/** The two pages, as written (before the build fills in the demo's address). */
export const PAGES = ["index.html", "404.html"] as const;

/** The text between two markers (the first `from`, then the next `to` after it), or "" if either is missing. */
export function between(text: string, from: string, to: string): string {
	const start = text.indexOf(from);
	if (start < 0) return "";
	const end = text.indexOf(to, start + from.length);
	return end < 0 ? "" : text.slice(start + from.length, end);
}

/** "$1,234.50" or "−$86.40" (also "-$86.40", "+$2,400.00") to integer cents. Money is never a float here. */
export function cents(text: string): number {
	const t = text.trim();
	const negative = t.startsWith("-") || t.startsWith("−");
	const digits = t
		.replace(/^[+\-−]/, "")
		.replaceAll("$", "")
		.replaceAll(",", "");
	if (!/^\d+\.\d{2}$/.test(digits) || !t.includes("$")) throw new Error(`not an amount: "${text}"`);
	const value = Number(digits.replace(".", ""));
	return negative ? -value : value;
}
