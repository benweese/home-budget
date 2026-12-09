# The Discord bot

Budget Bob can answer in your private Discord server. Type a slash command and Bob answers in the channel. Today there are
two commands:

- `/bob question: …` asks Bob anything about the household budget, in plain words.
- `/help` lists what the bot can do (only commands that really exist).

It is **read-only**: nothing you type in Discord can add, move or undo anything. It is **off until you finish the steps
below**: with none of the settings in place, the app does nothing for Discord and the address answers "not found".

The decisions behind it are in [ADR 0026](./adr/0026-discord-bot-over-http-interactions). The short alert messages that
already post to a channel (ADR 0024, [Discord alerts](./ops-runbook#discord-alerts-optional)) are a separate thing and keep
working as they are.

## How it works, in plain words

- **Discord calls the app, not the other way round.** When someone uses `/bob`, Discord sends a signed web request to one
  address on the app: `https://<app host>/api/discord/interactions`. The app answers it. There is no bot "logged in" and
  waiting, so nothing runs when nobody is asking.
- **Slow answers are posted after a short "Bob is thinking…".** Discord wants a first reply within three seconds. Bob can
  take longer, so the app replies "thinking" at once and fills in the answer when it has it. This uses a one-time address
  Discord hands over with the question, so the bot needs no password of its own for it.
- **One server only.** The app answers only the server whose ID you give it. Another server, or a direct message to the bot,
  gets one short line ("This bot only works in the household's server.") and no data.
- **Anyone in that server can ask.** The server is private (only you and your partner), so the app does not try to tell you
  apart. Every question is asked as "the household", with the **Member's view**: private envelopes stay hidden, and nothing
  admin-only (the trust account, job health, Reconcile, Settings) is shown. If you ever invite a third person to the server,
  they can ask the same questions. Keep it private.
- **Replies are public in the channel, and may contain real amounts.** That is by design, because the server is private.
  Error lines (a wrong server, a question that is too long) are shown only to the person who asked. A reply never pings
  anyone, even if the text contains `@everyone`.

## Why the endpoint is public, and what protects it

Everything else in the app is behind Cloudflare Access (a login). Discord cannot log in, so the one address Discord calls
must be open to the internet: `POST /api/discord/interactions`. Opening it is safe because the app checks, in this order,
before it does anything:

1. **The bot is switched on at all** (`DISCORD_PUBLIC_KEY` is set). If not, the answer is a plain "not found", the same as for
   an address that doesn't exist.
2. **Discord's signature.** Every request from Discord is signed with a secret only Discord has; the app checks it with
   your app's public key, and refuses anything older than five minutes (so an old recording is useless; a copy replayed inside those five minutes can only
   ask Bob the same read-only question again, which counts against Bob's daily limit). A request
   without a good signature gets a bare "not allowed" and nothing is read from it.
3. **The server.** Even a real Discord request is answered only if it came from your server.

Nothing else is opened. The rest of `/api/*` stays behind Access.

## Set it up (once, about 30 minutes)

Discord's and Cloudflare's menu names below are from their help pages and may differ a little on your screen. You need the
server's owner (you), a computer, and access to the Cloudflare dashboard.

### 1. Make the Discord app

1. Go to <https://discord.com/developers/applications> and sign in.
2. Click **New Application**, name it "Budget Bob", accept the terms, **Create**.
3. On **General Information**, copy two things into a note for now:
   - **Application ID** (a long number).
   - **Public Key** (64 letters and digits). It is not secret, but the app needs it.
4. Click **Bot** in the left menu.
   - Click **Reset Token**, confirm, and copy the token once (Discord never shows it again). It is used **only** in step 6 to
     register the commands; the app never has it.
   - Turn **off** "Public Bot", so nobody else can add your bot to their server.
5. Click **OAuth2** in the left menu, then **URL Generator**.
   - Under **Scopes** tick `applications.commands` and `bot`. The `bot` scope is needed because the command registration call in
     step 6 and a server's own commands only work for a bot that is in that server. This is from Discord's documentation and was
     **not verified against a live Discord**.
   - Under **Bot Permissions** tick **Send Messages** and **View Channels**. Nothing else.
   - Copy the **Generated URL** at the bottom, open it in your browser, choose your **private server**, and **Authorize**.
6. Get your server's ID. In Discord: **User Settings** (the gear), **Advanced**, turn on **Developer Mode**. Then right-click
   the server's icon and choose **Copy Server ID**.

### 2. Give the app the three settings

These are Worker **secrets** (never put them in a file or a chat). From `apps/worker`, one at a time; each command asks you to
paste the value and shows nothing as you do. The real app's config is `wrangler.prod.generated.jsonc`
(`wrangler.generated.jsonc` is the demo's: don't use that one):

```sh
npx wrangler secret put DISCORD_PUBLIC_KEY -c wrangler.prod.generated.jsonc
npx wrangler secret put DISCORD_APP_ID -c wrangler.prod.generated.jsonc
npx wrangler secret put DISCORD_GUILD_ID -c wrangler.prod.generated.jsonc
```

Paste the Public Key, the Application ID and the Server ID in that order, with no spaces or new lines before or after the
value (the app trims them, but a stray character in the middle of a value breaks it). Check with
`npx wrangler secret list -c wrangler.prod.generated.jsonc`: it names all three.

### 3. Deploy the version that has the bot

The bot's code has to be live before Discord can check the address. Deploy as usual ([Deploying](./deploy#deploy-from-github)).
Already deployed? A secret change takes effect on its own; no redeploy is needed.

### 4. Let Discord through Cloudflare Access

The real app sits behind Access, which would answer Discord with a login page. Add a second Access application for just the
one path, with a **Bypass** policy. The menu names below are from Cloudflare's current documentation; they were **not
verified on a live dashboard**, so if one differs, look for the same idea (a self-hosted application for one hostname and
path, with a Bypass action for Everyone).

1. Open <https://one.dash.cloudflare.com> and pick your account.
2. **Zero Trust**, then **Access controls**, then **Applications**, then **Create new application**.
3. Choose **Self-hosted and private**, then **Add public hostname**.
4. **Domain**: the app's hostname. **Path**: `api/discord/interactions` (exactly this, no `*`). Cloudflare's documentation
   shows the same thing as one value, `<app host>/api/discord/interactions`.
5. Name it "Budget Bob Discord".
6. **Access policies**: create a new policy. **Action: Bypass**. Rule type **Include**, selector **Everyone**. Save it and add it
   to this application. (A Bypass policy can't use identity rules such as an email, which is expected.)
7. Save the application.

Why this doesn't open the rest of the app: Cloudflare applies the rule of the **most specific** path. The new application
covers only `/api/discord/interactions`; every other address still falls under your existing application's Allow rule.
Check it:

- ✅ `curl -i -X POST https://<app host>/api/discord/interactions` answers `401` with a small JSON body (the app's own
  "not allowed", not a Cloudflare login page). If you get a login page or a redirect, the bypass isn't in place yet.
- ✅ `curl -i -X POST https://<app host>/api/discord/interactions/x` still goes to the Access login (a redirect or a login
  page, not the app's `401`). If it answers like the first check, the bypass is wider than the one path: fix it before going on.
- ✅ Any other address, for example `https://<app host>/api/me`, still goes to the login as before.

### 5. Tell Discord the address

1. Back on <https://discord.com/developers/applications>, open the app, **General Information**.
2. Paste `https://<app host>/api/discord/interactions` into **Interactions Endpoint URL** and **Save Changes**.
3. Discord sends a test request straight away. ✅ It saves with no error. (If it says the URL "could not be verified", see
   below.)

### 6. Add the commands to your server

From the repository root, on your computer. The first line reads the bot token without showing it:

```sh
read -rs DISCORD_BOT_TOKEN && export DISCORD_BOT_TOKEN
export DISCORD_APP_ID=<Application ID> DISCORD_GUILD_ID=<Server ID>
npm run discord:register -w @home-budget/worker
unset DISCORD_BOT_TOKEN
```

✅ It prints "Registered 2 commands on the server: /bob, /help." and nothing else (it never prints the token). Run it again
whenever a command is added or changed. The commands are registered for your one server only, so they show up at once.

### 7. Try it

In a channel of your server:

1. Type `/help`. ✅ A list of the commands appears.
2. Type `/bob`, choose it, type a question such as "How are we doing this week?", and send. ✅ "Budget Bob is thinking…", then
   the answer. (Until the in-app Bob is switched on, the answer is "Bob isn't switched on yet.")

## Turn it off

- Quickest: `npx wrangler secret delete DISCORD_PUBLIC_KEY -c wrangler.prod.generated.jsonc`. The address answers "not found"
  again and nothing in Discord works.
- Fully: also delete the Access application from step 4, clear the Interactions Endpoint URL in the Discord portal, and kick
  the bot from the server.

If the token ever leaks (or you pasted it somewhere you shouldn't have), click **Reset Token** on the Bot tab. The app doesn't
hold it, so nothing else changes.

## If something goes wrong

- **"The specified interactions endpoint url could not be verified" when saving the address.** Discord's test failed. Check, in
  order: the three secrets are set (`wrangler secret list`); the version with the bot is deployed; the **Public Key** you pasted
  is the one on **General Information** (not the token, not the Application ID); the Access bypass (step 4) is in place, and the
  `curl` check there answers `401` rather than a login page; the address has no typo or trailing slash. Setting a secret again
  fixes a wrongly pasted one.
- **The commands don't appear.** Run `npm run discord:register` again and read what it prints. A `403` means the bot isn't in the
  server yet (open the invite link from step 1 again). A `404` means the Application ID or Server ID is wrong. Then restart
  Discord (Ctrl+R or Cmd+R) or type `/` and wait a moment: the list is cached for a short time.
- **"The application did not respond" (or the message stays on "thinking").** The app didn't answer in time or couldn't post the
  answer (if Bob itself fails, the message says so instead). Discord's own errors on the post are retried once. Try again in a minute. If it keeps happening, check the Worker's logs in Cloudflare for errors, and that
  `DISCORD_APP_ID` is the Application ID (the answer is posted to an address built from it).
- **"This bot only works in the household's server."** The command came from a different server (or a direct message), or
  `DISCORD_GUILD_ID` is wrong or unset. Check it against **Copy Server ID** (step 1).
- **"The bot isn't fully set up yet."** `DISCORD_APP_ID` is missing or isn't a number.
- **Nothing happens at all.** A missing `DISCORD_PUBLIC_KEY` turns the whole bot off on purpose. Check `wrangler secret list`.

## Developers

- Code: `apps/worker/src/discord/` (`verify.ts` the signature check, `interactions.ts` the replies and the server check,
  `commands.ts` the handlers, `definitions.ts` the command list the registration script sends, `ask-bob.ts` the bridge to Bob,
  `follow-up.ts` the "thinking" follow-up), the route `src/api/routes/discord.ts`, the registration script
  `scripts/discord-register.mjs`.
- To add a command: add it to `definitions.ts` (with its `/help` line) and a handler in `commands.ts` (a test checks they
  match), then run `discord:register`. Every command is read-only and answers the Member's view.
- Tests sign requests with a key pair made in the test: no real key, token or id is anywhere in the repository.
- Discord's own references: <https://discord.com/developers/docs/interactions/overview>,
  `/interactions/receiving-and-responding` and `/interactions/application-commands` under the same address.
