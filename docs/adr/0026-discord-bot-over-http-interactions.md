# 0026. A Discord bot over HTTP interactions: one server, read-only, the Member's view

- **Status:** Accepted
- **Date:** 2026-12-09

## Context

ADR 0024 put one-way alerts in Discord through a channel webhook and said a chat or a button "would be a new decision". The
household now wants to ask Budget Bob questions from the Discord server it already uses, as well as in the app. That server is
private: only the two adults are in it, so there is no one to keep apart.

## Decision

- **HTTP interactions, not a gateway bot.** Discord calls one address on the Worker (`POST /api/discord/interactions`) for each
  slash command. There is no long-lived connection, no library and nothing running while nobody asks, which fits a Worker.
- **One server.** The Worker answers only the guild named by the `DISCORD_GUILD_ID` secret. Any other server, a direct message
  or an unset guild gets one short private line and no data. Commands are registered as guild commands on that server, never
  global.
- **Anyone in that server may ask.** No per-person linking, allowlist, link codes or migration: the server's own membership is
  the gate (the server is private; the app says to keep it that way).
- **The Member's view, read-only.** Discord has no logins, so every question is asked as one made-up household member
  (`discord-household`, role member): private envelopes masked, nothing admin-only (trust account, job health, Reconcile,
  Settings). No command writes anything: no add, move or undo.
- **Questions about the numbers answer at once.** `/balance`, `/spend`, `/envelopes` and `/funds` read the household's rows, run
  core's own view models and checks on the same snapshots the pages read (as the made-up Member), and reply in the first
  response (type 4, no deferral). The figures and the Yes / No / Ask words are core's; the Worker only formats them and parses
  the dollars typed after `/spend`. `/spend` checks only: it never offers or does an Add it or a pull.
- **Real amounts may appear** in replies, which are public in the channel (the server is private). Errors and refusals that
  can be known before Discord is answered are private to the asker. Every reply sets `allowed_mentions: { parse: [] }`.
- **Private envelopes are left out of the number lists, and private bills are redacted in the brief** (household decisions, 2026-12-09). `/envelopes` and `/funds` and the brief's envelope and fund lines list no private envelope, not even as "Private" with its amounts, and they can't be named or picked in `/spend`. The brief's "Coming up (and overdue)" list keeps a private planned line in its place as "a private bill (amount hidden)" (date and overdue day kept, no name, tag, amount or paycheck mark: the line is built without them).
- **Three Worker secrets, no bot token in the Worker.** `DISCORD_PUBLIC_KEY` (verifies Discord's signature), `DISCORD_APP_ID`
  and `DISCORD_GUILD_ID`. Each is read in one place (a source test says so), never logged and never in an answer. With no public
  key the route is a plain 404 and the bot is off. The bot token is used by hand, once, only to register commands
  (`npm run discord:register`), and stays on the owner's computer.
- **A slow answer is a deferred reply plus one follow-up.** The Worker answers type 5 ("thinking") at once and, through
  `waitUntil`, edits that message with the interaction's own token (valid 15 minutes). That needs no bot token. A follow-up has
  one 5 second limit, never throws and never logs. If Bob's work fails, the message says so instead of staying "thinking…". A 429
  or 5xx from Discord is tried once more, within that limit, unless `Retry-After` is over one second.
- **A morning brief goes to the channel through the existing webhook.** One message a day (the first hourly tick from 07:00
  household time, given up at noon), with real amounts, built from the same Member's-view snapshots as the commands. It needs no
  bot token, no direct message, no migration and no Setting: it is on whenever `DISCORD_WEBHOOK_URL` is set, remembered by an
  audit line `daily-brief@<date>` written only after Discord took it. The older job notices stay words and counts.
- **The route is public, and the guards are the app's own.** Discord can't carry a Cloudflare Access login, so Access gets a
  Bypass application for exactly that one path. The guards, in order: the key is set (else 404); the Ed25519 signature over
  timestamp and raw body verifies and the timestamp is within five minutes (else 401, nothing parsed); the guild matches. It is
  listed `public` in `API_ROUTES`.

## Rejected

- **Linking a Discord account to a person** (a code typed in the app, a mapping table). It would give per-person private
  envelopes and the Admin's view in Discord, but the server holds only the two adults in the household, so the cost (a migration,
  a link flow, an admin surface) buys nothing now. If the server ever has a third person, this is the decision to revisit.
- **Direct messages.** They would need a bot token in the Worker and a mapping from a person to a Discord user, and they split
  alerts into private and shared. All alerts stay in the server's channels through the webhook.
- **A bot token in the Worker for follow-ups.** The interaction token already allows editing the reply for 15 minutes, so a
  token that can act as the bot everywhere would be an unneeded secret.
- **A gateway (websocket) bot.** It needs something always running; a Worker is not that.

## Consequences

- Anyone who gets into the server can read the household's numbers through the bot. The server's privacy is now part of the
  app's security; the setup doc says so.
- The Interactions Endpoint URL has to be reachable from the internet, which adds a second Access application with a Bypass
  policy for one path. If someone widens that path, the rest of the app is exposed: the setup doc has a check for it.
- A secret leak is contained: the public key can only verify, the app and server ids are not credentials, and the bot token is
  never in the Worker.
- Discord (a third party) sees the questions asked and Bob's answers, including amounts.
- A real signed request can be replayed inside its five-minute window. The bot is read-only and each replay is one more Bob
  question, which Bob's shared daily cap absorbs, so the worst case is a used-up allowance.
