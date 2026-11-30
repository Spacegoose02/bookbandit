/**
 * Sample shelves, ratings, stats and notifications for demo mode (`?demo`). Kept in memory for
 * the page's lifetime; nothing is sent anywhere.
 */
import { ratingRank, UNRATED_FALLBACK } from "@bookbandit/shared";
import { ApiError } from "../api/client";
import { demoBookRecord } from "../api/demo";
import type { BookSummary } from "../api/types";
import type { PersonalApi } from "./api";
import type { AppNotification, BookReviews, FinishedBook, MyShelf, MyStats, Review } from "./types";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 30, 18);
const delay = <T>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 60));

function isKid(): boolean {
  try {
    return sessionStorage.getItem("bb-demo-user") === "kid";
  } catch {
    return false;
  }
}

function summary(id: string): BookSummary | null {
  const b = demoBookRecord(id);
  if (!b) return null;
  if (isKid() && ratingRank(b.rating ?? UNRATED_FALLBACK) > ratingRank("kids")) return null;
  return { id: b.id, title: b.title, publishedYear: b.publishedYear, rating: b.rating, coverPath: b.coverPath, kindleOnly: b.kindleOnly, authors: b.authors, series: b.series };
}
const notFound = () => Promise.reject(new ApiError(404, "Not found"));

interface DemoShelf {
  id: string;
  name: string;
  kind: "want-to-read" | "custom";
  books: { id: string; addedAt: number }[];
  createdAt: number;
}
const shelves: DemoShelf[] = [
  { id: "s-wtr", name: "Want to read", kind: "want-to-read", createdAt: NOW - 90 * DAY, books: ["b11", "b10", "b8"].map((id, i) => ({ id, addedAt: NOW - i * DAY })) },
  { id: "s-winter", name: "Cozy winter evenings", kind: "custom", createdAt: NOW - 30 * DAY, books: ["b13", "b9"].map((id, i) => ({ id, addedAt: NOW - (i + 2) * DAY })) },
  { id: "s-kids", name: "Read with the kids", kind: "custom", createdAt: NOW - 20 * DAY, books: ["b1", "b4", "b6"].map((id, i) => ({ id, addedAt: NOW - (i + 4) * DAY })) },
];

const reviews = new Map<string, Review>([
  ["b9", { stars: 4.5, review: "Quiet and windswept. The last chapter stayed with me for days.", spoiler: false, createdAt: NOW - 40 * DAY, updatedAt: NOW - 40 * DAY }],
  ["b13", { stars: 4, review: null, spoiler: false, createdAt: NOW - 70 * DAY, updatedAt: NOW - 70 * DAY }],
  ["b4", { stars: 5, review: "Mia and I read this together over a week of bedtimes.", spoiler: false, createdAt: NOW - 12 * DAY, updatedAt: NOW - 12 * DAY }],
]);
const family: Record<string, BookReviews["others"]> = {
  b9: [
    { user: { id: "u-jo", displayName: "Aunt Jo", avatar: null, isKid: false }, stars: 4, review: "Slow start, but the lighthouse storm is worth it.", spoiler: false, createdAt: NOW - 8 * DAY, updatedAt: NOW - 8 * DAY },
    { user: { id: "u-alex", displayName: "Alex", avatar: null, isKid: false }, stars: 3.5, review: "The keeper was the twin all along, which I guessed early.", spoiler: true, createdAt: NOW - 3 * DAY, updatedAt: NOW - 3 * DAY },
  ],
  b4: [{ user: { id: "u-kid", displayName: "Mia", avatar: "🦖", isKid: true }, stars: 5, review: "THE STORM PART!!!", spoiler: false, createdAt: NOW - 11 * DAY, updatedAt: NOW - 11 * DAY }],
  b1: [{ user: { id: "u-kid", displayName: "Mia", avatar: "🦖", isKid: true }, stars: 5, review: "Best dinosaur", spoiler: false, createdAt: NOW - 30 * DAY, updatedAt: NOW - 30 * DAY }],
};
const following = new Set(["a-Margot Lindqvist"]);

let notes: AppNotification[] = [
  { id: "n1", kind: "series-next", title: "New in Pixel Quest: Pixel Quest: Level Two", body: "Book 2 is in the library now.", bookId: "b8", coverPath: null, link: "/book/b8", createdAt: NOW - 2 * 3_600_000, read: false },
  { id: "n2", kind: "request-ready", title: "A Quiet Year in Kyoto is ready to read", body: "The book you asked for is in the library now.", bookId: "b11", coverPath: null, link: "/book/b11", createdAt: NOW - 26 * 3_600_000, read: false },
  { id: "n3", kind: "author-new", title: "New from Margot Lindqvist: The Long Winter Road", body: "An author you follow has a new book in the library.", bookId: "b13", coverPath: null, link: "/book/b13", createdAt: NOW - 4 * DAY, read: true },
  { id: "n4", kind: "request-approved", title: "Your request for The Wild Robot was approved", body: "Downloading tonight.", bookId: null, coverPath: null, link: "/requests", createdAt: NOW - 6 * DAY, read: true },
].map((n) => ({ ...n, coverPath: n.bookId ? (demoBookRecord(n.bookId)?.coverPath ?? null) : null })) as AppNotification[];

function shelfView(s: DemoShelf): MyShelf {
  const books = s.books.map((b) => summary(b.id)).filter((b): b is BookSummary => !!b);
  return { id: s.id, name: s.name, kind: s.kind, count: books.length, preview: books.slice(0, 4), createdAt: s.createdAt };
}
const find = (id: string) => shelves.find((s) => s.id === id || (id === "want-to-read" && s.kind === "want-to-read"));

function demoStats(year: number): MyStats {
  // A believable year: more reading in winter, listening on weekday commutes.
  const shape = [9, 8, 7, 6, 5, 5, 7, 6, 5, 6, 8, 3];
  const months = shape.map((h, i) => ({
    month: i + 1,
    readSeconds: year === 2026 ? h * 3600 * 2.2 : h * 3600 * 1.6,
    listenSeconds: year === 2026 ? (i % 3) * 3600 * 2 + 3 * 3600 : 2 * 3600,
    books: year === 2026 ? [3, 2, 2, 1, 2, 1, 3, 2, 1, 2, 3, 1][i]! : [2, 1, 2, 1, 1, 1, 2, 1, 1, 2, 2, 1][i]!,
  }));
  const ids = ["b9", "b13", "b10", "b12", "b11", "b4", "b6", "b5", "b1", "b2", "b3"];
  const finished: FinishedBook[] = ids.map((id, i) => {
    const b = summary(id)!;
    return {
      book: b,
      title: b.title,
      authors: b.authors?.map((a) => a.name) ?? [],
      finishedAt: Date.UTC(year, 10 - i, 20),
      pages: 120 + Number(id.slice(1)) * 17,
      stars: reviews.get(id)?.stars ?? null,
      source: "bookbandit",
    };
  });
  finished.push(
    { book: null, title: "The Remains of the Day", authors: ["Kazuo Ishiguro"], finishedAt: Date.UTC(year, 1, 3), pages: null, stars: 5, source: "goodreads" },
    { book: null, title: "Circe", authors: ["Madeline Miller"], finishedAt: Date.UTC(year, 0, 18), pages: null, stars: 4, source: "goodreads" },
  );
  const books = months.reduce((s, m) => s + m.books, 0);
  const read = months.reduce((s, m) => s + m.readSeconds, 0);
  const listen = months.reduce((s, m) => s + m.listenSeconds, 0);
  return {
    year,
    years: [
      { year: 2023, books: 14 },
      { year: 2024, books: 19 },
      { year: 2025, books: 17 },
      { year: 2026, books: 23 },
    ],
    totals: { seconds: read + listen, readSeconds: read, listenSeconds: listen, daysRead: year === 2026 ? 214 : 188, books, pages: 6410 },
    streak: { current: 12, longest: 31 },
    months,
    weekdays: [3.1, 2.8, 3.4, 2.9, 2.2, 5.6, 6.3].map((h) => h * 3600 * 12),
    topAuthors: [
      { name: "Margot Lindqvist", books: 3 },
      { name: "Ada Brightwater", books: 2 },
      { name: "Pip Harlow", books: 2 },
      { name: "Hana Mori", books: 1 },
    ],
    averageStars: 4.2,
    favourite: finished[0]!,
    finished: finished.slice(0, books),
    challenge: year === 2026 ? { target: 30, done: books } : null,
  };
}

export const demoPersonalApi: PersonalApi = {
  shelves: () => delay(shelves.map(shelfView)),
  createShelf: (name) => {
    const s: DemoShelf = { id: `s-${Date.now()}`, name, kind: "custom", books: [], createdAt: Date.now() };
    shelves.push(s);
    return delay(shelfView(s));
  },
  renameShelf: (id, name) => {
    const s = find(id);
    if (!s) return notFound();
    s.name = name;
    return delay(shelfView(s));
  },
  deleteShelf: (id) => {
    const i = shelves.findIndex((s) => s.id === id && s.kind === "custom");
    if (i >= 0) shelves.splice(i, 1);
    return delay(undefined);
  },
  shelfBooks: (id) => {
    const s = find(id);
    if (!s) return notFound();
    const items = s.books
      .map((b) => ({ b, book: summary(b.id) }))
      .filter((x): x is { b: { id: string; addedAt: number }; book: BookSummary } => !!x.book)
      .map(({ b, book }) => ({ book, addedAt: b.addedAt, finished: reviews.has(b.id), myStars: reviews.get(b.id)?.stars ?? null }));
    return delay({ shelf: { id: s.id, name: s.name, kind: s.kind }, total: items.length, items });
  },
  addToShelf: (id, bookId) => {
    const s = find(id);
    if (!s || !summary(bookId)) return notFound();
    if (!s.books.some((b) => b.id === bookId)) s.books.unshift({ id: bookId, addedAt: Date.now() });
    return delay(undefined);
  },
  removeFromShelf: (id, bookId) => {
    const s = find(id);
    if (s) s.books = s.books.filter((b) => b.id !== bookId);
    return delay(undefined);
  },
  bookShelves: (bookId) => delay(shelves.map((s) => ({ id: s.id, name: s.name, kind: s.kind, has: s.books.some((b) => b.id === bookId) }))),
  reviews: (bookId) => {
    const mine = reviews.get(bookId) ?? null;
    const others = family[bookId] ?? [];
    const all = [...others.map((o) => o.stars), ...(mine ? [mine.stars] : [])];
    return delay({ count: all.length, average: all.length ? Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 10) / 10 : null, mine, others });
  },
  saveReview: (bookId, r) => {
    const row: Review = { ...r, createdAt: reviews.get(bookId)?.createdAt ?? Date.now(), updatedAt: Date.now() };
    reviews.set(bookId, row);
    return delay(row);
  },
  deleteReview: (bookId) => {
    reviews.delete(bookId);
    return delay(undefined);
  },
  myReviews: () =>
    delay(
      [...reviews.entries()]
        .map(([id, r]) => ({ book: summary(id), ...r }))
        .filter((r): r is typeof r & { book: BookSummary } => !!r.book)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    ),
  followedAuthors: () => delay([...following].map((id) => ({ id, name: id.replace(/^a-/, ""), since: NOW - 10 * DAY }))),
  following: (ids) => delay(ids.filter((id) => following.has(id))),
  follow: (id, on) => {
    if (on) following.add(id);
    else following.delete(id);
    return delay(undefined);
  },
  stats: (year) => delay(demoStats(year ?? 2026)),
  setChallenge: () => delay(undefined),
  notifications: () => delay({ unread: notes.filter((n) => !n.read).length, items: notes }),
  unreadCount: () => delay(notes.filter((n) => !n.read).length),
  markRead: (ids) => {
    notes = notes.map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n));
    return delay(notes.filter((n) => !n.read).length);
  },
  dismiss: (id) => {
    notes = notes.filter((n) => n.id !== id);
    return delay(undefined);
  },
};
