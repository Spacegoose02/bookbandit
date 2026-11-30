# Personal library (`ws/personal`)

A person's own corner of the library: shelves, star ratings and reviews, followed authors,
reading stats with a yearly challenge, and notifications. Tables are in `schema.ts`
(migration `0018_personal`). None of it is rebuilt by a rescan.

Every route that returns books filters with `visibleBooksWhere(reader)` or checks the book with
`loadVisibleBook` (CLAUDE.md rule 1). A book that is re-rated above someone's level, or sent back
to the inbox, quietly drops off their shelves, ratings list, stats and notifications.

## Shelves (private to the person)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/my/shelves` | Want to read first (made on first use), then named shelves with `count` and up to 4 `preview` books |
| POST | `/api/my/shelves` | `{ name }`, 1 to 60 characters, unique per person, up to 50 shelves |
| PATCH / DELETE | `/api/my/shelves/:id` | Rename or delete a named shelf; Want to read can't be renamed or deleted (422) |
| GET | `/api/my/shelves/:id/books` | `?limit&offset`; each item has `book`, `addedAt`, `finished`, `myStars` |
| PUT / DELETE | `/api/my/shelves/:id/books/:bookId` | Add or remove; 404 for a book the person can't see |
| GET | `/api/my/books/:bookId/shelves` | Every shelf with `has` for this book (the book page menu) |

`:id` can be `want-to-read`. Someone else's shelf is a 404.

## Ratings and reviews (shown to the household)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/books/:id/reviews` | `{ count, average, mine, others[] }` for people in the same household |
| PUT | `/api/books/:id/review` | `{ stars: 0.5..5 in half stars, review?: ≤5000 chars, spoiler?: boolean }` |
| DELETE | `/api/books/:id/review` | Removes your rating |
| GET | `/api/my/reviews` | Your ratings, newest first |

Stars are the person's opinion, not the content (age) rating. Kids can rate too.

## Followed authors

`GET /api/my/authors`, `GET /api/my/authors/following?ids=a,b`, `PUT` / `DELETE /api/my/authors/:id`.
Following needs at least one book by that author the person can see (otherwise 404).

## Stats and challenge (self only)

`GET /api/my/stats?year=2026&utcOffset=-300` returns `totals` (seconds read and listened, days
read, books, pages), `streak` (current and longest, all time), `months` (12), `weekdays` (Monday
first), `years` (books per year), `topAuthors`, `averageStars`, `favourite`, `finished` and
`challenge`. Time comes from `reading_sessions`; finished books from `reading_progress.finished`
plus `reading_history` rows with status `read` (Goodreads, StoryGraph, Calibre-Web, Kavita imports),
deduplicated by library book. Imported books the family doesn't own show title and author only.

`PUT /api/my/challenge { year, target }` and `DELETE /api/my/challenge/:year`.

## Notifications

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/notifications` | `?limit&unread=true`; `{ unread, items[] }` |
| GET | `/api/notifications/count` | `{ unread }`, for the bell (the web app asks every 2 minutes) |
| POST | `/api/notifications/read` | `{ ids? }`; no ids marks everything read |
| DELETE | `/api/notifications/:id` | Dismiss |

Kinds: `request-approved`, `request-declined` (decided by someone else), `request-ready` (the
download became a book you can see), `series-next` (a new book in a series where you started,
finished, rated or shelved another book) and `author-new` (a followed author).

Other areas don't call in here. Each list or count call runs `refreshNotifications`, which looks
at requests and books changed since the person's last check (`notification_cursors`, at most every
30 seconds; the first check looks back 14 days) and inserts one row per key, so nothing repeats.
Only books added in the last 30 days count as new. Rows that point at a book are checked against
the content lock again every time they are listed.
