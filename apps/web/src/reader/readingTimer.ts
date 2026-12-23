/**
 * Counts active reading time and reports it to the server about once a minute.
 * "Active" means the tab is visible and the reader touched, scrolled or turned a page in the
 * last few minutes, so a book left open overnight doesn't count as reading.
 * Time that can't be sent (offline, server down) is kept on the device and sent later (offlineTime.ts).
 */
import type { Api } from "../api/client";
import { newId } from "../app/uuid";
import { forget, refusedForGood, sendStoredTime, storeBeat, type TimeStore } from "./offlineTime";

export const TICK_MS = 15_000;
export const SEND_EVERY_MS = 60_000;
/** Without any input for this long, the reader is treated as away. */
export const IDLE_AFTER_MS = 3 * 60_000;

export interface TimerEnv {
  now(): number;
  visible(): boolean;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}

const browserEnv: TimerEnv = {
  now: () => Date.now(),
  visible: () => document.visibilityState === "visible",
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (id) => window.clearInterval(id as number),
};

export class ReadingTimer {
  private sessionId = newId();
  private lastActivity: number;
  private lastSend: number;
  /** When reading was last counted. */
  private lastCounted: number;
  private pendingSeconds = 0;
  private interval: unknown;

  constructor(
    private api: Pick<Api, "readingHeartbeat">,
    private bookId: string,
    private opts: { userId: string; store: TimeStore; deviceName?: string; kind?: "read" | "listen"; env?: TimerEnv },
  ) {
    const env = this.env;
    this.lastActivity = env.now();
    this.lastSend = env.now();
    this.lastCounted = env.now();
    this.interval = env.setInterval(() => this.tick(), TICK_MS);
  }

  private get env(): TimerEnv {
    return this.opts.env ?? browserEnv;
  }

  /** Call on any reader input: page turn, tap, key, scroll. */
  touch(): void {
    this.lastActivity = this.env.now();
  }

  tick(): void {
    const t = this.env.now();
    if (this.env.visible() && t - this.lastActivity <= IDLE_AFTER_MS) {
      this.pendingSeconds += TICK_MS / 1000;
      this.lastCounted = t;
    }
    if (t - this.lastSend >= SEND_EVERY_MS) void this.flush();
  }

  /** Send what has built up. Safe to call often; does nothing when there's nothing to send. */
  async flush(opts?: { keepalive?: boolean }): Promise<void> {
    this.lastSend = this.env.now();
    const seconds = Math.min(300, Math.round(this.pendingSeconds));
    if (seconds < 1) return;
    const at = this.lastCounted;
    this.pendingSeconds -= seconds;
    const { store, userId } = this.opts;
    const beat = { bookId: this.bookId, seconds, kind: this.opts.kind ?? "read", deviceName: this.opts.deviceName };
    // The page may be closing, and then nothing after the request runs: keep a copy first. If the
    // request does arrive, the server doesn't count the same minutes twice.
    const copy = opts?.keepalive ? storeBeat(store, userId, { ...beat, at }, false) : null;
    try {
      await this.api.readingHeartbeat({ sessionId: this.sessionId, ...beat }, opts);
    } catch (e) {
      if (refusedForGood(e)) {
        if (copy) forget(store, userId, copy);
        return;
      }
      if (!copy) storeBeat(store, userId, { ...beat, at });
      // The live session ends here, so it doesn't stretch over the time stored meanwhile.
      this.sessionId = newId();
      return;
    }
    if (copy) forget(store, userId, copy);
    else await sendStoredTime(this.api, store, userId);
  }

  dispose(): void {
    this.env.clearInterval(this.interval);
  }
}
