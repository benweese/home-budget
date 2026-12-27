/**
 * What every request carries: the Worker's bindings, and the facts the middleware work out once (who is asking,
 * what "now" is) so no route recomputes them.
 */

import type { IsoDate } from "@home-budget/core";
import type { BackupBucket, BackupDb } from "../backup/types.ts";
import type { BobAi } from "../bob/ai.ts";
import type { Db, Role } from "../db/index.ts";

/** Reading back one stored object (an `R2Bucket` fits). */
export interface StoredFiles {
	get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
}

/**
 * The Worker's bindings. `AUTH_MODE` and `NOW_OVERRIDE` are local-development switches, set in `wrangler.jsonc`'s
 * `vars` and the test config only: with anything else (or nothing) the login must be a real, verified Access token
 * and the clock override is rejected. Production and demo configs are generated elsewhere and leave both out; they set
 * `TEAM_DOMAIN` and `POLICY_AUD` instead.
 */
export interface Bindings {
	/** The database. `BackupDb` is the part the backup calls (a `D1Database` has it already); naming it here keeps the front end's type check of these types, which has no Workers globals, working. */
	readonly DB: D1Database & BackupDb;
	/** The private R2 bucket: the nightly backup writes to it (`src/backup/`), and receipt files live under `receipts/` in it. Missing → the backup job fails (nothing is written) and no receipt file can be kept. */
	readonly BACKUPS?: (BackupBucket & StoredFiles) | undefined;
	/** The backup's encryption key: 32 random bytes in base64, a Worker secret (never a plain variable, never in a config file). Missing or bad → the backup job fails. */
	readonly BACKUP_KEY?: string | undefined;
	/** `stub` accepts an unsigned dev token (see `auth.ts`). Anything else (or nothing) verifies the real Access token. */
	readonly AUTH_MODE?: string | undefined;
	/** The Cloudflare Access team domain, `https://<name>.cloudflareaccess.com`: the token's issuer and where its keys are. Missing or malformed → every sign-in refused. */
	readonly TEAM_DOMAIN?: string | undefined;
	/** The Access application's audience tag. The token's `aud` must contain it. Missing → every sign-in refused. */
	readonly POLICY_AUD?: string | undefined;
	/** `allowed` lets a request set the server's clock with the `X-Now` header (see `clock.ts`). */
	readonly NOW_OVERRIDE?: string | undefined;
	/**
	 * A Worker secret (`wrangler secret put SETTINGS_KEY`): 32 random bytes in base64 that encrypts the SimpleFIN access URL in
	 * Settings. Never a var, never in a config file or a log. Missing or unusable → the SimpleFIN page refuses to save.
	 */
	readonly SETTINGS_KEY?: string | undefined;
	/**
	 * A Worker secret (`wrangler secret put DISCORD_WEBHOOK_URL`): the address of a Discord channel webhook that job notices and
	 * crash alerts are posted to (`notify/`). Anyone who has it can post to the channel: never a var, never in a config file, a log
	 * or an answer. Missing or not a Discord webhook address → nothing is posted, nothing else changes.
	 */
	readonly DISCORD_WEBHOOK_URL?: string | undefined;
	/** Workers AI, bound as `AI` in the generated demo and production configs (never the public demo, never the local one: it needs a login to run). Missing → Bob answers only the suggested questions (`src/bob/`). */
	readonly AI?: BobAi | undefined;
	/** Optional: Bob's daily neuron cap as a plain whole number. Missing or odd → the default (`src/bob/neurons.ts`). */
	readonly BOB_DAILY_NEURON_CAP?: string | undefined;
	/**
	 * A Worker secret (`wrangler secret put BILL_EMAIL_ALLOWLIST`): the household addresses (comma-separated) whose forwarded bills the
	 * `email()` handler reads (`email/`). The envelope sender must match one exactly. Never a var, never in a config file, a log, a test
	 * or an answer. Missing or empty → the email handler is off and reads nothing.
	 */
	readonly BILL_EMAIL_ALLOWLIST?: string | undefined;
	/**
	 * A Worker secret (`wrangler secret put CANARY_TOKENS`): made-up tripwire strings, comma-separated, 8 characters or more each. If one is
	 * in what Bob is about to send to the model, the call is not made and a high flag is raised (`bob/canary.ts`, MR-246). Never a var,
	 * never in a config file, a log, a test or an answer. Missing or empty → the guard does nothing.
	 */
	readonly CANARY_TOKENS?: string | undefined;
	/**
	 * A Worker secret (`wrangler secret put DISCORD_PUBLIC_KEY`): the Discord app's public key (64 hex characters, from its General
	 * Information page). It checks the signature on every request to `POST /api/discord/interactions` (`discord/verify.ts`); it
	 * can't sign anything. Never a var, never in a config file, a log or an answer. Missing → that route is a plain 404 (the bot is off).
	 */
	readonly DISCORD_PUBLIC_KEY?: string | undefined;
	/**
	 * A Worker secret (`wrangler secret put DISCORD_APP_ID`): the Discord app's Application ID. It builds the address a slow
	 * answer is posted to (`discord/follow-up.ts`). Never a var, never in a config file, a log or an answer. Missing or not an id →
	 * a command that needs a slow answer says the bot isn't set up.
	 */
	readonly DISCORD_APP_ID?: string | undefined;
	/**
	 * A Worker secret (`wrangler secret put DISCORD_GUILD_ID`): the one Discord server (guild) the bot answers in. An interaction
	 * from any other server, or a direct message, gets one short line and no data. Never a var, never in a config file, a log or an
	 * answer. Missing or not an id → the bot answers nobody.
	 */
	readonly DISCORD_GUILD_ID?: string | undefined;
	/**
	 * A Worker secret (`wrangler secret put BUG_REPORT_TOKEN`): a fine-grained GitHub token with Issues: Read and write on ONE repository,
	 * which files the issue for "Report a problem" and Discord's `/bug` (`bug-report/file.ts`, the only reader). Never a var, never in a
	 * config file, a log or an answer. Missing or not a token → reporting is off (the page says so; nothing is sent).
	 */
	readonly BUG_REPORT_TOKEN?: string | undefined;
	/**
	 * A Worker secret (`wrangler secret put BUG_REPORT_REPO`): `<owner>/<repo>`, the repository the issues go to. A secret and not a
	 * var because it names a private repository and no file here may. Missing or malformed → reporting is off.
	 */
	readonly BUG_REPORT_REPO?: string | undefined;
}

/** The signed-in person. */
export interface Viewer {
	readonly id: string;
	readonly name: string;
	readonly role: Role;
}

/** The request's "now": the instant, and the household calendar day it falls on. */
export interface Clock {
	readonly now: Date;
	readonly today: IsoDate;
	/** The household time zone (the `time_zone` setting in force). */
	readonly timeZone: string;
	/** True when the `X-Now` header set it. */
	readonly overridden: boolean;
}

/** What the middleware works out once per request and routes read with `c.get`. */
export interface Variables {
	db: Db;
	viewer: Viewer;
	clock: Clock;
	/** The instant an accepted `X-Now` header named; undefined when the request had none. */
	nowOverride: Date | undefined;
}

/** The Hono types of this app: every router and middleware is typed with it. */
export interface AppEnv {
	Bindings: Bindings;
	Variables: Variables;
}
