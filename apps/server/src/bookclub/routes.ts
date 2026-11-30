/**
 * Family book club API (see README.md in this folder).
 *
 * Every route checks, on every request, that the caller is a member of the club and can still
 * open its book (content lock: otherwise 404). Members are checked against the book when they're
 * added, so a club never gives anyone a way into a book above their level, and a book re-rated
 * later simply disappears for whoever can no longer see it.
 */
import type { FastifyInstance } from "fastify";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { locatorPercent, type ReadingLocator } from "@bookbandit/shared";
import type { Db } from "../db/client.js";
import { bookmarks, books, readingProgress, users } from "../db/schema.js";
import { audioProgress } from "../integrations/schema.js";
import { httpError, requireReader } from "../auth/plugin.js";
import { canManage, loadManagedUser, type UserRow } from "../auth/permissions.js";
import { toReader, type Reader } from "../auth/reader.js";
import { assertCanSee, ContentLockedError, visibleBooksWhere } from "../content/lock.js";
import { LocatorSchema } from "../routes/progress.js";
import { bookClubMembers, bookClubNotes, bookClubs } from "./schema.js";

const MAX_MEMBERS = 20;
/** A note this far past someone's place (fraction of the book) counts as ahead of them. */
const AHEAD_SLACK = 0.005;

const Id = z.string().min(1).max(64);
const ClubParams = z.object({ id: Id });
const NoteParams = z.object({ id: Id, noteId: Id });
const ListQuery = z.object({ bookId: Id.optional() });
const NotesQuery = z.object({ reveal: z.enum(["0", "1", "true", "false"]).optional() });
const Color = z.string().regex(/^(#[0-9a-fA-F]{3,8}|[a-z]{1,20})$/);

const CreateBody = z.object({
  bookId: Id,
  name: z.string().trim().min(1).max(80).optional(),
  memberIds: z.array(Id).max(MAX_MEMBERS).default([]),
});
const PatchBody = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    addMemberIds: z.array(Id).max(MAX_MEMBERS).optional(),
    removeMemberIds: z.array(Id).max(MAX_MEMBERS).optional(),
  })
  .refine((b) => b.name != null || b.addMemberIds?.length || b.removeMemberIds?.length, "Nothing to change");
const ShareBody = z.union([
  z.object({ bookmarkId: Id }),
  z
    .object({
      locator: LocatorSchema,
      /** The passage, for a highlight; leave out for a note on the page. */
      text: z.string().trim().max(5000).optional(),
      note: z.string().trim().max(5000).optional(),
      color: Color.optional(),
    })
    .refine((b) => !!b.text || !!b.note, "A note needs a passage or some words"),
]);
const ReplyBody = z.object({ body: z.string().trim().min(1).max(2000) });

type ClubRow = typeof bookClubs.$inferSelect;
type BookRow = typeof books.$inferSelect;

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value);
  if (!r.success) throw Object.assign(httpError(400, r.error.issues[0]?.message ?? "Invalid request"), { issues: r.error.issues });
  return r.data;
}

export async function bookClubRoutes(app: FastifyInstance, opts: { db: Db }) {
  const { db } = opts;

  // ------------------------------------------------------------------ helpers

  /** The club, if the reader is in it and can still open its book; otherwise 404. */
  function loadClub(reader: Reader, id: string): { club: ClubRow; book: BookRow } {
    const club = db.select().from(bookClubs).where(eq(bookClubs.id, id)).get();
    if (!club || club.householdId !== reader.householdId) throw new ContentLockedError();
    const member = db
      .select()
      .from(bookClubMembers)
      .where(and(eq(bookClubMembers.clubId, id), eq(bookClubMembers.userId, reader.userId)))
      .get();
    if (!member) throw new ContentLockedError();
    const book = db.select().from(books).where(eq(books.id, club.bookId)).get();
    if (!book) throw new ContentLockedError();
    assertCanSee(reader, book);
    return { club, book };
  }

  /** Whoever started the club, and admins, manage it. Kids never do. */
  function canManageClub(reader: Reader, club: ClubRow): boolean {
    if (reader.role === "kid") return false;
    return reader.role === "admin" || club.createdBy === reader.userId;
  }

  /**
   * Someone `actor` may put in a club about `book`: in the same household, and able to open the
   * book. A kid only by a parent of theirs or an admin (kids' reading is a parent's call).
   */
  function checkNewMember(actor: Reader, id: string, book: BookRow): UserRow {
    const u = db.select().from(users).where(eq(users.id, id)).get();
    if (!u || u.householdId !== actor.householdId || u.disabled) throw httpError(404, "No such person");
    if (u.id === actor.userId) return u;
    if (u.role === "kid" && !canManage(db, actor, u)) throw httpError(403, `Only ${u.displayName}'s parent or an admin can add them`);
    try {
      assertCanSee(toReader(u), book);
    } catch {
      throw httpError(422, `${u.displayName} can't open this book`);
    }
    return u;
  }

  function addMembers(clubId: string, ids: string[], now: number) {
    for (const userId of ids)
      db.insert(bookClubMembers).values({ clubId, userId, joinedAt: now }).onConflictDoNothing().run();
  }

  function memberIds(clubId: string): string[] {
    return db
      .select({ userId: bookClubMembers.userId })
      .from(bookClubMembers)
      .where(eq(bookClubMembers.clubId, clubId))
      .all()
      .map((r) => r.userId);
  }

  /** How far through the book each person is: their reading position, or their listening one if further. */
  function progressOf(bookId: string, userIds: string[]): Map<string, { percent: number; finished: boolean }> {
    const out = new Map<string, { percent: number; finished: boolean }>();
    if (!userIds.length) return out;
    for (const r of db
      .select({ userId: readingProgress.userId, percent: readingProgress.percent, finished: readingProgress.finished })
      .from(readingProgress)
      .where(and(eq(readingProgress.bookId, bookId), inArray(readingProgress.userId, userIds)))
      .all())
      out.set(r.userId, { percent: r.finished ? 1 : r.percent, finished: r.finished });
    for (const r of db
      .select({ userId: audioProgress.userId, time: audioProgress.currentTime, duration: audioProgress.duration, finished: audioProgress.finished })
      .from(audioProgress)
      .where(and(eq(audioProgress.bookId, bookId), inArray(audioProgress.userId, userIds)))
      .all()) {
      const percent = r.finished ? 1 : r.duration > 0 ? Math.min(1, r.time / r.duration) : 0;
      const cur = out.get(r.userId);
      if (!cur || percent > cur.percent) out.set(r.userId, { percent, finished: r.finished || !!cur?.finished });
    }
    return out;
  }

  function clubView(reader: Reader, club: ClubRow, book: BookRow) {
    const ids = memberIds(club.id);
    const people = ids.length ? db.select().from(users).where(inArray(users.id, ids)).all() : [];
    const progress = progressOf(book.id, ids);
    const noteCount = db
      .select({ id: bookClubNotes.id })
      .from(bookClubNotes)
      .where(and(eq(bookClubNotes.clubId, club.id), isNull(bookClubNotes.deletedAt), isNull(bookClubNotes.parentId)))
      .all().length;
    return {
      id: club.id,
      name: club.name,
      book: { id: book.id, title: book.title, coverPath: book.coverPath },
      createdBy: club.createdBy,
      canManage: canManageClub(reader, club),
      createdAt: club.createdAt,
      noteCount,
      members: people
        .map((u) => ({
          id: u.id,
          displayName: u.displayName,
          role: u.role,
          avatar: u.avatar,
          percent: progress.get(u.id)?.percent ?? 0,
          finished: progress.get(u.id)?.finished ?? false,
          me: u.id === reader.userId,
        }))
        .sort((a, b) => b.percent - a.percent || a.displayName.localeCompare(b.displayName)),
    };
  }

  function notesView(reader: Reader, club: ClubRow, reveal: boolean) {
    const rows = db
      .select({ note: bookClubNotes, bookmark: bookmarks, author: { id: users.id, displayName: users.displayName, avatar: users.avatar } })
      .from(bookClubNotes)
      .innerJoin(users, eq(users.id, bookClubNotes.userId))
      .leftJoin(bookmarks, eq(bookmarks.id, bookClubNotes.bookmarkId))
      .where(and(eq(bookClubNotes.clubId, club.id), isNull(bookClubNotes.deletedAt)))
      .orderBy(asc(bookClubNotes.percent), asc(bookClubNotes.createdAt))
      .all();
    const mine = progressOf(club.bookId, [reader.userId]).get(reader.userId)?.percent ?? 0;
    const top = rows.filter((r) => !r.note.parentId && r.bookmark && r.bookmark.deletedAt == null);
    const replies = new Map<string, typeof rows>();
    for (const r of rows) if (r.note.parentId) replies.set(r.note.parentId, [...(replies.get(r.note.parentId) ?? []), r]);
    return top.map(({ note, bookmark, author }) => {
      const own = note.userId === reader.userId;
      const ahead = !own && note.percent > mine + AHEAD_SLACK;
      const hidden = ahead && !reveal;
      const locator = bookmark!.locator as ReadingLocator;
      const replyRows = (replies.get(note.id) ?? []).sort((a, b) => a.note.createdAt - b.note.createdAt);
      return {
        id: note.id,
        author,
        mine: own,
        percent: note.percent,
        ahead,
        createdAt: note.createdAt,
        kind: bookmark!.kind,
        color: bookmark!.color,
        // Ahead of the reader's place: only where it is and who wrote it, unless they ask to see it.
        quote: hidden ? null : bookmark!.text,
        note: hidden ? null : bookmark!.note,
        locator: hidden ? null : locator,
        replyCount: replyRows.length,
        replies: hidden
          ? []
          : replyRows.map((r) => ({ id: r.note.id, author: r.author, mine: r.note.userId === reader.userId, body: r.note.body, createdAt: r.note.createdAt })),
      };
    });
  }

  // ------------------------------------------------------------------ clubs

  /** My clubs, optionally for one book; clubs about books I can no longer open are left out. */
  app.get("/api/clubs", async (req) => {
    const reader = requireReader(req);
    const q = parse(ListQuery, req.query);
    const rows = db
      .select({ club: bookClubs, book: books })
      .from(bookClubMembers)
      .innerJoin(bookClubs, eq(bookClubs.id, bookClubMembers.clubId))
      .innerJoin(books, eq(books.id, bookClubs.bookId))
      .where(and(eq(bookClubMembers.userId, reader.userId), visibleBooksWhere(reader), q.bookId ? eq(bookClubs.bookId, q.bookId) : undefined))
      .orderBy(asc(bookClubs.createdAt))
      .all();
    return { items: rows.map((r) => clubView(reader, r.club, r.book)) };
  });

  /** People I could start a club about this book with: everyone `checkNewMember` would accept. */
  app.get("/api/clubs/people", async (req) => {
    const reader = requireReader(req);
    const { bookId } = parse(z.object({ bookId: Id }), req.query);
    const book = db.select().from(books).where(eq(books.id, bookId)).get();
    if (!book) throw new ContentLockedError();
    assertCanSee(reader, book);
    if (reader.role === "kid") return { items: [] };
    const people = db.select().from(users).where(and(eq(users.householdId, reader.householdId), eq(users.disabled, false))).all();
    const items = people
      .filter((u) => u.id !== reader.userId)
      .filter((u) => {
        try {
          checkNewMember(reader, u.id, book);
          return true;
        } catch {
          return false;
        }
      })
      .map((u) => ({ id: u.id, displayName: u.displayName, role: u.role, avatar: u.avatar }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
    return { items };
  });

  app.post("/api/clubs", async (req, reply) => {
    const reader = requireReader(req);
    if (reader.role === "kid") throw httpError(403, "Ask a grown-up to start a book club");
    const body = parse(CreateBody, req.body);
    const book = db.select().from(books).where(eq(books.id, body.bookId)).get();
    if (!book) throw new ContentLockedError();
    assertCanSee(reader, book);
    const ids = [...new Set([reader.userId, ...body.memberIds])];
    if (ids.length > MAX_MEMBERS) throw httpError(400, `At most ${MAX_MEMBERS} people`);
    for (const id of ids) checkNewMember(reader, id, book);
    const now = Date.now();
    const club = db
      .insert(bookClubs)
      .values({ householdId: reader.householdId, bookId: book.id, name: body.name ?? `${book.title} club`, createdBy: reader.userId, createdAt: now, updatedAt: now })
      .returning()
      .get();
    addMembers(club.id, ids, now);
    return reply.code(201).send(clubView(reader, club, book));
  });

  app.get("/api/clubs/:id", async (req) => {
    const reader = requireReader(req);
    const { id } = parse(ClubParams, req.params);
    const { club, book } = loadClub(reader, id);
    return clubView(reader, club, book);
  });

  app.patch("/api/clubs/:id", async (req) => {
    const reader = requireReader(req);
    const { id } = parse(ClubParams, req.params);
    const body = parse(PatchBody, req.body);
    const { club, book } = loadClub(reader, id);
    if (!canManageClub(reader, club)) throw httpError(403, "Only whoever started the club can change it");
    const now = Date.now();
    const current = new Set(memberIds(club.id));
    const adding = (body.addMemberIds ?? []).filter((m) => !current.has(m));
    if (current.size + adding.length > MAX_MEMBERS) throw httpError(400, `At most ${MAX_MEMBERS} people`);
    for (const m of adding) checkNewMember(reader, m, book);
    addMembers(club.id, adding, now);
    for (const m of body.removeMemberIds ?? [])
      db.delete(bookClubMembers).where(and(eq(bookClubMembers.clubId, club.id), eq(bookClubMembers.userId, m))).run();
    const updated = db
      .update(bookClubs)
      .set({ ...(body.name ? { name: body.name } : {}), updatedAt: now })
      .where(eq(bookClubs.id, club.id))
      .returning()
      .get();
    return clubView(reader, updated, book);
  });

  /** Leave a club (anyone, kids included). */
  app.delete("/api/clubs/:id/members/me", async (req, reply) => {
    const reader = requireReader(req);
    const { id } = parse(ClubParams, req.params);
    const { club } = loadClub(reader, id);
    db.delete(bookClubMembers).where(and(eq(bookClubMembers.clubId, club.id), eq(bookClubMembers.userId, reader.userId))).run();
    return reply.code(204).send();
  });

  app.delete("/api/clubs/:id", async (req, reply) => {
    const reader = requireReader(req);
    const { id } = parse(ClubParams, req.params);
    const { club } = loadClub(reader, id);
    if (!canManageClub(reader, club)) throw httpError(403, "Only whoever started the club can close it");
    db.delete(bookClubs).where(eq(bookClubs.id, club.id)).run();
    return reply.code(204).send();
  });

  // ------------------------------------------------------------------ notes

  /**
   * Shared margin notes, in book order, with replies. Notes past the reader's own place show
   * only where they are and who wrote them, unless `?reveal=1`.
   */
  app.get("/api/clubs/:id/notes", async (req) => {
    const reader = requireReader(req);
    const { id } = parse(ClubParams, req.params);
    const q = parse(NotesQuery, req.query);
    const { club } = loadClub(reader, id);
    return { items: notesView(reader, club, q.reveal === "1" || q.reveal === "true") };
  });

  /** Share one of my bookmarks or highlights, or write a new margin note straight into the club. */
  app.post("/api/clubs/:id/notes", async (req, reply) => {
    const reader = requireReader(req);
    const { id } = parse(ClubParams, req.params);
    const body = parse(ShareBody, req.body);
    const { club } = loadClub(reader, id);
    const now = Date.now();
    let bookmark: typeof bookmarks.$inferSelect;
    if ("bookmarkId" in body) {
      const row = db.select().from(bookmarks).where(and(eq(bookmarks.id, body.bookmarkId), eq(bookmarks.userId, reader.userId))).get();
      if (!row || row.deletedAt != null || row.bookId !== club.bookId) throw httpError(404, "No such note");
      const already = db
        .select()
        .from(bookClubNotes)
        .where(and(eq(bookClubNotes.clubId, club.id), eq(bookClubNotes.bookmarkId, row.id), isNull(bookClubNotes.deletedAt)))
        .get();
      if (already) return reply.code(200).send(notesView(reader, club, true).find((n) => n.id === already.id));
      bookmark = row;
    } else {
      bookmark = db
        .insert(bookmarks)
        .values({
          userId: reader.userId,
          bookId: club.bookId,
          kind: body.text ? "highlight" : "bookmark",
          locator: body.locator,
          text: body.text ?? null,
          note: body.note ?? null,
          color: body.color ?? (body.text ? "yellow" : null),
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
    }
    const note = db
      .insert(bookClubNotes)
      .values({
        clubId: club.id,
        userId: reader.userId,
        bookmarkId: bookmark.id,
        percent: locatorPercent(bookmark.locator as ReadingLocator),
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    db.update(bookClubs).set({ updatedAt: now }).where(eq(bookClubs.id, club.id)).run();
    return reply.code(201).send(notesView(reader, club, true).find((n) => n.id === note.id));
  });

  app.post("/api/clubs/:id/notes/:noteId/replies", async (req, reply) => {
    const reader = requireReader(req);
    const { id, noteId } = parse(NoteParams, req.params);
    const body = parse(ReplyBody, req.body);
    const { club } = loadClub(reader, id);
    const parent = db
      .select()
      .from(bookClubNotes)
      .where(and(eq(bookClubNotes.id, noteId), eq(bookClubNotes.clubId, club.id), isNull(bookClubNotes.deletedAt), isNull(bookClubNotes.parentId)))
      .get();
    if (!parent) throw httpError(404, "No such note");
    const now = Date.now();
    const row = db
      .insert(bookClubNotes)
      .values({ clubId: club.id, userId: reader.userId, parentId: parent.id, body: body.body, percent: parent.percent, createdAt: now, updatedAt: now })
      .returning()
      .get();
    db.update(bookClubs).set({ updatedAt: now }).where(eq(bookClubs.id, club.id)).run();
    const author = db.select({ id: users.id, displayName: users.displayName, avatar: users.avatar }).from(users).where(eq(users.id, reader.userId)).get()!;
    return reply.code(201).send({ id: row.id, author, mine: true, body: row.body, createdAt: row.createdAt });
  });

  /** Take a note or reply out of the club: its author, or whoever manages the club. The bookmark itself stays. */
  app.delete("/api/clubs/:id/notes/:noteId", async (req, reply) => {
    const reader = requireReader(req);
    const { id, noteId } = parse(NoteParams, req.params);
    const { club } = loadClub(reader, id);
    const row = db.select().from(bookClubNotes).where(and(eq(bookClubNotes.id, noteId), eq(bookClubNotes.clubId, club.id))).get();
    if (!row || row.deletedAt != null) throw httpError(404, "No such note");
    if (row.userId !== reader.userId && !canManageClub(reader, club)) throw httpError(403, "Only its author can remove this");
    const now = Date.now();
    db.update(bookClubNotes).set({ deletedAt: now, updatedAt: now }).where(eq(bookClubNotes.id, row.id)).run();
    return reply.code(204).send();
  });

  // ------------------------------------------------------------------ parents

  /**
   * A kid's highlights and notes, for a parent of theirs or an admin (read-only). Only books both
   * the kid and the viewer can open.
   */
  app.get("/api/family/kids/:id/highlights", async (req) => {
    const reader = requireReader(req);
    const { id } = parse(ClubParams, req.params);
    const q = parse(ListQuery, req.query);
    const kid = loadManagedUser(db, reader, id);
    if (kid.role !== "kid") throw httpError(404, "Not found");
    const rows = db
      .select({ bookmark: bookmarks, book: { id: books.id, title: books.title, coverPath: books.coverPath } })
      .from(bookmarks)
      .innerJoin(books, eq(books.id, bookmarks.bookId))
      .where(
        and(
          eq(bookmarks.userId, kid.id),
          isNull(bookmarks.deletedAt),
          inArray(bookmarks.kind, ["highlight", "bookmark"]),
          visibleBooksWhere(toReader(kid)),
          visibleBooksWhere(reader),
          q.bookId ? eq(bookmarks.bookId, q.bookId) : undefined,
        ),
      )
      .orderBy(asc(bookmarks.createdAt))
      .all()
      // Plain bookmarks only count when the kid wrote something on them.
      .filter((r) => r.bookmark.kind === "highlight" || !!r.bookmark.note);
    return {
      kid: { id: kid.id, displayName: kid.displayName },
      items: rows.map((r) => ({
        id: r.bookmark.id,
        book: r.book,
        kind: r.bookmark.kind,
        quote: r.bookmark.text,
        note: r.bookmark.note,
        color: r.bookmark.color,
        locator: r.bookmark.locator,
        createdAt: r.bookmark.createdAt,
      })),
    };
  });
}
