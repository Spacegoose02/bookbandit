/**
 * Grown-up reading stats and year in review: time read and listened, books finished per month
 * and per year, streaks, pages, favourite authors, average stars, and a yearly challenge.
 *
 * Finished books come from the person's progress (finished in Bookbandit) plus history imported
 * from Goodreads, StoryGraph, Calibre-Web or Kavita (`reading_history`). Library books in either
 * go through the content lock; imported books the family doesn't own show title and author only.
 *
 * Self only: kids have their own minutes, goals and badges, which parents already see.
 */
import type { FastifyInstance } from "fastify";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { authors, bookAuthors, books, readingProgress, readingSessions } from "../db/schema.js";
import { requireReader } from "../auth/plugin.js";
import type { Reader } from "../auth/reader.js";
import { visibleBooksWhere } from "../content/lock.js";
import { parseOr400 } from "../routes/progress.js";
import { readingHistory } from "../imports/schema.js";
import { bookReviews, readingChallenges } from "./schema.js";

const DAY = 86_400_000;

const StatsQuery = z.object({
  year: z.coerce.number().int().min(1900).max(2200).optional(),
  /** Minutes to add to UTC to get the viewer's local time (e.g. -300 for New York in winter). */
  utcOffset: z.coerce.number().int().min(-840).max(840).default(0),
});

const ChallengeBody = z.object({
  year: z.number().int().min(1900).max(2200),
  target: z.number().int().min(1).max(1000),
});

/** Current and longest run of consecutive local days with reading, from sorted unique day numbers. */
export function streaks(days: number[], today: number): { current: number; longest: number } {
  let longest = 0;
  let run = 0;
  let prev: number | null = null;
  for (const d of days) {
    run = prev !== null && d === prev + 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }
  // The current streak counts if the last day read was today or yesterday.
  const last = days.at(-1);
  const current = last !== undefined && today - last <= 1 ? run : 0;
  return { current, longest };
}

/** Local calendar year of a timestamp, given the viewer's UTC offset in minutes. */
export function localYear(ms: number, offsetMinutes: number): number {
  return new Date(ms + offsetMinutes * 60_000).getUTCFullYear();
}

export interface FinishedBook {
  book: { id: string; title: string; coverPath: string | null; rating: string | null; publishedYear: number | null; kindleOnly: boolean } | null;
  title: string;
  authors: string[];
  finishedAt: number;
  pages: number | null;
  stars: number | null;
  source: "bookbandit" | string;
}

/** Every finished book for a person (all years), newest first, deduplicated by library book. */
export function finishedBooks(db: Db, reader: Reader): FinishedBook[] {
  const fromProgress = db
    .select({
      id: books.id,
      title: books.title,
      coverPath: books.coverPath,
      rating: books.rating,
      publishedYear: books.publishedYear,
      kindleOnly: books.kindleOnly,
      pages: books.pageCount,
      finishedAt: sql<number>`${readingProgress.finishedAt}`,
    })
    .from(readingProgress)
    .innerJoin(books, eq(books.id, readingProgress.bookId))
    .where(and(eq(readingProgress.userId, reader.userId), isNotNull(readingProgress.finishedAt), visibleBooksWhere(reader)))
    .all();

  // Imported history: rows linked to a library book must pass the lock; unlinked rows are the
  // person's own record of a book the family doesn't own.
  const history = db
    .select({ h: readingHistory })
    .from(readingHistory)
    .where(and(eq(readingHistory.userId, reader.userId), eq(readingHistory.status, "read")))
    .all();
  const visibleIds = new Set(
    (() => {
      const linked = [...new Set(history.map((r) => r.h.bookId).filter((x): x is string => !!x))];
      return linked.length
        ? db
            .select({ id: books.id })
            .from(books)
            .where(and(inArray(books.id, linked), visibleBooksWhere(reader)))
            .all()
            .map((r) => r.id)
        : [];
    })(),
  );

  const ids = fromProgress.map((r) => r.id);
  const linkedHistoryIds = history.map((r) => r.h.bookId).filter((x): x is string => !!x && visibleIds.has(x));
  const allIds = [...new Set([...ids, ...linkedHistoryIds])];
  const authorRows = allIds.length
    ? db
        .select({ bookId: bookAuthors.bookId, name: authors.name, position: bookAuthors.position })
        .from(bookAuthors)
        .innerJoin(authors, eq(authors.id, bookAuthors.authorId))
        .where(and(inArray(bookAuthors.bookId, allIds), eq(bookAuthors.role, "author")))
        .all()
        .sort((a, b) => a.position - b.position)
    : [];
  const authorsOf = new Map<string, string[]>();
  for (const a of authorRows) authorsOf.set(a.bookId, [...(authorsOf.get(a.bookId) ?? []), a.name]);
  const starRows = db
    .select({ bookId: bookReviews.bookId, stars: bookReviews.stars })
    .from(bookReviews)
    .where(eq(bookReviews.userId, reader.userId))
    .all();
  const starsOf = new Map(starRows.map((r) => [r.bookId, r.stars]));

  const out: FinishedBook[] = fromProgress.map((r) => ({
    book: { id: r.id, title: r.title, coverPath: r.coverPath, rating: r.rating, publishedYear: r.publishedYear, kindleOnly: r.kindleOnly },
    title: r.title,
    authors: authorsOf.get(r.id) ?? [],
    finishedAt: r.finishedAt,
    pages: r.pages,
    stars: starsOf.get(r.id) ?? null,
    source: "bookbandit",
  }));
  const seen = new Set(ids);
  const libraryBook = new Map(
    linkedHistoryIds.length
      ? db
          .select({ id: books.id, title: books.title, coverPath: books.coverPath, rating: books.rating, publishedYear: books.publishedYear, kindleOnly: books.kindleOnly, pages: books.pageCount })
          .from(books)
          .where(inArray(books.id, linkedHistoryIds))
          .all()
          .map((b) => [b.id, b])
      : [],
  );
  for (const { h } of history) {
    if (!h.finishedAt) continue;
    if (h.bookId && !visibleIds.has(h.bookId)) continue; // locked for this reader
    if (h.bookId && seen.has(h.bookId)) continue;
    if (h.bookId) seen.add(h.bookId);
    const b = h.bookId ? libraryBook.get(h.bookId) : undefined;
    out.push({
      book: b ? { id: b.id, title: b.title, coverPath: b.coverPath, rating: b.rating, publishedYear: b.publishedYear, kindleOnly: b.kindleOnly } : null,
      title: b?.title ?? h.title,
      authors: b ? (authorsOf.get(b.id) ?? []) : h.author ? [h.author] : [],
      finishedAt: h.finishedAt,
      pages: b?.pages ?? null,
      stars: (b && starsOf.get(b.id)) ?? h.stars ?? null,
      source: h.source,
    });
  }
  return out.sort((a, b) => b.finishedAt - a.finishedAt);
}

export async function personalStatsRoutes(app: FastifyInstance, opts: { db: Db; now?: () => number }) {
  const { db } = opts;
  const now = opts.now ?? Date.now;

  app.get("/api/my/stats", async (req, reply) => {
    const reader = requireReader(req);
    const q = parseOr400(StatsQuery, req.query, reply);
    if (!q) return reply;
    const t = now();
    const offsetMs = q.utcOffset * 60_000;
    const year = q.year ?? localYear(t, q.utcOffset);
    const yearStart = Date.UTC(year, 0, 1) - offsetMs;
    const yearEnd = Date.UTC(year + 1, 0, 1) - offsetMs;
    const today = Math.floor((t + offsetMs) / DAY);

    // Seconds per local day and kind, for streaks, months and weekdays.
    const dayExpr = sql<number>`cast((${readingSessions.startedAt} + ${offsetMs}) / ${DAY} as integer)`;
    const perDay = db
      .select({ day: dayExpr, kind: readingSessions.kind, seconds: sql<number>`sum(${readingSessions.seconds})` })
      .from(readingSessions)
      .where(eq(readingSessions.userId, reader.userId))
      .groupBy(dayExpr, readingSessions.kind)
      .all();
    const daySet = [...new Set(perDay.filter((d) => d.seconds > 0).map((d) => d.day))].sort((a, b) => a - b);
    const streak = streaks(daySet, today);

    const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, readSeconds: 0, listenSeconds: 0, books: 0 }));
    const weekdays = Array.from({ length: 7 }, () => 0); // Monday first
    const daysInYear = new Set<number>();
    let readSeconds = 0;
    let listenSeconds = 0;
    for (const d of perDay) {
      const date = new Date(d.day * DAY);
      if (date.getUTCFullYear() !== year) continue;
      const m = months[date.getUTCMonth()]!;
      if (d.kind === "listen") {
        m.listenSeconds += d.seconds;
        listenSeconds += d.seconds;
      } else {
        m.readSeconds += d.seconds;
        readSeconds += d.seconds;
      }
      weekdays[(date.getUTCDay() + 6) % 7]! += d.seconds;
      if (d.seconds > 0) daysInYear.add(d.day);
    }

    const allFinished = finishedBooks(db, reader);
    const perYear = new Map<number, number>();
    for (const f of allFinished) {
      const y = localYear(f.finishedAt, q.utcOffset);
      perYear.set(y, (perYear.get(y) ?? 0) + 1);
    }
    const finished = allFinished.filter((f) => f.finishedAt >= yearStart && f.finishedAt < yearEnd);
    for (const f of finished) months[new Date(f.finishedAt + offsetMs).getUTCMonth()]!.books += 1;

    const authorCount = new Map<string, number>();
    for (const f of finished) for (const a of f.authors) authorCount.set(a, (authorCount.get(a) ?? 0) + 1);
    const topAuthors = [...authorCount.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([name, n]) => ({ name, books: n }));
    const rated = finished.filter((f) => f.stars != null);
    const averageStars = rated.length ? Math.round((rated.reduce((s, f) => s + f.stars!, 0) / rated.length) * 10) / 10 : null;
    const favourite = rated.length ? [...rated].sort((a, b) => b.stars! - a.stars! || b.finishedAt - a.finishedAt)[0]! : null;

    const challenge = db
      .select()
      .from(readingChallenges)
      .where(and(eq(readingChallenges.userId, reader.userId), eq(readingChallenges.year, year)))
      .get();

    const years = [...new Set([...perYear.keys(), localYear(t, q.utcOffset), year])]
      .sort((a, b) => a - b)
      .map((y) => ({ year: y, books: perYear.get(y) ?? 0 }));

    return {
      year,
      years,
      totals: {
        seconds: readSeconds + listenSeconds,
        readSeconds,
        listenSeconds,
        daysRead: daysInYear.size,
        books: finished.length,
        pages: finished.reduce((s, f) => s + (f.pages ?? 0), 0),
      },
      streak,
      months,
      weekdays,
      topAuthors,
      averageStars,
      favourite,
      finished,
      challenge: challenge ? { target: challenge.target, done: finished.length } : null,
    };
  });

  app.put("/api/my/challenge", async (req, reply) => {
    const reader = requireReader(req);
    const body = parseOr400(ChallengeBody, req.body, reply);
    if (!body) return reply;
    db.insert(readingChallenges)
      .values({ userId: reader.userId, year: body.year, target: body.target })
      .onConflictDoUpdate({ target: [readingChallenges.userId, readingChallenges.year], set: { target: body.target } })
      .run();
    return { year: body.year, target: body.target };
  });

  app.delete<{ Params: { year: string } }>("/api/my/challenge/:year", async (req, reply) => {
    const reader = requireReader(req);
    const year = Number(req.params.year);
    if (!Number.isInteger(year)) return reply.code(400).send({ error: "Invalid year" });
    db.delete(readingChallenges).where(and(eq(readingChallenges.userId, reader.userId), eq(readingChallenges.year, year))).run();
    return reply.code(204).send();
  });
}

