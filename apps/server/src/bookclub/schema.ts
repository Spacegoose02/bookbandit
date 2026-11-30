/**
 * Family book club: a few people in the household reading the same book together, sharing
 * margin notes and replying to each other's.
 *
 * A shared margin note is an ordinary bookmark or highlight (`bookmarks`, the reader's own
 * highlights model) linked into a club, so it stays the author's own note, edits show up in the
 * club, and deleting it removes it from the club too. Replies live here.
 *
 * Additive; drizzle-kit reads this file alongside db/schema.ts (see drizzle.config.ts). These are
 * people's data, so they aren't rebuilt by a rescan.
 */
import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { bookmarks, books, households, users } from "../db/schema.js";

const ms = (name: string) => integer(name, { mode: "number" });

export const bookClubs = sqliteTable(
  "book_clubs",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    bookId: text("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Who started it; they (and admins) manage the members. */
    createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ms("created_at").notNull().default(sql`(unixepoch() * 1000)`),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [index("book_clubs_book_idx").on(t.bookId)],
);

export const bookClubMembers = sqliteTable(
  "book_club_members",
  {
    clubId: text("club_id")
      .notNull()
      .references(() => bookClubs.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    joinedAt: ms("joined_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.clubId, t.userId] }), index("book_club_members_user_idx").on(t.userId)],
);

/**
 * A margin note shared into a club (`bookmarkId` set) or a reply to one (`parentId` set, `body`).
 * `percent` is where in the book it sits, for keeping notes ahead of someone's place hidden.
 */
export const bookClubNotes = sqliteTable(
  "book_club_notes",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    clubId: text("club_id")
      .notNull()
      .references(() => bookClubs.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bookmarkId: text("bookmark_id").references(() => bookmarks.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    body: text("body"),
    percent: real("percent").notNull().default(0),
    createdAt: ms("created_at").notNull(),
    updatedAt: ms("updated_at").notNull(),
    deletedAt: ms("deleted_at"),
  },
  (t) => [index("book_club_notes_club_idx").on(t.clubId, t.percent), index("book_club_notes_bookmark_idx").on(t.bookmarkId)],
);
