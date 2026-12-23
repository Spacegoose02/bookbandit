/**
 * Which library books Barnaby may mention. Every query starts from `visibleBooksWhere(reader)`,
 * so a kid's Barnaby never hears about a book the kid can't open (CLAUDE.md rule 1).
 */
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { authors, bookAuthors, books, bookTags, tags } from "../db/schema.js";
import type { Reader } from "../auth/reader.js";
import { visibleBooksWhere } from "../content/lock.js";
import { enrich, likePattern, shelfWhere } from "../catalog/list.js";
import type { AiContext } from "./context.js";
import { bookFacts } from "./book-facts.js";
import { comparableBooks, meaningSearch } from "./embeddings.js";
import { fuse, moreLikeThis } from "./recommend.js";
import type { ReaderTaste } from "./taste.js";

export interface LibraryBook {
  id: string;
  title: string;
  authors: string[];
  year: number | null;
  description: string | null;
  tags: string[];
  percent: number | null;
  finished: boolean;
  /** The reader's own star rating. */
  stars: number | null;
  /** The reader's shelves it's on. */
  shelves: string[];
}

const STOP = new Set(
  "the a an and or but of to in on for with about from what which who whom whose why how when where is are was were be been can could would should do does did i me my you your we our it its this that these those any some book books read reading like want find recommend something good please tell more story stories next recommendation recommendations suggest suggestion suggestions".split(
    " ",
  ),
);

export function searchTerms(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ""))
    .filter((w) => w.length >= 3 && !STOP.has(w));
  return [...new Set(words)].slice(0, 8);
}

/** How long a chat waits for meaning search before going on with keyword matches only. */
const MEANING_TIMEOUT_MS = 10_000;
/** Liked books whose neighbours are looked up (each takes about 0.1 s in a 20,000-book library). */
const LIKED_SEEDS = 3;

export interface LibraryContextOptions {
  limit?: number;
  /** The reader's ratings and shelves. Without them (a recap), only books matching the message. */
  taste?: ReaderTaste | null;
  /** A chat about this book: books like it stand in for a meaning search of every question about its plot. */
  bookId?: string;
}

/**
 * Up to `limit` visible books for the prompt. About two thirds match the message (by meaning,
 * when that's set up, and by keyword); the rest suit this reader: their Want to read shelf and
 * books like the ones they rated highly. Topped up with a kid's shelf and recent additions.
 */
export async function libraryContext(ctx: AiContext, reader: Reader, message: string, opts: LibraryContextOptions = {}): Promise<LibraryBook[]> {
  const { db } = ctx;
  const { limit = 15, taste = null, bookId } = opts;
  const now = ctx.now();
  const terms = searchTerms(message);

  const lists: string[][] = [keywordIds(db, reader, terms, now)];
  if (taste && bookId) lists.push(moreLikeThis(ctx, reader, bookId, limit).map((b) => b.id));
  // "What should I read next?" has no topic to look up; the reader's taste answers that one.
  else if (taste && terms.length) {
    // Meaning search being down shouldn't break the chat. The failure shows in the usage log.
    const hits = await meaningSearch(ctx, reader, message, limit * 2, { timeoutMs: MEANING_TIMEOUT_MS }).catch(() => null);
    if (hits) lists.push(hits.map((h) => h.bookId));
  }
  const matches = [...fuse(lists).entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const personal = taste ? personalIds(ctx, reader, taste) : [];

  const picked = new Set(matches.slice(0, Math.ceil((limit * 2) / 3)));
  const topUp = (ids: string[]) => {
    for (const id of ids) {
      if (picked.size >= limit) return;
      picked.add(id);
    }
  };
  topUp(personal);
  topUp(matches);
  if (reader.isKid && picked.size < limit) topUp(shelfIds(db, reader, now, limit * 2));
  if (picked.size < limit) topUp(recentIds(db, reader, now, limit * 2));

  const ids = [...picked];
  const rows = db.select().from(books).where(and(inArray(books.id, ids), visibleBooksWhere(reader, now))).all();
  const byId = new Map(rows.map((r) => [r.id, r]));
  return describe(db, reader, ids.map((id) => byId.get(id)).filter((r): r is BookRow => !!r), taste, bookId);
}

type BookRow = typeof books.$inferSelect;

/** Books whose title, authors, tags or description have any of the words, the most words first. */
function keywordIds(db: Db, reader: Reader, terms: string[], now: Date): string[] {
  if (!terms.length) return [];
  const perTerm = terms.map((t) => {
    const p = likePattern(t);
    return sql`(${books.title} like ${p} escape '\\'
      or coalesce(${books.description}, '') like ${p} escape '\\'
      or exists (select 1 from ${bookAuthors} join ${authors} on ${authors.id} = ${bookAuthors.authorId} where ${bookAuthors.bookId} = "books"."id" and ${authors.name} like ${p} escape '\\')
      or exists (select 1 from ${bookTags} join ${tags} on ${tags.id} = ${bookTags.tagId} where ${bookTags.bookId} = "books"."id" and ${tags.name} like ${p} escape '\\'))`;
  });
  return db
    .select({ id: books.id })
    .from(books)
    .where(and(visibleBooksWhere(reader, now), or(...perTerm)))
    .orderBy(desc(sql.join(perTerm, sql` + `)), desc(books.addedAt))
    .limit(30)
    .all()
    .map((r) => r.id);
}

/** Unread books for this reader: Want to read and neighbours of the books they rated highly, taking turns. */
function personalIds(ctx: AiContext, reader: Reader, taste: ReaderTaste): string[] {
  const fresh = (id: string) => !taste.finished.has(id) && !taste.stars.has(id);
  const want = (taste.shelves.find((s) => s.wantToRead)?.books ?? []).map((b) => b.id).filter(fresh);
  const seeds = taste.liked.map((b) => b.id).filter((id): id is string => !!id).slice(0, LIKED_SEEDS);
  const among = seeds.length ? comparableBooks(ctx, reader) : undefined;
  const near = fuse(seeds.map((id) => moreLikeThis(ctx, reader, id, 20, undefined, among).map((b) => b.id).filter(fresh)));
  const like = [...near.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const out: string[] = [];
  for (let i = 0; i < Math.max(want.length, like.length); i++) out.push(...[want[i], like[i]].filter((id): id is string => !!id));
  return out;
}

/** A kid's parent-approved books. */
function shelfIds(db: Db, reader: Reader, now: Date, limit: number): string[] {
  return db.select({ id: books.id }).from(books).where(and(shelfWhere(db, reader, "kid"), visibleBooksWhere(reader, now))).limit(limit).all().map((r) => r.id);
}

function recentIds(db: Db, reader: Reader, now: Date, limit: number): string[] {
  return db.select({ id: books.id }).from(books).where(visibleBooksWhere(reader, now)).orderBy(desc(books.addedAt)).limit(limit).all().map((r) => r.id);
}

function describe(db: Db, reader: Reader, rows: BookRow[], taste: ReaderTaste | null, bookId?: string): LibraryBook[] {
  if (!rows.length) return [];
  const facts = bookFacts(db, [...rows.map((r) => r.id), ...(bookId ? [bookId] : [])]);
  const series = new Set(bookId ? facts.get(bookId)!.series.map((s) => s.id) : []);
  const tagRows = db
    .select({ bookId: bookTags.bookId, name: tags.name })
    .from(bookTags)
    .innerJoin(tags, eq(tags.id, bookTags.tagId))
    .where(inArray(
      bookTags.bookId,
      rows.map((r) => r.id),
    ))
    .all();
  const tagsBy = new Map<string, string[]>();
  for (const t of tagRows) tagsBy.set(t.bookId, [...(tagsBy.get(t.bookId) ?? []), t.name]);
  const shelvesBy = new Map<string, string[]>();
  for (const s of taste?.shelves ?? []) for (const b of s.books) shelvesBy.set(b.id, [...(shelvesBy.get(b.id) ?? []), s.name]);
  return enrich(db, reader, rows).map((b) => {
    // The blurb of a sequel gives away how the book being discussed ends.
    const spoils = b.id !== bookId && b.series.some((s) => series.has(s.id));
    return {
      id: b.id,
      title: b.title,
      authors: b.authors.map((a) => a.name),
      year: b.publishedYear,
      description: b.description && !spoils ? b.description.slice(0, 280) : null,
      tags: (tagsBy.get(b.id) ?? []).slice(0, 6),
      percent: b.percent,
      finished: taste?.finished.has(b.id) ?? false,
      stars: taste?.stars.get(b.id) ?? null,
      shelves: (shelvesBy.get(b.id) ?? []).slice(0, 3),
    };
  });
}

/** Books Barnaby was told about that the reply actually names, in order of appearance. */
export function booksMentioned<T extends { id: string; title: string }>(reply: string, candidates: T[]): T[] {
  const text = reply.toLowerCase();
  return candidates
    .map((b) => ({ b, at: text.indexOf(b.title.toLowerCase()) }))
    .filter((x) => x.at >= 0 && x.b.title.length >= 3)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.b)
    .slice(0, 6);
}
