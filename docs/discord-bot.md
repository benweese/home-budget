# The Discord bot

Budget Bob can answer in your private Discord server. Type a slash command and Bob answers in the channel. Today there are
these commands (see [What you can ask](#what-you-can-ask) for an example of each reply):

- `/bob question: …` asks Bob anything about the household budget, in plain words. **Bob answers every question the app's Ask Bob page does,
  for everyone** (balances, funds, the coming bills, why the tightest day is low, envelopes, payday and the spend check), always on
  the Member's view below.
- `/balance` says what checking has today, when the bank last updated, and the next payday.
- `/bill name: … amount: …` sets what a bill will be this time: the amount of the bill's **next planned date**, the same as "Edit this one" on the Lynx Ledger (MR-258). It never changes the recurring amount. The reply says what was set and for which day, and that **Put it back** on the Lynx Ledger undoes it. It is the one command that writes, so the Discord user must be one of the two people the Settings name; anyone else is told so privately and nothing is saved. A name that fits two bills is asked about, and a name that fits none is said so, privately.
- `/spend amount: … [envelope: …] [tax: …] [place: …]` answers "can we spend this?" the way the Can I spend this? page does, with the sales tax of the household's default place (or the place you pick) added unless you pick "No sales tax on this".
- `/envelopes` shows what is left in each open envelope this week.
- `/funds` shows what is in each fund and what savings owes checking, and for a fund with a goal where it stands against it (MR-320).
- `/recap [month] [who]` sets a month against the six before it (see [The monthly recap](#the-monthly-recap)).
- `/bug text: …` reports a problem with the app: it is logged as a GitHub issue and the reply says its number (see [Report a problem](./report-a-problem.md); it does nothing until the bug reporter is set up, and says so).
- `/help` lists what the bot can do (only commands that really exist).

Bob also posts on his own: the [morning brief](#the-morning-brief), the [low-balance alert](#the-low-balance-alert), the
[monthly recap](#the-monthly-recap), [reminders](./reminders) that came due and the
[job notices](./ops-runbook#discord-alerts-optional).

Only `/bill` saves something as soon as you send it (and `/bug` files an issue). The number commands only read, and `/bob`
can only _suggest_ a charge or a savings plan, which is saved only when the person it was made for presses **Confirm** (see "Bob's suggestions and their buttons"). It is **off until you finish the steps
below**: with none of the settings in place, the app does nothing for Discord and the address answers "not found".

The decisions behind it are in [ADR 0026](./adr/0026-discord-bot-over-http-interactions). The short alert messages that
already post to a channel (ADR 0024, [Discord alerts](./ops-runbook#discord-alerts-optional)) are a separate thing and keep
working as they are.

## What you can ask

Every number command answers at once (no "thinking…"), in the channel, from the same numbers the app shows the
**Member** (the partner's view): **a private envelope shows its amounts but never its name** (it is only "Private", the way the
app shows the other person; the household's final rule, 2026-12-09), and nothing admin-only is shown. Discord has no logins, so the bot treats everyone as nobody in particular: **any
private envelope can't be picked in Discord (the viewer is nobody)**, not even your own. The examples below are the made-up Addams household on a Thursday morning.

**Who sees what.** Discord and the app say the same numbers: a question asked here is answered from the same Member's snapshots the app gives
the partner, so the two never disagree (`apps/worker/test/bob/everyone.test.ts` checks `/balance`, `/envelopes` and `/funds` against Bob).

| Thing                                                                                 | In the app (admin) | In the app (Member) | In Discord (`/bob`, `/balance`, `/envelopes`, `/funds`, `/spend`, the morning brief) |
| ------------------------------------------------------------------------------------- | ------------------ | ------------------- | ------------------------------------------------------------------------------------ |
| Balances, funds, bills, the tightest day and why, paydays, envelopes                  | yes                | yes                 | yes                                                                                  |
| Another person's private envelope or Private transaction                              | amount only        | amount only         | amount only (it is "Private", never named, and has no dates)                         |
| Your own private envelope, by name                                                    | yes                | yes                 | no (the viewer is nobody in particular)                                              |
| Bank-pull state, reconcile, Settings (but the cushion), aliases, cards, trust account | admin pages only   | no                  | no (never in a reply, a brief or a Bob answer)                                       |

**`/balance`**

```text
Checking today: $4,395.00
In the bank: $4,821.50
Updated today, 9:00 AM.
Next payday: Fri, Dec 4 ($3,100.00)
Lowest it gets: $4,395.00 on Thu, Dec 3.
```

"Checking today" is the same figure as the dashboard's tile (the bank's balance less what hasn't posted yet and the
money held back for envelopes). When the numbers may be out of date (the same rule as the Partner page), the first line is
"Numbers may be out of date — ask Gomez." and "Updated" says when the bank was last read. If the bank hasn't reported
checking yet, the reply says so. There is no "left to spend today" figure in the app, so the bot doesn't invent one.

**`/spend amount: 12.50`** and **`/spend amount: 12.50 envelope: groceries`**

```text
Can we spend $12.50 from Groceries?
**Yes.** Groceries: $115.10 left after this.
This only checks. Nothing was added.
```

```text
Can we spend $5,000.00?
**No.** Not right now. It would leave the account too low while the mortgage money is locked. Next payday is Fri, Dec 4.
This only checks. Nothing was added.
```

**Sales tax (MR-182).** The sales tax of the household's default place is added to the amount before it is checked, so the reply has a line
under the question with the three numbers (`$12.50 plus $0.91 sales tax (7.25%) is $13.41.`) and the answer is about the total. The
optional `tax` choice is **Add sales tax (the usual)** or **No sales tax on this**; left out it is the usual, and the reply then says
`No sales tax on this, so it stays $12.50.` The optional `place` choice lists the places of core's table (at most 25 choices; there are
four), so `/spend amount:12.50 place:Omaha, NE` works the tax at that place and says `(7% in Omaha, NE)`; the place is named only when it
is not the household's default. A household set to "No sales tax added" has no tax line at all.

A plain typed question to `/bob` ("can I spend $12.50 on groceries in Omaha, no tax?") is answered the same way, from the app's own spend check
with no model and no cost (see [bob.md](bob.md#a-plain-can-i-spend-question-with-no-model)).

The answer (Yes, No, Ask Gomez (the admin), Unknown, or Over the envelope) and its reason are the Can I spend this? page's own words
for today, never worked out again here. The amount is dollars with at most two decimals (`12`, `12.5`, `12.50`, `1,000.50`);
commas only go between groups of three digits (`12,50` is refused, not read as 1,250), and a negative, zero, too many decimals
or more than $10,000,000.00 is refused. The envelope is its name (any case, a curly apostrophe is the same as a straight one)
or its `#tag`; one that isn't there, or is a private envelope, gets a private "I couldn't find an envelope called …" with the
names you can pick, one per line. What you typed is shown back on one line, cut to 60 characters, and any text that Discord
would turn into bold, a link or a ping (`*`, `_`, `[`, `@` and so on) is shown as written. An envelope left blank or only spaces
means no envelope. **It never adds anything**: if the answer is "Over the envelope", the app offers to pull money from another
envelope and the bot says to do that in the app.

**`/envelopes`**

```text
What's left in each open envelope (week of Tue, Dec 1):
• Eating out: $48.50 left (of $75.00)
• Groceries: $127.60 left (of $245.00)
• Shopping: $58.00 left (of $70.00)
• Uncle Fester's gift: $250.00 left (of $250.00, through Sun, Jan 31)
• Private: $271.00 left (of $400.00)
```

**`/funds`**

```text
What's in each fund, and what savings owes checking:
• Uncle Fester's gift: Started with $250.00, $250.00 left, Owed to checking $0.00.
```

A fund that has been spent from shows what savings owes checking as a minus ("Owed to checking −$40.00"), a closed one says
"(closed)", and one that is over says what to move between savings and checking. Money out is always "−$12.34" and money in
"$12.34" (no colour in Discord). A long list ends "…and N more" so the reply always fits one message.

If the numbers can't be read (the database failed), the reply is one private line, "I couldn't read the numbers just now.",
with no detail.

## Bob's suggestions and their buttons (Confirm, Cancel, Undo)

`/bob` can also be asked to do something small: "I put $50 toward the greenhouse", "add a charge of $12.50 at Corner Market on
Groceries", "change my greenhouse plan to $350", or "I want to buy a laptop for $400". Bob does **not** save it. He replies with
exactly what would be saved (the app's own words) and a **Confirm** button and a **Cancel** button (for a new plan, one button for
each way to save for it, and a Cancel). **Nothing is saved until Confirm is pressed**, within 15 minutes, by the person it was made for.
Pressing Confirm edits the message to say "Saved." plus what was saved, and, where it can be taken back, an **Undo** button (one press, then it is gone).

```text
Bob: Here is the charge I would add. Nothing is saved until you confirm.

Add $12.50 for "Corner Market" on Thu, Dec 3 to Groceries.
[ Confirm ] [ Cancel ]
```

The rules are the app's rules, because the same code does the saving ([ADR 0030](./adr/0030-bob-proposes-the-app-writes)):

- **Who is pressing.** Discord has no logins, so the admin sets two Settings: **Admin's Discord user id** and **Member's Discord user id**
  (Settings, People; in Discord turn on Developer Mode, right-click the person, Copy User ID). A button press from a Discord user whose
  id is one of those is saved as that person, with the usual audit line (a plan's says `bob-discord`; a charge's carries Bob's `bob-` request id), and with **Member permissions only**,
  even for the admin's own id. Someone nobody mapped gets a private line ("I can't tell who you are in Discord yet") and nothing happens.
  The id is only an address: it can't sign in or read anything.
- **Only the person it was made for** can press it. Anyone else gets a private line, the message stays as it was, nothing is saved.
- **Private plans never appear here.** Discord is a shared room, so Bob never makes, names, shows or changes a private plan in it.
  Asking for one gets "Discord is shared, so I never make, show or change a private plan here. Use the app for that."
- **Money is the app's.** The amount, the day and the plan are read from your words by fixed rules (a dollar figure you wrote, a date you
  wrote, a plan you can see by name); the plan options are the app's own. No AI works out or changes a number that is saved.
- **A press twice** (or Discord retrying) saves once and shows the same answer. A suggestion that has run out of time says so and saves
  nothing.
- No new slash command and no `npm run discord:register` is needed: the buttons ride on the `/bob` reply.

## The morning brief

Once a day, Budget Bob also posts **one message on its own** to the server's channel, with no command: the day's numbers, so
the first look at the day doesn't need a question. It uses the same webhook as the alerts
([Discord alerts](./ops-runbook#discord-alerts-optional), ADR 0024), so there is nothing new to set up: **it is on whenever
`DISCORD_WEBHOOK_URL` is set** and off without it. There is no setting for it, and no direct message: it goes to the channel,
where only you and your partner are.

It is the same Member's view as the commands: a private envelope shows as "Private" with its amounts and a private bill in the due list shows its amount without its name
(below), and nothing admin-only is in it. Unlike the older job notices (counts and words only), **this message has real amounts**, because you asked
for it and the server is private.

**What it says** (a section with nothing to say is left out; with nothing at all but the balance, that line alone):

- The checking balance today and when the bank last updated.
- The app's own stale line, when the dashboard would show it to a Member: "Numbers may be out of date — ask" followed by the admin's name.
- "Heads up", when the forecast dips under the cushion: the app's own sentence, and the lowest day.
- "Week ahead", when a bill is due in the next 7 days (today and six more): one line from the app's own week-ahead reading: how many bills,
  what they come to, and where the balance is lowest that week (and whether it dips under the cushion or below zero). It names no
  bill, so a private one can't leak; with no bill due that week the line is left out.
- The bills, paychecks and set-asides due **today and in the next three days**, with their names and amounts (a recurring item, or an
  entry still marked Planned; a charge that already happened isn't "due"). A planned item whose day has already passed is not
  passed off as today's: it reads `overdue: NAME (was due DATE)`, with its own date, at the top of the list.
  A planned entry in a private envelope, or one someone ticked Private, **keeps its amount but not its name**: it reads
  `a private bill −$7.00` on its own day (or `overdue: a private bill −$7.00 (was due DATE)`; money coming in reads `private money in $X`), with no
  name, note, tag or id, so you can see what is due without seeing what it is for.
  Recurring items name no envelope, so none can be private.
- The envelopes that are over their amount (another person's private one reads "Private", with its amounts).
- The funds that owe checking.

Example (illustrative: the made-up Addams household, put together to show every section at once; the real message only has the sections that have something to say):

```text
Good morning. Today is Thu, Dec 3.
Checking today: $4,395.00. Updated today, 9:00 AM.
Heads up: Never below zero through Tue, Mar 2. It dips under the $500.00 cushion on 2 days. Lowest is $483.38 on Mon, Dec 7.
Week ahead: 5 bills due this week, $820.00 in all; balance dips to $483.38 on Mon, Dec 7, under the $500.00 cushion.
Coming up (and overdue) through Sun, Dec 6:
• overdue: Water bill −$50.00 (was due Tue, Dec 1)
• Fri, Dec 4: Gomez's dividends $3,100.00 (paycheck)
• Fri, Dec 4: Mortgage set-aside −$725.00
• Sat, Dec 5: Thing's manicure −$35.00
• Sat, Dec 5: a private bill −$7.00
• Sun, Dec 6: Pugsley's allowance −$10.00
Envelopes over their amount:
• Groceries: −$72.40 left (over its amount, of $245.00)
Funds that owe checking:
• Uncle Fester's gift: Started with $250.00, $210.00 left, Owed to checking −$40.00.
```

**When.** At the first hourly tick at or after **07:00 household time**, once per day (the household's own clock, so a
clock change moves it with the day). It is remembered by a line in the audit log (`daily-brief@<date>`), written only after
Discord took the message. If Discord says no, or the bank hasn't reported checking yet, nothing is remembered and the next hourly tick that morning tries again. **From
noon it is given up for the day**, and tomorrow starts fresh. A tick that has a failed job still posts its notice and then the brief, and **then** reports the
failure as before (the failure is never swallowed). If Discord took the message but the audit line can't be written, the line is tried once more; if that fails
too, the next tick that morning posts the brief again (rare, and a second copy is harmless). Nothing tells you when the brief can't be made (the bank hasn't reported yet, or the database won't answer): it is tried
every hour until noon, then that day has none. The message is kept under 1800 characters (a long list ends "…and N more"), mentions nobody and
never has the webhook address in it.

**See it without sending it.** `npm run discord:brief:preview -w @home-budget/worker` prints what the brief would say for the
household in your local database (after `npm run db:reset:local -w @home-budget/worker`), and sends nothing; add a moment
(`-- 2026-12-03T15:00:00Z`) to see another day. It never reads the webhook.

## The monthly recap

**`/recap [month] [who]`** answers at once, in the same shared household view as the other number commands: last month (or the
month you name: "november", "nov 2025" or `2026-11`) set against the average of the six months before it, by envelope, by store
and for Flex (money no envelope took), and who spent it. `who` is a person's name, `household` or `everyone`, and limits the
whole recap to them. Another person's private envelope reads "Private" with its amount, and a purchase ticked Private is
counted and never named. A month or a name it can't read gets a private line, never a guess. It is the same recap as the
[Monthly recap](./recap) page, in words, trimmed to fit one message ("…and N more").

On the **1st of each month**, from 08:00 household time (an hour after the morning brief; given up at noon), Budget Bob also posts
last month's recap on its own, to the same webhook channel as the brief. It is on whenever `DISCORD_WEBHOOK_URL` is set, with no
setting. It is sent once a month (it is remembered only after Discord took it, so a failed post is tried again at the next hour that
morning), and says nothing for a month with no history or nothing spent. Like the brief it has real amounts, mentions nobody and stays
under 1800 characters.

## The low-balance alert

When the forecast says checking will **end a day under your cushion**, within the next 5 days, Budget Bob posts **one message** to the same
channel, a few days before it happens, so there is time to move money or push a bill. The level is **your cushion** (Settings, Money, **Cushion**; $0.00 means "only tell me about a balance below zero"), and there is no separate setting for it. It also needs the same webhook as the brief
(`DISCORD_WEBHOOK_URL`), and there is nothing else to set up. It is the same Member's view as the brief: **a private bill shows its amount and never its name**, and nothing admin-only is in it.

Example (illustrative: the made-up Addams household, with a $5,000.00 cushion and two bills planned on Saturday):

```text
⚠️ Balance dips to $4,603.40 on Sat, Dec 5 (in 2 days), under your $5,000.00 cushion.
Behind it: Gargoyle repair −$2,800.00, a private bill −$150.00 and Thing's manicure −$35.00.
Move money or push a bill.
```

- **The day** is the first one in today and the next 5 days that ends under the cushion (a day that ends exactly at the cushion is fine). The bills are that day's money-out
  items, biggest first (three are named, then "and N more"); an envelope's held-back money is not a bill. If checking is already under the cushion going into that day
  it says "It is already under the cushion going into that day." instead of blaming a bill. Money below zero reads with the minus, "−$12.50".
- **Once per dip.** The same day is posted once. It is posted again only if it now ends **at least $50.00 lower** than the lowest figure already posted for that day, or when a different
  day becomes the first dip. A better forecast, or a slightly worse one, says nothing.
- **When.** At the hourly ticks from 07:00 to 21:00 household time, never at night. It is remembered by an audit line `low-balance@<date>@<n>`, written only after Discord took the message (see [Hourly jobs](./hourly-jobs#the-low-balance-alert)).
- **Quiet on old numbers.** When the app says "Numbers may be out of date" (the bank hasn't been read lately), or there is nothing to judge yet, the alert stays silent rather than
  guess from a stale balance. Fix the bank pull first; the pull-overdue notice already tells you.
- **See it without sending it.** `npm run discord:low-balance:preview -w @home-budget/worker -- 450000` (a cushion in cents; add a moment, `-- 450000 2026-12-03T15:00:00Z`)
  prints what it would say for the household in your local database and sends nothing. It never reads the webhook.

## How it works, in plain words

- **Discord calls the app, not the other way round.** When someone uses `/bob`, Discord sends a signed web request to one
  address on the app: `https://<app host>/api/discord/interactions`. The app answers it. There is no bot "logged in" and
  waiting, so nothing runs when nobody is asking.
- **Number questions answer at once, with no safety net.** `/balance`, `/spend`, `/envelopes` and `/funds` read the
  household's numbers and reply in the first response, which Discord wants within three seconds. They never say "thinking…"
  and have no follow-up, so if the app is slow (a cold start, or a slow database read), Discord shows "The application did not
  respond" and nothing else; asking again a moment later usually works. This has **not been measured on the real
  deployment**: try `/balance` there first.
- **Slow answers are posted after a short "Bob is thinking…".** Discord wants a first reply within three seconds. Bob can
  take longer, so the app replies "thinking" at once and fills in the answer when it has it. This uses a one-time address
  Discord hands over with the question, so the bot needs no password of its own for it.
- **One server only.** The app answers only the server whose ID you give it. Another server, or a direct message to the bot,
  gets one short line ("This bot only works in the household's server.") and no data.
- **Anyone in that server can ask.** The server is private (only you and your partner), so the app does not try to tell you
  apart. Every question is asked as "the household", with the **Member's view**: a private envelope shows only as "Private" (amounts, never its name), and nothing
  admin-only (the trust account, job health, Reconcile, Settings) is shown. A private envelope shows as "Private" with its
  amounts, the same as the app shows the other person, and never its name (so it can't be named or picked in Discord). If you ever invite a third
  person to the server, they can ask the same questions. Keep it private.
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
   ask Bob the same question again, which counts against Bob's daily limit, or press the same button again, which answers
   what the first press did and saves nothing more). A request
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
   - Click **Reset Token**, confirm, and copy the token once (Discord never shows it again). It is used **only** to
     register the commands (step 6, and the deploy workflow's last step, which needs it as the GitHub environment secret
     `DISCORD_BOT_TOKEN`: [deploy.md](./deploy.md#register-the-discord-commands-on-every-deploy)); the app never has it.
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

The bot's code has to be live before Discord can check the address. Deploy as usual ([Deploying](./deploy#deploy-from-github)). The deploy workflow stops at its first step unless its three Discord secrets
exist, so add them first (click by click in [deploy.md](./deploy.md#register-the-discord-commands-on-every-deploy)).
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

✅ It prints "Registered 9 commands on the server: /bob, /balance, /spend, /bill, /envelopes, /funds, /recap, /bug, /help." and nothing else (it never prints the token). You don't have to
run it again for a new or changed command: the [deploy workflow](./deploy.md#register-the-discord-commands-on-every-deploy) does it on
every deploy (it needs the three secrets named there). The commands are registered for your one server only, so they show up at once.

### 7. Try it

In a channel of your server:

1. Type `/help`. ✅ A list of the commands appears.
2. Type `/balance` **first**, and again after the app has been idle a while (a cold start is the slowest case). ✅ Checking today,
   the bank's balance, when it was updated and the next payday, with no "The application did not respond". If it does fail
   every time, see the troubleshooting list below before using the other number commands.
3. Type `/spend`, enter an amount such as 12.50, and send. ✅ "Yes", "No" or "Ask …" with the reason, and "This only checks."
4. Type `/bob`, choose it, type a question such as "How are we doing this week?", and send. ✅ "Budget Bob is thinking…", then
   the answer. (Until the in-app Bob is switched on, the answer is "Bob isn't switched on yet.")
5. In Settings, People, set "Member's Discord user id" to your own id. Then type `/bob`, send "I put $10 toward the greenhouse"
   (or any plan you have), and press **Confirm** under the reply. ✅ The message becomes "Saved." with an **Undo** button; a friend with
   no id set who presses Confirm on a suggestion of yours sees only a private line, and nothing is saved.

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
- **"The application did not respond" on `/balance`, `/spend`, `/envelopes` or `/funds`.** These answer inside Discord's
  three seconds with no follow-up, so a slow first request (a cold start) or a slow database read shows this and nothing more.
  Try again; the second try is usually fast. If it keeps happening, the reads are too slow for Discord's window and the
  commands need to switch to "thinking…" and a follow-up (not built yet).
- **"The application did not respond" on `/bob` (or the message stays on "thinking").** The app didn't answer in time or couldn't post the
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
- The number commands: `read-commands.ts` (the four handlers), `household.ts` (the snapshots as the made-up Member: the same
  builders `GET /api/snapshot/partner` uses), `format.ts` (money text, the dollars-to-cents parse, `plain` text escaping, "…and N more"), `pick.ts`
  (which envelope was meant). Their figures and words are core's (`partnerHome`, `partnerCheck`, `dashboardHome`,
  `envelopesPage`); a test checks the Discord numbers equal the Partner snapshot's, and another that a private envelope's
  name, tag and id never appear in any reply.
- The morning brief: `src/discord/brief.ts` (`briefText` is pure and tested: it reads the same snapshots as the commands, core's
  `dashboardHome` and `envelopesPage` give every figure and sentence, and the due list is the lines of core's own forecast for
  the next days; `loadBrief` loads them and never throws) and `src/jobs/brief.ts` (`postDailyBrief`: the time-of-day gate,
  the once-a-day audit line, the post through `sendText`). `scheduled.ts` hands it the webhook address (the brief's code never
  reads the secret). Tests: `test/discord/brief.test.ts`, `test/jobs/daily-brief.test.ts`; the posts are always to a stubbed `fetch`.
- Bob's buttons: `message.ts` (the message and its button row; `custom_id` is `bobp:ok:<id>` / `bobp:no:<id>`), `buttons.ts` (a press:
  find the person with `people.ts`, then `confirmProposal` / `cancelProposal` in `src/bob/proposals.ts`, answer by updating the message),
  `interactions.ts` (message components are type 3, answered type 7). Tests: `test/discord/buttons.test.ts`.
- To add a command: add it to `definitions.ts` (with its `/help` line) and a handler in `commands.ts` (a test checks they
  match), then run `discord:register`. Every command answers the Member's view; the number commands are read-only, and `/bob` can only suggest (the buttons in `buttons.ts` and `/bill` in `bill-command.ts` are the two ways in that write, and they run the app's own writers).
- Tests sign requests with a key pair made in the test: no real key, token or id is anywhere in the repository.
- Discord's own references: <https://discord.com/developers/docs/interactions/overview>,
  `/interactions/receiving-and-responding` and `/interactions/application-commands` under the same address.
