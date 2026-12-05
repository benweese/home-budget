# scripts/import

The I/O half of the one-time history import (`docs/import.md`, ADR 0017); the pure half is `@home-budget/core/import`.
Node 24 runs the TypeScript directly (`node scripts/import/src/cli.ts <run|check|compare|fixture>`; npm scripts
`import:run`, `import:check`, `import:compare`, `import:fixture` at the repo root; `export` and `verify-upload` below).

- `zip.ts`, `xml.ts`, `xlsx-read.ts`, `xlsx-write.ts`: a dependency-free xlsx reader and writer (the writer only builds
  the fictional fixture, deterministically). Size caps, no zip64, no DOCTYPE.
- `env.ts` the env file and the guards (local only, no Cloudflare credentials, nothing inside a git repo, report folder
  0700). `household.ts` the household file (strict schema). `db.ts` the local database (`node:sqlite`): read what's
  there, replace the previous import by archiving (`imp-<run>-<kind>-<n>` ids; refused unless `--force-rerun` when the
  app changed something since; every read inside the one transaction), read the counts and every entry back. `run.ts` the commands
  (everything passed in, nothing printed); `cli.ts` is the thin wrapper.
- `IMPORT_START_MONTH` (env.ts) picks the first month loaded; `run.ts` `planFrom` passes it, or `RECENT_MONTHS`, and the
  bank lines to `buildImportPlan`, which adds the bank file's history entries (core `import/history.ts`).
- `upload.ts` (`import:export`, `import:verify-upload`) is the export for the real app: it re-runs the one-time check, refuses
  anything that isn't the import's, writes a data-only dump + manifest + counts file into `<REPORT_DIR>/upload-<time>/` and
  prints the commands for a person to run. `upload-format.ts` is its pure half (which tables, the SQL text, the counts file,
  the comparison). A new table in a migration must be put in `UPLOAD_TABLES` or `NOT_UPLOADED` (a test fails until it is).
  It never runs wrangler or reads Cloudflare credentials; the load is a person's command (docs/import.md).
- Never write a real path, file, report or amount here; tests build everything in temp folders from the fictional
  fixture. Never add a way to reach a remote database or Cloudflare. Tests: `npm test` (project `import`).
