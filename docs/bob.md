# Bob

Bob is the in-app helper you can ask about the household's numbers, in the app and in Discord. He is **read-only**:
he looks numbers up and explains them. He never changes anything, never approves spending (for "can I spend $X" he
reports what the app's own check says) and gives no tax, investing or retirement advice yet.

Most of this document is about the pure part, in `packages/core/src/bob/`. It holds no network call and no clock: the Worker
injects the model, the snapshots and `now`. (The Worker route, the screen and the Discord side are built on top of it.)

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

## The page

Ask Bob is `/bob` in the app (both roles, "Ask Bob" in the Menu); the code is `apps/web/src/pages/bob/`. It is a read-only chat with one
conversation, kept in memory for this visit and never saved.

- **What it shows:** a heading and the line "Bob explains your numbers. He never approves a purchase.", the suggested questions as buttons
  (a Member is offered fewer), a field labelled "Your question" with a button "Ask Bob", and the conversation (newest on top, so an answer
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
