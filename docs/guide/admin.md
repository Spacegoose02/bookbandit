# Running the library

Everything here is under **Admin**, and only the admin can open it.

<img src="../screenshots/2026-12-10-tour-admin-desktop.png" alt="Admin overview" width="800">

The **Overview** shows what's waiting, the last library scan (with **Scan now**), and backups.

## Inbox

New books, whether scanned, uploaded or downloaded, wait in the **Inbox** and nobody else sees them
until you approve. Check the details Bookbandit looked up (Open Library, Google Books, Hardcover), fix
anything wrong, set the age group, and approve. Likely duplicates are shown and can be merged.
Several books can be approved at once.

<img src="../screenshots/2026-11-14-admin-inbox.png" alt="Inbox" width="800">

## Ratings

**Needs a rating** lists books with no age group yet. Until you rate them they count as adult, so
kids can't see them. If Barnaby is set up, his rating helper suggests a group with a reason; you
still make the call.

<img src="../screenshots/2026-11-14-admin-needs-rating-barnaby.png" alt="Needs a rating with Barnaby's suggestions" width="800">

## Editing books

The admin can edit any book from the pencil on its cover or its page: details,
tags, artwork, series and advanced fields. **Librarian** adds bulk edit, a cover editor,
library-wide duplicates, a library health page, and format conversion (including KEPUB for Kobos).
**Categories** maps messy subjects onto a short list you can rename, merge or hide.

<p>
<img src="../screenshots/2026-11-15-web-book-editor-details-desktop.png" alt="Book editor" width="400">
<img src="../screenshots/2026-11-14-librarian-health.png" alt="Library health" width="400">
</p>

## Moving in from Calibre and others

**Move in** imports from Calibre (`metadata.db`: series, tags, identifiers, covers), Calibre-Web
(`app.db`: read status and shelves), Kavita (progress and collections), Goodreads/StoryGraph CSV and
Google Play Books. Mount the Calibre library inside `/books` and scan first so the books match. Each
import shows a dry-run report before it changes anything.

<img src="../screenshots/2026-11-14-admin-import-calibre.png" alt="Calibre import" width="640">

## Downloads and uploads

Under **Requests → Downloaders**, connect Shelfmark or sabnzbd (with a Newznab indexer), or allow
direct links. Approved requests can then download automatically into the inbox. **Upload** takes
book files straight from the browser; you can let other grown-ups upload too. Kids never can.

<img src="../screenshots/2026-11-14-requests-downloaders.png" alt="Downloaders" width="640">

## Connections

**Connections** holds Audiobookshelf, email for Send to Kindle, metadata lookup keys, single
sign-on, [AI assistants](devices.md#ai-assistants), and the family apps (Den Duty and Nighttime Ninja). Settings saved here apply without a
restart.

<img src="../screenshots/2026-11-14-admin-connections.png" alt="Connections" width="640">

## Audiobooks

**Audiobooks** scans `/audiobooks` (one folder per book), links per-person Audiobookshelf accounts,
imports their progress and bookmarks, and writes listening positions back while both run.

## Barnaby AI

**Barnaby AI** picks a provider for each job: local Ollama, an OpenAI-compatible server, Anthropic or
Gemini, plus optional SearXNG web search. It also shows usage and cost. Full setup:
[ai.md](../ai.md).

<img src="../screenshots/2026-11-14-ai-settings-desktop.png" alt="Barnaby AI settings" width="640">

## Read-aloud voices

Read-aloud works with the device's own voice. For better voices with word-by-word highlighting, run
a Kokoro-FastAPI (or Piper) container and pick its preset under **Read-aloud**, then **Save and
test**. Steps: [apps/server/src/narration/README.md](../../apps/server/src/narration/README.md).

<img src="../screenshots/2026-11-14-readaloud-admin-settings.png" alt="Read-aloud settings" width="640">

## Backups

The database is backed up every night (03:00 by default; set `TZ` on the container) and the last 7
are kept. **Back up now** and downloads are on the Overview. Books aren't in the backup because they
stay as plain files in `/books`. To restore, see
[docker/README.md](../../docker/README.md#backups).

<img src="../screenshots/2026-11-14-admin-backups.png" alt="Backups" width="640">
