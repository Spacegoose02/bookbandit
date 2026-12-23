/**
 * Tables for AI assistants (Claude and others) connected over MCP. A connection belongs to one
 * person and acts as them; its tokens are stored only as hashes. Not rebuilt by a rescan.
 */
import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { users } from "../db/schema.js";

const createdAt = () => integer("created_at", { mode: "number" }).notNull().default(sql`(unixepoch() * 1000)`);

/** One assistant a person let in. Deleting the row signs it out at once. */
export const assistantConnections = sqliteTable(
  "assistant_connections",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** sha256 of the OAuth client id the tokens were issued to. */
    clientHash: text("client_hash").notNull(),
    /** What the assistant calls itself. Its own claim, so always shown next to `clientHost`. */
    clientName: text("client_name").notNull(),
    /** Where sign-in was sent back to, e.g. "claude.ai". */
    clientHost: text("client_host").notNull(),
    createdAt: createdAt(),
    lastUsedAt: integer("last_used_at", { mode: "number" }),
  },
  (t) => [index("assistant_connections_user_idx").on(t.userId)],
);

export const assistantTokens = sqliteTable(
  "assistant_tokens",
  {
    /** sha256 of the token. */
    hash: text("hash").primaryKey(),
    connectionId: text("connection_id")
      .notNull()
      .references(() => assistantConnections.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["access", "refresh"] }).notNull(),
    expiresAt: integer("expires_at", { mode: "number" }).notNull(),
    /** Refresh tokens work once; when this one was swapped for a new pair. */
    usedAt: integer("used_at", { mode: "number" }),
  },
  (t) => [index("assistant_tokens_connection_idx").on(t.connectionId)],
);
