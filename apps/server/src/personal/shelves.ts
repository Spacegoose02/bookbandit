/**
 * A person's own shelves: "Want to read" (always there, made on first use) and shelves they
 * name themselves. Private to the person. Books on a shelf go through the content lock every
 * time the shelf is read, so a book that is re-rated or sent back to the inbox drops out.
 */
import type { FastifyInstance } from "fastify";
import { and, asc, count, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { books, readingProgress } from "../db/schema.js";
import { httpError, requireReader } from "../auth/plugin.js";
import type { Reader } from "../auth/reader.js";
import { visibleBooksWhere } from "../content/lock.js";
import { loadVisibleBook, parseOr400 } from "../routes/progress.js";
import { bookReviews, personalShelfBooks, personalShelves } from "./schema.js";

export const WANT_TO_READ = "want-to-read";
export const MAX_SHELVES = 50;

const bookSummary = {
  id: books.id,
  title: books.title,
  publishedYear: books.publishedYear,
  rating: books.rating,
  coverPath: books.coverPath,
  kindleOnly: books.kindleOnly,
};

const ShelfName = z.object({ name: z.string().trim().min(1).max(60) });
const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

/** The person's want-to-read shelf, made the first time it is needed. */
export function wantToReadShelf(db: Db, userId: string) {
  const existing = db
    .select()
    .from(personalShelves)
    .where(and(eq(personalShelves.userId, userId), eq(personalShelves.kind, "want-to-read")))
    .get();
  if (existing) return existing;
  return db
    .insert(personalShelves)
    .values({ userId, name: "Want to read", kind: "want-to-read" })
    .onConflictDoNothing()
    .returning()
    .get() ?? db.select().from(personalShelves).where(and(eq(personalShelves.userId, userId), eq(personalShelves.kind, "want-to-read"))).get()!;
}

/** One of the reader's own shelves; someone else's shelf is a 404. "want-to-read" is an alias. */
function ownShelf(db: Db, reader: Reader, id: string) {
  if (id === WANT_TO_READ) return wantToReadShelf(db, reader.userId);
  const shelf = db.select().from(personalShelves).where(eq(personalShelves.id, id)).get();
  if (!shelf || shelf.userId !== reader.userId) throw httpError(404, "Shelf not found");
  return shelf;
}

function nameTaken(db: Db, userId: string, name: string, except?: string): boolean {
  return !!db
    .select({ id: personalShelves.id })
    .from(personalShelves)
    .where(and(eq(personalShelves.userId, userId), eq(personalShelves.name, name), except ? ne(personalShelves.id, except) : undefined))
    .get();
}

export async function personalShelfRoutes(app: FastifyInstance, opts: { db: Db }) {
  const { db } = opts;

  function shelfView(reader: Reader, shelf: typeof personalShelves.$inferSelect) {
    const visible = and(eq(personalShelfBooks.shelfId, shelf.id), visibleBooksWhere(reader));
    const total = db
      .select({ n: count() })
      .from(personalShelfBooks)
      .innerJoin(books, eq(books.id, personalShelfBooks.bookId))
      .where(visible)
      .get()!.n;
    const covers = db
      .select(bookSummary)
      .from(personalShelfBooks)
      .innerJoin(books, eq(books.id, personalShelfBooks.bookId))
      .where(visible)
      .orderBy(desc(personalShelfBooks.addedAt))
      .limit(4)
      .all();
    return { id: shelf.id, name: shelf.name, kind: shelf.kind, count: total, preview: covers, createdAt: shelf.createdAt };
  }

  /** The reader's shelves, "Want to read" first, then by name. */
  app.get("/api/my/shelves", async (req) => {
    const reader = requireReader(req);
    wantToReadShelf(db, reader.userId);
    const rows = db
      .select()
      .from(personalShelves)
      .where(eq(personalShelves.userId, reader.userId))
      .orderBy(asc(personalShelves.kind), asc(personalShelves.name))
      .all()
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "want-to-read" ? -1 : 1));
    return { items: rows.map((s) => shelfView(reader, s)) };
  });

  app.post("/api/my/shelves", async (req, reply) => {
    const reader = requireReader(req);
    const body = parseOr400(ShelfName, req.body, reply);
    if (!body) return reply;
    if (nameTaken(db, reader.userId, body.name)) throw httpError(409, "You already have a shelf with that name");
    const n = db.select({ n: count() }).from(personalShelves).where(eq(personalShelves.userId, reader.userId)).get()!.n;
    if (n >= MAX_SHELVES) throw httpError(422, `You can have up to ${MAX_SHELVES} shelves`);
    const shelf = db.insert(personalShelves).values({ userId: reader.userId, name: body.name }).returning().get();
    return reply.code(201).send(shelfView(reader, shelf));
  });

  app.patch<{ Params: { id: string } }>("/api/my/shelves/:id", async (req, reply) => {
    const reader = requireReader(req);
    const body = parseOr400(ShelfName, req.body, reply);
    if (!body) return reply;
    const shelf = ownShelf(db, reader, req.params.id);
    if (shelf.kind === "want-to-read") throw httpError(422, "Want to read can't be renamed");
    if (nameTaken(db, reader.userId, body.name, shelf.id)) throw httpError(409, "You already have a shelf with that name");
    const row = db.update(personalShelves).set({ name: body.name }).where(eq(personalShelves.id, shelf.id)).returning().get()!;
    return shelfView(reader, row);
  });

  app.delete<{ Params: { id: string } }>("/api/my/shelves/:id", async (req, reply) => {
    const reader = requireReader(req);
    const shelf = ownShelf(db, reader, req.params.id);
    if (shelf.kind === "want-to-read") throw httpError(422, "Want to read can't be deleted");
    db.delete(personalShelves).where(eq(personalShelves.id, shelf.id)).run();
    return reply.code(204).send();
  });

  /** Books on a shelf, newest first, with the reader's progress and stars. */
  app.get<{ Params: { id: string } }>("/api/my/shelves/:id/books", async (req, reply) => {
    const reader = requireReader(req);
    const q = parseOr400(ListQuery, req.query, reply);
    if (!q) return reply;
    const shelf = ownShelf(db, reader, req.params.id);
    const where = and(eq(personalShelfBooks.shelfId, shelf.id), visibleBooksWhere(reader));
    const rows = db
      .select({ book: bookSummary, addedAt: personalShelfBooks.addedAt })
      .from(personalShelfBooks)
      .innerJoin(books, eq(books.id, personalShelfBooks.bookId))
      .where(where)
      .orderBy(desc(personalShelfBooks.addedAt))
      .limit(q.limit)
      .offset(q.offset)
      .all();
    const total = db.select({ n: count() }).from(personalShelfBooks).innerJoin(books, eq(books.id, personalShelfBooks.bookId)).where(where).get()!.n;
    const ids = rows.map((r) => r.book.id);
    const progress = ids.length
      ? db
          .select({ bookId: readingProgress.bookId, percent: readingProgress.percent, finished: readingProgress.finished })
          .from(readingProgress)
          .where(and(eq(readingProgress.userId, reader.userId), inArray(readingProgress.bookId, ids)))
          .all()
      : [];
    const stars = ids.length
      ? db
          .select({ bookId: bookReviews.bookId, stars: bookReviews.stars })
          .from(bookReviews)
          .where(and(eq(bookReviews.userId, reader.userId), inArray(bookReviews.bookId, ids)))
          .all()
      : [];
    const p = new Map(progress.map((r) => [r.bookId, r]));
    const s = new Map(stars.map((r) => [r.bookId, r.stars]));
    return {
      shelf: { id: shelf.id, name: shelf.name, kind: shelf.kind },
      total,
      items: rows.map((r) => ({
        book: { ...r.book, percent: p.get(r.book.id)?.percent ?? null },
        addedAt: r.addedAt,
        finished: p.get(r.book.id)?.finished ?? false,
        myStars: s.get(r.book.id) ?? null,
      })),
    };
  });

  app.put<{ Params: { id: string; bookId: string } }>("/api/my/shelves/:id/books/:bookId", async (req, reply) => {
    const reader = requireReader(req);
    const shelf = ownShelf(db, reader, req.params.id);
    const book = loadVisibleBook(db, reader, req.params.bookId);
    db.insert(personalShelfBooks).values({ shelfId: shelf.id, bookId: book.id }).onConflictDoNothing().run();
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string; bookId: string } }>("/api/my/shelves/:id/books/:bookId", async (req, reply) => {
    const reader = requireReader(req);
    const shelf = ownShelf(db, reader, req.params.id);
    db.delete(personalShelfBooks)
      .where(and(eq(personalShelfBooks.shelfId, shelf.id), eq(personalShelfBooks.bookId, req.params.bookId)))
      .run();
    return reply.code(204).send();
  });

  /** Which of the reader's shelves hold this book, for the book page. */
  app.get<{ Params: { bookId: string } }>("/api/my/books/:bookId/shelves", async (req) => {
    const reader = requireReader(req);
    const book = loadVisibleBook(db, reader, req.params.bookId);
    wantToReadShelf(db, reader.userId);
    const shelves = db.select().from(personalShelves).where(eq(personalShelves.userId, reader.userId)).all();
    const on = new Set(
      shelves.length
        ? db
            .select({ shelfId: personalShelfBooks.shelfId })
            .from(personalShelfBooks)
            .where(and(eq(personalShelfBooks.bookId, book.id), inArray(personalShelfBooks.shelfId, shelves.map((s) => s.id))))
            .all()
            .map((r) => r.shelfId)
        : [],
    );
    return {
      items: shelves
        .sort((a, b) => (a.kind !== b.kind ? (a.kind === "want-to-read" ? -1 : 1) : a.name.localeCompare(b.name)))
        .map((s) => ({ id: s.id, name: s.name, kind: s.kind, has: on.has(s.id) })),
    };
  });
}

