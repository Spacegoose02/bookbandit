# Handoff

Where things stand, how to run it, and what's next. Update this file whenever a PR changes any of
those. Change logs live in [changes/](changes/README.md), one file per workstream.

This file is written so an agent or developer with only this repository can pick up any
piece of work. You don't need access to any outside chat or document.

## Picking up work

1. Read [CLAUDE.md](../CLAUDE.md) (rules that must never break, conventions).
2. Read [architecture.md](architecture.md) (the plan) and [ROADMAP.md](ROADMAP.md) (what's done).
3. Pick an unchecked roadmap item. Its workstream, branch prefix, owned files and detailed brief
   are in [workstreams.md](workstreams.md).
4. Check open pull requests and branches with that prefix first, so you don't redo work in flight.
5. Branch from `main` (`ws/<area>-<short-topic>`), keep to your area, run `pnpm typecheck` and
   `pnpm test`, add screenshots for UI changes, tick the roadmap, add a row below, open a PR.

## Current state

Released as **v0.9.0** (2026-12-08). Phases 1 to 5, Family standouts and Personal library on the
[roadmap](ROADMAP.md) are built and merged; the family uses it day to day. Still open:

- The two `ws/migrate` items (Move in from Calibre, Calibre-Web, Kavita, Goodreads/StoryGraph and
  Google Play Books) are built and at **Admin → Move in**, but not yet ticked on the roadmap.
- Android tablet app, Windows app and Storyteller screen pinning are built and waiting on the owner
  checks on real devices (see the end of the roadmap).

People-facing docs: [README](../README.md) and the [user guide](guide/README.md).

## How to run

```sh
corepack enable
pnpm install
pnpm --filter @bookbandit/shared build
pnpm test
pnpm dev   # API http://localhost:8080, web http://localhost:5173
```

Phones and iPads: open the server's address in the browser and add it to the home screen (Saved page has the steps). Offline reading needs HTTPS (or `localhost`), because browsers only run the service worker in a secure context; books are saved per person with "Save for offline" on the book page.

Web UI without a server: `pnpm --filter @bookbandit/web demo` (sample books; add `?demo=kid` to the
URL for kid mode; the demo grown-up is an admin, so `/admin` and `/family` work too). Screenshots: build, `pnpm --filter @bookbandit/web preview --port 4173`, then
`pnpm --filter @bookbandit/web screenshots`.

Sign-in: on an empty database the web app shows "Welcome to BookBandit" and the first person creates
the admin with a username and password. After that, grown-ups sign in with username/password, or
with Google through Tinyauth forward auth (off unless `AUTH_HEADER_EMAIL` is set; the email header is trusted only from `TRUSTED_PROXIES`; set
`GOOGLE_SIGN_IN_URL` to show a Google button), or with single sign-on: set it up under Admin → Connections → Single
sign-on (or with the `SSO_*` env vars) for a "Sign in with Tinyauth" button (steps in
`docker/README.md`). Paired tablets show "Who's reading?" and kids sign in
with a PIN or pictures. The Android app offers "Sign in with your username and password" on its
first screen too, for a grown-up's own device that isn't paired. API details: `apps/server/src/auth/` and `apps/web/API_CONTRACT.md`.

E-readers (OPDS apps, KOReader, Kobo): create a sign-in under **E-readers** in the web app. The
reverse proxy must let `/opds`, `/kosync` and `/kobo` through without Tinyauth; the e-reader signs
in to Bookbandit itself. Setup steps: `apps/server/src/ereader/README.md`.

AI assistants (Claude and others, read-only over MCP): off until an admin turns it on at **Admin →
Connections → AI assistants**; needs a public `https://` address, and the proxy must let `/mcp`, `/oauth/*`
and `/.well-known/oauth-*` through without Tinyauth. Details: `apps/server/src/assistants/README.md`.

Barnaby AI is optional and off until an admin adds a provider at `/barnaby/settings`; local Ollama, cloud
providers, SearXNG web search and kid mode are set up as described in [ai.md](ai.md).

Read-aloud works with the device's own voice out of the box. For better voices with word-by-word
highlighting, run a Kokoro-FastAPI (or Piper) container and set it up at **Admin → Read-aloud**
(`/readaloud/settings`); spoken audio is cached in `CONFIG_DIR/cache/narration`. An optional
offline dictionary for word help goes in `CONFIG_DIR/dictionary.json`. Details:
`apps/server/src/narration/README.md` and `apps/server/src/learning/README.md`.

Family apps: an admin links Den Duty (kids' reading minutes earn chore-app practice points) and
Nighttime Ninja (Send to kitchen from Cook mode) under Admin → Connections; no env vars. Details:
`apps/server/src/family-apps/README.md`.

Data lives in `./data/config` (SQLite) and `./data/books` unless `CONFIG_DIR` / `BOOKS_DIR` are set.
Audiobook folders are read from `./data/audiobooks` (`AUDIOBOOKS_DIR`, `/audiobooks` in Docker), scanned at
startup with the library and from **Admin → Audiobooks**; per-person Audiobookshelf accounts, import and
write-back are on the same page. Details: `apps/server/src/audio/README.md`.

The database is backed up every night to `CONFIG_DIR/backups` (`BACKUP_TIME`, `BACKUP_KEEP`); restore
with `node apps/server/dist/backup/cli.js restore latest` while the server is stopped
(details: `apps/server/src/backup/README.md`, Docker: `docker/README.md#backups`).

End-to-end tests and the 20,000-book performance check: build shared, server and web, then
`pnpm --filter @bookbandit/e2e e2e` and `pnpm --filter @bookbandit/e2e perf` (see `e2e/README.md`).
A new endpoint that returns books gets a check in the matching `e2e/tests/lock-*.spec.ts`.

Library scanning: the server scans `BOOKS_DIR` once when it starts listening (set
`LIBRARY_SCAN_ON_START=false` to turn that off; a missing or empty folder is skipped). An admin can
start another scan with `POST /api/admin/library/scan` and check progress with `GET` on the same path.
New books wait in the admin inbox (`/api/admin/inbox`) until approved. Online metadata lookup is on
by default (`METADATA_ONLINE=false` turns it off); `HARDCOVER_API_TOKEN`, `GOOGLE_BOOKS_API_KEY` and `ISBNDB_API_KEY`
are optional. Details: `apps/server/src/library/README.md`.

Discover pulls Open Library trending lists (and Hardcover's when a Hardcover token is set, in the
admin settings or `HARDCOVER_API_TOKEN`), cached in memory for 6 hours; turning online lookups off
turns the outside lists off. An admin imports a Kindle library at `/discover/kindle-import` (or
`POST /api/admin/kindle/import`). Demo mode has an admin persona too: `?demo=admin`. See
[discover-api.md](discover-api.md).

Moving in from Calibre, Calibre-Web, Kavita, Goodreads/StoryGraph or Google Play Books: **Admin → Move in**
(`/admin/import`). Mount the Calibre library inside `/books` (and scan) so its books match; point the
import at the folder holding `metadata.db` / `app.db`, or upload the file. See `apps/server/src/imports/README.md`.

Android tablet app: `pnpm --filter @bookbandit/web build && pnpm --filter @bookbandit/android build`,
then `cap sync android` and `./gradlew assembleDebug` (JDK 21 + Android SDK). CI builds the APK on
every PR and attaches it to releases. Details and signing: [apps/android/README.md](../apps/android/README.md).

Releasing: on GitHub, Actions > Release > Run workflow (from `main`) with a version such as `0.4.0`.
It tags main's latest commit once CI is green and starts the Docker, desktop and Android release builds.

## Recent changes

Each workstream keeps its own change log in [changes/](changes/README.md), newest first, and
releases are listed on [GitHub Releases](https://github.com/spacegoose02/bookbandit/releases).
Add your entry there, not here.

## Next up

1. Owner: real-device checks (Fire/Android tablet, Windows PC, Kobo, KOReader, offline web app on
   phones), then tick the Phase 2 items they unblock.
2. `ws/migrate`: confirm Move in against a real Calibre/Calibre-Web/Kavita library and tick its items.
3. Keep [the user guide](guide/README.md) current: a PR that changes a screen people use updates the
   matching guide page and, where it helps, its screenshot.

## Decisions so far

- TypeScript monorepo; Fastify + SQLite (Drizzle); React + Vite; foliate-js reader; Capacitor for Android.
- Content lock is enforced on the server; unrated books count as adult; explicit needs an adult's own opt-in.
- No DRM removal. Kindle purchases are metadata-only entries that open the Kindle app.
- Barnaby the raccoon is the mascot, logo and AI chat avatar.
- AI is optional, per-feature provider (local Ollama or cloud), kid AI logged for parents.
