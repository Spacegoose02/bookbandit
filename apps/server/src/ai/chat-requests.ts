/**
 * Books Barnaby names that aren't in the library, and the requests he files for them.
 *
 * The prompt asks Barnaby to tag such books on their own line:
 *   [[missing: Charlotte's Web | E. B. White]]   a suggestion: the chat shows an "Ask for this book" button
 *   [[request: Matilda | Roald Dahl]]            the reader asked him to get it: the server files the request
 * Tags are taken out of the text before it's saved. Requests go through the requests plugin's own
 * rules (requests/service.ts createRequest): kids' requests wait for a parent, ones above their
 * limit are declined at once, an admin's own are approved and start downloading.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { bookRequests } from "../db/schema.js";
import type { Reader } from "../auth/reader.js";
import { visibleBooksWhere } from "../content/lock.js";
import { matchKey } from "../metadata/text.js";
import { findVisibleBook, requestViews, type RequestDesk } from "../requests/service.js";
import type { ChatRequestMode } from "./settings.js";

export interface TaggedBook {
  title: string;
  author: string | null;
  /** The reader asked Barnaby to request it. */
  request: boolean;
}

/** Most requests Barnaby files in one reply. */
export const MAX_CHAT_REQUESTS = 3;
const MAX_TAGGED = 6;

const TAG = /\[\[\s*(missing|request)\s*:\s*([^\]|\n]{1,300}?)\s*(?:\|\s*([^\]\n]{0,200}?)\s*)?\]\]/gi;

/** Pulls the tags out of a reply: the text without them, and the books they name (deduplicated). */
export function extractBookTags(reply: string): { text: string; books: TaggedBook[] } {
  const found = new Map<string, TaggedBook>();
  for (const m of reply.matchAll(TAG)) {
    const title = m[2]!.trim().replace(/^["“”']+|["“”']+$/g, "").trim();
    const key = matchKey(title);
    if (!title || !key) continue;
    const author = m[3]?.trim() || null;
    const request = m[1]!.toLowerCase() === "request";
    const prev = found.get(key);
    if (prev) {
      prev.request ||= request;
      prev.author ??= author;
    } else if (found.size < MAX_TAGGED) found.set(key, { title: title.slice(0, 200), author: author?.slice(0, 120) ?? null, request });
  }
  // Also drop half-written or malformed tags, and the blank lines they leave.
  const text = reply
    .replace(TAG, "")
    .replace(/\[\[(missing|request)\b[^\]\n]*\]{0,2}/gi, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text, books: [...found.values()] };
}

/** Prompt lines on tagging missing books and filing requests; empty when the option is off. */
export function requestRules(mode: ChatRequestMode, kid: boolean): string {
  if (mode === "off") return "";
  const lines = [
    "Books that aren't in the family library: whenever you name one, add a tag for it on its own line at the end of your reply, exactly like",
    "[[missing: Title | Author]]",
    kid
      ? "The app turns each tag into an \"Ask for this book\" button, and a grown-up says yes before it's added."
      : "The app turns each tag into a \"Request this book\" button.",
    "Never tag books that are in the library list.",
  ];
  if (mode === "barnaby") {
    lines.push(
      "You CAN request books for the reader. When they ask you to request, get, add or download books that aren't in the library (including ones you named earlier in this chat), use this tag instead for each one, at most 3:",
      "[[request: Title | Author]]",
      kid
        ? "Then tell them you've sent the request and a grown-up will check it first. Only use request tags when they ask you to get a book."
        : "Then tell them you've sent the request (an admin approves it unless they're an admin, and it downloads once approved). Only use request tags when they ask.",
    );
  } else {
    lines.push("You can't place requests yourself. If they ask you to, tell them to press the button under your message.");
  }
  return lines.join("\n");
}

export interface MissingSource {
  kind: "missing";
  title: string;
  author: string | null;
  requestId: string | null;
}

/**
 * Turns the tagged books into sources: books the reader can already open become library sources,
 * the rest `missing`, and requests Barnaby was asked to file are filed (at most MAX_CHAT_REQUESTS).
 */
export async function fileTaggedBooks(
  db: Db,
  reader: Reader,
  tagged: TaggedBook[],
  opts: { mode: ChatRequestMode; desk?: RequestDesk },
): Promise<{ books: { id: string; title: string }[]; missing: MissingSource[] }> {
  if (opts.mode === "off" || !tagged.length) return { books: [], missing: [] };
  const where = visibleBooksWhere(reader);
  const books: { id: string; title: string }[] = [];
  const missing: MissingSource[] = [];
  let filed = 0;
  for (const t of tagged) {
    const owned = findVisibleBook(db, reader, t.title, null, where);
    if (owned) {
      books.push(owned);
      continue;
    }
    let requestId: string | null = null;
    if (t.request && opts.mode === "barnaby" && opts.desk?.file && filed < MAX_CHAT_REQUESTS) {
      filed++;
      const r = await opts.desk.file(reader, {
        title: t.title,
        author: t.author,
        note: reader.isKid ? "Asked for in a chat with Barnaby." : null,
      });
      if (r.kind === "in_library") {
        books.push(r.book);
        continue;
      }
      if (r.kind === "created" || r.kind === "duplicate") requestId = r.row.id;
    }
    missing.push({ kind: "missing", title: t.title, author: t.author, requestId });
  }
  return { books, missing };
}

export interface MissingRequestView {
  id: string;
  status: string;
  note: string | null;
  /** The finished book, when the viewer may open it. */
  book: { id: string; title: string } | null;
  waitingForReview: boolean;
}

/**
 * The request behind each missing book, as `viewer` may see it: the one Barnaby filed, or else
 * one the chat's owner made later with the button (same title). Keyed by `requestId` or title key.
 */
export function missingRequests(
  db: Db,
  viewer: Reader,
  ownerId: string,
  items: { title: string; requestId: string | null }[],
): Map<string, MissingRequestView> {
  const out = new Map<string, MissingRequestView>();
  if (!items.length) return out;
  const ids = [...new Set(items.map((i) => i.requestId).filter((x): x is string => !!x))];
  const titles = [...new Set(items.filter((i) => !i.requestId).map((i) => i.title.toLowerCase()))];
  const rows = [
    ...(ids.length ? db.select().from(bookRequests).where(inArray(bookRequests.id, ids)).all() : []),
    ...(titles.length
      ? db
          .select()
          .from(bookRequests)
          .where(and(eq(bookRequests.requestedBy, ownerId), inArray(sql`lower(${bookRequests.title})`, titles)))
          .all()
      : []),
  ].filter((r) => r.requestedBy === ownerId);
  // Newest last, so it wins for a title asked for more than once.
  rows.sort((a, b) => a.createdAt - b.createdAt);
  for (const v of requestViews(db, viewer, rows)) {
    const view: MissingRequestView = { id: v.id, status: v.status, note: v.note, book: v.book ? { id: v.book.id, title: v.book.title } : null, waitingForReview: v.waitingForReview };
    out.set(v.id, view);
    out.set(`t:${v.title.toLowerCase()}`, view);
  }
  return out;
}

export function requestFor(map: Map<string, MissingRequestView>, item: { title: string; requestId: string | null }): MissingRequestView | null {
  return (item.requestId ? map.get(item.requestId) : map.get(`t:${item.title.toLowerCase()}`)) ?? null;
}
