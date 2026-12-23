/**
 * Reading time that couldn't be sent yet, kept on this device per person until the server has it.
 * Each stretch is at most five minutes and carries the time it ended, so the server can count it
 * on the right day and only once (see routes/reading-time.ts).
 */
import type { Api, ReadingHeartbeat } from "../api/client";
import { newId } from "../app/uuid";

export type StoredBeat = ReadingHeartbeat & { at: number };
export type TimeStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const MAX_BEAT_SECONDS = 300;
/** Stretches closer together than this are joined. */
const JOIN_GAP_MS = 60_000;
/** About a week of non-stop reading; past that the oldest go first. */
const MAX_STORED = 2000;

const keyFor = (userId: string) => `bb-reading-time:${userId}`;

export function readStored(store: TimeStore, userId: string): StoredBeat[] {
  try {
    const list: unknown = JSON.parse(store.getItem(keyFor(userId)) ?? "[]");
    return Array.isArray(list) ? (list as StoredBeat[]) : [];
  } catch {
    return [];
  }
}

function write(store: TimeStore, userId: string, list: StoredBeat[]): void {
  try {
    if (list.length) store.setItem(keyFor(userId), JSON.stringify(list.slice(-MAX_STORED)));
    else store.removeItem(keyFor(userId));
  } catch {
    /* storage full or blocked */
  }
}

/** Keep a stretch. Joined (unless `join` is false) to the one before when it carries straight on in the same book. */
export function storeBeat(store: TimeStore, userId: string, beat: Omit<StoredBeat, "sessionId">, join = true): string {
  const list = readStored(store, userId);
  const last = list.at(-1);
  // A new id either way: if the earlier one did reach the server, the server takes the overlap off.
  const next: StoredBeat = { ...beat, sessionId: newId() };
  if (
    join &&
    last &&
    last.bookId === beat.bookId &&
    last.kind === beat.kind &&
    last.seconds + beat.seconds <= MAX_BEAT_SECONDS &&
    beat.at - beat.seconds * 1000 - last.at <= JOIN_GAP_MS
  ) {
    list.pop();
    next.seconds += last.seconds;
  }
  write(store, userId, [...list, next]);
  return next.sessionId;
}

export function forget(store: TimeStore, userId: string, sessionId: string): void {
  write(store, userId, readStored(store, userId).filter((b) => b.sessionId !== sessionId));
}

/** True when asking again can't help: the book is gone or locked, or the server refused the request. */
export function refusedForGood(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  return status === 400 || status === 404 || status === 409;
}

/** Send what's stored for this person, oldest first. Stops at the first sign the server is out of reach. */
export async function sendStoredTime(api: Pick<Api, "readingHeartbeat">, store: TimeStore, userId: string): Promise<void> {
  for (const beat of readStored(store, userId)) {
    try {
      await api.readingHeartbeat(beat);
    } catch (e) {
      if (!refusedForGood(e)) return;
    }
    forget(store, userId, beat.sessionId);
  }
}
