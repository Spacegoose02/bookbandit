# Library ingest and metadata

Scans `BOOKS_DIR`, reads metadata, looks books up online, rates them, and puts new books
in the admin inbox. Files stay plain files; the database can be rebuilt by rescanning
(admin ratings, approvals and series edits are the exceptions).

## Folder conventions

- Any layout works: Calibre (`Author/Title (id)/file.epub`), `Author/Title.epub`,
  `Author - Title (Series #2).epub`, or a flat folder.
- **Rating folders** (any depth, case-insensitive) set a rating: `explicit`/`erotica` →
  explicit, `adult`/`adults`/`mature` → adult, `teen`/`ya`/`young adult` → teen,
  `middle grade` → middle grade, `kids`/`children`/`picture-books` → kids.
- Hidden folders are skipped. Rejected inbox books go to `.rejected/` so rescans ignore them.

## Ratings (fail closed)

Every signal proposes a rating and the most restrictive wins; no signal = unrated = adult.

| Signal | Source | Example |
| --- | --- | --- |
| Rating folder | `folder` | `/books/adult/…` → adult |
| Google Books `maturityRating: MATURE` | `metadata` | → at least adult |
| ComicInfo `AgeRating` | `metadata` | `Adults Only 18+` → explicit, `Everyone 10+` → middle grade |
| Genres / subjects / content warnings | `keywords` | Erotica → explicit, Young Adult → teen, Juvenile → middle grade, Picture books → kids |

Admin ratings are never replaced. After approval, automatic ratings can only make a book
*more* restrictive, so a later lookup can never unlock a book for a kid.

## Online lookup

Hardcover (when `HARDCOVER_API_TOKEN` is set), Google Books (`GOOGLE_BOOKS_API_KEY` optional)
and Open Library. ISBN first, then title + author with a plausibility check. Turn off with
`METADATA_ONLINE=false`. Lookups fill empty fields only; titles and authors from the file win.

## Scanning

A scan runs when the server starts (`LIBRARY_SCAN_ON_START=false` turns it off; it's skipped
when `BOOKS_DIR` is missing or empty) and whenever an admin calls `POST /api/admin/library/scan`.

A scan with `BOOKS_DIR` missing or empty while books are known fails and changes nothing: the drive is
probably not mounted. When single files go, their book stays, and the same file coming back (by hash)
rejoins it (`removed_files`).

## Admin API (all `requireAdmin`)

| Method | Path | What |
| --- | --- | --- |
| `POST` | `/api/admin/library/scan` | Start a scan (202; one at a time) |
| `GET` | `/api/admin/library/scan` | Status, progress, last report |
| `GET` | `/api/admin/inbox?limit&offset` | Books waiting for approval, with files, rating and possible duplicates |
| `POST` | `/api/admin/inbox/approve` | `{ ids, rating? }` bulk approve |
| `POST` | `/api/admin/inbox/:id/approve` | `{ rating? }` |
| `POST` | `/api/admin/inbox/:id/reject` | `{ deleteFiles?: false }` moves files to `.rejected/` |
| `PUT` | `/api/admin/books/:id/rating` | `{ rating \| null }` admin rating |
| `POST` | `/api/admin/books/:id/metadata/refresh` | Online lookup now |
| `GET` | `/api/admin/library/duplicates` | Same bytes at several paths; separate books with the same ISBN or title |

## Reader API (content lock: 404 when locked or not yet approved)

| Method | Path | What |
| --- | --- | --- |
| `GET` | `/api/books/:id/cover` | Cover image bytes |
| `GET` | `/api/books/:id/files/:fileId` | The book file, with `Range` support and the right `Content-Type`. DRM-protected MOBI/AZW3/EPUB files answer 409 (we never remove DRM). |

Covers are saved to `CONFIG_DIR/covers/<bookId>.<ext>`; `books.cover_path` is relative to `CONFIG_DIR`.
