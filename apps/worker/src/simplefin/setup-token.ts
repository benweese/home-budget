/**
 * Reading what the person pastes, and checking every address before the Worker fetches it.
 *
 * A SimpleFIN setup token is the Base64 text of a claim URL (SimpleFIN protocol, section 3). Because that URL comes from
 * pasted text, it is untrusted: before anything is fetched it must be a plain `https` address with no credentials, no
 * port, and a host name that looks like a real public one (never an IP address, `localhost`, a one-word or private
 * name). The Worker never fetches `http`. A name that merely resolves to something private is not caught here (DNS is
 * not looked up); a Worker's `fetch` cannot reach a private network, which is what covers that (docs/security).
 */

import { fromBase64 } from "./sealed.ts";

/** A real token is about 100 characters; a bigger paste is not one. */
export const MAX_TOKEN_CHARS = 2048;
const MAX_URL_CHARS = 2048;

/** Names that only mean something on a private network, as a last label. */
const PRIVATE_SUFFIXES: ReadonlySet<string> = new Set([
	"local",
	"localhost",
	"internal",
	"intranet",
	"lan",
	"home",
	"corp",
	"private",
	"arpa",
	"invalid",
	"test",
	"example",
	"localdomain",
	"svc",
	"onion",
]);

const LABEL_CHARS = /^[a-z0-9-]+$/;
const LAST_LABEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** One DNS label: 1 to 63 letters, digits or dashes, not starting or ending with a dash. */
const isLabel = (label: string): boolean =>
	label.length >= 1 &&
	label.length <= 63 &&
	LABEL_CHARS.test(label) &&
	!label.startsWith("-") &&
	!label.endsWith("-");

/** True for a host name that looks like a real public one (as `URL` writes it: lower case, an IPv4 address in dotted form). */
export function isPublicHostName(host: string): boolean {
	if (host.length === 0 || host.length > 253) return false;
	const labels = host.split(".");
	if (labels.length < 2 || !labels.every(isLabel)) return false;
	const last = labels.at(-1) ?? "";
	return LAST_LABEL.test(last) && !PRIVATE_SUFFIXES.has(last);
}

/**
 * True when the Worker may fetch this address: `https`, a public-looking host, no credentials, no port. (Credentials are
 * checked apart: an access URL carries them and is split before use; see {@link splitAccessUrl}.)
 */
function isFetchableAddress(url: URL): boolean {
	return (
		url.protocol === "https:" &&
		url.port === "" &&
		url.href.length <= MAX_URL_CHARS &&
		isPublicHostName(url.hostname)
	);
}

/** The claim address inside a pasted setup token, or why it is refused. */
export type TokenOutcome =
	| { readonly ok: true; readonly claimUrl: string }
	| { readonly ok: false; readonly reason: "bad-token" | "bad-host" };

const TOKEN_CHARS = /^[A-Za-z0-9+/_-]+={0,2}$/;

const parsedUrl = (text: string): URL | undefined => {
	try {
		return new URL(text);
	} catch {
		return undefined;
	}
};

/**
 * The claim URL inside a pasted setup token. Spaces and line breaks (from copying) are ignored, and the URL-safe
 * Base64 alphabet and missing padding are accepted. `bad-token` is anything that isn't Base64 text of a URL;
 * `bad-host` is a URL the Worker must not fetch.
 */
export function parseSetupToken(raw: string): TokenOutcome {
	const compact = raw.replace(/\s+/g, "");
	if (compact.length === 0 || compact.length > MAX_TOKEN_CHARS || !TOKEN_CHARS.test(compact)) {
		return { ok: false, reason: "bad-token" };
	}
	const standard = compact.replaceAll("-", "+").replaceAll("_", "/");
	const bytes = fromBase64(standard.padEnd(Math.ceil(standard.length / 4) * 4, "="));
	if (bytes === undefined) return { ok: false, reason: "bad-token" };
	let decoded: string;
	try {
		decoded = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
	} catch {
		return { ok: false, reason: "bad-token" };
	}
	const url = parsedUrl(decoded.trim());
	if (url === undefined) return { ok: false, reason: "bad-token" };
	if (!isFetchableAddress(url) || url.username !== "" || url.password !== "") {
		return { ok: false, reason: "bad-host" };
	}
	return { ok: true, claimUrl: url.href };
}

/** An access URL taken apart for use: the address with no credentials in it, and the `Authorization` header value. */
export interface AccessParts {
	readonly url: string;
	readonly authorization: string;
}

const utf8Base64 = (text: string): string => {
	let binary = "";
	for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
	return btoa(binary);
};

const decodePart = (part: string): string | undefined => {
	try {
		return decodeURIComponent(part);
	} catch {
		return undefined;
	}
};

/**
 * Splits an access URL (`https://<user>:<password>@<host>/<path>`) into an address and a Basic `Authorization` header.
 * Every request to the bank bridge sends the header and the address alone: credentials are never put in a request's URL.
 * Undefined when it isn't an address the Worker may fetch or has no user name and password.
 */
export function splitAccessUrl(text: string): AccessParts | undefined {
	const url = parsedUrl(text.trim());
	if (url === undefined || !isFetchableAddress(url)) return undefined;
	const user = decodePart(url.username);
	const password = decodePart(url.password);
	if (user === undefined || password === undefined || user === "" || password === "") return undefined;
	const bare = new URL(url.href);
	bare.username = "";
	bare.password = "";
	return { url: bare.href.replace(/\/$/, ""), authorization: `Basic ${utf8Base64(`${user}:${password}`)}` };
}
