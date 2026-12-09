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

- every **dollar figure** is one the facts wrote, with the same value **and the same sign** (money out keeps its minus,
  MR-160), so a rounded, made-up or sign-flipped amount fails;
- every **other number** (a date, a count, a year inside a name) appears in the facts;
- no figure is spelled out ("two hundred dollars", "about five hundred") or abbreviated ("$2k", "1e3"), and no numeral is
  anything but a plain digit (full-width, Arabic-Indic, "½" and "²" are refused), unless the facts use that very word;
- the minus is read as written: a dash of any width, "minus" or "negative" before the figure all count as money out;
- there is no markup, link, `@` mention, backtick, HTML entity or hidden character, and nothing that approves a purchase
  ("go ahead", "approved");
- it isn't empty and fits in one message (1,900 characters).

It is strict on purpose: a false alarm costs only a plainer answer, never a wrong one.

### What it can't catch

The validator checks figures, not meaning. A model can still say something misleading in words that hold no number ("that
looks fine"), and a name or note in the facts can try to steer it (the household typed it, so it is data, not trusted):
the worst it can do is word the facts badly, because it has no tool that changes anything and its text can't carry a figure
that isn't in the facts. Spelled-out ordinals ("the fourth") are not caught. `factsAnswer` leaves `@ < > \`` out of notes and
names so nothing in an answer can ping or tag anyone where it is posted.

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
- A tool takes the asker's snapshot and refuses one that isn't theirs (its viewer must be the asker, with the asker's role).
  The caller shapes the snapshots for the asker exactly as the pages do, so another person's private envelope stays masked
  as they would see it. `explain_low_point` withholds another person's Private lines again when it is handed a Ledger snapshot.
- A tool never sees the question: the same snapshot and call always give the same facts.
- `can_i_spend` calls `partnerCheck` and says "The check says yes / ask Gomez / no". It echoes the amount, never text the
  asker typed, and says nothing was added or moved.

## Chips

`BOB_CHIPS` is a fixed list. `bobChipsFor(role)` is what a role is offered, and `answerChip(chipId, snapshots, now, asker)`
answers one in `factsAnswer`'s words. Member chips are next payday and what is left in each envelope; the admin also gets
checking today, why the tightest day is low, the funds and the coming bills.

## Add a tool

1. Add its name to `BOB_TOOL_NAMES` and its call shape to `BobToolCall` (`types.ts`).
2. Add a `BobToolSpec` to `BOB_TOOLS` (`specs.ts`): summary, arguments, roles, which snapshot it needs, and `explain: false`
   if its own words must be the answer.
3. Write its facts function in `tools.ts` from an existing view model or rule and add a `case` to `runBobTool`. Use `bobMoney()`
   for every figure, put a whole sentence in each fact and the figure in `cents` when it has one. Keep the facts short: the
   answer must fit in one message.
4. If it takes arguments, read them in `parseToolCall` (`prompts.ts`) and say how in the spec.
5. Golden tests in `packages/mocks/test/bob.golden.test.ts`: the words on the Addams household, the Member refusal, and the
   facts passing `validateAnswer`. Add a chip if there is a fixed question for it.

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
- **Where it gets its words:** only from the app's `DataSource`. The API source calls `GET /api/bob/chips` (a list of `{ id, text }`) and
  `POST /api/bob` with `{ question }`, and reads the reply with `bobAnswerSchema`. A chip is asked by sending its own words as the question, so the
  Worker answers a question that is exactly a chip's text from facts alone (no model). The browser never calls a model.
- **The public demo:** the mock answers the suggested questions with `bobChipsFor` / `answerChip` on the Addams household, and answers anything
  typed with "Typing your own question needs the real app." There is no AI in the demo.
- **The four answers:** an answer is plain text, one paragraph per line; a refusal and "unavailable" show Bob's words as given; a resting Bob shows
  his friendly line and when he is back, in the household's time ("Bob is back tomorrow at 9:00 AM."). If Bob can't be reached the question stays on
  screen with a "Try again" that sends it again.
- **A test for the end-to-end side:** home-budget-e2e could open `/bob?as=admin`, press "When is the next payday?" and expect "Next payday is" in the
  conversation, then type a question and expect the demo's "needs the real app" answer.
