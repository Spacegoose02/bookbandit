# Kids and safety

## Age groups and the content lock

Every book has an age group. A kid sees only books at or below the group for their age, worked out
from their birth year. The server enforces this everywhere: the library, search, Discover, e-readers,
book club, Barnaby and downloads. A locked book simply doesn't exist for that kid.

| Age group | Who can see it |
| --- | --- |
| Kids (up to 7) | Everyone |
| Middle grade (8 to 12) | Kids aged 8 and up, grown-ups |
| Teen (13+) | Kids aged 13 and up, grown-ups |
| Adult (18+) | Grown-ups |
| Explicit | Only grown-ups who opted in themselves; never kids |

**Unrated books count as adult**, so a new book is never shown to a kid by mistake. Ratings come
from the book's metadata, keywords and the `/books/adult` folder, and anything unsure goes to the
admin's **Needs a rating** queue (see [Running the library](admin.md#ratings)).

Kids can't change their own birth year, sign-in, goals, bedtime or Barnaby settings. Only a
parent linked to them, or the admin, can.

## The kids' home

Kids get their own home with a picture theme they choose (dinosaurs, space, castle, under the sea and
more), today's reading goal, stickers, and **Pick a book for me**.

<p>
<img src="../screenshots/2026-12-10-tour-kid-home-tablet.png" alt="Kid home" width="320">
<img src="../screenshots/2026-11-14-kids-fun-home-space.png" alt="Space theme" width="480">
</p>

## Parent approved

On any book page, a parent can approve the book for one kid or every kid in the family. Approved
books show up first on the kid's home, in a **Parent approved** row.

<p>
<img src="../screenshots/2026-11-15-families-approve-book.png" alt="Approving a book" width="480">
<img src="../screenshots/2026-11-15-families-kid-home-approved.png" alt="Parent approved row" width="400">
</p>

## Goals, stickers and bedtime

From **Family**, open a kid to set:

- **Reading goals**: minutes a day and books a month. Kids earn badges and stickers, counted by the
  server from real reading time.
- **Reading bedtime**: from a start time to a morning end time, with an optional later time on
  Friday and Saturday nights. During bedtime the kid's books won't open. (Books already saved to a
  tablet for offline reading, and e-readers, aren't covered.)

<p>
<img src="../screenshots/2026-11-14-kids-family-goals.png" alt="Goals for a kid" width="480">
<img src="../screenshots/2026-11-14-kids-sticker-book.png" alt="Sticker book" width="400">
</p>

## Storyteller for toddlers

For kids too young to read alone. A parent picks 4 to 9 books at **Storyteller setup** and sets a
nightly allowance (stories and minutes). The kid's tablet shows big covers and one play button;
audiobooks play, and picture books without audio are read aloud. When tonight's allowance is used up,
Barnaby says goodnight. The limit is enforced by the server, so a story can't just be restarted.

<p>
<img src="../screenshots/2026-12-10-tour-storyteller-desktop.png" alt="Storyteller" width="480">
<img src="../screenshots/2026-11-14-web-storyteller-goodnight.png" alt="Barnaby says goodnight" width="400">
</p>

On an Android tablet, turn on screen pinning so a toddler can't leave the app
([Devices](devices.md#android-and-fire-tablets)).

## The family dashboard

**Family** shows each kid's week: what they're reading, minutes and streak, books finished,
requests waiting, Barnaby questions (flagged ones stand out), words they looked up and quiz results.

<p>
<img src="../screenshots/2026-12-10-tour-family-desktop.png" alt="Family dashboard" width="480">
<img src="../screenshots/2026-11-14-readaloud-family-learning.png" alt="Words and quizzes" width="400">
</p>

## Barnaby for kids

Barnaby's chat is off for kids until a parent turns it on for that kid (at **Barnaby → Family**).
There's no chat under 5, a daily question limit, moderation, and personal details like addresses
and phone numbers are stripped out. Barnaby only talks about books that kid can see. Every message
is kept for parents to read, and kids can't delete them. Details in [ai.md](../ai.md#kid-mode).

<p>
<img src="../screenshots/2026-11-14-ai-kid-panel-answer-desktop.png" alt="Barnaby answering a kid" width="480">
<img src="../screenshots/2026-11-14-ai-family-log-desktop.png" alt="Parents' chat log" width="400">
</p>
