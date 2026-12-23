/**
 * Assistant connections and their tokens. A one-time code (from the consent page) becomes an access
 * token that lasts an hour and a refresh token that lasts 90 days and is swapped on every use.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, exists, gt, lt, notExists } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { users } from "../db/schema.js";
import { toReader, type Reader } from "../auth/reader.js";
import { randomToken, sha256 } from "../auth/secrets.js";
import { assistantConnections, assistantTokens } from "./schema.js";

export const ACCESS_TTL_MS = 60 * 60_000;
export const REFRESH_TTL_MS = 90 * 24 * 60 * 60_000;
export const CODE_TTL_MS = 5 * 60_000;
/** A swapped refresh token still works this long, for a retry after a lost answer. */
export const REUSE_GRACE_MS = 60_000;
const LAST_USED_THROTTLE_MS = 60_000;

export type ConnectionRow = typeof assistantConnections.$inferSelect;

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresInS: number;
}

interface PendingCode {
  userId: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  challenge: string;
  expiresAt: number;
  /** Set once swapped, so a second try can sign the first one out. */
  connectionId?: string;
}

/** `invalid_grant`: the assistant has to ask the person again. */
export class InvalidGrantError extends Error {}

/** Grown-ups only: a profile that was turned off or became a kid's loses its connections' access. */
function mayConnect(u: typeof users.$inferSelect | undefined): u is typeof users.$inferSelect {
  return !!u && !u.disabled && u.role !== "kid";
}

export class AssistantStore {
  /** Codes live for minutes, so they stay in memory; a restart only means pressing Connect again. */
  private readonly codes = new Map<string, PendingCode>();

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  createCode(p: Omit<PendingCode, "expiresAt" | "connectionId">): string {
    for (const [k, c] of this.codes) if (c.expiresAt <= this.now()) this.codes.delete(k);
    const code = randomToken("bbc_");
    this.codes.set(sha256(code), { ...p, expiresAt: this.now() + CODE_TTL_MS });
    return code;
  }

  redeemCode(p: { code: string; clientId: string; redirectUri: string; verifier: string }): TokenPair {
    const pending = this.codes.get(sha256(p.code));
    if (!pending || pending.expiresAt <= this.now()) throw new InvalidGrantError("This code has expired");
    if (pending.connectionId) {
      // Used twice: someone may have copied it, so neither copy keeps access (RFC 6749 section 4.1.2).
      this.db.delete(assistantConnections).where(eq(assistantConnections.id, pending.connectionId)).run();
      throw new InvalidGrantError("This code was already used");
    }
    const challenge = createHash("sha256").update(p.verifier).digest("base64url");
    if (pending.clientId !== p.clientId || pending.redirectUri !== p.redirectUri || pending.challenge !== challenge) {
      throw new InvalidGrantError("This code was made for something else");
    }
    if (!mayConnect(this.db.select().from(users).where(eq(users.id, pending.userId)).get())) {
      throw new InvalidGrantError("This person can't connect assistants");
    }
    this.prune();
    return this.db.transaction((tx) => {
      const c = tx
        .insert(assistantConnections)
        .values({
          userId: pending.userId,
          clientHash: sha256(p.clientId),
          clientName: pending.clientName,
          clientHost: new URL(pending.redirectUri).hostname,
          createdAt: this.now(),
        })
        .returning()
        .get();
      pending.connectionId = c.id;
      return this.issue(tx, c.id);
    });
  }

  refresh(token: string, clientId: string): TokenPair {
    const row = this.db
      .select({ token: assistantTokens, connection: assistantConnections, user: users })
      .from(assistantTokens)
      .innerJoin(assistantConnections, eq(assistantConnections.id, assistantTokens.connectionId))
      .innerJoin(users, eq(users.id, assistantConnections.userId))
      .where(and(eq(assistantTokens.hash, sha256(token)), eq(assistantTokens.kind, "refresh")))
      .get();
    if (!row || row.token.expiresAt <= this.now() || row.connection.clientHash !== sha256(clientId) || !mayConnect(row.user)) {
      throw new InvalidGrantError("Connect again from BookBandit");
    }
    if (row.token.usedAt != null && this.now() - row.token.usedAt > REUSE_GRACE_MS) {
      // An old token coming back long after it was swapped means it leaked: sign the connection out.
      this.db.delete(assistantConnections).where(eq(assistantConnections.id, row.connection.id)).run();
      throw new InvalidGrantError("Connect again from BookBandit");
    }
    this.prune();
    return this.db.transaction((tx) => {
      if (row.token.usedAt == null) {
        tx.update(assistantTokens).set({ usedAt: this.now() }).where(eq(assistantTokens.hash, row.token.hash)).run();
      }
      return this.issue(tx, row.connection.id);
    });
  }

  /** Who an access token acts as, read fresh each time so a changed age limit or role applies at once. */
  authenticate(token: string): { reader: Reader; connection: ConnectionRow; expiresAt: number } | null {
    const row = this.db
      .select({ token: assistantTokens, connection: assistantConnections, user: users })
      .from(assistantTokens)
      .innerJoin(assistantConnections, eq(assistantConnections.id, assistantTokens.connectionId))
      .innerJoin(users, eq(users.id, assistantConnections.userId))
      .where(and(eq(assistantTokens.hash, sha256(token)), eq(assistantTokens.kind, "access"), gt(assistantTokens.expiresAt, this.now())))
      .get();
    if (!row || !mayConnect(row.user)) return null;
    const { connection } = row;
    if (!connection.lastUsedAt || this.now() - connection.lastUsedAt > LAST_USED_THROTTLE_MS) {
      this.db.update(assistantConnections).set({ lastUsedAt: this.now() }).where(eq(assistantConnections.id, connection.id)).run();
    }
    return { reader: toReader(row.user), connection, expiresAt: row.token.expiresAt };
  }

  list(userId: string): ConnectionRow[] {
    const live = this.db
      .select()
      .from(assistantTokens)
      .where(and(eq(assistantTokens.connectionId, assistantConnections.id), gt(assistantTokens.expiresAt, this.now())));
    return this.db
      .select()
      .from(assistantConnections)
      .where(and(eq(assistantConnections.userId, userId), exists(live)))
      .orderBy(desc(assistantConnections.createdAt))
      .all();
  }

  /** False when it isn't theirs (or is already gone). */
  disconnect(userId: string, id: string): boolean {
    return (
      this.db
        .delete(assistantConnections)
        .where(and(eq(assistantConnections.id, id), eq(assistantConnections.userId, userId)))
        .run().changes > 0
    );
  }

  /** The assistant signs itself out (RFC 7009), with either of its tokens. */
  revoke(token: string): void {
    const row = this.db.select().from(assistantTokens).where(eq(assistantTokens.hash, sha256(token))).get();
    if (row) this.db.delete(assistantConnections).where(eq(assistantConnections.id, row.connectionId)).run();
  }

  private issue(tx: Pick<Db, "insert">, connectionId: string): TokenPair {
    const accessToken = randomToken("bba_");
    const refreshToken = randomToken("bbr_");
    tx.insert(assistantTokens)
      .values([
        { hash: sha256(accessToken), connectionId, kind: "access", expiresAt: this.now() + ACCESS_TTL_MS },
        { hash: sha256(refreshToken), connectionId, kind: "refresh", expiresAt: this.now() + REFRESH_TTL_MS },
      ])
      .run();
    return { accessToken, refreshToken, expiresInS: ACCESS_TTL_MS / 1000 };
  }

  /** Drops expired tokens, then connections with none left. */
  private prune(): void {
    this.db.delete(assistantTokens).where(lt(assistantTokens.expiresAt, this.now())).run();
    this.db
      .delete(assistantConnections)
      .where(notExists(this.db.select().from(assistantTokens).where(eq(assistantTokens.connectionId, assistantConnections.id))))
      .run();
  }
}
