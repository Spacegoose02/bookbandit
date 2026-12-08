# Ops change log

Backups, end-to-end tests, hardening, performance and releases (`ws/ops`). Newest first.

- 2026-12-08: Speed pass. SQLite now keeps query-planner statistics (`PRAGMA optimize` at startup, after every library scan and every 6 hours; `optimizeDb()` in `apps/server/src/db/client.ts`) and runs with `synchronous = NORMAL` under WAL. Without statistics the planner walked the whole books table by rating for every series, tag, collection and continue-reading shelf; at 20,000 books the home screen (`GET /api/shelves`) went from p50 165 ms / p95 196 ms to 22 / 30 ms, list pages and OPDS got about 40% faster. The Docker image now ships brotli and gzip copies of the web build (`apps/web/scripts/precompress.mjs`) and the server sends them (`preCompressed` in `static.ts`, tests in `static.test.ts`): the main script is about 140 KB over the wire instead of 495 KB.
- 2026-12-06: CI unblocked. The web app moves from `react-router-dom` 6 to `react-router` 7.18.7 (imports now come from `react-router`), which clears the high-severity advisory GHSA-x8j4-g9rr-8j87 that failed the audit check. The Docker image moves from Debian bookworm to trixie because current Calibre releases need glibc 2.38; `libasound2` is `libasound2t64` there.
- 2026-11-14: The Release workflow also starts the Android build on the new tag; a tag pushed by a workflow doesn't start the Android build that follows Docker, so v0.4.0 first shipped without its APK. The Android workflow can also be run by hand with a release tag to build that tag and attach the APK.
- 2026-11-14: **Release workflow**: Actions > Release > Run workflow with a version such as `0.4.0` checks CI passed on main, creates the `v0.4.0` tag and starts the Docker and desktop release builds (the Android APK follows the Docker run), so nobody has to push a tag by hand. Pushing a tag by hand still works.
- 2026-11-14: Nightly SQLite backups to `/config/backups` (keep 7), **Back up now** and downloads on the
  Admin page, and a `restore` command (`docker run … restore latest`) that also restores into a fresh
  container ([backup README](../../apps/server/src/backup/README.md), [Docker README](../../docker/README.md#backups)).
  Playwright end-to-end suite in CI ([e2e/README.md](../../e2e/README.md)): password and PIN sign-in,
  reading sync between two browsers, and the content lock through the web app, the API, OPDS, Kobo,
  KOReader, Barnaby, Discover and requests. Hardening: security headers and a Content-Security-Policy,
  paired devices expire after 180 idle days (`DEVICE_IDLE_DAYS`), a per-address limit on password
  guesses across usernames, and a blocking `pnpm audit --prod` job in CI; zod 4, drizzle-orm 0.45,
  nodemailer 10 and @fastify/static 10 to clear the high advisories. 20,000-book performance check
  in CI; five missing indexes (migration `0014_ops`) took OPDS "Recently added" from 15 s to 35 ms and
  the series list from 700 ms to 60 ms (this PR)
