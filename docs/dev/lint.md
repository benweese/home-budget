# Lint: how `npm run lint` is split, and what it costs

`npm run lint` runs `scripts/lint.mjs`, which starts ESLint four times, one process each, one after the other:
`apps/web`, `apps/worker`, `packages/core` and then everything else (`.` minus those three folders, so a new top-level folder
is still linted). It passes the same rules to every file as the single run it replaced: `strictTypeChecked`, the security
rules and Prettier's rule set, with nothing turned off for a folder to make it fit.

## Why it is split

typescript-eslint's type-aware rules keep every TypeScript program they build in memory for the whole run. One process over the
whole repo ran out of heap (exit 134) at 4 GB. A workspace is one TypeScript program, so one process per workspace frees it
before the next starts. (Switching the type-aware rules off for test files saved only about 0.4 GB on the web app and lost
`no-floating-promises` in tests, so that was not done.)

## Measured (Node 24, 4 cores, this repo on 2026-12-12; peak is the largest process's resident memory)

| Run                                       | Peak memory  | Time  | Result                   |
| ----------------------------------------- | ------------ | ----- | ------------------------ |
| One process, `--max-old-space-size=8192`  | about 5.9 GB | 91 s  | passes                   |
| One process, `--max-old-space-size=4096`  | 4.4 GB       | 122 s | out of memory (exit 134) |
| One process, `--max-old-space-size=3072`  | 3.3 GB       | 84 s  | out of memory (exit 134) |
| `npm run lint` (split), default 4 GB heap | about 3.0 GB | 93 s  | passes, no warnings      |

By folder, alone: `apps/web` 3.0 GB, `apps/worker` 2.3 GB, `packages/core` 1.7 GB, `packages/mocks` 0.9 GB, `scripts` 0.8 GB,
`apps/landing` 0.5 GB, `docs` 0.5 GB, `packages/ui-tokens` 0.4 GB. The web app is the one to watch: past about 3.5 GB there, add a
fifth group for it (split `src` and `test`) in `scripts/lint.mjs`.

## Using it

- `npm run lint` is the whole check. `npm run lint -- <paths>` lints only those paths, in one process.
- Flags alone (`npm run lint -- --fix`, `--quiet`, `--max-warnings 0`) still run all four processes, the flags on each. As soon
  as one argument is a path, it is one process on those paths, as `npx eslint <paths>` would be. A flag that takes a value
  (`--max-warnings 0`) is recognised from a short list in the script; an unknown one followed by a value reads as a path.
- Each process gets a 4 GB heap unless `NODE_OPTIONS` already has a `--max-old-space-size`; any other `NODE_OPTIONS` you set
  are kept and the 4 GB default is added. CI sets 8 GB, which also works, so the workflow's setting can stay or go.

## The security rules

`eslint-plugin-security` runs on all code. Its rules are warnings, and nothing fails the run on a warning (no
`--max-warnings 0` here or in CI), so the rule of this repo is a convention: a warning is a finding to fix before a PR, not
noise. Add `--max-warnings 0` to a run (`npm run lint -- --max-warnings 0`) to make it a failure.

- `detect-object-injection`: read a record through a `Map` (or name the keys), never `obj[key]` with a key that came from outside.
- `detect-non-literal-regexp`: a regular expression is a literal. In Bob's request parser the one `new RegExp` in
  `packages/core/src/bob/act-parse.ts` puts constant pieces together and is marked with the reason. (`guess.ts`, `validate.ts`
  and `spend-question.ts` build a few too, each with its own marker.)
- `detect-unsafe-regex`: counts quantifiers and optional groups, so a long phrase pattern trips it without being a nested loop.
  The Bob request patterns in `act-parse.ts` are marked with the reason (one block marker over the
  patterns and `cleaned()`, so a regex added inside that block is covered too: give it its own check), and `bob-act-redos.test.ts` times worst-case
  500-character questions against all of them (a few milliseconds measured; the test allows 250). A new long pattern needs the
  same: a marked reason and a timing case.
