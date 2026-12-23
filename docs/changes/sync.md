# Reading sync changes (`ws/sync`)

- 2026-12-23: The first finish date is kept (`reading_progress.finished_at`, migration `0021_bug_fixes`): opening or re-reading a finished book no longer moves it to today or drops it from that year's stats, the Goodreads export or a kid's book badges. `POST /api/reading/heartbeat` takes `at` for time read offline. Library and OPDS search match every word in any order across title, author and series name. (this PR)
- 2026-11-14: Reading sync API: progress (newest wins, offline batch), bookmarks/highlights/stickers with `updated_at` sync cursor (migration 0001), Continue reading, Finished and kid shelves; see [sync-api.md](../sync-api.md) (#2)
