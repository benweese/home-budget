/**
 * The web links of a gift (MR-496). Only `http` and `https` addresses with a real host are kept, so nothing else (a script, a mail or file
 * address, a name with a password in it) can ever become a link on the page. Core has no `URL`, so the address is read here.
 */

export const CHRISTMAS_LINKS_MAX = 10;
/** Longest web link a gift may keep (MR-496). */
export const CHRISTMAS_LINK_MAX = 1_000;

const SPACES_OR_UNSAFE = /[\s\p{C}\p{Z}<>"`\\]/u;
// "name:" is a scheme unless what follows is a port ("example.com:8080").
const SCHEME = /^([a-z][a-z0-9+.-]*):(?!\d)/i;
const LABEL = /^[\p{L}\p{N}-]+$/u;

/** "example.com" or "shop.example.org:8080": at least one dot, plain labels and an optional port. */
function isHost(authority: string): boolean {
	const [name = "", port, ...more] = authority.split(":");
	if (more.length > 0 || (port !== undefined && !/^\d{1,5}$/.test(port))) return false;
	const labels = name.split(".");
	return labels.length > 1 && labels.every((label) => LABEL.test(label)) && (labels.at(-1)?.length ?? 0) > 1;
}

const NOT_ONE = "That doesn't look like a web address, like example.com/toy.";
const ONLY_WEB = "Only web addresses that start with http or https can be added.";

function readLink(text: string): { readonly url: string } | { readonly problem: string } {
	if (SPACES_OR_UNSAFE.test(text)) return { problem: NOT_ONE };
	const scheme = SCHEME.exec(text)?.[1]?.toLowerCase();
	if (scheme !== undefined && scheme !== "http" && scheme !== "https") return { problem: ONLY_WEB };
	const whole = scheme === undefined ? `https://${text}` : text;
	// Cut by position, not by one pattern over the whole address, so a long hostile one is read in one pass.
	const protocol = /^https?(?=:\/\/)/i.exec(whole)?.[0];
	if (protocol === undefined) return { problem: NOT_ONE };
	const after = whole.slice(protocol.length + "://".length);
	const end = after.search(/[/?#]/);
	const authority = end === -1 ? after : after.slice(0, end);
	if (!isHost(authority)) return { problem: NOT_ONE };
	const url = `${protocol.toLowerCase()}://${authority.toLowerCase()}${after.slice(authority.length)}`;
	if (url.length > CHRISTMAS_LINK_MAX) {
		return { problem: `Use links of at most ${String(CHRISTMAS_LINK_MAX)} characters.` };
	}
	return { url };
}

/** Reads typed links, one a line (or apart by spaces): each made a full address, repeats dropped. */
export function christmasLinks(
	text: string,
): { readonly links: readonly string[] } | { readonly problem: string } {
	const links: string[] = [];
	for (const part of text.split(/\s+/).filter((p) => p !== "")) {
		const read = readLink(part);
		if ("problem" in read) return read;
		if (!links.includes(read.url)) links.push(read.url);
	}
	if (links.length > CHRISTMAS_LINKS_MAX) {
		return { problem: `Add at most ${String(CHRISTMAS_LINKS_MAX)} links.` };
	}
	return { links };
}

/** The words a link is called by: its host, without "www." or a port. */
export const christmasLinkHost = (url: string): string =>
	(/^https?:\/\/([^/?#:]*)/i.exec(url)?.[1] ?? "link").replace(/^www\./, "");
