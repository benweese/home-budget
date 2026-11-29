# packages/core

Pure money rules: no platform APIs (no D1, no fetch, no `Date.now()`), so the Worker, scripts and tests share
them. Integer cents, `'YYYY-MM-DD'` calendar dates.

- **Dates:** an `IsoDate` is a calendar date with no time and no time zone; all day math works on it, so a
  daylight-saving change can never shift a day. The only place a moment in time becomes a date is
  `dateInZone(instant, timeZone)`, and the household time zone always comes in as an argument (a setting),
  never from code.
- **Envelope weeks:** `envelopeWeek(date)`. Tue–Mon from Tue 2026-11-24, Mon–Sun before; the week of Mon
  2026-11-16 runs eight days, through Mon 2026-11-23 (the one-day bridge).
- **Bank calendar:** Federal Reserve holidays (a Sunday holiday is also observed Monday; a Saturday one isn't
  moved). Closed = Sat, Sun, holidays; business day = the rest; clearing weekend = Sat, Sun, Mon + holidays.
- **Schedules:** `scheduledDates(schedule, from, to)` gives each time a schedule falls (scheduled + actual
  date after the shift). A rule change never edits a schedule in place: `changeSchedule` ends it the day before
  and starts the new one, so history keeps the old rule.
- Tests use made-up dates and zones only. Tests run in Node (`vitest.config.ts`).
