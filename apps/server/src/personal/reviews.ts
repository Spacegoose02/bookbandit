/**
 * Star ratings and short reviews, shown to everyone in the household who can see the book, and
 * followed authors (for "new book from an author you follow" notifications).
 *
 * The star rating is the person's opinion, not the content (age) rating, which only admins set.
 */
import type { FastifyInstance } from "fastify";
import { and, asc, avg, count, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { authors, bookAuthors, books, users } from "../db/schema.js";
import { httpError, requireReader } from "../auth/plugin.js";
import { visibleBooksWhere } from "../content/lock.js";
import { loadVisibleBook, parseOr400 } from "../routes/progress.js";
import { authorFollows, bookReviews } from "./schema.js";

export const MAX_REVIEW_LENGTH = 5000;

const ReviewBody = z.object({
  /** 0.5 to 5 in half stars. */
  stars: z
    .number()
    .min(0.5)
    .max(5)
    .refine((n) => Number.isInteger(n * 2), "Use whole or half stars"),
  review: z
    .string()
    .trim()
    .max(MAX_REVIEW_LENGTH)
    .nullish()
    .transform((s) => (s ? s : null)),
  spoiler: z.boolean().default(false),
});

export async function reviewRoutes(app: FastifyInstance, opts: { db: Db; now?: () => number }) {
  const { db } = opts;
  const now = opts.now ?? Date.now;

  function reviewView(r: typeof bookReviews.$inferSelect) {
    return { stars: r.stars, review: r.review, spoiler: r.spoiler, createdAt: r.createdAt, updatedAt: r.updatedAt };
  }

  /** The household's ratings and reviews of a book, the reader's own separately. */
  app.get<{ Params: { id: string } }>("/api/books/:id/reviews", async (req) => {
    const reader = requireReader(req);
    const book = loadVisibleBook(db, reader, req.params.id);
    const inHousehold = and(eq(bookReviews.bookId, book.id), eq(users.householdId, reader.householdId));
    const stats = db
      .select({ n: count(), average: avg(bookReviews.stars) })
      .from(bookReviews)
      .innerJoin(users, eq(users.id, bookReviews.userId))
      .where(inHousehold)
      .get()!;
    const mine = db
      .select()
      .from(bookReviews)
      .where(and(eq(bookReviews.bookId, book.id), eq(bookReviews.userId, reader.userId)))
      .get();
    const others = db
      .select({ review: bookReviews, user: { id: users.id, displayName: users.displayName, avatar: users.avatar, role: users.role } })
      .from(bookReviews)
      .innerJoin(users, eq(users.id, bookReviews.userId))
      .where(and(inHousehold, ne(bookReviews.userId, reader.userId)))
      .orderBy(desc(bookReviews.updatedAt))
      .limit(100)
      .all();
    return {
      count: stats.n,
      average: stats.average == null ? null : Math.round(Number(stats.average) * 10) / 10,
      mine: mine ? reviewView(mine) : null,
      others: others.map((o) => ({
        user: { id: o.user.id, displayName: o.user.displayName, avatar: o.user.avatar, isKid: o.user.role === "kid" },
        ...reviewView(o.review),
      })),
    };
  });

  app.put<{ Params: { id: string } }>("/api/books/:id/review", async (req, reply) => {
    const reader = requireReader(req);
    const body = parseOr400(ReviewBody, req.body, reply);
    if (!body) return reply;
    const book = loadVisibleBook(db, reader, req.params.id);
    const t = now();
    const row = db
      .insert(bookReviews)
      .values({ userId: reader.userId, bookId: book.id, stars: body.stars, review: body.review, spoiler: body.spoiler, createdAt: t, updatedAt: t })
      .onConflictDoUpdate({
        target: [bookReviews.userId, bookReviews.bookId],
        set: { stars: body.stars, review: body.review, spoiler: body.spoiler, updatedAt: t },
      })
      .returning()
      .get();
    return reviewView(row);
  });

  app.delete<{ Params: { id: string } }>("/api/books/:id/review", async (req, reply) => {
    const reader = requireReader(req);
    db.delete(bookReviews)
      .where(and(eq(bookReviews.userId, reader.userId), eq(bookReviews.bookId, req.params.id)))
      .run();
    return reply.code(204).send();
  });

  /** The reader's own ratings, newest first (for "My ratings" and the stats page). */
  app.get("/api/my/reviews", async (req) => {
    const reader = requireReader(req);
    const rows = db
      .select({
        review: bookReviews,
        book: { id: books.id, title: books.title, publishedYear: books.publishedYear, rating: books.rating, coverPath: books.coverPath, kindleOnly: books.kindleOnly },
      })
      .from(bookReviews)
      .innerJoin(books, eq(books.id, bookReviews.bookId))
      .where(and(eq(bookReviews.userId, reader.userId), visibleBooksWhere(reader)))
      .orderBy(desc(bookReviews.updatedAt))
      .limit(500)
      .all();
    return { items: rows.map((r) => ({ book: r.book, ...reviewView(r.review) })) };
  });

  // -------------------------------------------------------------------------
  // Followed authors
  // -------------------------------------------------------------------------

  /** An author the reader can see at least one book by; otherwise 404 (don't reveal locked shelves). */
  function visibleAuthor(reader: ReturnType<typeof requireReader>, authorId: string) {
    const row = db
      .select({ id: authors.id, name: authors.name })
      .from(authors)
      .innerJoin(bookAuthors, eq(bookAuthors.authorId, authors.id))
      .innerJoin(books, eq(books.id, bookAuthors.bookId))
      .where(and(eq(authors.id, authorId), visibleBooksWhere(reader)))
      .limit(1)
      .get();
    if (!row) throw httpError(404, "Author not found");
    return row;
  }

  app.get("/api/my/authors", async (req) => {
    const reader = requireReader(req);
    const rows = db
      .select({ id: authors.id, name: authors.name, since: authorFollows.createdAt })
      .from(authorFollows)
      .innerJoin(authors, eq(authors.id, authorFollows.authorId))
      .where(eq(authorFollows.userId, reader.userId))
      .orderBy(asc(authors.sortName))
      .all();
    return { items: rows };
  });

  /** Follow state for a few authors at once (the book page asks about its own authors). */
  app.get("/api/my/authors/following", async (req, reply) => {
    const reader = requireReader(req);
    const q = parseOr400(z.object({ ids: z.string().max(2000) }), req.query, reply);
    if (!q) return reply;
    const ids = q.ids.split(",").filter(Boolean).slice(0, 50);
    const rows = ids.length
      ? db
          .select({ authorId: authorFollows.authorId })
          .from(authorFollows)
          .where(and(eq(authorFollows.userId, reader.userId), inArray(authorFollows.authorId, ids)))
          .all()
      : [];
    return { following: rows.map((r) => r.authorId) };
  });

  app.put<{ Params: { id: string } }>("/api/my/authors/:id", async (req, reply) => {
    const reader = requireReader(req);
    const author = visibleAuthor(reader, req.params.id);
    db.insert(authorFollows).values({ userId: reader.userId, authorId: author.id }).onConflictDoNothing().run();
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string } }>("/api/my/authors/:id", async (req, reply) => {
    const reader = requireReader(req);
    db.delete(authorFollows)
      .where(and(eq(authorFollows.userId, reader.userId), eq(authorFollows.authorId, req.params.id)))
      .run();
    return reply.code(204).send();
  });
}
