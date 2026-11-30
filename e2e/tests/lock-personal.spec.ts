/** Personal library doors (ws/personal): shelves, ratings and reviews, stats, notifications. */
import { expect, test } from "@playwright/test";
import { bearer, world } from "../support/state.js";

const LOCKED = ["teen", "adult", "explicit", "unrated", "inbox"] as const;

test("a kid can't shelve, rate or read reviews of a locked book", async ({ request }) => {
  const w = world();
  const kid = bearer(w.emma.token);
  for (const k of LOCKED) {
    const id = w.books[k].id;
    expect((await request.put(`/api/my/shelves/want-to-read/books/${id}`, { headers: kid })).status(), `${k}: shelve`).toBe(404);
    expect((await request.get(`/api/my/books/${id}/shelves`, { headers: kid })).status(), `${k}: shelf state`).toBe(404);
    expect((await request.get(`/api/books/${id}/reviews`, { headers: kid })).status(), `${k}: reviews`).toBe(404);
    expect((await request.put(`/api/books/${id}/review`, { headers: kid, data: { stars: 4 } })).status(), `${k}: rate`).toBe(404);
  }
  // Nothing locked leaks into her shelves, stats or notifications.
  const lockedIds = new Set<string>(LOCKED.map((k) => w.books[k].id));
  const shelf = await (await request.get("/api/my/shelves/want-to-read/books", { headers: kid })).json();
  expect(shelf.items.filter((i: { book: { id: string } }) => lockedIds.has(i.book.id))).toEqual([]);
  const stats = await (await request.get("/api/my/stats", { headers: kid })).json();
  expect(stats.finished.filter((f: { book: { id: string } | null }) => f.book && lockedIds.has(f.book.id))).toEqual([]);
  const notes = await (await request.get("/api/notifications", { headers: kid })).json();
  expect(notes.items.filter((n: { bookId: string | null }) => n.bookId && lockedIds.has(n.bookId))).toEqual([]);
  // Control: her own book is fine.
  expect((await request.get(`/api/books/${w.books.kids.id}/reviews`, { headers: kid })).status()).toBe(200);
});
