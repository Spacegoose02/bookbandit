/**
 * Notifications: your request was approved, declined or arrived; the next book in a series you
 * read arrived; a new book from an author you follow arrived.
 *
 * Nothing in other areas has to call in here. Each time a person asks for their notifications
 * (the web app checks every couple of minutes), `refresh` looks at what changed since their last
 * check and adds rows, one per key, so repeats never happen. Book-linked rows are filtered by the
 * content lock when made and again every time they are listed.
 */
import type { FastifyInstance } from "fastify";
import { and, count, desc, eq, gt, gte, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { authors, bookAuthors, bookRequests, books, bookSeries, readingProgress, series } from "../db/schema.js";
import { requireReader } from "../auth/plugin.js";
import type { Reader } from "../auth/reader.js";
import { visibleBooksWhere } from "../content/lock.js";
import { parseOr400 } from "../routes/progress.js";
import { readingHistory } from "../imports/schema.js";
import { authorFollows, bookReviews, notificationCursors, notifications, personalShelfBooks, personalShelves, type NotificationKind } from "./schema.js";

const DAY = 86_400_000;
/** How far back the very first check looks. */
export const FIRST_LOOKBACK_MS = 14 * DAY;
/** Books added longer ago than this never count as "new", even if an edit touches them. */
export const NEW_BOOK_WINDOW_MS = 30 * DAY;
/** Don't re-check more often than this. */
export const REFRESH_EVERY_MS = 30_000;

interface NewNotification {
  kind: NotificationKind;
  key: string;
  title: string;
  body?: string | null;
  bookId?: string | null;
  link?: string | null;
  createdAt: number;
}

/** Look for new events since the person's last check and store them. Returns how many were added. */
export function refreshNotifications(db: Db, reader: Reader, now: number, force = false): number {
  const cursor = db.select().from(notificationCursors).where(eq(notificationCursors.userId, reader.userId)).get();
  if (!force && cursor && now - cursor.checkedAt < REFRESH_EVERY_MS) return 0;
  const since = cursor?.checkedAt ?? now - FIRST_LOOKBACK_MS;
  const found: NewNotification[] = [];

  // 1. Requests: decided by someone else, or arrived in the library.
  const requests = db
    .select()
    .from(bookRequests)
    .where(and(eq(bookRequests.requestedBy, reader.userId), gte(bookRequests.updatedAt, since)))
    .all();
  for (const r of requests) {
    const decidedByOther = r.decidedBy != null && r.decidedBy !== reader.userId;
    if (r.status === "approved" && decidedByOther) {
      found.push({
        kind: "request-approved",
        key: `request:${r.id}:approved`,
        title: `Your request for ${r.title} was approved`,
        body: r.note,
        link: "/requests",
        createdAt: r.decidedAt ?? r.updatedAt ?? now,
      });
    } else if (r.status === "declined" && decidedByOther) {
      found.push({
        kind: "request-declined",
        key: `request:${r.id}:declined`,
        title: `Your request for ${r.title} was declined`,
        body: r.note,
        link: "/requests",
        createdAt: r.decidedAt ?? r.updatedAt ?? now,
      });
    } else if (r.status === "done" && r.bookId) {
      const book = db
        .select({ id: books.id, title: books.title })
        .from(books)
        .where(and(eq(books.id, r.bookId), visibleBooksWhere(reader)))
        .get();
      if (book) {
        found.push({
          kind: "request-ready",
          key: `request:${r.id}:ready`,
          title: `${book.title} is ready to read`,
          body: "The book you asked for is in the library now.",
          bookId: book.id,
          link: `/book/${book.id}`,
          createdAt: r.updatedAt ?? now,
        });
      }
    }
  }
  const requestedBooks = new Set(requests.map((r) => r.bookId).filter(Boolean));

  // 2. New books (added in the last month, approved or changed since the last check) that are
  //    the next in a series the person reads, or by an author they follow.
  const fresh = db
    .select({ id: books.id, title: books.title, addedAt: books.addedAt, updatedAt: books.updatedAt })
    .from(books)
    .where(
      and(
        gt(books.addedAt, now - NEW_BOOK_WINDOW_MS),
        or(gte(books.addedAt, since), gte(books.updatedAt, since)),
        eq(books.approved, true),
        visibleBooksWhere(reader),
      ),
    )
    .limit(500)
    .all()
    .filter((b) => !requestedBooks.has(b.id));

  if (fresh.length) {
    const freshIds = fresh.map((b) => b.id);
    const byId = new Map(fresh.map((b) => [b.id, b]));
    const when = (b: (typeof fresh)[number]) => Math.max(b.addedAt, b.updatedAt ?? 0);

    // Series the person is into: they started, finished, rated or shelved a book in it.
    const engaged = new Set<string>([
      ...db.select({ id: readingProgress.bookId }).from(readingProgress).where(eq(readingProgress.userId, reader.userId)).all().map((r) => r.id),
      ...db.select({ id: bookReviews.bookId }).from(bookReviews).where(eq(bookReviews.userId, reader.userId)).all().map((r) => r.id),
      ...db
        .select({ id: personalShelfBooks.bookId })
        .from(personalShelfBooks)
        .innerJoin(personalShelves, eq(personalShelves.id, personalShelfBooks.shelfId))
        .where(eq(personalShelves.userId, reader.userId))
        .all()
        .map((r) => r.id),
      ...db
        .select({ id: readingHistory.bookId })
        .from(readingHistory)
        .where(and(eq(readingHistory.userId, reader.userId), isNotNull(readingHistory.bookId)))
        .all()
        .map((r) => r.id!),
    ]);
    const freshSeries = db
      .select({ bookId: bookSeries.bookId, seriesId: bookSeries.seriesId, position: bookSeries.position, name: series.name })
      .from(bookSeries)
      .innerJoin(series, eq(series.id, bookSeries.seriesId))
      .where(inArray(bookSeries.bookId, freshIds))
      .all();
    if (freshSeries.length && engaged.size) {
      const seriesIds = [...new Set(freshSeries.map((s) => s.seriesId))];
      const members = db
        .select({ bookId: bookSeries.bookId, seriesId: bookSeries.seriesId })
        .from(bookSeries)
        .where(inArray(bookSeries.seriesId, seriesIds))
        .all();
      for (const s of freshSeries) {
        if (engaged.has(s.bookId)) continue;
        const readsIt = members.some((m) => m.seriesId === s.seriesId && m.bookId !== s.bookId && engaged.has(m.bookId));
        if (!readsIt) continue;
        const b = byId.get(s.bookId)!;
        found.push({
          kind: "series-next",
          key: `series:${b.id}`,
          title: `New in ${s.name}: ${b.title}`,
          body: s.position != null ? `Book ${s.position} is in the library now.` : "It's in the library now.",
          bookId: b.id,
          link: `/book/${b.id}`,
          createdAt: when(b),
        });
      }
    }

    const followed = db
      .select({ bookId: bookAuthors.bookId, name: authors.name })
      .from(bookAuthors)
      .innerJoin(authors, eq(authors.id, bookAuthors.authorId))
      .innerJoin(authorFollows, and(eq(authorFollows.authorId, bookAuthors.authorId), eq(authorFollows.userId, reader.userId)))
      .where(inArray(bookAuthors.bookId, freshIds))
      .all();
    const seriesKeys = new Set(found.filter((n) => n.kind === "series-next").map((n) => n.bookId));
    for (const a of followed) {
      if (seriesKeys.has(a.bookId) || engaged.has(a.bookId)) continue;
      const b = byId.get(a.bookId)!;
      found.push({
        kind: "author-new",
        key: `author:${b.id}`,
        title: `New from ${a.name}: ${b.title}`,
        body: "An author you follow has a new book in the library.",
        bookId: b.id,
        link: `/book/${b.id}`,
        createdAt: when(b),
      });
    }
  }

  let added = 0;
  db.transaction((tx) => {
    for (const n of found) {
      added += tx
        .insert(notifications)
        .values({ userId: reader.userId, ...n, body: n.body ?? null, bookId: n.bookId ?? null, link: n.link ?? null })
        .onConflictDoNothing()
        .run().changes;
    }
    tx.insert(notificationCursors)
      .values({ userId: reader.userId, checkedAt: now })
      .onConflictDoUpdate({ target: notificationCursors.userId, set: { checkedAt: now } })
      .run();
  });
  return added;
}

const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  unread: z.enum(["true", "false"]).optional(),
});
const ReadBody = z.object({ ids: z.array(z.string().max(64)).max(200).optional() }).prefault({});

export async function notificationRoutes(app: FastifyInstance, opts: { db: Db; now?: () => number }) {
  const { db } = opts;
  const now = opts.now ?? Date.now;

  /** Rows whose book (if any) the reader may still see. */
  const visible = (reader: Reader) =>
    and(eq(notifications.userId, reader.userId), or(isNull(notifications.bookId), and(isNotNull(books.id), visibleBooksWhere(reader))));

  function unreadCount(reader: Reader): number {
    return db
      .select({ n: count() })
      .from(notifications)
      .leftJoin(books, eq(books.id, notifications.bookId))
      .where(and(visible(reader), isNull(notifications.readAt)))
      .get()!.n;
  }

  app.get("/api/notifications", async (req, reply) => {
    const reader = requireReader(req);
    const q = parseOr400(ListQuery, req.query, reply);
    if (!q) return reply;
    refreshNotifications(db, reader, now());
    const rows = db
      .select({ n: notifications, coverPath: books.coverPath })
      .from(notifications)
      .leftJoin(books, eq(books.id, notifications.bookId))
      .where(and(visible(reader), q.unread === "true" ? isNull(notifications.readAt) : undefined))
      .orderBy(desc(notifications.createdAt))
      .limit(q.limit)
      .all();
    return {
      unread: unreadCount(reader),
      items: rows.map(({ n, coverPath }) => ({
        id: n.id,
        kind: n.kind,
        title: n.title,
        body: n.body,
        bookId: n.bookId,
        coverPath,
        link: n.link,
        createdAt: n.createdAt,
        read: n.readAt != null,
      })),
    };
  });

  /** For the bell in the top bar. */
  app.get("/api/notifications/count", async (req) => {
    const reader = requireReader(req);
    refreshNotifications(db, reader, now());
    return { unread: unreadCount(reader) };
  });

  /** Mark some (or, with no ids, all) as read. */
  app.post("/api/notifications/read", async (req, reply) => {
    const reader = requireReader(req);
    const body = parseOr400(ReadBody, req.body ?? {}, reply);
    if (!body) return reply;
    db.update(notifications)
      .set({ readAt: now() })
      .where(
        and(
          eq(notifications.userId, reader.userId),
          isNull(notifications.readAt),
          body.ids ? inArray(notifications.id, body.ids.length ? body.ids : [""]) : undefined,
        ),
      )
      .run();
    return { unread: unreadCount(reader) };
  });

  app.delete<{ Params: { id: string } }>("/api/notifications/:id", async (req, reply) => {
    const reader = requireReader(req);
    db.delete(notifications).where(and(eq(notifications.id, req.params.id), eq(notifications.userId, reader.userId))).run();
    return reply.code(204).send();
  });
}

