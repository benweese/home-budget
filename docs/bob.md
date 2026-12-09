# Bob

Bob is the in-app helper you can ask about the household's numbers, in the app and in Discord. He is **read-only**:
he looks numbers up and explains them. He never changes anything, never approves spending (for "can I spend $X" he
reports what the app's own check says) and gives no tax, investing or retirement advice yet.

The first half of this page is about the pure part, in `packages/core/src/bob/`. It holds no network call and no clock: the
Worker injects the model, the snapshots and `now`. [The Worker section](#the-worker-the-model-and-the-neuron-cap) says how that is
done (`apps/worker/src/bob/`, the route, the daily cap). The screen and the Discord side are built on top of it.

## How an answer is made

1. **Chips** (suggested questions) are answered from facts alone: no model, no cost. The public demo answers chips only.
2. **Free text** goes through `answerQuestion`:
   1. `refusalFor` turns away tax, investing, retirement and anything that tries to change Bob's rules, with fixed words and
      no model call.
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

| Tool                | Tells                                                        | Reads            | Who   |
| ------------------- | ------------------------------------------------------------ | ---------------- | ----- |
| `can_i_spend`       | What the app's spend check says for an amount (and envelope) | partner snapshot | both  |
| `envelopes`         | What is left in each envelope this week, and custom ones     | partner snapshot | both  |
| `next_payday`       | The next payday and what it brings in                        | partner snapshot | both  |
| `balances`          | Checking today, the bank, the tightest day, payday, verdict  | dashboard        | admin |
| `funds`             | Each fund's tally and what savings owes checking             | partner snapshot | admin |
| `upcoming`          | The next ten bills and paydays in 30 days                    | recurring        | admin |
| `explain_low_point` | The paydays and biggest charges before the tightest day      | dashboard        | admin |

- A **Member** gets only what Partner's page shows. The prompt doesn't even mention the other tools, and `runBobTool` checks
  the role again.
- A tool takes the asker's snapshot and refuses one that isn't theirs (its viewer must be the asker, and a person row, when
  there is one, must give the asker's role). The caller shapes the snapshots for the asker exactly as the pages do, so
  another person's private envelope stays masked as they would see it.
- **An asker with no person row** (the Discord bot asks as "the household") is a **Member** with no private envelopes of
  their own: `bobVerifiedAsker` never trusts a claimed admin role without a matching admin row, so such an asker can't use an
  admin tool by saying so. Core adds the missing Member row to the snapshot for the page functions, so the Worker needs no
  workaround.
- `upcoming` reads the Recurring page's snapshot, which carries no viewer, so nothing in core can check whose it is: it is
  admin-only, and the caller builds it for the admin as the page does.
- A tool never sees the question: the same snapshot and call always give the same facts.
- `can_i_spend` calls `partnerCheck` and says "The check says yes / ask Gomez / no". It echoes the amount, never text the
  asker typed, and says nothing was added or moved.

## Chips

`BOB_CHIPS` is a fixed list. `bobChipsFor(role)` is what a role is offered, and `answerChip(chipId, snapshots, now, asker)`
answers one in `factsAnswer`'s words. Member chips are next payday and what is left in each envelope; the admin also gets
checking today, why the tightest day is low, the funds and the coming bills.

## Add a tool

The registry is data: a tool is its name, one spec and one runner, and nothing else branches on tool names. The compiler
checks the first and last (a name with no runner, or a runner for no name, doesn't compile), and a test checks that a spec and
its runner agree on the snapshot.

1. **Name it:** add it to `BOB_TOOL_NAMES`, and to `BobToolCall` (`types.ts`) with its arguments if it takes any.
2. **Describe it:** add a `BobToolSpec` to `BOB_TOOLS` (`specs.ts`): summary, arguments, `roles`, `need` (which snapshot it
   reads) and `explain: false` only if its own words must be the answer.
3. **Write it:** add one entry to `BOB_TOOL_RUNNERS` (`tools.ts`): the same `need`, and a facts function built from an existing
   view model or rule. Use `bobMoney()` for every figure, `named()` for every household name, put a whole sentence in each
   fact and the figure in `cents` when it has one, and keep the facts short (the answer must fit in one message). A tool that
   takes arguments reads them in `parseToolCall` (`prompts.ts`).
4. **Test it:** golden tests in `packages/mocks/test/bob.golden.test.ts` (the words on the Addams household, the Member
   refusal, its facts passing `validateAnswer`), and a chip if there is a fixed question for it.

## For the Worker

Import from `@home-budget/core`: `answerQuestion`, `answerChip`, `bobChipsFor`, `bobLoaderOf`, `factsAnswer`, `BOB_QUESTION_MAX`
and the types `BobAsker`, `BobAskInput`, `BobAnswer`, `BobModel`, `BobRun`, `BobSnapshotLoader`. Import the request and answer
schemas (`bobAskBodySchema`, `bobAnswerSchema`) from `@home-budget/core/wire`. The model is
`@cf/qwen/qwen3.8-27b`: set `reasoning_effort` to `low` (its default, `xhigh`, spends far more output tokens), and count
a run's neurons from `modelCalls` and `usage` (a call without usage is unknown: count it at its worst case).

## The Worker: the model, and the neuron cap

`askBob(env, { asker, question, channel }, now)` in `apps/worker/src/bob/ask.ts` is the one entry point: the app's route and the
Discord bot both call it. It **never throws** (anything unforeseen is an `unavailable` answer) and returns a `BobAnswer`:
`answer`, `refused`, `unavailable`, or `resting` (with `resetsAt`, the start of the household's next day as an ISO instant).

The order, cheapest first:

1. **Check the question** (empty or over 500 characters is refused) and run core's **refusal check** (tax, investing,
   retirement, orders to change Bob's rules). No model, no cost.
2. **A suggested question** (a chip: the question equals a chip's words, ignoring case and spacing) is answered from facts with
   `answerChip`: no model, **no cap use and no row**. It works with no `AI` bound and with the cap spent.
3. **No model bound** (`env.AI` missing): free text is `unavailable`, in words that point at the suggestions.
4. **The cap** and **the per-asker limit** (below): either one reached is a `resting` answer, with no model call.
5. **Load the asker's data** the way the pages do (`loadHousehold`, `partnerSnapshotOf` / `dashboardSnapshotOf`, `privacyFor`), then
   core's `answerQuestion` with the model.
6. **Book what it cost** in `bob_asks` (best effort: a failed write never turns an answer into an error).

### Who is asking

The role comes from the database, never from the caller: a person row (not archived, with a role) gives that role; **an id with no
row** (the shared Discord id `discord-household`, a child with no login, a stranger) is a **Member with no private envelopes of
their own**, whatever role was passed in. So every private envelope is masked for them and nothing admin-only is offered. Core's tools
look for the snapshot's viewer in its list of people, so for such an asker the Worker adds them to that list (as a Member) in the
snapshot Bob reads; nothing else about the snapshot changes. The private envelopes are masked in the snapshot itself, so they are
also not in what the model is given (a test reads the scripted model's messages for each asker).

### The model

`apps/worker/src/bob/ai.ts` is the only file that reads `env.AI` (a source test proves it). It wraps the binding as core's `BobModel`:
`env.AI.run("@cf/qwen/qwen3.8-27b", { messages, max_tokens: 1000, reasoning_effort: "low", temperature: 0.2 })`, reads
`choices[0].message.content` and `usage.prompt_tokens` / `completion_tokens` (the older `{ response }` shape too), and aborts a call
after **20 seconds**. A reply with no text (a reasoning model that spent every token thinking) counts as a model failure, so core falls
back to the tool's own words or says `unavailable`. Tests never call it: they pass a scripted model (`askBob`'s optional fourth
argument, `{ model, timeoutMs }`, used only by tests) or a scripted `AI` binding.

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

| Limit               | Default | What it means                                                                                                                                        |
| ------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Daily neuron cap    | 8,000   | 80% of the free 10,000: headroom for a call in flight when the cap is crossed. About 55 typical questions a day.                                     |
| Questions per asker | 30      | Model-backed questions per person per household day, so one person can't use the household's allowance. About 4,200 neurons at 30 typical questions. |

- **The day** is the household's calendar day (the `time_zone` Setting), not UTC's: the cap resets at the household's midnight,
  and `resetsAt` is that instant in UTC. Workers AI's own free allowance resets at 00:00 UTC, so the two days don't line up; the
  8,000 cap and the headroom absorb it, and the dashboard's number is the one to trust for the bill.
- **The cap check** is `SUM(neurons)` of today's rows `>= cap` (so a cap of 500 rests at exactly 500 spent). It is checked before a
  question and the question's own cost is booked after, so one question can take the day past the cap by its own cost; two at the
  same moment can both pass. That is why the default sits below 10,000.
- **`BOB_DAILY_NEURON_CAP`** (an optional plain variable) overrides the default. It must be a plain whole number from 0 to
  1,000,000; anything else (blank, a sign, a decimal, `1e3`, a unit, a huge number) is ignored and the default stays. `0` switches
  typed questions off for the day while the suggested questions keep working.
- The shared Discord id is **one asker** with its own 30 a day (the household in the server shares it).
- A resting answer comes with friendly words: "I'm resting for today ... the suggested questions still work, and I'll be back
  tomorrow", or, for the per-asker limit, "You've asked me a lot of typed questions today, so I'm resting for you until tomorrow."

### What is stored

One row in **`bob_asks`** (migration 0019) per question that reached the model: an id, the household day, the moment, who asked
(`person_id`, text with no foreign key so `discord-household` fits), the channel (`app` or `discord`), the neurons it cost and
the number of model calls. **Never the question and never the answer.** The table is append-only (triggers refuse UPDATE, DELETE and
a REPLACE over an existing id; nothing in the Worker upserts). Chips, refusals, resting answers and no-model answers write nothing.
Nothing about a question or an answer is logged: no `console` call exists in Bob's code (a source test checks).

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

### Asking from the Discord side

Call `askBob(env, { asker: { id: "discord-household", name: "Household", role: "member" }, question, channel: "discord" }, new Date())`.
It has no row in `people`, so it is a Member with no private envelopes, and everything private is masked.
