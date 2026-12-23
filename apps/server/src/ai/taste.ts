/**
 * What a reader likes, for Barnaby's recommendations: their own star ratings (given here or
 * imported from Goodreads and StoryGraph), their shelves and what they've finished.
 *
 * Only ever the reader's own. Every library book starts from `visibleBooksWhere(reader)`, so a
 * book that was re-rated above a kid drops out of their ratings and shelves here too (CLAUDE.md
 * rule 1). Review text is never included.
 */
import { and, desc, eq, isNotNull, or } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { books, collectionBooks, collections, readingProgress } from "../db/schema.js";
import type { Reader } from "../auth/reader.js";
import { shelfWhere } from "../catalog/list.js";
import { visibleBooksWhere } from "../content/lock.js";
import { readingHistory } from "../imports/schema.js";
import { bookReviews, personalShelfBooks, personalShelves } from "../personal/schema.js";
import { bookFacts } from "./book-facts.js";
import { redactPersonalDetails } from "./privacy.js";

const LIKED_FROM = 4;
const DISLIKED_TO = 2;
const MAX_LIKED = 12;
const MAX_DISLIKED = 6;
const WANT_TO_READ = "Want to read";

export interface RatedBook {
  /** Null for a book from an import that the library doesn't have (grown-ups only). */
  id: string | null;
  title: string;
  authors: string[];
  stars: number;
}

export interface TasteShelf {
  name: string;
  wantToRead: boolean;
  /** Newest first. */
  books: { id: string; title: string }[];
}

export interface ReaderTaste {
  /** Best first, then newest. */
  liked: RatedBook[];
  disliked: RatedBook[];
  /** Want to read first, then the fullest; empty ones left out. */
  shelves: TasteShelf[];
  /** Library books only. */
  stars: Map<string, number>;
  finished: Set<string>;
}

export function readerTaste(db: Db, reader: Reader, now: Date): ReaderTaste {
  const visible = visibleBooksWhere(reader, now);
  const { stars, finished, rated } = ratingsAndFinished(db, reader, visible);

  const liked = rated.filter((r) => r.stars >= LIKED_FROM).sort((a, b) => b.stars - a.stars || b.at - a.at).slice(0, MAX_LIKED);
  const disliked = rated.filter((r) => r.stars <= DISLIKED_TO).sort((a, b) => a.stars - b.stars || b.at - a.at).slice(0, MAX_DISLIKED);
  const facts = bookFacts(db, [...liked, ...disliked].map((r) => r.id).filter((id): id is string => !!id));
  const withAuthors = (r: (typeof rated)[number]): RatedBook => ({
    id: r.id,
    title: r.title,
    authors: r.id ? facts.get(r.id)!.authors.map((a) => a.name) : r.author ? [r.author] : [],
    stars: r.stars,
  });
  return { liked: liked.map(withAuthors), disliked: disliked.map(withAuthors), shelves: ownShelves(db, reader, visible), stars, finished };
}

type Visible = ReturnType<typeof visibleBooksWhere>;

function ratingsAndFinished(db: Db, reader: Reader, visible: Visible) {
  const stars = new Map<string, number>();
  const finished = new Set<string>();
  const rated: { id: string | null; title: string; author: string | null; stars: number; at: number }[] = [];

  for (const r of db
    .select({ id: books.id, title: books.title, stars: bookReviews.stars, at: bookReviews.updatedAt })
    .from(bookReviews)
    .innerJoin(books, eq(books.id, bookReviews.bookId))
    .where(and(eq(bookReviews.userId, reader.userId), visible))
    .all()) {
    stars.set(r.id, r.stars);
    rated.push({ ...r, author: null });
  }

  for (const r of db
    .select({ id: books.id })
    .from(readingProgress)
    .innerJoin(books, eq(books.id, readingProgress.bookId))
    .where(and(eq(readingProgress.userId, reader.userId), or(eq(readingProgress.finished, true), isNotNull(readingProgress.finishedAt)), visible))
    .all())
    finished.add(r.id);

  // Imported history. A rating given here wins over an imported one for the same book.
  for (const { h, book } of db
    .select({ h: readingHistory, book: { id: books.id, title: books.title } })
    .from(readingHistory)
    .leftJoin(books, and(eq(books.id, readingHistory.bookId), visible))
    .where(eq(readingHistory.userId, reader.userId))
    .orderBy(desc(readingHistory.updatedAt))
    .all()) {
    // Linked to a book this reader can't open. And nothing says whether a book the library
    // doesn't have suits a kid, so kids only get library books.
    if (!book && (h.bookId || reader.isKid)) continue;
    if (book && h.status === "read") finished.add(book.id);
    if (h.stars == null || (book && stars.has(book.id))) continue;
    if (book) stars.set(book.id, h.stars);
    rated.push({ id: book?.id ?? null, title: book?.title ?? h.title, author: h.author, stars: h.stars, at: h.finishedAt ?? h.addedAt ?? 0 });
  }
  return { stars, finished, rated };
}

/** The reader's named shelves, their own collections (where imports put shelves) and, for kids, their grown-ups' picks. */
function ownShelves(db: Db, reader: Reader, visible: Visible): TasteShelf[] {
  const book = { id: books.id, title: books.title };
  const rows = [
    ...db
      .select({ name: personalShelves.name, kind: personalShelves.kind, book })
      .from(personalShelfBooks)
      .innerJoin(personalShelves, eq(personalShelves.id, personalShelfBooks.shelfId))
      .innerJoin(books, eq(books.id, personalShelfBooks.bookId))
      .where(and(eq(personalShelves.userId, reader.userId), visible))
      .orderBy(desc(personalShelfBooks.addedAt))
      .all(),
    ...db
      .select({ name: collections.name, book })
      .from(collectionBooks)
      .innerJoin(collections, eq(collections.id, collectionBooks.collectionId))
      .innerJoin(books, eq(books.id, collectionBooks.bookId))
      .where(and(eq(collections.ownerId, reader.userId), eq(collections.householdId, reader.householdId), visible))
      .orderBy(desc(collectionBooks.position))
      .all()
      .map((r) => ({ ...r, kind: "custom" as const })),
    ...(reader.isKid
      ? db
          .select(book)
          .from(books)
          .where(and(shelfWhere(db, reader, "kid"), visible))
          .orderBy(desc(books.addedAt))
          .all()
          .map((b) => ({ name: "Picked by a grown-up", kind: "custom" as const, book: b }))
      : []),
  ];

  // An imported "Want to read" and the built-in one are the same shelf to the reader.
  const shelves = new Map<string, TasteShelf>();
  const seen = new Set<string>();
  for (const r of rows) {
    const wantToRead = r.kind === "want-to-read" || r.name.trim().toLowerCase() === WANT_TO_READ.toLowerCase();
    const name = wantToRead ? WANT_TO_READ : shelfName(r.name, reader.isKid);
    const key = name.toLowerCase();
    const shelf = shelves.get(key) ?? { name, wantToRead, books: [] };
    if (!seen.has(`${key}:${r.book.id}`)) shelf.books.push(r.book);
    seen.add(`${key}:${r.book.id}`);
    shelves.set(key, shelf);
  }
  return [...shelves.values()].sort((a, b) => Number(b.wantToRead) - Number(a.wantToRead) || b.books.length - a.books.length);
}

/** Shelf names are typed by the reader: one short line, without a kid's personal details. */
function shelfName(name: string, kid: boolean): string {
  const line = name.replace(/\s+/g, " ").replace(/"/g, "'").trim();
  return (kid ? redactPersonalDetails(line).text : line).slice(0, 60);
}
