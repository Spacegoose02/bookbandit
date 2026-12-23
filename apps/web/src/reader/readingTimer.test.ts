import { describe, expect, it, vi } from "vitest";
import { IDLE_AFTER_MS, ReadingTimer, TICK_MS, type TimerEnv } from "./readingTimer";
import { readStored, sendStoredTime, type TimeStore } from "./offlineTime";
import { ApiError, type ReadingHeartbeat } from "../api/client";

function memoryStore(): TimeStore {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

function setup(visible = true) {
  let t = 1_000_000;
  let fn: (() => void) | null = null;
  const env: TimerEnv = {
    now: () => t,
    visible: () => visible,
    setInterval: (f) => ((fn = f), 1),
    clearInterval: () => undefined,
  };
  const api = { readingHeartbeat: vi.fn(async (_beat: ReadingHeartbeat, _opts?: { keepalive?: boolean }) => undefined) };
  const store = memoryStore();
  const timer = new ReadingTimer(api, "b1", { userId: "emma", store, env, deviceName: "Tablet" });
  const advance = (ms: number) => {
    for (let i = 0; i < ms / TICK_MS; i++) {
      t += TICK_MS;
      fn?.();
    }
  };
  const minute = async () => {
    timer.touch();
    advance(60_000);
    await settle();
  };
  return { store, minute, timer, api, advance, touch: () => timer.touch(), setVisible: (v: boolean) => (visible = v) };
}

describe("ReadingTimer", () => {
  it("reports about a minute of active reading each minute", async () => {
    const { api, advance } = setup();
    advance(60_000);
    await Promise.resolve();
    expect(api.readingHeartbeat).toHaveBeenCalledTimes(1);
    expect(api.readingHeartbeat.mock.calls[0]![0]).toMatchObject({ bookId: "b1", seconds: 60, kind: "read", deviceName: "Tablet" });
  });

  it("stops counting after the reader goes idle", async () => {
    const { api, advance, timer } = setup();
    advance(IDLE_AFTER_MS + 2 * 60_000);
    await timer.flush();
    const total = api.readingHeartbeat.mock.calls.reduce((n, c) => n + c[0].seconds, 0);
    expect(total).toBe(IDLE_AFTER_MS / 1000);
  });

  it("doesn't count a hidden tab", async () => {
    const { api, advance, timer } = setup(false);
    advance(120_000);
    await timer.flush();
    expect(api.readingHeartbeat).not.toHaveBeenCalled();
  });

  it("keeps half an hour of offline reading and sends all of it later, once", async () => {
    const { api, store, minute } = setup();
    await minute();
    const live = api.readingHeartbeat.mock.calls[0]![0].sessionId;
    api.readingHeartbeat.mockRejectedValue(new TypeError("Failed to fetch"));
    for (let i = 0; i < 30; i++) await minute();
    const stored = readStored(store, "emma");
    expect(stored.reduce((n, b) => n + b.seconds, 0)).toBe(1800);
    expect(stored.every((b) => b.seconds <= 300)).toBe(true);
    expect(new Set(stored.map((b) => b.at)).size).toBe(stored.length);

    api.readingHeartbeat.mockReset();
    api.readingHeartbeat.mockResolvedValue(undefined);
    await minute();
    const sent = api.readingHeartbeat.mock.calls.map((c) => c[0]);
    expect(sent.reduce((n, b) => n + b.seconds, 0)).toBe(1860);
    expect(sent.map((b) => b.sessionId)).not.toContain(live);
    expect(readStored(store, "emma")).toEqual([]);
  });

  it("keeps a copy when the page closes offline", async () => {
    const { api, store, advance, timer } = setup();
    api.readingHeartbeat.mockReturnValue(new Promise(() => undefined)); // the page goes away before an answer
    advance(45_000);
    void timer.flush({ keepalive: true });
    expect(readStored(store, "emma")).toEqual([expect.objectContaining({ bookId: "b1", seconds: 45 })]);
  });

  it("drops time for a book the server says is gone, and never sends one person's time as another", async () => {
    const { api, store, minute } = setup();
    api.readingHeartbeat.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await minute();
    api.readingHeartbeat.mockClear();
    await sendStoredTime(api, store, "dad");
    expect(api.readingHeartbeat).not.toHaveBeenCalled();
    api.readingHeartbeat.mockRejectedValueOnce(new ApiError(404, "Not found"));
    await sendStoredTime(api, store, "emma");
    expect(readStored(store, "emma")).toEqual([]);
  });
});
