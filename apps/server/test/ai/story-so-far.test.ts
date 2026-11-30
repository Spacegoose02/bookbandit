/** Barnaby's spoiler-free "story so far" recap. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { aiMessages, bookFiles, readingProgress } from "../../src/db/schema.js";
import { recapExcerptUpTo } from "../../src/ai/booktext.js";
import { family, type Family } from "../helpers.js";
import { fakeAi, makeChapteredEpub, OLLAMA_SETTINGS } from "./fake.js";

describe("recapExcerptUpTo", () => {
  it("samples the whole book before the position and nothing after", () => {
    const text = Array.from({ length: 100 }, (_, i) => `[M${i}]` + "x".repeat(995)).join("");
    const ex = recapExcerptUpTo(text, 0.6, 20_000, 5);
    const all = [ex.opening, ...(ex.middle ?? []), ex.recent].join("|");
    expect(all.length).toBeLessThanOrEqual(20_000 + 10);
    expect(all).toContain("[M0]");
    expect(all).toContain("[M59]");
    expect(all).not.toContain("[M60]");
    // Passages from the middle, in order.
    expect(ex.middle).toHaveLength(5);
    const marks = ex.middle!.map((m) => Number(/\[M(\d+)\]/.exec(m)?.[1] ?? -1)).filter((n) => n >= 0);
    expect(marks.length).toBeGreaterThanOrEqual(3);
    expect([...marks].sort((a, b) => a - b)).toEqual(marks);
  });
  it("keeps short books whole", () => {
    expect(recapExcerptUpTo("abcdef", 0.5)).toMatchObject({ opening: "", recent: "abc" });
  });
});

describe("POST /api/ai/books/:bookId/story-so-far", () => {
  let f: Family;
  let ai: ReturnType<typeof fakeAi>;
  let dir: string;
  beforeEach(async () => {
    ai = fakeAi();
    dir = mkdtempSync(join(tmpdir(), "bb-recap-"));
    f = await family({ ai: { fetchImpl: ai.fetchImpl } }, { BOOKS_DIR: dir });
    await f.app.inject({ method: "PUT", url: "/api/admin/ai/settings", headers: f.as("admin"), payload: OLLAMA_SETTINGS });
  });
  afterEach(async () => {
    await f.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function bookWithText(rating: "kids" | "adult") {
    const id = f.book("The Long Road", rating);
    const chapters = ["EARLY-CLUE the hero sets out.", "MIDDLE-PART the hero rests.", "LATE-TWIST the mentor was the villain.", "ENDING everyone goes home."];
    await makeChapteredEpub(join(dir, "road.epub"), chapters.map((c) => c + " filler".repeat(50)));
    f.db.insert(bookFiles).values({ bookId: id, relPath: "road.epub", format: "epub", sizeBytes: 1 }).run();
    return id;
  }
  const recap = (who: Parameters<Family["as"]>[0], id: string, payload: Record<string, unknown> = {}) =>
    f.app.inject({ method: "POST", url: `/api/ai/books/${id}/story-so-far`, headers: f.as(who), payload });

  it("recaps up to the synced position with the recap instructions", async () => {
    ai.setChat(() => "So far: the hero sets out.\nWho's who:\n- Hero: sets out");
    const id = await bookWithText("adult");
    f.db
      .insert(readingProgress)
      .values({ userId: f.ids.adult, bookId: id, locator: { kind: "epub", cfi: "", percent: 0.4 }, percent: 0.4, clientUpdatedAt: 1, serverUpdatedAt: 1 })
      .run();
    const res = await recap("adult", id);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.conversationId).toBeTruthy();
    expect(body.reply.role).toBe("assistant");
    const system = ai.lastSystem();
    expect(system).toContain("STORY SO FAR");
    expect(system).toContain("Who's who");
    expect(system).toContain("EARLY-CLUE");
    expect(system).not.toContain("LATE-TWIST");
    // The reader can ask for a fresher spot.
    await recap("adult", id, { position: 0.7 });
    expect(ai.lastSystem()).toContain("LATE-TWIST");
    expect(ai.lastSystem()).not.toContain("ENDING");
  });

  it("follows the content lock and the kid rules", async () => {
    const adultBook = await bookWithText("adult");
    // Kid AI off: blocked like any chat.
    const kidBook = f.book("Pip", "kids");
    expect((await recap("kid", kidBook)).statusCode).toBe(403);
    await f.app.inject({
      method: "PUT",
      url: `/api/ai/kids/${f.ids.kid}/settings`,
      headers: f.as("parent"),
      payload: { enabled: true, webSearch: false, dailyLimit: 30 },
    });
    expect((await recap("kid", adultBook)).statusCode).toBe(404);
    const ok = await recap("kid", kidBook);
    expect(ok.statusCode).toBe(200);
    // Logged for the parent like every kid message.
    const logged = f.db.select().from(aiMessages).where(eq(aiMessages.userId, f.ids.kid)).all();
    expect(logged.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(ai.chatCalls()).toHaveLength(1);
  });

  it("rejects a bad position", async () => {
    const id = await bookWithText("adult");
    expect((await recap("adult", id, { position: 2 })).statusCode).toBe(400);
  });
});
