# 0026. Bob: one model, facts-only numbers

- **Status:** Accepted
- **Date:** 2026-12-09

## Context

The household wants to ask the app questions in plain words, in the app and in Discord: what is left, why the tightest day is
low, can we spend this. A language model can word an answer well and can also invent a number. Money here is integer cents with
tested rules ([ADR 0006](./0006-money-integer-cents), [ADR 0016](./0016-view-models-in-core)), and a wrong figure said with
confidence is worse than no answer. The app also has a spend check that is the household's rule; an assistant that "approves" a
purchase would be a second, untested rule.

## Decision

- **The model only explains.** Every number comes from a tested core function (a tool) that returns facts. The model picks a
  tool, then words the facts. A validator rejects any figure that is not in the facts (same value, same sign), and the answer
  is then the facts' own words. The checks are in `packages/core/src/bob/`, pure, with the model and the snapshots injected.
- **One model: Workers AI `@cf/qwen/qwen3.8-27b`.** No switching, no second provider. It is on Workers AI so no key leaves
  Cloudflare, the free allocation (10,000 neurons a day) covers a household, and the plan's cost stays near the Workers Paid
  price. Listed at $0.45 per million input tokens and $3.20 per million output tokens (roughly 0.04 and 0.29 neurons a token at
  $0.011 per 1,000 neurons, so a two-call question is in the order of 100 neurons). Reasoning defaults to its highest level;
  the Worker sets it to `low`. The earlier candidate `@cf/qwen/qwen3-30b-a3b-fp8` is deprecated.
- **Bob never approves spending.** For "can I spend" he runs `partnerCheck` and reports what it says in words; those words are
  never reworded by the model, and the validator refuses approval phrases.
- **Chips cost nothing.** Suggested questions map straight to a tool and are answered from facts with no model call. The public
  demo answers chips only.
- **A Member gets the Member's tools.** The role limits the tool list the model is told, and the tool checks it again.
- **No tax, investing or retirement advice yet:** a fixed refusal, decided before any model call, as is any question that
  tries to change Bob's rules.

## Consequences

- Bob can be wrong only by choosing the wrong tool or wording the right facts badly; he cannot state a made-up figure. A
  plainer answer (the facts) is the price of a false alarm in the validator, and the validator is strict.
- A tool is a small, tested function; adding one needs facts built from an existing rule, never a new calculation here
  (`docs/bob.md` has the steps).
- Facts, and so household figures and line names, are sent to Workers AI (zero data retention is listed for this model) and,
  in Discord, posted to a third party. What each channel may carry is the Worker's and the Discord side's to decide;
  core only guarantees the snapshots it is handed are the asker's own.
- A model question costs neurons; the Worker adds a daily guard and a friendly "resting" answer. Revisit the model choice
  if its price or availability changes.

## Sources

- [qwen3.8-27b on Workers AI](https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/)
- [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)
