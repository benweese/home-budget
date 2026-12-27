/**
 * Verifies the login token Cloudflare Access puts in the `Cf-Access-Jwt-Assertion` header, for deployed
 * environments. Pure of the request: it takes the token, the two settings (`TEAM_DOMAIN`, `POLICY_AUD`) and a key
 * source, and answers with the token's `sub` or nothing. It never says why a token failed.
 *
 * What it checks: the RS256 signature against the keys Access publishes at `<team domain>/cdn-cgi/access/certs`
 * (the key is picked by the token's `kid`; the URL always comes from the setting, never from the token), the issuer
 * (exactly the team domain), the audience (must contain the application's `POLICY_AUD`), and `exp` / `nbf` with a
 * 60 second tolerance. `exp` and a non-empty string `sub` are required. Every other algorithm is refused.
 */

import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

/** The only signature algorithm Access uses. `none`, HS* and every other one are refused. */
const ALGORITHMS = ["RS256"];

/** How far the clock may differ from Access's, in seconds, for `exp` and `nbf`. */
export const CLOCK_TOLERANCE_SECONDS = 60;

/** Keys are kept this long (ms) before the next token triggers a refresh. */
const KEY_CACHE_MS = 10 * 60 * 1000;

/** An unknown `kid` (or a stale cache) refetches the keys at most this often (ms): no fetch storm from bad tokens. */
const KEY_COOLDOWN_MS = 30 * 1000;

/** Give up on the keys request after this long (ms); the sign-in is then refused. */
const KEY_TIMEOUT_MS = 5 * 1000;

/**
 * `https://<name>.cloudflareaccess.com`: https, one label, no path, no port, lowercase. One trailing slash is let
 * through and dropped (it is easy to paste, and used to break every login).
 */
const TEAM_DOMAIN_PATTERN = /^(https:\/\/([a-z0-9-]{1,63})\.cloudflareaccess\.com)\/?$/;

/**
 * The `TEAM_DOMAIN` setting without its trailing slash when it has the right shape, else undefined (a missing or odd
 * value fails closed).
 */
export function parseTeamDomain(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const [, origin, name] = TEAM_DOMAIN_PATTERN.exec(value) ?? [];
	// A DNS label neither starts nor ends with a dash.
	return name !== undefined && !name.startsWith("-") && !name.endsWith("-") ? origin : undefined;
}

/** The `POLICY_AUD` setting when it is a non-blank string, else undefined. */
export function parsePolicyAud(value: unknown): string | undefined {
	return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

const keySources = new Map<string, JWTVerifyGetKey>();

/**
 * The remote key set of a team domain, one per isolate (so the keys are cached between requests). `teamDomain`
 * must already have passed `parseTeamDomain`, which keeps this map to real team domains.
 */
function remoteKeys(teamDomain: string): JWTVerifyGetKey {
	let keys = keySources.get(teamDomain);
	if (keys === undefined) {
		keys = createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`), {
			cacheMaxAge: KEY_CACHE_MS,
			cooldownDuration: KEY_COOLDOWN_MS,
			timeoutDuration: KEY_TIMEOUT_MS,
		});
		keySources.set(teamDomain, keys);
	}
	return keys;
}

/** Forgets the cached keys (tests only: a real isolate keeps them until it ends). */
export function clearKeyCache(): void {
	keySources.clear();
}

/** The two Access settings a token is checked against, plus the key source and clock a test may replace. */
export interface VerifyOptions {
	/** Already checked with `parseTeamDomain`. */
	readonly teamDomain: string;
	/** Already checked with `parsePolicyAud`. */
	readonly policyAud: string;
	/** Where the keys come from. Default: the team domain's published keys, fetched and cached. Tests pass their own. */
	readonly keys?: JWTVerifyGetKey;
	/** The instant "now" for `exp` / `nbf`. Default: the real clock. */
	readonly now?: Date;
}

/**
 * The verified token's `sub`, or undefined for ANY problem: a bad shape, signature, algorithm, issuer, audience,
 * time, key or a keys request that failed. Nothing is thrown and nothing is logged.
 */
export async function verifyAccessToken(token: string, options: VerifyOptions): Promise<string | undefined> {
	try {
		const { payload } = await jwtVerify(token, options.keys ?? remoteKeys(options.teamDomain), {
			algorithms: ALGORITHMS,
			issuer: options.teamDomain,
			audience: options.policyAud,
			clockTolerance: CLOCK_TOLERANCE_SECONDS,
			requiredClaims: ["exp"],
			...(options.now === undefined ? {} : { currentDate: options.now }),
		});
		const sub: unknown = payload.sub;
		return typeof sub === "string" && sub.length > 0 ? sub : undefined;
	} catch {
		return undefined;
	}
}
