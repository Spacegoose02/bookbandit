import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { authors, bookAuthors, bookRequests, books, bookSeries, readingProgress, readingSessions, series } from "../src/db/schema.js";
import { readingHistory } from "../src/imports/schema.js";
import { streaks } from "../src/personal/stats.js";
import { family, type Family } from "./helpers.js";

type Who = "admin" | "parent" | "adult" | "kid";
const DAY = 86_400_000;
let clock = Date.UTC(2026, 10, 30, 12);
let f: Family;
let kidsBook: string;
let adultBook: string;

beforeEach(async () => {
  clock = Date.UTC(2026, 10, 30, 12);
  f = await family({ personal: { now: () => clock } });
  kidsBook = f.book("Dinosaur Picnic", "kids");
  adultBook = f.book("Night Thriller", "adult");
});
afterEach(() => f.close());

const call = (who: Who, method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
  f.app.inject({ method, url, headers: f.as(who), ...(payload ? { payload } : {}) });

function author(name: string, bookId: string) {
  const a = f.db.insert(authors).values({ name, sortName: name }).onConflictDoNothing().returning().get() ?? f.db.select().from(authors).where(eq(authors.name, name)).get()!;
  f.db.insert(bookAuthors).values({ bookId, authorId: a.id }).run();
  return a.id;
}

describe("personal shelves", () => {
  it("makes Want to read on first use and keeps books there", async () => {
    const list = (await call("adult", "GET", "/api/my/shelves")).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ name: "Want to read", kind: "want-to-read", count: 0 });

    expect((await call("adult", "PUT", `/api/my/shelves/want-to-read/books/${adultBook}`)).statusCode).toBe(204);
    // Adding twice is fine.
    expect((await call("adult", "PUT", `/api/my/shelves/want-to-read/books/${adultBook}`)).statusCode).toBe(204);
    const books = (await call("adult", "GET", "/api/my/shelves/want-to-read/books")).json();
    expect(books.total).toBe(1);
    expect(books.items[0].book).toMatchObject({ id: adultBook, title: "Night Thriller" });

    const onBook = (await call("adult", "GET", `/api/my/books/${adultBook}/shelves`)).json();
    expect(onBook.items).toEqual([expect.objectContaining({ kind: "want-to-read", has: true })]);

    expect((await call("adult", "DELETE", `/api/my/shelves/want-to-read/books/${adultBook}`)).statusCode).toBe(204);
    expect((await call("adult", "GET", "/api/my/shelves/want-to-read/books")).json().total).toBe(0);
  });

  it("creates, renames and deletes named shelves, which stay private", async () => {
    const res = await call("adult", "POST", "/api/my/shelves", { name: "Beach reads" });
    expect(res.statusCode).toBe(201);
    const id = res.json().id;
    expect((await call("adult", "POST", "/api/my/shelves", { name: "Beach reads" })).statusCode).toBe(409);
    expect((await call("adult", "PATCH", `/api/my/shelves/${id}`, { name: "Summer" })).json().name).toBe("Summer");
    // Someone else's shelf is a 404, for reading and for adding.
    expect((await call("parent", "GET", `/api/my/shelves/${id}/books`)).statusCode).toBe(404);
    expect((await call("parent", "PUT", `/api/my/shelves/${id}/books/${kidsBook}`)).statusCode).toBe(404);
    // Want to read can't be renamed or deleted.
    const wtr = (await call("adult", "GET", "/api/my/shelves")).json().items[0].id;
    expect((await call("adult", "PATCH", `/api/my/shelves/${wtr}`, { name: "Nope" })).statusCode).toBe(422);
    expect((await call("adult", "DELETE", `/api/my/shelves/${wtr}`)).statusCode).toBe(422);
    expect((await call("adult", "DELETE", `/api/my/shelves/${id}`)).statusCode).toBe(204);
    expect((await call("adult", "GET", "/api/my/shelves")).json().items).toHaveLength(1);
  });

  it("goes through the content lock (rule 1)", async () => {
    // A kid can't shelve a book above their level, and it looks missing.
    expect((await call("kid", "PUT", `/api/my/shelves/want-to-read/books/${adultBook}`)).statusCode).toBe(404);
    expect((await call("kid", "GET", `/api/my/books/${adultBook}/shelves`)).statusCode).toBe(404);
    // A book that is re-rated above the kid's level drops off their shelf.
    await call("kid", "PUT", `/api/my/shelves/want-to-read/books/${kidsBook}`);
    expect((await call("kid", "GET", "/api/my/shelves/want-to-read/books")).json().total).toBe(1);
    f.db.update(books).set({ rating: "adult" }).where(eq(books.id, kidsBook)).run();
    const after = (await call("kid", "GET", "/api/my/shelves/want-to-read/books")).json();
    expect(after.total).toBe(0);
    expect((await call("kid", "GET", "/api/my/shelves")).json().items[0]).toMatchObject({ count: 0, preview: [] });
    // Unapproved books (still in the inbox) are hidden too.
    const inbox = f.book("Inbox Book", "kids", { approved: false });
    expect((await call("adult", "PUT", `/api/my/shelves/want-to-read/books/${inbox}`)).statusCode).toBe(404);
  });
});

describe("ratings and reviews", () => {
  it("saves a rating and shows it to the household", async () => {
    const put = await call("adult", "PUT", `/api/books/${kidsBook}/review`, { stars: 4.5, review: "Lovely pictures", spoiler: false });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ stars: 4.5, review: "Lovely pictures" });
    await call("kid", "PUT", `/api/books/${kidsBook}/review`, { stars: 5 });

    const asParent = (await call("parent", "GET", `/api/books/${kidsBook}/reviews`)).json();
    expect(asParent.count).toBe(2);
    expect(asParent.average).toBe(4.8);
    expect(asParent.mine).toBeNull();
    expect(asParent.others.map((o: { user: { displayName: string } }) => o.user.displayName).sort()).toEqual(["Aunt", "Emma"]);

    const asAunt = (await call("adult", "GET", `/api/books/${kidsBook}/reviews`)).json();
    expect(asAunt.mine).toMatchObject({ stars: 4.5 });
    expect(asAunt.others).toHaveLength(1);

    expect((await call("adult", "GET", "/api/my/reviews")).json().items[0]).toMatchObject({ stars: 4.5, book: { id: kidsBook } });
    expect((await call("adult", "DELETE", `/api/books/${kidsBook}/review`)).statusCode).toBe(204);
    expect((await call("parent", "GET", `/api/books/${kidsBook}/reviews`)).json().count).toBe(1);
  });

  it("only takes whole or half stars", async () => {
    expect((await call("adult", "PUT", `/api/books/${kidsBook}/review`, { stars: 3.3 })).statusCode).toBe(400);
    expect((await call("adult", "PUT", `/api/books/${kidsBook}/review`, { stars: 0 })).statusCode).toBe(400);
    expect((await call("adult", "PUT", `/api/books/${kidsBook}/review`, { stars: 6 })).statusCode).toBe(400);
  });

  it("hides reviews of locked books (rule 1)", async () => {
    await call("adult", "PUT", `/api/books/${adultBook}/review`, { stars: 3, review: "Too scary" });
    expect((await call("kid", "GET", `/api/books/${adultBook}/reviews`)).statusCode).toBe(404);
    expect((await call("kid", "PUT", `/api/books/${adultBook}/review`, { stars: 5 })).statusCode).toBe(404);
    // Re-rating hides the kid's own rating from their list.
    await call("kid", "PUT", `/api/books/${kidsBook}/review`, { stars: 5 });
    f.db.update(books).set({ rating: "adult" }).where(eq(books.id, kidsBook)).run();
    expect((await call("kid", "GET", "/api/my/reviews")).json().items).toEqual([]);
  });
});

describe("followed authors", () => {
  it("follows authors the reader can see, and 404s the rest", async () => {
    const pip = author("Pip Harlow", kidsBook);
    const dark = author("Dark Author", adultBook);
    expect((await call("adult", "PUT", `/api/my/authors/${pip}`)).statusCode).toBe(204);
    expect((await call("adult", "GET", "/api/my/authors")).json().items).toEqual([expect.objectContaining({ id: pip, name: "Pip Harlow" })]);
    expect((await call("adult", "GET", `/api/my/authors/following?ids=${pip},${dark}`)).json().following).toEqual([pip]);
    // A kid can't follow an author whose only books are above their level.
    expect((await call("kid", "PUT", `/api/my/authors/${dark}`)).statusCode).toBe(404);
    expect((await call("adult", "DELETE", `/api/my/authors/${pip}`)).statusCode).toBe(204);
    expect((await call("adult", "GET", "/api/my/authors")).json().items).toEqual([]);
  });
});

describe("reading stats", () => {
  it("counts streaks across days", () => {
    expect(streaks([], 100)).toEqual({ current: 0, longest: 0 });
    expect(streaks([95, 96, 97, 99, 100], 100)).toEqual({ current: 2, longest: 3 });
    expect(streaks([95, 96, 97, 99], 100)).toEqual({ current: 1, longest: 3 });
    expect(streaks([95, 96, 97], 100)).toEqual({ current: 0, longest: 3 });
  });

  it("adds up time, finished books, imports and the challenge", async () => {
    const t = Date.now();
    const lib = f.book("Long Book", "adult", { pageCount: 300 });
    author("Margot Lindqvist", lib);
    f.db.insert(readingProgress).values({ userId: f.ids.adult, bookId: lib, locator: { kind: "percent", percent: 1 }, percent: 1, finished: true, finishedAt: t, clientUpdatedAt: t, serverUpdatedAt: t }).run();
    const today = new Date(t);
    for (const [daysAgo, seconds, kind] of [
      [0, 1200, "read"],
      [1, 600, "listen"],
      [2, 300, "read"],
    ] as const) {
      const at = t - daysAgo * DAY;
      f.db.insert(readingSessions).values({ id: randomUUID(), userId: f.ids.adult, bookId: lib, kind, startedAt: at, lastBeatAt: at, seconds }).run();
    }
    // An imported Goodreads book the family doesn't own, and one linked to a locked-to-kids book.
    f.db
      .insert(readingHistory)
      .values({ userId: f.ids.adult, title: "Imported Novel", author: "Someone Else", status: "read", stars: 4, finishedAt: t - DAY, source: "goodreads", sourceKey: "1" })
      .run();
    await call("adult", "PUT", `/api/books/${lib}/review`, { stars: 5 });
    await call("adult", "PUT", "/api/my/challenge", { year: today.getUTCFullYear(), target: 10 });

    const res = await call("adult", "GET", `/api/my/stats?year=${today.getUTCFullYear()}`);
    expect(res.statusCode).toBe(200);
    const s = res.json();
    expect(s.totals).toMatchObject({ seconds: 2100, readSeconds: 1500, listenSeconds: 600, books: 2, pages: 300 });
    expect(s.streak.current).toBe(3);
    expect(s.months).toHaveLength(12);
    expect(s.weekdays).toHaveLength(7);
    expect(s.finished.map((b: { title: string }) => b.title).sort()).toEqual(["Imported Novel", "Long Book"]);
    expect(s.topAuthors).toContainEqual({ name: "Margot Lindqvist", books: 1 });
    expect(s.averageStars).toBe(4.5);
    expect(s.favourite.title).toBe("Long Book");
    expect(s.challenge).toEqual({ target: 10, done: 2 });
    expect(s.years.find((y: { year: number }) => y.year === today.getUTCFullYear()).books).toBe(2);
  });

  it("leaves locked books out (rule 1)", async () => {
    const t = Date.now();
    f.db.insert(readingProgress).values({ userId: f.ids.kid, bookId: kidsBook, locator: { kind: "percent", percent: 1 }, percent: 1, finished: true, finishedAt: t, clientUpdatedAt: t, serverUpdatedAt: t }).run();
    f.db.insert(readingHistory).values({ userId: f.ids.kid, bookId: adultBook, title: "Night Thriller", status: "read", finishedAt: t, source: "goodreads", sourceKey: "x" }).run();
    const s = (await call("kid", "GET", "/api/my/stats")).json();
    expect(s.finished.map((b: { title: string }) => b.title)).toEqual(["Dinosaur Picnic"]);
    f.db.update(books).set({ rating: "adult" }).where(eq(books.id, kidsBook)).run();
    expect((await call("kid", "GET", "/api/my/stats")).json().finished).toEqual([]);
  });
});

describe("notifications", () => {
  const list = async (who: Who) => (await call(who, "GET", "/api/notifications")).json();

  it("tells a kid their request was approved, then that the book arrived", async () => {
    const r = f.db.insert(bookRequests).values({ requestedBy: f.ids.kid, title: "Dragons Love Tacos", updatedAt: clock - 1000 }).returning().get();
    expect((await list("kid")).items).toEqual([]);

    clock += 60_000;
    f.db.update(bookRequests).set({ status: "approved", decidedBy: f.ids.parent, decidedAt: clock, updatedAt: clock, note: "Enjoy!" }).where(eq(bookRequests.id, r.id)).run();
    clock += 60_000;
    const first = await list("kid");
    expect(first.unread).toBe(1);
    expect(first.items[0]).toMatchObject({ kind: "request-approved", title: "Your request for Dragons Love Tacos was approved", body: "Enjoy!" });

    const arrived = f.book("Dragons Love Tacos", "kids");
    f.db.update(bookRequests).set({ status: "done", bookId: arrived, updatedAt: clock }).where(eq(bookRequests.id, r.id)).run();
    clock += 60_000;
    const second = await list("kid");
    expect(second.items.map((n: { kind: string }) => n.kind)).toEqual(["request-ready", "request-approved"]);
    expect(second.items[0]).toMatchObject({ bookId: arrived, link: `/book/${arrived}` });

    // Mark all read; nothing repeats on the next check.
    expect((await call("kid", "POST", "/api/notifications/read", {})).json().unread).toBe(0);
    clock += 60_000;
    expect((await call("kid", "GET", "/api/notifications/count")).json().unread).toBe(0);
    expect((await list("kid")).items).toHaveLength(2);
  });

  it("announces the next book in a series and new books from followed authors", async () => {
    const s = f.db.insert(series).values({ name: "Pebble Bay" }).returning().get();
    const one = f.book("Storm Over Pebble Bay", "middle_grade");
    f.db.insert(bookSeries).values({ bookId: one, seriesId: s.id, position: 1 }).run();
    const t = Date.now();
    f.db.insert(readingProgress).values({ userId: f.ids.adult, bookId: one, locator: { kind: "percent", percent: 1 }, percent: 1, finished: true, finishedAt: t, clientUpdatedAt: t, serverUpdatedAt: t }).run();
    const ada = author("Ada Brightwater", one);
    await call("adult", "PUT", `/api/my/authors/${ada}`);
    await list("adult");

    clock += 60_000;
    const two = f.book("Secrets of Pebble Bay", "middle_grade", { addedAt: clock - 1000 });
    f.db.insert(bookSeries).values({ bookId: two, seriesId: s.id, position: 2 }).run();
    author("Ada Brightwater", two);
    const other = f.book("Ada's Other Book", "middle_grade", { addedAt: clock - 1000 });
    author("Ada Brightwater", other);
    clock += 60_000;
    const items = (await list("adult")).items;
    expect(items).toHaveLength(2);
    expect(items).toContainEqual(expect.objectContaining({ kind: "series-next", bookId: two, title: "New in Pebble Bay: Secrets of Pebble Bay" }));
    expect(items).toContainEqual(expect.objectContaining({ kind: "author-new", bookId: other }));
  });

  it("drops notifications about books the reader can no longer see (rule 1)", async () => {
    const r = f.db.insert(bookRequests).values({ requestedBy: f.ids.kid, title: "Picnic Two", updatedAt: clock }).returning().get();
    const arrived = f.book("Picnic Two", "kids");
    f.db.update(bookRequests).set({ status: "done", bookId: arrived, updatedAt: clock }).where(eq(bookRequests.id, r.id)).run();
    clock += 60_000;
    expect((await list("kid")).items).toHaveLength(1);
    f.db.update(books).set({ rating: "adult" }).where(eq(books.id, arrived)).run();
    clock += 60_000;
    const after = await list("kid");
    expect(after.items).toEqual([]);
    expect(after.unread).toBe(0);
    // And a done request for a locked book never makes one.
    const r2 = f.db.insert(bookRequests).values({ requestedBy: f.ids.kid, title: "Night Thriller", status: "done", bookId: adultBook, updatedAt: clock }).returning().get();
    clock += 60_000;
    expect((await list("kid")).items).toEqual([]);
    void r2;
  });

  it("keeps each person's notifications to themselves", async () => {
    const r = f.db.insert(bookRequests).values({ requestedBy: f.ids.kid, title: "Mine", status: "approved", decidedBy: f.ids.parent, updatedAt: clock }).returning().get();
    void r;
    clock += 60_000;
    const kidItems = (await list("kid")).items;
    expect(kidItems).toHaveLength(1);
    expect((await list("parent")).items).toEqual([]);
    expect((await call("parent", "DELETE", `/api/notifications/${kidItems[0].id}`)).statusCode).toBe(204);
    expect((await list("kid")).items).toHaveLength(1);
  });
});

describe("finish dates", () => {
  const save = (percent: number, at: number, finished?: boolean) =>
    call("adult", "PUT", `/api/progress/${adultBook}`, { locator: { kind: "epub", cfi: "epubcfi(/6/4!/4)", percent }, updatedAt: at, deviceName: "Web", ...(finished ? { finished } : {}) });
  const stats = async () => (await call("adult", "GET", "/api/my/stats?year=2026")).json();

  it("stay put when a finished book is opened or read again", async () => {
    await save(1, Date.UTC(2026, 0, 10), true);
    expect((await stats()).months[0].books).toBe(1);
    await save(1, Date.UTC(2026, 5, 1), true);
    await save(0.02, Date.UTC(2026, 6, 1));
    const s = await stats();
    expect(s.totals.books).toBe(1);
    expect(s.months[0].books).toBe(1);
    // It's a book in progress again, so it can be picked up from the home page.
    expect((await call("adult", "GET", "/api/books?shelf=continue")).json().total).toBe(1);
  });
});
