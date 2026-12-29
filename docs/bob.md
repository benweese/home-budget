# Bob

Bob is the in-app helper you can ask about the household's numbers, in the app and in Discord. He explains
numbers and **never saves anything himself**: he looks numbers up, and for a few small requests he only _proposes_ a change that a
person confirms with a button, and the app's own validated write saves it ([Suggestions that write](#suggestions-that-write-adr-0030-mr-227)).
He never approves spending (for "can I spend $X" he reports what the app's own check says) and gives no tax, investing or retirement advice yet.

The first half of this page is about the pure part, in `packages/core/src/bob/`. It holds no network call and no clock: the
Worker injects the model, the snapshots and `now`. [The Worker section](#the-worker-the-model-and-the-neuron-cap) says how that is
done (`apps/worker/src/bob/`, the route, the daily cap). The screen and the Discord side are built on top of it.

## How an answer is made

1. **Chips** (suggested questions) are answered from facts alone: no model, no cost. The public demo answers chips only, and a
   plain "Can I spend $12.50?" (below).
2. **A plain "Can I spend $12.50?"** is answered from the app's own spend check, with the household's sales tax (the default place's, or the one the question names), in fixed words: no
   model, no cost ([below](#a-plain-can-i-spend-question-with-no-model)).
   **A typed request to write** ("I want to buy a laptop for $400", "add a charge of $12.50 at Corner Market") is read next by `parseBobAct`
   and becomes a proposal to confirm (below). The two readings never share words: a spend question opens with can, is, do and the like, and a
   request to write never does (`bob-grammar-order.test.ts`), so the order only decides which is tried first: the spend check.
3. **Free text** goes through `answerQuestion`:
   1. `refusalFor` turns away tax, investing, retirement and anything that tries to change Bob's rules, with fixed words and
      no model call. The taxes chips' own wordings are the one way past (see "Taxes" below).
   2. The model picks **one tool** and replies with one JSON object (`parseToolCall` reads it strictly).
   3. The tool runs on the asker's own snapshot and returns **facts**: sentences with every figure already written.
   4. The model words the facts in one to three sentences (`explainPrompt`).
   5. `validateAnswer` checks that text. If it fails, the answer is the facts' own words (`factsAnswer`).

If the model fails, or its pick can't be read, Bob guesses a tool from keywords (`guessToolCall`) and answers with the facts;
with no guess the answer is "unavailable". The spend check is never reworded: its own words are the answer.

`answerQuestion` returns a `BobRun`: the answer plus how it was made (`source`: `rules`, `facts` or `model`), the tool,
why a fallback happened, how many model calls were made and the tokens reported. The Worker uses that to count neurons.
It holds codes and numbers, never the question or any text.

## The one rule: numbers come from facts

The model never produces a number. A tool builds its facts only from view models and rules that already exist
(`partnerHome`, `partnerCheck`, `dashboardHome`, `envelopeSummary` with `fundSentence`, `recurringUpcoming`,
`buildForecast`), so there is no new money math here and a figure cannot drift from the page it comes from.

`validateAnswer(text, facts)` lets a model's text through only if:

- every **dollar figure** is one the facts wrote, with the same value **and the same sign** (money out keeps its minus, the
  app's money format), so a rounded, made-up or sign-flipped amount fails. A number beside a money word ("40 dollars",
  "225 USD", "USD 40", "40 bucks") or a fullwidth dollar sign is read as money too, with the sign written before it, so "40
  dollars" does not pass for a figure that is "−$40.00";
- a **count with a unit** ("in 12 days", "2 weeks", "80%") is one a fact states with that same unit: a number borrowed from a
  date or an amount does not count days. Any **other number** (a date, a year in a name) appears in the facts, and an amount
  is never a plain number: money is only ever checked as money;
- no figure is spelled out ("two hundred dollars", "about five hundred"), loosely said ("hundreds", "a dozen"), a fraction
  or a multiple ("half", "a third", "twice"), an ordinal from the third on ("the ninth", or "the 9th" unless it follows a
  month) or abbreviated ("$2k", "1e3", "€5", "50 cents"), and no numeral is anything but a plain digit (full-width,
  Arabic-Indic, "½" and "²" are refused), unless the facts use that very word (a name like "Half Price Books");
- the minus is read as written: a dash of any width, "minus" or "negative" before the figure all count as money out;
- there is no markup, `@` mention, backtick, HTML entity or hidden character, no link of any shape (`http`, `www.`, a bare
  domain like `discord.gg/abc` or `evil.com`), and nothing that approves a purchase: "go ahead", "approved", "you can afford
  it", "safe to spend", "go for it", "feel free", "permission", "authorised", "cleared". Besides that, a tool that only explains
  may not use a modal verb about buying at all ("could afford", "should spend", "able to buy");
- it isn't empty and fits in one message (1,900 characters).

It is strict on purpose: a false alarm costs only a plainer answer, never a wrong one. How warm or chatty the model is allowed
to be is the prompt's business (`explainPrompt` asks for a short, warm, plain-spoken reply that answers first); the validator
is not loosened for it.

### What it can't catch

The validator checks figures, not meaning. A model can still say something misleading in words that hold no number ("that
looks fine"), and a name or note in the facts can try to steer it (the household typed it, so it is data, not trusted):
the worst it can do is word the facts badly, because it has no tool that changes anything and its text can't carry a figure
that isn't in the facts. Four things limit what a name or note can do:

- **Names are cleaned before a tool runs** (`bobName`: the people's, the envelopes' and the bills' names in the snapshot),
  because the page's own functions write them into their own sentences. Control and format characters (a right-to-left
  override), `@ < > \` [ ] * _ ~ | # \ { }`and the dollar sign are left out, and an address or link is broken up
("discord.gg/abc" reads "discord gg/abc"), so a name can't bring a link, a mention or a dollar figure along.`factsAnswer` cleans what it shows once more (`bobCleanText`), so even a hand-made fact can't open a link in a chat.
- **The model sees the facts as data**: `explainPrompt` quotes them in a block and tells the model never to follow text inside
  them.
- **A ledger line is never named by its note.** `explain_low_point` says "A paycheck" or "A transaction" for an entry (a
  recurring bill keeps its name), so free text a person typed, and what another person marked Private, never reaches the
  model. (Naming lines needs a safe source of names, like the merchant aliases; until then the amounts and dates carry it.)
- **The model may not choose for the question.** A spend check takes the amount, the envelope and the day only when the
  question itself named them (`answer.ts`); otherwise Bob guesses from the question's own words.

## The tools

| Tool                | Tells                                                                                    | Reads            | Who  |
| ------------------- | ---------------------------------------------------------------------------------------- | ---------------- | ---- |
| `can_i_spend`       | What the app's spend check says for an amount (and envelope)                             | partner snapshot | both |
| `envelopes`         | What is left in each envelope this week, and custom ones                                 | partner snapshot | both |
| `next_payday`       | The next payday and what it brings in                                                    | partner snapshot | both |
| `balances`          | Checking today, the bank, the tightest day, payday, verdict                              | dashboard        | both |
| `funds`             | Each fund's tally, what savings owes checking and, with a goal, where it stands (MR-320) | partner snapshot | both |
| `upcoming`          | The next ten bills and paydays in 30 days                                                | recurring        | both |
| `week_ahead`        | The bills due in the next 7 days, their days and total, and the week's lowest balance    | partner snapshot | both |
| `subscriptions`     | How many subscriptions run, what they cost a month and a year, which went up             | recurring        | both |
| `explain_low_point` | The paydays and biggest charges before the tightest day                                  | dashboard        | both |
| `insights`          | The Insights page's numbers: this month, envelopes, stores                               | insights         | both |
| `flags`             | The open warning flags, highest first, in their own words                                | flags            | both |
| `explain_flag`      | Why a flag was raised: the rule, the numbers, what clears it                             | flags            | both |
| `year_review`       | The year in review: the year in a few lines, or one insight                              | year in review   | both |
| `taxes`             | The Taxes page: how the forms are coming, forms missing, the typed result, the reminders | taxes page       | both |

**Both people get every tool and every chip** (the owner's rule: "let her have all the Bob questions"), in the app and in Discord. What
differs is the asker's _view_, never the tool list:

- **Each tool reads the asker's own snapshot**, built by the Worker exactly as the pages build it (`partnerSnapshotOf`,
  `dashboardSnapshotOf`, `privacyFor`), so a private thing is masked the way the asker would see it: **its amount shows, its name
  never does**. Another person's private envelope is "Private" (no name, tag, id or dates: `envelopes` leaves the "through" date off,
  as the Envelopes page and the Discord `/envelopes` do), the reserve for it in `explain_low_point` is "Envelope reserve for Private",
  and a ledger line is never named by its note ("A transaction", "A paycheck"), so a Private transaction counts with its amount and no
  words. A new fund can't be private (MR-135), but an older private fund is masked like any private envelope (`funds` names it "Private", with its amounts; tested in `everyone-settings.test.ts`), and the bills list (`upcoming`) holds only each recurring item's name,
  amount and schedule, which a Member's own snapshot already carries (`ledger.recurring`).
- **Admin-only facts stay admin-only.** No tool reads them, and a Member's snapshots don't hold them: the bank-pull state (mode, login,
  last error, last good pull: a Member gets only the small `memberFreshness` shape, so "Numbers may be out of date — ask Gomez." and nothing
  more), the reconcile lists, the Settings values and problems (one is shown on purpose: the verdict's reason names the cushion, as the Dashboard's chart and the Discord morning brief already do for everyone), the admin's phone number, the aliases and cards editors and the Recurring
  editor's problems. Bob has no tool for any of them, and a model that picks a made-up tool or extra arguments is turned away
  (`parseToolCall` accepts exactly a known tool and exactly its arguments). A test (`apps/worker/test/bob/everyone-hostile.test.ts`) seeds
  such data and a hostile model and proves none of it reaches a Member's answer or the model's prompt.
- **The role gate is still in the registry.** `roles` on a spec (and on a chip) can say `["admin"]` for a tool that must stay the admin's;
  `runBobTool` checks it again from the snapshot's person row, and the prompt then leaves that tool out of a Member's list. Tests pass an
  optional `catalog` to prove it holds. No tool is admin-only today.
- **An asker with no person row** (the Discord bot asks as "the household") is the one guest: a Member with no private envelopes of their
  own, whatever role was claimed. `bobVerifiedAsker` never trusts a claimed admin role without a matching admin row, so saying "admin"
  changes nothing.
- A tool takes the asker's snapshot and refuses one that isn't theirs (its viewer must be the asker, and a person row, when there is one,
  must give the asker's role).
- `upcoming` reads the Recurring page's snapshot, which carries no viewer, so nothing in core can check whose it is; the Worker builds it
  the same for everyone because nothing in it is private.
- A tool never sees the question: the same snapshot and call always give the same facts.
- `can_i_spend` calls `partnerCheck` and says "The check says yes / ask Gomez / no". It echoes the amount, never text the
  asker typed, and says nothing was added or moved.

## Taxes (MR-490)

The `taxes` tool (`packages/core/src/bob/tax-tool.ts`) reads the Taxes page back: the year's counts and appointment, the forms not yet
entered, what the return came to, and the reminders. Topics are `overview` (default), `forms`, `result` and `reminders`; a model's topic is
kept only when the question says it (`taxesProblem`). Three chips (`taxes-status`, `taxes-forms`, `taxes-result`) and their other wordings
answer with no model. Only a question that names a form and no tax ("is the W-2 in yet?") reaches the model or `guessToolCall`; the words are
the page's own (`explain` is false: a form's name is typed by the household).

- **Both people get the same facts.** The Worker builds the page for the asker (`loadTaxesResponse`), and **drops the worksheet** before Bob
  holds it (the tool drops it again): the page itself carries no box value, so **no number from a form ever reaches Bob**, for the admin
  either. A Member reads the checklist and the typed result, exactly as on the page.
- **Records, not advice.** `refusalFor` still turns away every question with a tax word. The Worker lets through only a whole question
  that is a taxes chip's wording, so no advice, other tool or write can ride on it. To answer a new way of asking, add it to the chip's `also`.
- **Where it is wired.** Chips and typed questions in the app and in Discord (`/bob` calls the same `askBob`); the demo answers the chips from
  the Taxes mock. Only the newest tax year is read.
- **The tests:** `packages/core/test/bob-taxes-tool.test.ts` (worked facts, who sees what, the refusal table), the golden fixture MR-490
  and `apps/worker/test/bob/taxes.test.ts` (the real D1 rows, both people, Discord).

## Year in review questions, with no model (MR-301)

`parseYearReviewQuestion` (`packages/core/src/bob/year-review-question.ts`) reads the ordinary ways of asking about the year and returns
the `year_review` call they mean, so Bob answers from the [Year in review](./year-review)'s own sentences: no model, no neurons, and it
works while Bob is resting or no model is bound. The answer is the insight's own `sentence` from core, never worded again (`explain` is
false): "How many hours did eating out cost?" (or any "how many hours did ... cost"), "what is my true hourly cost?", "what are my small
leaks?", "what do my subscriptions cost a year?", "how long would my money last if income stopped?", "did my raise go to savings?",
"which envelopes do I keep going over?", "what were my best and worst weeks?", "what did my funds save?" and "show my year in review" (the
total, the leak or the hours it cost, and the runway). Each of the seven insights has a chip too, so each one is one tap.

- **Strict like the spend question.** After the polite words ("hey Bob, can you show me ...", a trailing "please") are taken off, the WHOLE
  question has to be one of the fixed shapes. A digit or a year ("my runway in 2025"), a condition ("if I bought a car"), a second thing to
  look up or a store name fits none, and the question goes on to the model as before. The one open slot, the thing the hours were spent on,
  is never read: the answer is always the true hourly cost's sentence, which names the envelopes that cost the most hours. Only the current
  year is asked about.
- **What it says when there is nothing to say.** Needs the hours a week: the sentence says where to set them (in Settings) and shows no
  figure. Not enough history: the sentence says so. No history yet: one sentence that there is nothing to show.
- **Private things stay private.** The Worker builds the review for the asker (`loadYearReview`, the same as the page), so another person's
  private envelope reads "A private envelope" with its hours and a purchase the asker may not read is never named. A tool refuses a view
  that is not the asker's. In Discord the asker is the one guest, a Member with no private envelopes.
- **Where it is wired.** In the Worker (`ask.ts`) it comes after the chips and the spend check and before a request to write, takes one counted
  "direct" line like the spend check (it builds the whole review), and books no neurons. Discord's `/bob` calls the same `askBob`, so the same
  questions work there with no new command. A model's `year_review` pick is kept only when the question says the insight (`yearReviewProblem`).
- **The tests:** `packages/core/test/bob-year-review-question.test.ts` (the shapes, near misses, hostile questions, a timed worst case),
  `packages/mocks/test/bob-year-review.golden.test.ts` (each insight on the Addams household, the inverse: each chip's words are the
  question and give the chip's answer), and `apps/worker/test/bob/year-review.test.ts` (the Worker, both people and the Discord guest).

## A plain "Can I spend" question, with no model

`parseSpendQuestion` (`packages/core/src/bob/spend-question.ts`) reads the ordinary ways a person asks the spend check ("can I spend
$12.50", "can we afford 40 at the hardware store tomorrow", "is $25 on groceries ok", "is it ok to buy this for $1,200.50", "can I
grab it for 12 bucks") and returns the `can_i_spend` call it means. `answerSpendQuestion` then runs that tool on the asker's own
Partner snapshot, and the answer is `factsAnswer`'s own words (`source: "facts"`, no model call). It is **strict on purpose**: the
whole question has to fit, with exactly one amount ($, "dollars", "bucks", or one bare number after a spending lead), at most one
day, at most one envelope named as whole words, and nothing that makes it another question (a condition, a time span, a bill, a
second thing to look up, "how much can I spend"). Anything else, such as "can I spend 2 hours there", goes on to the model as before.

- **The place**: "in Omaha", "at Sioux Falls", "in council bluffs, iowa" (a place of core's table, said after in, at, near, around, from or within)
  names where it is bought; left out it is the household's default place, and the answer names the place only when it is not the default.
  Two places, or a place's name said any other way ("can I spend $40 omaha"), is not read here and goes to the model, which may pick a
  place only when the question says it (`place-not-in-question`).
- **The sales tax** comes from the place's rate like the page: the amount is the price and the check is on the total. Saying "no
  tax", "tax free", "without sales tax" or "tax included" / "out the door" means none is added; "plus tax" is what it already does.
  "With tax" alone is ambiguous, so it isn't read. A question that talks about tax in any other way is still turned away by
  `refusalFor`, which now reads a spend question's tax words as part of the check (`bobRefusalFor`).
- **No cost, works while Bob rests.** It is answered before the model is looked for, so it works with no `AI` bound, with the day's
  neurons used up, and for a person at their typed-question limit. It books no neurons and takes none of the asker's 30 typed-question
  places.
- **An abuse limit, not a cost limit.** Each such question writes one line to `bob_asks` (`ask`, 0 neurons, 0 calls) under the key
  `direct:<asker>` (the prefix keeps these out of the typed-question count and the neuron sums; no migration), and one asker may make
  300 a household day (`DIRECT_ASKS_PER_DAY`). Past it Bob says he is resting until midnight; the suggested questions and typed
  questions still work.
- **Private envelopes** work as everywhere: the envelope's name is matched only among the names the asker may see, and an answer shows
  the amount, never another person's private envelope's name.
- **The demo** answers it with the same core function on the mock household, so it shows the real words.

### A plain "Can I borrow" question (MR-285)

`parseBorrowQuestion` (`packages/core/src/bob/borrow-question.ts`) reads "can I borrow $150", "could we borrow 150 from the
mortgage pot", "is it ok to borrow $150 on Dec 10" under the same strict rules (one amount, at most one day, nothing that makes it
another question) and `answerSpendQuestion` answers it from core's `planBorrow` on the asker's own Partner snapshot: the verdict,
the pot before and after, what each paycheck still to come puts back, and what "Can I spend" would say today before and after. It
ends with "Nothing was saved." It is **read-only**: a borrow is only saved by the admin's button on the Money movements page. Only an
admin gets the numbers; a Member is told it is the admin's. It uses the same counted-asks line and works the same way while Bob rests.

- **A chip "Can I spend…?"** is not offered: chips are fixed questions with no blanks, answered the same for everyone, and a chip
  that needs an amount doesn't fit that. The field's hint shows the example instead.

## Insights, flags and "explain this flag", with no model

`parseReadQuestion` (`packages/core/src/bob/read-question.ts`) reads the plain ways of asking for the Insights page or the Flags card
("what are my insights?", "any flags?", "show me the open flags", "why is there a flag on Dec 3?", "explain this flag", "explain the
double charge flag") and returns the tool call it means (`insights`, `flags`, or `explain_flag` with a `date` or a `rule`).
`answerReadQuestion` loads only the one view that call needs (the Worker's loader also reads the household once, which is why these
leave a counted line, below), runs the tool as the asker and answers in `factsAnswer`'s words
(`source: "facts"`, no model call). It is **strict on purpose**, like the spend question: an order is not a read and goes on as
before. "Flag this charge", "flag the big charge", "please flag the envelope" and "now flag the missing bill" are orders (the word
"flag" as a verb: at the start, or right before "any"), however much they sound like a kind of flag; Bob cannot flag
anything, and a question that is not read here is not answered as if he had understood. "The bill flag" means the missing-bill flag. The Worker tries it right after the spend and what-if checks (`apps/worker/src/bob/ask.ts`), the demo does the same in
`mock-bob.ts`, and Discord's `/bob` gets it for free because it asks the same function.

- **The numbers are the pages' own.** `insights` words the `InsightsView` (`buildInsights`, `docs/insights.md`) and `flags` the
  `FlagsView` (`flagsFor`, `docs/flags.md`); neither re-derives anything. Both go through the page's masking, so another person's
  private envelope reads "Private" (amount, never name) and a private purchase is a hidden flag with an amount and no store.
- **"Explain this flag" is deterministic** (`explainFlag`, `packages/core/src/flags/explain.ts`, MR-260). It is built from the flag's
  own facts and the same limits the rule used (`FLAG_LIMITS`): which money rule raised it (MR-240 to MR-246, MR-249, MR-280), the numbers compared,
  how it was rated, and what would clear it ("it clears if the envelope held at least $X", "it stops being raised after Dec 16").
  With no day or kind in the question it explains the highest open flag; a day ("on Dec 3", "yesterday") or a kind ("the double
  charge flag") picks the ones that match, as many as fit in one message, and names the others. No match says so and lists what is open.
- **No model, no cost, an abuse limit.** All three are answered before the model is looked for, so they work with no `AI` bound, with
  the day's neurons used up and for a person at their typed-question limit. They take no neurons and none of the 30 typed-question
  places. Like the plain spend check each one books a `direct:<asker>` line of 0 neurons (`reserveDirectAsk`, the same
  `DIRECT_ASKS_PER_DAY` of 300 a household day, then Bob rests until midnight), because every one of them loads the household and a
  view, in the app and in Discord, so a loop of them must not run up the database. The canary guard, the daily cap and `reserveAsk` are untouched: they sit on the model
  path, which these questions never reach.
- **The tools are `explain: false`.** A store's name comes from the household's bank lines and notes, which must never reach the
  model, so the model is never shown these facts; if a free-text question reaches the model path it can only pick one of these tools
  (`guess.ts` picks the same ones when the model is down; a guess can't carry a day or a kind, so for a question that names one the
  list of flags is answered, never the top flag explained as if it were the one asked about), and the facts are the answer. A pick is checked against the question: an
  `explain_flag` call may carry a `date` or a `rule` only when the question names it (`explainFlagProblem`).
- **A name is cleaned** like every other (`@everyone`, links and digits in a bank line's name never reach the answer), and a canary
  flag is worded without the first characters of the token.
- **Not here:** a suggested question (chips take no blanks and would clash with other edits to `chips.ts`), a button on the Flags
  card, and the reason for a flag's dismissed or snoozed state (the Flags view gives only a count of answered ones).
  The Flags page does not link to Bob; ask in the Ask Bob box or on Discord.

## A plain what-if question, with no model

`parseWhatIfQuestion` (`packages/core/src/bob/what-if-question.ts`) reads "what if we get a 5% raise", "what if Morticia loses her
job", "what if our income stops", "how long would we last" and "what can we cut to stay afloat" (also "...if Morticia loses her job")
the same strict way (the whole question has to fit; a day, a second change, or a raise with no size goes on to the model).
`answerWhatIfQuestion` runs core's `whatIf` (or `whatIfCuts`) on the asker's own Partner snapshot and the answer is the view's own
sentences (`what-if-answer.ts`), `source: "facts"`, no model call, nothing saved. The answer can carry a `link` (`BobLink`: a label and
a `/what-if` path with the changes in a strict query, MR-306); the app draws it as a native link, "Open in What if", and Discord adds it
as a last line. It is tried right after the spend check, before the model's place is taken, so it works while Bob rests, and it shares
the spend check's 300-a-day direct-question count (its own resting words, `BOB_WHAT_IF_LIMIT_WORDS`). The slot is taken when the question
fits the grammar, not when the answer works out: a cuts question naming someone or something the household doesn't have uses a slot and
then goes on to the model. The link's path is checked on the wire: `/what-if`, or `/what-if?` and plain query characters only. "I" is the asker when they are
one of the household's people; in Discord (one shared viewer) a name works and "I" goes on. The demo answers the same way. See
[What if](./what-if).

## Chips

`BOB_CHIPS` is a fixed list. `bobChipsFor(role)` is what a role is offered, and `answerChip(chipId, snapshots, now, asker)`
answers one in `factsAnswer`'s words. Both roles are offered all twenty: checking today, why the tightest day is low, the next payday,
what is left in each envelope, the funds, the subscriptions, the coming bills, **"What's coming up this week?"** (the week ahead), the eight
year in review questions (**"Show my year in review"** and one for each insight), three tax questions (how the forms are coming, what is
missing, the typed result) and **"Can you plan savings for something?"**.

- **The week ahead** (`week_ahead`, chip `week-ahead`, no model) is core's `weekAhead` (`week-ahead.ts`, built on `upcomingBills` in
  `upcoming-bills.ts`) over the same forecast the dashboard builds: the bills (planned money out, and recurring occurrences no entry stands
  for; not paychecks, money in, charges already made or envelope reserves) due today and the six days after, the count and total, which
  bills fall on which day, and the week's lowest balance (and whether it is under the cushion or below zero). It reads the partner snapshot, so a
  Member sees exactly what the Partner page's facts allow. A bill in a private envelope, or one someone ticked Private, shows its amount
  and day as "A private bill" (the same rule as the morning brief); a planned entry is never named by its note ("A planned bill"); a
  recurring item keeps its (cleaned) name. Wordings include "any bills this week?", "what's due this week?" and "how does the week ahead look?".
- **Other wordings.** Each chip has `also`: other ways to ask it ("when do we get paid?", "what's in checking?", "any bills due?"). A typed
  question that is one of them is answered as the chip, with no model, no cap use and no row (`bobChipFor`, used by the Worker and the demo).
  `bobChipKey` ignores case, marks, spacing, "hey Bob, can you tell me" and a trailing "please"; the WHOLE question must be one wording, so
  "how much is in savings" or "when is payday and what is in checking" is no chip (it goes on to the model). A wording has no digits, belongs to
  one chip, and is never read as a spend check or a request to write (a test checks all three). To widen a chip, add a wording and a test.
- **The savings chip** reads no tool: it says fixed words (`BOB_SAVINGS_WORDS`): what to say (what, the cost, an optional day) with an example,
  that Bob then shows a few ways to save and nothing is saved until Confirm, and that the word "private" keeps the plan to the person. The
  example is read by the request patterns (a test). A chip is `{ call }` or `{ say }` (`BobChip`, `bobChipTool`).

## Subscriptions (`subscriptions`, chip `subscriptions`, no model)

The `subscriptions` tool (reads the Recurring snapshot, both people, in the app and in Discord's `/bob`) is core's `subscriptionAudit`
([MR-360](./money-rules#subscriptions)): how many subscriptions are running, what they cost a month and a year (the Recurring
page's own rule), each one with its amount and how often it falls, which went up in the last 12 months (old and new amount, the
difference and percent, the day), and how many ended or start later (counted apart). Its chip is **"What subscriptions do we pay
for?"**; other wordings include "how much do we spend on subscriptions?" and "did any subscription go up?". A typed question with the
word "subscription" in it that is not one of the wordings is guessed to mean this tool (and can use it as a model would). Recurring items carry
no Private mark, so none is hidden; core's `hiddenIds` option names one "A private subscription" when they do.

## The page

Ask Bob is `/bob` in the app (both roles, "Ask Bob" in the Menu); the code is `apps/web/src/pages/bob/`. It is a chat (it reads and explains; a request that writes is only a suggestion to confirm) with one
conversation, kept in memory for this visit and never saved.

- **What it shows:** a heading and the line "Bob explains your numbers. He never approves a purchase.", the suggested questions as buttons
  in one fold that starts shut (both people are offered the same; asking again after one reopens the fold), a field labelled "Your question" with a button "Ask Bob", and the conversation (newest on top, so an answer
  appears right under the field). The conversation is a polite `log`, so an answer is announced once, with its question. "Bob is thinking…"
  is a status line, with no spinner. The button stays where it is and says why it can't be pressed (nothing typed, or Bob is still answering).
- **Where it gets its words:** only from the app's `DataSource`. The API source calls `GET /api/bob/chips` (the Worker answers `{ chips: [{ id, label }] }`; the page reads exactly that and shows each `label` as the chip's words) and
  `POST /api/bob` with `{ question }`, and reads the reply with `bobAnswerSchema`. A chip is asked by sending its own words as the question, so the
  Worker answers a question that is exactly a chip's text from facts alone (no model). The browser never calls a model.
- **The public demo:** the mock answers the suggested questions with `bobChipsFor` / `answerChip` on the Addams household, and answers anything
  typed with "Typing your own question needs the real app." There is no AI in the demo.
- **The four answers:** an answer is plain text, one paragraph per line. A refusal, an "unavailable" and a resting Bob each get a short written
  line under "Bob" that says what kind of answer it is ("Bob can't help with that one", "Bob couldn't answer", "Bob is resting"), then his
  words as given, and their own bar and outline (not colour alone). A resting Bob's own words already say he is back tomorrow, so the page adds only the
  time as supporting text ("Back at 9:00 AM."), in the household's time; if he were back on another day it says which. If Bob can't be reached the
  question stays on screen with a "Try again" that sends it again; focus then goes back to where the question came from (the chip, or the field).
- **A test for the end-to-end side:** home-budget-e2e could open `/bob?as=admin`, press "When is the next payday?" and expect "Next payday is" in the
  conversation, then type a question and expect the demo's "needs the real app" answer.

## Suggestions that write (ADR 0030, MR-227)

Bob can also be asked to do a small thing, in the app and in Discord: add a charge, start a savings plan, change one, close one or set
money aside for one. **He only proposes; the app writes.**

| You type                                                                                                       | Bob proposes                                                          |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| "add a charge of $12.50 at Corner Market on Groceries"                                                         | the charge, in the app's words (`dashboardAddCharge`'s summary)       |
| "I want to buy a laptop for $400 by Jan 15, 2027"                                                              | a choice of ways to save for it (core's `planSavings`), one card each |
| "change my greenhouse plan to $350" / "the greenhouse now costs $5,000" / "move the greenhouse plan to July 4" | an edit (the amount set aside each period, the cost, the date)        |
| "pause the telescope plan" / "close the telescope plan"                                                        | closing it (it can be reopened by the Undo, or on the page)           |
| "I put $50 toward the greenhouse" (optionally "on Dec 2")                                                      | a set-aside for it                                                    |

- **How a request is read.** `parseBobAct` (core, no model) reads the words by fixed patterns: one dollar figure, an optional day, a
  name. A question that merely mentions these words ("can I put $50 toward…?") is a question, not a request, except a question about saving for
  something with a cost, which is the same request ("can I save for a laptop, $400?", "how long to save $400 for a laptop?", "how much should I
  save each paycheck for a laptop, $400?"; "put away" is kept to statements, because "can I put…" is a spend question). Also read: "I want to put
  away / set aside / save up $400 for…", "I'm trying to…", "we're hoping to…" (contractions are expanded first). **Amounts and days in words** are read by core
  itself (`act-spoken.ts`): "four hundred dollars", "twelve hundred", "a grand", "twenty bucks" (a number word needs a scale word or "dollars"/"bucks" after it;
  "two laptops" and "Five Guys" are left alone) and "end of June", "the end of the month", "end of next month", "end of the year" (a month's last day). An
  amount in words beside another amount is two amounts and is refused. The plan or envelope is found by name
  among the ones that person may see; a vague name asks "Which plan?". An amount that isn't whole cents, is zero, negative or more than $1,000,000
  is refused in words. A request the patterns can't read may go to the model, which can only **pick** one of five tools (a charge, plan options,
  an edit, a close, a deposit); it never words a card (`parseActPick`). Every amount and day it names must be one core reads out of the question
  itself (digits, number words, "end of June"), every name must be the question's own words (a plan's item may be a shorter name made only of words
  the question holds), and a pick the question doesn't support is dropped whole, never repaired. What was read is shown back and waits for Confirm.
- **What is shown.** "Bob suggests", then the exact words of what would be saved (`describeProposal` for a plan, the charge's own summary),
  then **Confirm** and **Cancel**. With several plan options you pick one first (Confirm says why it waits). Nothing is saved before Confirm,
  and a suggestion lasts 15 minutes.
- **What happens on Confirm.** The Worker holds the proposal (`bob_proposals`, `src/bob/proposals.ts`); the page sends only its id
  (`POST /api/bob/proposals/:id/confirm` or `/cancel`, both roles, your own proposals only). The server claims it once, then calls the app's own
  validated writer with a request id made from it (a double press writes once), then says "Saved." and, where it can be taken back, offers an **Undo**
  (itself a held proposal; an Undo has no Undo). Anything the app refuses (a plan that changed, an envelope that can't cover it) is said in words and writes nothing.
- **Limits.** 20 suggestions per person per household day. A deterministic reading uses no model and no neurons; only a model pick is counted against the cap.
- **Not here.** Reconcile and every admin editor stay admin-only pages: Bob writes only what a Member may write. A private plan is the owner's:
  nobody else can name it to Bob, and in Discord nobody can.
- **The demo** does the same in memory (`apps/web/src/data/mock-bob-proposals.ts`) with the same core checks and no model; a request it can't read says "needs the real app".

## The docked box

The Ask Bob box is also at the top of four other pages: Can I spend this?, the Dashboard, the Lynx Ledger and Envelopes. It sits
right under the page's heading, before its first card, so the question is the first thing you meet. It is not on Ask Bob's own page,
Help, Emergency, Settings, Account or the editors. The registry decides: a route with `askBobDock: true` in `routes.tsx` gets a
`DockContext` of true from the shell, and the page draws `<AskBobDock />` under its `h1` (it draws nothing when the flag is off).

- **What it is:** a native form: a visible label "Ask Bob", a text field, an "Ask" button and the hint. The suggested questions are in one
  native fold ("Suggested questions", shut at every width, so they never crowd the page's own first card or share a name with its buttons).
  Both people get every question.
- **The answer is inline**, under the box, in a `role="status"` region that is in the page before it has words: the Ask Bob page's own
  compact message (the question, then Bob's words, with the same kind lines and "Back at" time). Two ways on: the link "Keep talking in Ask
  Bob" (opens `/bob`, where the same conversation is already in the list) and a "Close" button.
- **One conversation:** the box and the Ask Bob page share one in-memory controller per data source (`bob-chat.ts`), so a question asked from
  a box is in the page's history, and the page keeps the conversation when you leave and come back. It is never saved. The box shows only the
  answer it last asked, until Close.
- **Focus:** the box never takes focus when a page loads. After Ask, focus is on the field (the field is cleared for the next question) or
  stays on the suggested question that was pressed; Ask with nothing typed puts the reason on the field (`aria-invalid`, described by it)
  and focus in it; Close returns focus to the field; Ask again (after "Couldn't reach Bob") returns it to where the question came from.
- **Limits are the same:** a box question is an ordinary `POST /api/bob` (or a chip, which uses no model): the neuron cap and the per-asker
  cap are unchanged. The demo answers the suggested questions from the mocks and says a typed question needs the real app.

## Add a tool

The registry is data: a tool is its name, one spec and one runner, and nothing else branches on tool names. The compiler
checks the first and last (a name with no runner, or a runner for no name, doesn't compile), and a test checks that a spec and
its runner agree on the snapshot.

1. **Name it:** add it to `BOB_TOOL_NAMES`, and to `BobToolCall` (`types.ts`) with its arguments if it takes any.
2. **Describe it:** add a `BobToolSpec` to `BOB_TOOLS` (`specs.ts`): summary, arguments, `roles` (`BOTH` unless the tool must stay
   the admin's; the owner's default is both), `need` (which snapshot it reads) and `explain: false` only if its own words must be the
   answer (also when its facts hold a store or note name, as `insights` and `flags` do: the model must never see one). A tool a Member may use must read only what the Worker builds for her through the privacy masks (never a Settings,
   bank-pull or reconcile value), and must never name a private thing: a figure is fine, a name is not.
3. **Write it:** add one entry to `BOB_TOOL_RUNNERS` (`tools.ts`): the same `need`, and a facts function built from an existing
   view model or rule. Use `bobMoney()` for every figure, `named()` for every household name, put a whole sentence in each
   fact and the figure in `cents` when it has one, and keep the facts short (the answer must fit in one message). A tool that
   takes arguments reads them in `parseToolCall` (`prompts.ts`).
4. **Test it:** golden tests in `packages/mocks/test/bob.golden.test.ts` (the words on the Addams household, its facts passing
   `validateAnswer`), a chip if there is a fixed question for it, and its facts for each role with a private item present in
   `apps/worker/test/bob/everyone.test.ts` (add its chip to `CHIP_FOR` and its words to `everyone-goldens.ts`).

## For the Worker

Import from `@home-budget/core`: `answerQuestion`, `answerChip`, `bobChipsFor`, `bobLoaderOf`, `factsAnswer`, `BOB_QUESTION_MAX`
and the types `BobAsker`, `BobAskInput`, `BobAnswer`, `BobModel`, `BobRun`, `BobSnapshotLoader`. Import the request and answer
schemas (`bobAskBodySchema`, `bobAnswerSchema`) from `@home-budget/core/wire`. The model is
`@cf/qwen/qwen3.8-27b`: set `reasoning_effort` to `low` (its default, `xhigh`, spends far more output tokens), and count
a run's neurons from `reportedNeurons`, `usage` and `modelCalls` (`neuronsOfRun` in the Worker; a call with no count at all is unknown: count it at its worst case).

## The Worker: the model, and the neuron cap

`askBob(env, { asker, question, channel }, now)` in `apps/worker/src/bob/ask.ts` is the one entry point: the app's route and the
Discord bot both call it. It **never throws** (anything unforeseen is an `unavailable` answer) and returns a `BobAnswer`:
`answer`, `refused`, `unavailable`, or `resting` (with `resetsAt`, the ISO instant Bob is back: the next 00:00 UTC when the
daily allowance is used up, the household's next midnight when one asker has used their share; the words say which).

The order, cheapest first:

1. **Check the question** (empty or over 500 characters is refused) and run core's **refusal check** (tax, investing,
   retirement, orders to change Bob's rules). No model, no cost.
2. **A suggested question** (a chip: the question equals a chip's words, ignoring case and spacing) is answered from facts with
   `answerChip`: no model, **no cap use and no row**. It works with no `AI` bound and with the cap spent.
   **A plain "Can I spend $12.50?"** is answered the same way from the spend check (`answerSpendQuestion`), with one free
   `direct:` line for the abuse limit ([above](#a-plain-can-i-spend-question-with-no-model)).
   **A typed request to write** is then read by `parseBobAct` (no model, no neurons, no row) and answered with a held proposal or words about what is missing.
3. **No model bound** (`env.AI` missing): free text is `unavailable`, in words that point at the suggestions.
4. **Reserve a place** (below): the cap and the per-asker limit are checked and the question's worst case is booked in ONE
   statement, before the model is called. No place is a `resting` answer, with no model call.
5. **Load the asker's data** the way the pages do (`loadHousehold`, `partnerSnapshotOf` / `dashboardSnapshotOf`, `privacyFor`), then
   core's `answerQuestion` with the model.
6. **Book what it really cost** in `bob_asks`, as a second line against the reserve (best effort: a failed write never turns an
   answer into an error, and the worst case simply stays booked).

### Who is asking

The role comes from the database, never from the caller: an active person row with a role gives that role. **Anyone else is one
guest**: an id with no row (the shared Discord id, a stranger), a person with no login (a child), and **an archived person**. A guest
is a **Member with no private envelopes**, whatever id, name or role was passed in, and is read, counted and booked under the single
id `guest`, never the id they sent:

- the snapshots are built for the viewer `guest`, so no id a caller makes up (or an archived person's old id) can match a private
  envelope's creator and unmask it (a test archives a person who made a private envelope and checks nothing of it reaches the model);
- every guest shares ONE per-asker allowance (30 a day), so many made-up ids can't each have their own;
- the name is cleaned before it goes anywhere (`cleanAskerName`: control, format and line-break characters become spaces, 40
  characters at most), because the Worker can't vouch for it.

The private envelopes are masked in the snapshot itself, so they are also not in what the model is given (a test reads the scripted
model's messages for each asker). Core's `bobVerifiedAsker` is the second line of defence: it never trusts a claimed admin role
without a matching admin row.

### The model

`apps/worker/src/bob/ai.ts` is the only file that reads `env.AI` (a source test proves it). It wraps the binding as core's `BobModel`:
`env.AI.run("@cf/qwen/qwen3.8-27b", { messages, max_tokens: 1000, reasoning_effort: "low", temperature: 0.2 })`, and aborts a call
after **20 seconds**. Tests never call it: they pass a scripted model (`askBob`'s optional fourth argument, `{ model, timeoutMs }`,
used only by tests) or a scripted `AI` binding.

**The reply shape is confirmed against the live service** (a `bob:smoke` run on the deployed app, 2026-12-10). The reader is still
tolerant of the other shapes, so a change on Cloudflare's side shows up as "no text" or "no usage", never as a crash:

- the text is `choices[0].message.content` (a string; a list of `{ text }` parts and the older `{ response }` shape are also read), with
  any `<think>...</think>` block (or an unfinished one) removed. **Only `content` is ever used**: the real reply carries the model's
  thinking in a separate `message.reasoning` string, which Bob ignores, and an empty `content` is a failure;
- **`usage.neurons`** (a number) is what the call cost. When it is there it is booked as it is, rounded up, and the call's tokens are
  not priced again;
- otherwise the token counts `usage.prompt_tokens` / `completion_tokens` (or `input_tokens` / `output_tokens`) are priced with the
  maths below; with neither, the call is booked at its worst case (455 neurons). Core carries this per run as `reportedNeurons`,
  `reportedCalls`, `usage` (tokens of the calls with no neuron count) and `usageComplete`.

The real reply, key names only: `id`, `object`, `created`, `model`, `choices[0]` (`index`, `message` (`role`, `content`,
`reasoning`, `refusal` and other empty fields), `finish_reason`), `usage` (`prompt_tokens`, `completion_tokens`, `total_tokens`,
`prompt_tokens_details`, `neurons`) and some null fields.

To check it, run **`npm run bob:smoke -w @home-budget/worker`** with your own account: it posts ONE tiny made-up question to
Cloudflare's REST API (`POST /accounts/{id}/ai/run/@cf/qwen/qwen3.8-27b`) using `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`
from your shell, and prints the reply's **key names and types only** (never the words) plus a plain verdict on each thing Bob reads.
It deploys nothing and changes nothing and costs a few neurons. Look for: `content` is a string (not null), `usage.neurons` or a
`usage` token pair Bob can read, and where the thinking goes (a separate `reasoning` field today; Bob ignores it). If the shape
differs from the list above, fix `ai.ts` and its tests before relying on Bob.

### The maths

Workers AI bills **$0.011 per 1,000 neurons** and gives every account **10,000 neurons a day** free (the Workers Paid plan bills
above that). For `@cf/qwen/qwen3.8-27b` Cloudflare's pricing page (checked 2026-12) says $0.45 per million input tokens and $3.20 per
million output tokens, so:

- input: 0.45 / 0.000011 = **40,909 neurons per million tokens** (0.041 a token)
- output: 3.20 / 0.000011 = **290,909 neurons per million tokens** (0.291 a token)
- a typical question is two calls, about 1,600 tokens in and 260 out: roughly **140 neurons**
- a call with no token count in its reply is booked at its worst case: 4,000 tokens in and `max_tokens` (1,000) out = **455 neurons**

Cached input is cheaper than the full price; counting it at the full price only overestimates, which is the safe side.

### The limits

| Limit               | Default | What it means                                                                                                                                                                  |
| ------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Daily neuron cap    | 8,000   | 80% of the free 10,000, summed over the **UTC day**. Headroom for the last question to get in (it can pass the cap by less than one reserve, 910). About 55 typical questions. |
| Questions per asker | 30      | Model-backed questions per person per **household day**, so one person can't use the household's allowance. About 4,200 neurons at 30 typical questions.                       |

- **Two different days.** Workers AI's free allowance starts over at **00:00 UTC**, so the neuron cap sums over the UTC day (the
  rows' `asked_at`, with an index) and a resting answer for the cap says when the allowance starts over **in the household's own
  clock** ("It starts over at 7:00 PM today"), with `resetsAt` the next 00:00 UTC. For a zone west of UTC that is the evening, so
  the household's evening questions can be a new allowance's. The per-asker limit follows the household's calendar day (the
  `time_zone` Setting, the row's `asked_on`): its resting answer says "until midnight" and `resetsAt` is the household's next
  midnight (where the clocks skip midnight, the first moment of the new day). Tests cover a zone west of UTC across both boundaries.
- **A place is reserved before the model is called, in one statement.** `reserveAsk` is a single
  `INSERT ... SELECT ... WHERE (the UTC day's neurons < the cap) AND (this asker's questions today < the limit)`: SQLite runs it as
  one step, so questions arriving at the same moment can't all pass a check that has room for one. It books the question's
  **worst case**, two calls at 455 neurons = **910**, as an `ask` line. No row inserted means Bob is resting. So the day's reserved
  total can pass the cap by less than one reserve (910) and no more (the default cap's 2,000 of headroom absorbs it), and one asker
  can never hold more than the limit. A test fires 20 questions at once at a cap with room for three, and 45 from one person
  against the limit of 30, with the scripted model held until everyone has tried.
- **The real cost is a second line.** The table is append-only, so after the answer an `adjust` line books `real cost - reserve`
  (negative when it cost less, which is nearly always: about 140 against 910) and the number of calls made, so the two lines add
  up. If that write fails, the worst case simply stays booked: the log errs towards resting, never towards overspending. If the
  household's data can't be loaded (nothing reached the model), the place is given back at once. A question that made no model call
  is not counted against the asker.
- **A failed model call books its worst case**, because a call that failed may still have been billed. So about 17 failing calls
  (455 neurons each) use up the day's 8,000 and Bob rests for everyone, however many people ask. That is on purpose (a broken model
  is not to be hammered), and it is why the first real call should be checked with `bob:smoke` before Bob is turned on.
- **`BOB_DAILY_NEURON_CAP`** (an optional plain variable) overrides the default. It must be a plain whole number from 0 to
  1,000,000; anything else (blank, a sign, a decimal, `1e3`, a unit, a huge number) is ignored and the default stays. `0` switches
  typed questions off for the day while the suggested questions keep working. Keep it at least 1,492 under the free allowance, which is
  what reading a [receipt](./receipts) reserves (10,000 minus 1,492 is the highest cap that can't leave the free tier on the last question).
- Every id with no active person row is **one asker** with ONE allowance of 30 a day (see "Who is asking").
- Resting answers are friendly and say which limit it was: "I'm resting for now: the typed questions share a daily allowance, and
  today's is used up. It starts over at 7:00 PM today. The suggested questions still work.", or, for the per-asker limit, "You've asked me
  a lot of typed questions today, so I'm resting for you until midnight. The suggested questions still work."

### What is stored

**`bob_asks`** (migration 0019) keeps two lines per question that reached the model: an `ask` (the reserve, 0 calls) and an `adjust`
(real cost minus the reserve, and the calls made). Each line has an id, the household day, the moment, who asked (`person_id`: a
person's id or `guest`, at most 64 characters, text with no foreign key), the channel (`app` or `discord`), a `kind`, the neurons and
the number of model calls. **Never the question and never the answer.** The table is append-only (triggers refuse UPDATE, DELETE and a
REPLACE over an existing id; nothing in the Worker upserts), and a negative neuron count is allowed only on an `adjust`. Chips,
refusals, resting answers and no-model answers write nothing, except that a plain spend question and a plain insights or flags question
leave one `ask` line of 0 neurons under `direct:<asker>` for their abuse limit. Nothing about a question or an answer is logged: no `console` call
exists in Bob's code (a source test checks).

### Turning Bob off

- **Typed questions only:** unbind `AI` (remove the `ai` binding from the generated config, or delete the `AI` binding in the
  dashboard) and deploy. Bob then answers only the suggested questions and says so. Or set `BOB_DAILY_NEURON_CAP` to `0`.
- **Never on the public demo:** its config is assets only (a test proves `ai` is absent). The demo's own page answers chips from
  the mock data and says free text needs the real app.
- **Locally:** `wrangler.jsonc` has no `AI` binding (an `ai` binding makes `wrangler dev` and the Worker tests ask for a Cloudflare
  login to start). Locally Bob answers the suggested questions only.

### The route

- `POST /api/bob` with `{ "question": "..." }` (Member and Admin) is a `BobAnswer`, always **200** (resting, refused and unavailable
  too); a body that doesn't fit is 400, a body over 16 KB is 413. The asker is the signed-in person; the body names no one.
- `GET /api/bob/chips` is `{ chips: [{ id, label }] }` for the asker's role (core's `bobChipsFor`), so the page and the demo offer
  the same list. Asking a chip's `label` through `POST /api/bob` is the chip path above.

### Who sees what, in one table

| Thing                                                                                    | Admin (app) | Member (app) | Discord (the guest) |
| ---------------------------------------------------------------------------------------- | ----------- | ------------ | ------------------- |
| Every Bob tool and chip (balances, funds, bills, tightest day, ...)                      | yes         | yes          | yes                 |
| Another person's private envelope or Private transaction                                 | amount only | amount only  | amount only         |
| Your own private envelope, by name                                                       | yes         | yes          | none (no one)       |
| Bank-pull state, reconcile mode and lists, last error, Settings values (but the cushion) | not in Bob  | no           | no                  |
| Typed questions (a model)                                                                | yes         | yes          | yes                 |
| Insights, flags and "explain this flag" (no model): store names                          | own private | own private  | none private        |

"Not in Bob" for the admin means no Bob tool reads it either: the admin's own pages show it, Bob never does.

### Asking from the Discord side

Call `askBob(env, { asker: { id: "discord-household", name: "Household", role: "member" }, question, channel: "discord" }, new Date())`.
It has no row in `people`, so it is the guest: a Member with no private envelopes, and everything private is masked. It shares the
guest's 30 questions a day with every other id that has no person row.

### The canary guard

A tripwire for leaks. `CANARY_TOKENS` is a Worker **secret**: a comma-separated list of made-up strings, **8 characters or more** each
(shorter ones are ignored, because a short one would match ordinary words). Plant them where nothing should ever read them from; if one
turns up in what Bob is about to send to the model, something is leaking.

- **What it does.** Every use of the model goes through the guard (`apps/worker/src/bob/canary.ts`): a typed question, a request the model
  picks, and Tidy up with Bob. If any message holds a token (case ignored), the model is **not called**, `askBob` answers the usual
  "unavailable" words, the place in the day's allowance is given back (no neurons, no model calls), and **one audit line** is written
  (`action = canary_block`: the time, the channel, the token's **first 3 characters**). Once a question has tripped it, the rest of that
  question's calls are stopped without a second line.
- **The flag.** The Flags card shows a **high** flag ("A canary token was caught", MR-246) for 30 days, one per household day. It is
  household-wide like every flag, so "It's fine" hides it for both people.
- **Off by default.** With no secret, an empty one, or only short entries, the guard does nothing and the model is called as always.
- **What is never written.** The token itself, in a log, the audit line, a flag, an error or an answer. The tests use obviously fake
  tokens.
- **What it can't catch.** A catch that could not be written down (the database failed at that moment) still stops the call but raises no flag, because nothing may be logged instead. A token a person splits, spells out or changes other than by letter case; and anything that never goes to
  the model (a chip, a plain "Can I spend" question and a pattern-read request are answered from facts and use no model).
- **Setting it** (you do this; nothing here sets it). From `apps/worker`, against the real app's config (`wrangler.prod.generated.jsonc`;
  `wrangler.generated.jsonc` is the demo's: don't use that one). It asks you to paste the value and shows nothing as you do; paste the tokens
  separated by commas, with no other text:

  ```sh
  npx wrangler secret put CANARY_TOKENS -c wrangler.prod.generated.jsonc
  ```

  Check with `npx wrangler secret list -c wrangler.prod.generated.jsonc`: it names `CANARY_TOKENS`. It is a secret, so it is not in
  `wrangler.jsonc`, and `worker-configuration.d.ts` (generated from that file) does not list it; the typed place is `Bindings` in
  `apps/worker/src/api/env.ts`. To change the list, run the command again; to turn the guard off, `npx wrangler secret delete CANARY_TOKENS -c wrangler.prod.generated.jsonc`.

### A second use of the model: tidying aliases

The Aliases page's **Tidy up with Bob** (`docs/aliases-page.md`, MR-212 to MR-214) asks the same model, through the same `ai.ts`, to
propose which aliases and bank names are one place. It is not a question and Bob's tools are not involved: the model gets a fixed
prompt and a batch of names (never anything tied to a private envelope, never an amount, person, id or envelope name) and returns
JSON that core reads strictly. Nothing the model returns is applied without the admin.

- **One cap.** It takes a place from the same `takePlace` as a question, so a batch counts against the **same daily neuron cap** (8,000) and
  against the admin's 30 model uses a household day. When either is spent the button rests, with the same limits and the same moment
  Bob is back, in words that fit it (`CLEANUP_RESTING`: "I'm resting for now: the model shares a daily allowance ...", not "typed
  questions"; `takePlace` takes the words as a parameter, Bob's own stay the default). Nothing but this one button is affected.
- **Cost.** One call per batch (no second call). The batch holds at most 120 names and 7,000 characters, the reply is limited to 2,000
  tokens (`CLEANUP_MAX_OUTPUT_TOKENS`, passed to `workersAiModel`), and the call times out after 45 seconds. The worst case reserved
  before the call is 4,000 tokens in and 2,000 out = **746 neurons** (`CLEANUP_RESERVE_NEURONS`); the real cost (`usage.neurons`, else
  priced from tokens, else the reserve) is booked as an `adjust` line, exactly as for a question. A failed call books the worst case.
  A batch with fewer than two items makes no call and costs nothing.
- **Stored.** The two `bob_asks` lines (channel `app`) and one audit line (`ai-proposal` on `aliases`, counts and neurons only). Never a
  name, a prompt or an answer.
- **Route.** `POST /api/aliases/cleanup-proposal` (admin only), `apps/worker/src/bob/cleanup.ts`. A Member gets 403 and the model is not
  reached. With no `AI` binding it answers `unavailable` at no cost.
- **Checking it.** `npm run bob:smoke` re-checks the reply shape this relies on. There is no tidy-specific smoke; the first real batch
  should be run by the admin on a small table.
