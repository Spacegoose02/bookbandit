/**
 * Tables owned by the personal library workstream (ws/personal): a person's own shelves
 * ("Want to read" plus shelves they name), star ratings and short reviews shown to the
 * household, followed authors, a yearly reading challenge, and notifications.
 *
 * Like people and progress, none of this is rebuilt by a rescan. Every row that points at a
 * book is still filtered by the content lock when it is read back.
 */
import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { authors, books, users } from "../db/schema.js";

const createdAt = () => integer("created_at", { mode: "number" }).notNull().default(sql`(unixepoch() * 1000)`);

export const SHELF_KINDS = ["want-to-read", "custom"] as const;
export type ShelfKind = (typeof SHELF_KINDS)[number];

/** A person's own shelf. Each person has exactly one "want-to-read" shelf, made on first use. */
export const personalShelves = sqliteTable(
  "personal_shelves",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind", { enum: SHELF_KINDS }).notNull().default("custom"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("personal_shelves_name_idx").on(t.userId, t.name)],
);

export const personalShelfBooks = sqliteTable(
  "personal_shelf_books",
  {
    shelfId: text("shelf_id")
      .notNull()
      .references(() => personalShelves.id, { onDelete: "cascade" }),
    bookId: text("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    addedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.shelfId, t.bookId] }), index("personal_shelf_books_book_idx").on(t.bookId)],
);

/** A person's star rating (0.5 to 5, half stars) and optional short review of a book. */
export const bookReviews = sqliteTable(
  "book_reviews",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bookId: text("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    stars: real("stars").notNull(),
    review: text("review"),
    /** The review gives away the plot; the web app hides it until tapped. */
    spoiler: integer("spoiler", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "number" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.bookId] }), index("book_reviews_book_idx").on(t.bookId)],
);

export const authorFollows = sqliteTable(
  "author_follows",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => authors.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.authorId] }), index("author_follows_author_idx").on(t.authorId)],
);

/** "Read 24 books in 2026." One target per person per year. */
export const readingChallenges = sqliteTable(
  "reading_challenges",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    year: integer("year").notNull(),
    target: integer("target").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.year] })],
);

export const NOTIFICATION_KINDS = ["request-approved", "request-declined", "request-ready", "series-next", "author-new"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: NOTIFICATION_KINDS }).notNull(),
    /** What it is about, e.g. "request:<id>:approved" or "series:<bookId>"; one row per key. */
    key: text("key").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    /** Re-checked against the content lock every time the list is read. */
    bookId: text("book_id").references(() => books.id, { onDelete: "cascade" }),
    link: text("link"),
    createdAt: createdAt(),
    readAt: integer("read_at", { mode: "number" }),
  },
  (t) => [uniqueIndex("notifications_key_idx").on(t.userId, t.key), index("notifications_user_idx").on(t.userId, t.createdAt)],
);

/** How far the notification check has looked for each person. */
export const notificationCursors = sqliteTable("notification_cursors", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  checkedAt: integer("checked_at", { mode: "number" }).notNull(),
});
