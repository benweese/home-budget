# Report a problem

Anyone signed in (both roles) can report a problem from **Report a problem** on the Account page (the sidebar foot's link, then the row under "Settings and help"), and anyone in the Discord server can
type `/bug`. A report becomes one issue in a private GitHub repository, with the words cleaned first. Nobody is notified straight
away: the channel gets one line ("Problem report #12 logged (from the app).") and the issue waits to be read.

It is **off until you finish [Set up the bug reporter](#set-up-the-bug-reporter)**. Until then the page says "Reporting isn't set up
yet", has no form, and `/bug` says the same.

## What a person sees

- **The page** (`/report`, a row on the Account page under "Settings and help", on a phone and a desktop alike): a heading, one sentence on what it is for, the note **"Don't type
  account numbers or amounts."**, a labelled box "What went wrong?" (it says how many characters are left, at most 1,000, and a screen reader is told
  again only at 100 and 20 left and at the limit), an optional "What page were you on?" filled in from the page you came from (only a
  page of the app is kept: anything else becomes `unknown`), and a **Send report** button.
- **What happens after a press** is said in one status box that is in the page before it has words (so a screen reader announces it)
  and takes focus: _Sending…_, _Report sent_ ("Thanks. It is logged as #12…"), _That's enough reports for now_ (five an hour),
  _The report wasn't sent_ (GitHub didn't take it; what you typed stays in the box), _Can't reach the server_ (same). Words that are
  blank, or that were only numbers and amounts, are refused on the field itself.
- **A sent report is never shown back**, and the box starts empty for "Report another problem".
- **The demo** says nothing is sent anywhere, and logs the report under a made-up number for the length of the visit.
- **`/bug text: …`** in Discord does the same through the same code. The reply says the number it was logged under, never the
  words. **Discord shows what you typed to everyone who can see the channel, before anything is cleaned**, and the reply is
  public too (only the number). Use it only in a private channel, and don't type household details there: the cleaning happens
  after Discord has already shown the line.

## What is sent, and what never is

The issue holds: the cleaned words, the page (only a page of the app, such as `/ledger`, otherwise `unknown`), the app version,
the **role** (`admin`, `member` or `discord`, never a name), where it came from (the page or Discord) and when. It carries the
labels `bug` and `from-app`. Nothing else: no name, no household data, no id of a person, no amount.

The server cleans the words again whatever the page did (`scrubReportText` in core). The text is first folded to its plain form
(full-width digits and symbols such as `＄１２` become `$12`) and digits in any script count as digits. Then, in this order:

| Cleaned out                                                                                                                        | Becomes    |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Links (`https://…`, `www.…`)                                                                                                       | `[link]`   |
| A label and the word after it: `token: …`, `password is …`, `Authorization: Bearer …`; keys such as `ghp_…`; any 24+ character run | `[secret]` |
| Email addresses                                                                                                                    | `[email]`  |
| Bare addresses with no `https://`: `bank.example.com/login`, `example.com`, `192.168.1.10`                                         | `[link]`   |
| Amounts: `$12`, `12$`, `12 €`, `€9.99`, `12 dollars`, `1,250`, `12.50`                                                             | `[amount]` |
| Any run of six or more digits (spaces, dots, dashes or slashes between digits are allowed: a phone, a card, a date)                | `[number]` |
| Four or more digits right after a card or account word: `card ending 4321`, `last 4 digits: 4321`, `account 98765`                 | `[number]` |

Invisible and control characters are dropped, a backtick becomes an apostrophe, and the words are cut to 1,000 characters. Words left
with nothing but those marks are refused. The words go into the issue **fenced as code**, so nothing in them can mention a person on
GitHub, link another issue or draw markup. The title is the first line, with any `@` taken out and any `#12` or `owner/repo#5`
turned to `[ref]` (a title can't be fenced, and GitHub links those).

It is a safety net, not a promise. It can't know a name, an amount written out in words, or a short number with no symbol or card
word near it (`45`, or `2500` with nothing around it). A label also takes the word after it whatever that word is, so "my password is
wrong" loses "wrong". That is why the page asks people not to type household details and why the issue goes to a **private**
repository.

## Limits

- **Five reports an hour for each person** (each Discord user counts on their own). A place is taken before GitHub is called, and a
  report GitHub didn't take still used it, so a broken connection can't be hammered. It is counted from the audit log; there is no
  new table.
- A report is at most 1,000 characters, a request at most 16 KB.

## The audit lines

Each report writes two lines to the audit log under the table name `bug_report`, with fixed words only: `reserve` (the person, the
role and `app` or `discord`) and, once GitHub took it, `logged` (the issue number). Never the words, the page or the issue text.

## Set up the bug reporter

You need a private GitHub repository for the issues (it needs the labels `bug` and `from-app`; create them under **Issues > Labels**
if they aren't there), and the Worker already deployed. All of this is done once, on your computer.

1. **Make the token.** Open <https://github.com/settings/personal-access-tokens/new> (GitHub, **Settings > Developer settings >
   Personal access tokens > Fine-grained tokens > Generate new token**).
   - **Token name:** `budget-bob-bug-reports`. **Expiration:** pick the longest you are comfortable with (you will have to make a new
     one when it ends: reports then say they couldn't be sent).
   - **Resource owner:** you. **Repository access:** **Only select repositories**, then choose **only the one repository the issues go
     to**.
   - **Permissions > Repository permissions > Issues:** set to **Read and write**. Leave everything else on _No access_
     (GitHub adds _Metadata: Read-only_ by itself; that is fine).
   - Press **Generate token** and copy it now (GitHub shows it once).
2. **Give it to the Worker.** From the repository root, on your computer, paste the token when `wrangler` asks (it is never shown or
   saved anywhere else):

   ```sh
   cd apps/worker && npx wrangler secret put BUG_REPORT_TOKEN -c wrangler.prod.generated.jsonc
   ```

3. **Tell the Worker which repository.** The repository's name is a secret too (it names a private repository, and no file in this
   public repository may). Type it as `<owner>/<repo>` when asked:

   ```sh
   npx wrangler secret put BUG_REPORT_REPO -c wrangler.prod.generated.jsonc
   ```

4. **Add the `/bug` command to your Discord server** (skip if you don't use the bot):

   ```sh
   cd ../..
   read -rs DISCORD_BOT_TOKEN && export DISCORD_BOT_TOKEN
   export DISCORD_APP_ID=<Application ID> DISCORD_GUILD_ID=<Server ID>
   npm run discord:register -w @home-budget/worker
   unset DISCORD_BOT_TOKEN
   ```

   ✅ It prints "Registered 9 commands on the server: /bob, /balance, /spend, /bill, /envelopes, /funds, /recap, /bug, /help." (The deploy workflow does this on every deploy too.)

5. **Try it.** Open the app, the **Account** link at the foot of the sidebar (on a phone, Menu first), then **Report a problem**, type "Testing the reporter" and press **Send report**.
   ✅ It says "Thanks. It is logged as #1." (or the next number), the issue is in the repository with the labels `bug` and
   `from-app`, and the Discord channel (if the alerts webhook is set) gets "Problem report #1 logged (from the app)."
   Then try `/bug text: Testing the reporter` in Discord.

**If something doesn't work**

- _"Reporting isn't set up yet"_: one of the two secrets is missing, or doesn't look right (a token has only letters, digits, `_` and
  `-`; the repository is exactly `<owner>/<repo>`). Set it again with the commands above; there is nothing to redeploy.
- _"The report wasn't sent"_: GitHub refused. The token may be expired, may not have **Issues: Read and write**, or may not include
  that repository. Make a new one (step 1) and `secret put` it again.
- A label that doesn't exist: GitHub creates it when the token may, otherwise the issue fails; create `bug` and `from-app` by hand.
- To turn it off: `npx wrangler secret delete BUG_REPORT_TOKEN -c wrangler.prod.generated.jsonc`. The page goes back to resting.

How it is built: [the Worker's notes](./dev/worker-bots.md) (the route and the shared function), [the web shell](./dev/web-shell.md)
(the page) and [core's modules](./dev/core-modules.md) (the cleaning).
