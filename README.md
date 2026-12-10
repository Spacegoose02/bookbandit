# Bookbandit

A self-hosted family library and reader for your home server. Bookbandit replaces Calibre,
Calibre-Web and Kavita in one container, plays audiobooks, and is simple enough for a 7-year-old
to use, with a server-enforced lock that keeps grown-up books away from kids.

<img src="docs/screenshots/2026-12-10-tour-home-desktop.png" alt="The grown-up home screen" width="100%">

> **Status: v0.9.0.** Phases 1 to 5 of the [roadmap](docs/ROADMAP.md) are built and the family
> uses it day to day. Still open: the Calibre/Goodreads "Move in" imports are waiting to be ticked,
> and the Android tablet app, Windows app, Kobo and KOReader still need checks on real devices.

## A quick tour

| | |
| --- | --- |
| <img src="docs/screenshots/2026-12-10-tour-reader-desktop.png" alt="Reader"><br>**Reader** for EPUB, AZW3/MOBI, FB2, PDF and comics, with highlights, notes, search and read-aloud. | <img src="docs/screenshots/2026-12-10-tour-kid-home-tablet.png" alt="Kid home" height="300"><br>**Kids' home** with picture themes, reading goals, stickers and only the books they're allowed to see. |
| <img src="docs/screenshots/2026-12-10-tour-discover-desktop.png" alt="Discover"><br>**Discover**: next in your series, moods, prize winners, "Surprise me", and what's popular that you don't have yet. | <img src="docs/screenshots/2026-12-10-tour-storyteller-desktop.png" alt="Storyteller"><br>**Storyteller** for toddlers: big covers, one play button, and Barnaby says goodnight when tonight's stories are done. |
| <img src="docs/screenshots/2026-12-10-tour-family-desktop.png" alt="Family dashboard"><br>**Family dashboard**: what each kid is reading, streaks, requests and Barnaby questions. | <img src="docs/screenshots/2026-12-10-tour-requests-desktop.png" alt="Requests"><br>**Requests**: kids ask, a parent approves, and an admin's downloader fetches it into the inbox. |
| <img src="docs/screenshots/2026-12-10-tour-home-phone.png" alt="Phone" height="300"><br>**Phones**: install it to the home screen and save books to read offline. | <img src="docs/screenshots/2026-12-10-tour-admin-desktop.png" alt="Admin"><br>**Admin**: inbox approval, ratings, librarian tools, backups and connections. |

More screenshots in the [user guide](docs/guide/README.md), and every screen ever captured is in
[docs/screenshots/](docs/screenshots/).

## What it does

- **One library** for ebooks, comics and manga, PDFs, cookbooks and audiobooks. Books stay plain
  files under `/books`; new ones wait in an inbox until an admin approves them.
- **Readers everywhere**: the web app on any browser, an offline-capable phone web app, an Android
  tablet app (Fire tablets too), a Windows app, and Kobo, KOReader and OPDS e-readers.
- **Kids are safe by default**: every book has an age group, unrated books count as adult, and the
  server hides anything above a kid's age. Parents set goals and bedtimes; kids can't change them.
- **Made for kids**: picture sign-in, themes, stickers and badges, a reading garden, read-aloud
  with word highlighting, tap-a-word help and after-chapter quizzes.
- **Grown-up reading**: shelves, star ratings and reviews, followed authors, reading stats and a
  year in review, a family book club with spoiler-safe shared notes.
- **Listening**: built-in audiobook player (or Audiobookshelf), and switch between the audiobook and
  the ebook at the same spot.
- **Barnaby**, the optional AI helper (local Ollama or a cloud provider): ask about your library,
  spoiler-free "story so far", more like this, and a stricter kid mode logged for parents.
- **Getting books in**: requests with parent approval, Shelfmark/sabnzbd/direct downloads (admin
  only), browser uploads, Send to Kindle, and imports from Calibre, Calibre-Web and Kavita.

Bookbandit never removes DRM. Kindle purchases can be listed as metadata-only entries that open the
Kindle app.

## Getting started

```sh
docker run -d --name bookbandit -p 8080:8080 \
  -v /path/to/appdata:/config -v /path/to/books:/books \
  ghcr.io/spacegoose02/bookbandit:latest
```

Open `http://<server>:8080`, create the admin account, and the library scan starts. The
[getting started guide](docs/guide/getting-started.md) walks through people, kids and devices.
Docker Compose, Unraid, single sign-on and backups are in [docker/README.md](docker/README.md).

## Documentation

| For | Read |
| --- | --- |
| Families using it | [User guide](docs/guide/README.md) |
| Running the server | [docker/README.md](docker/README.md), [Barnaby AI setup](docs/ai.md) |
| Developers and agents | [CLAUDE.md](CLAUDE.md), [architecture](docs/architecture.md), [handoff](docs/HANDOFF.md), [workstreams](docs/workstreams.md), [roadmap](docs/ROADMAP.md) |
| API reference | [catalog](docs/catalog-api.md), [sync](docs/sync-api.md), [admin](docs/admin-api.md), [discover](docs/discover-api.md), and a README in each `apps/server/src/<area>/` folder |

## Development

Requires Node 22 and pnpm 10 (`corepack enable`).

```sh
pnpm install
pnpm --filter @bookbandit/shared build
pnpm test
pnpm dev                              # API on :8080, web on :5173 (proxies /api)
pnpm --filter @bookbandit/web demo    # web app with sample books, no server needed
```

| Path | What |
| --- | --- |
| `packages/shared` | Types and rules shared by server, web and apps (content ratings, roles, progress) |
| `apps/server` | Fastify API, SQLite database (Drizzle), background jobs |
| `apps/web` | React web app and reader |
| `apps/android` | Capacitor app for Android and Fire tablets |
| `apps/desktop` | Tauri app for Windows |
| `e2e` | Playwright end-to-end tests and the 20,000-book performance check |
| `docs/` | Guide, architecture, API notes, roadmap and screenshots |
