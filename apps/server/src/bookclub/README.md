# Family book club

A few people in the household read the same book together: they see where everyone is, share
margin notes, and reply to each other. Notes from further on than you stay hidden until you get
there (or choose to peek).

## Rules

- **Content lock.** Every route checks, on every request, that the caller is in the club and can
  still open its book; otherwise 404. People are checked against the book when they're added (422
  "can't open this book"), so a club is never a way into a book above someone's level. A book
  re-rated later just disappears for whoever can't see it any more.
- **Kids.** Only a parent of theirs (a parent in their family) or an admin can add a kid. Kids can't
  start clubs or change members, but they can share notes, reply and leave.
- **Who manages.** Whoever started the club, and admins, rename it, add or remove people, remove
  notes, or close it.
- **Notes are bookmarks.** A shared margin note is one of the reader's own `bookmarks` rows (a
  highlight, or a bookmark with a note), linked into the club by `book_club_notes`. Editing it in
  the reader shows in the club; deleting it removes it from the club. Taking a note out of the club
  leaves the bookmark alone. Replies are `book_club_notes` rows with `parent_id` and `body`.
- **Spoilers.** A note more than 0.5% past your own place (reading position, or listening position
  if further) comes back with `ahead: true` and no quote, note, locator or replies, unless you ask
  with `?reveal=1`. Your own notes are never hidden.

## API

| Route | |
| --- | --- |
| `GET /api/clubs?bookId=` | My clubs (optionally for one book), with members' progress |
| `GET /api/clubs/people?bookId=` | People I could add (same household, can open the book, kids only for their parent or an admin) |
| `POST /api/clubs` | `{ bookId, name?, memberIds }`, grown-ups only (201) |
| `GET /api/clubs/:id` | The club |
| `PATCH /api/clubs/:id` | `{ name?, addMemberIds?, removeMemberIds? }` (starter or admin) |
| `DELETE /api/clubs/:id` | Close it (starter or admin) |
| `DELETE /api/clubs/:id/members/me` | Leave |
| `GET /api/clubs/:id/notes?reveal=1` | Notes in book order, with replies |
| `POST /api/clubs/:id/notes` | `{ bookmarkId }` to share one of my bookmarks or highlights on this book, or `{ locator, text?, note?, color? }` to write a new one (it becomes my bookmark too) |
| `POST /api/clubs/:id/notes/:noteId/replies` | `{ body }` |
| `DELETE /api/clubs/:id/notes/:noteId` | Author, or starter/admin |
| `GET /api/family/kids/:kidId/highlights?bookId=` | A kid's highlights and notes, read-only, for their parent or an admin; only books both can open |

Tables in `schema.ts` (migration `0018_bookclub`). Tests: `test/bookclub.test.ts`. Web:
`apps/web/src/bookclub/` (book page card, `/club/:id`, and the reader's 👥 panel).
