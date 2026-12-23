/** Barnaby's recommendations: meaning search, the reader's star ratings and shelves, behind the content lock. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { books, collectionBooks, collections, households, kidShelf, readingProgress } from "../../src/db/schema.js";
import { readingHistory } from "../../src/imports/schema.js";
import { setBookAuthors, setBookSeries } from "../../src/library/store.js";
import { bookReviews, personalShelfBooks, personalShelves } from "../../src/personal/schema.js";
import { family, type Family } from "../helpers.js";
import { EMBED_SETTINGS, fakeAi, OLLAMA_SETTINGS } from "./fake.js";

let f: Family;
let ai: ReturnType<typeof fakeAi>;

beforeEach(async () => {
  ai = fakeAi();
  f = await family({ ai: { fetchImpl: ai.fetchImpl } });
});
afterEach(() => f.close());

type Who = Parameters<Family["as"]>[0];
const configure = async (s: object = EMBED_SETTINGS) => {
  await f.app.inject({ method: "PUT", url: "/api/admin/ai/settings", headers: f.as("admin"), payload: s });
  await f.app.jobs.drain();
};
const enableKid = () =>
  f.app.inject({ method: "PUT", url: `/api/ai/kids/${f.ids.kid}/settings`, headers: f.as("parent"), payload: { enabled: true, webSearch: false, dailyLimit: 30 } });

async function chat(who: Who, message: string, extra: object = {}) {
  const res = await f.app.inject({ method: "POST", url: "/api/ai/chat", headers: f.as(who), payload: { message, ...extra } });
  expect(res.statusCode).toBe(200);
  return res.json();
}

/** The library list in the last prompt, one line per book, in order. */
function listed(): string[] {
  const block = ai.lastSystem().split("Books in the family library that this reader may open:\n")[1] ?? "";
  return block.split("\n").filter((l) => l.startsWith('- "'));
}
const listedTitles = () => listed().map((l) => /^- "([^"]+)"/.exec(l)![1]);

/** Books added after the others, so "recent additions" never explains why an older one is listed. */
function filler(n: number, rating: Parameters<Family["book"]>[1] = "kids") {
  for (let i = 0; i < n; i++) f.book(`Filler ${i}`, rating, { addedAt: Date.now() + 1000 + i });
}
const rate = (who: "adult" | "kid" | "parent", bookId: string, stars: number, review: string | null = null) =>
  f.db.insert(bookReviews).values({ userId: f.ids[who], bookId, stars, review, updatedAt: Date.now() }).run();
function shelve(who: "adult" | "kid" | "parent", name: string, ids: string[], kind: "want-to-read" | "custom" = "custom") {
  const s = f.db.insert(personalShelves).values({ userId: f.ids[who], name, kind }).returning().get();
  for (const bookId of ids) f.db.insert(personalShelfBooks).values({ shelfId: s.id, bookId }).run();
}

describe("meaning search in the chat", () => {
  const plot = "A girl and her talking fox follow a lantern through the haunted marsh to rescue her grandmother";

  it("puts the book with the closest story first, ahead of a stray keyword match", async () => {
    f.book("The Glass Lantern", "kids", { description: plot });
    // Shares one word with the question, added later.
    f.book("Rescue Trucks", "kids", { description: "Diggers and cranes and sirens and ladders on a busy street" });
    filler(20);
    await configure();
    await chat("adult", "talking fox and grandmother rescue in a haunted marsh");
    expect(listedTitles()[0]).toBe("The Glass Lantern");
    expect(ai.embedCalls().at(-1)!.body.input).toEqual(["search_query: talking fox and grandmother rescue in a haunted marsh"]);
  });

  it("falls back to keywords when meaning search is off or not answering", async () => {
    f.book("The Glass Lantern", "kids", { description: plot });
    filler(20);
    await configure(OLLAMA_SETTINGS);
    await chat("adult", "a haunted marsh");
    expect(listedTitles()[0]).toBe("The Glass Lantern");
    expect(ai.embedCalls()).toHaveLength(0);

    await configure();
    ai.failEmbeddings();
    const before = ai.embedCalls().length;
    const r = await chat("adult", "a haunted marsh");
    expect(ai.embedCalls().length).toBeGreaterThan(before);
    expect(r.reply.content).toBe("Hello from Barnaby!");
    expect(listedTitles()[0]).toBe("The Glass Lantern");
  });

  it("ranks books by how many of the words they match, author names included", async () => {
    const both = f.book("Night Flight", "kids", { description: "Dragons at midnight" });
    setBookAuthors(f.db, both, ["Ada Park"]);
    for (let i = 0; i < 40; i++) f.book(`Dragons ${i}`, "kids", { addedAt: Date.now() + 1000 + i });
    await configure(OLLAMA_SETTINGS);
    await chat("adult", "dragons from Ada Park");
    expect(listedTitles()[0]).toBe("Night Flight");
  });

  it("indexes new books after a chat, not only after a search", async () => {
    f.book("Old Book", "kids");
    await configure();
    f.db.run("update jobs set created_at = created_at - 3600000");
    f.book("New Book", "kids", { description: plot });
    await chat("adult", "hello there");
    await f.app.jobs.drain();
    const st = (await f.app.inject({ url: "/api/admin/ai/embeddings", headers: f.as("admin") })).json();
    expect(st).toMatchObject({ indexed: 2, total: 2 });
  });
});

describe("the reader's ratings and shelves", () => {
  it("reach the prompt, and only their own", async () => {
    const loved = f.book("Tin Heart", "teen");
    setBookAuthors(f.db, loved, ["Ada Park"]);
    const hated = f.book("Dull Days", "teen");
    const wanted = f.book("Iron Tide", "teen");
    const cozy = f.book("Tea and Rain", "teen");
    const dads = f.book("Dad's Pick", "teen");
    rate("adult", loved, 4.5, "Private thoughts about the ending");
    rate("adult", hated, 1);
    rate("parent", dads, 5);
    shelve("adult", "Want to read", [wanted], "want-to-read");
    shelve("adult", "Cozy", [cozy]);
    shelve("parent", "Dad's secret shelf", [dads]);
    await configure(OLLAMA_SETTINGS);
    await chat("adult", "What should I read next?");
    const system = ai.lastSystem();
    expect(system).toContain('Loved: "Tin Heart" by Ada Park (4.5 stars)');
    expect(system).toContain('Didn\'t enjoy: "Dull Days" (1 star)');
    expect(system).toContain('On their "Want to read" shelf: "Iron Tide"');
    expect(system).toContain('On their "Cozy" shelf: "Tea and Rain"');
    expect(listed().find((l) => l.includes("Iron Tide"))).toContain('has it on "Want to read"');
    expect(system).not.toContain("Private thoughts");
    expect(system).not.toContain("secret shelf");
    expect(system).not.toContain('"Dad\'s Pick" (5 stars)');
  });

  it("offer Want to read and books like the ones they loved, but not ones they've finished", async () => {
    const loved = f.book("Pixel Quest", "teen");
    const sequel = f.book("Pixel Quest 2", "teen");
    const done = f.book("Pixel Quest 3", "teen");
    for (const id of [loved, sequel, done]) setBookSeries(f.db, id, "Pixel");
    const wanted = f.book("Iron Tide", "teen");
    rate("adult", loved, 5);
    shelve("adult", "Want to read", [wanted, done], "want-to-read");
    f.db.insert(readingProgress).values({ userId: f.ids.adult, bookId: done, locator: {}, percent: 0.1, finishedAt: 5, clientUpdatedAt: 5, serverUpdatedAt: 5 }).run();
    filler(30, "teen");
    await configure();
    const embeds = ai.embedCalls().length;
    await chat("adult", "What should I read next?");
    expect(listedTitles().slice(0, 2)).toEqual(["Iron Tide", "Pixel Quest 2"]);
    expect(listedTitles()).not.toContain("Pixel Quest 3");
    // No topic in the question, so nothing to look up by meaning.
    expect(ai.embedCalls()).toHaveLength(embeds);
  });

  it("keep room for the reader's taste when the question matches many books", async () => {
    for (let i = 0; i < 30; i++) f.book(`Space ${i}`, "teen", { addedAt: Date.now() + 1000 + i });
    const wanted = f.book("Iron Tide", "teen");
    shelve("adult", "Want to read", [wanted], "want-to-read");
    await configure();
    await chat("adult", "space");
    expect(listedTitles()).toHaveLength(15);
    expect(listedTitles().filter((t) => t!.startsWith("Space"))).toHaveLength(14);
    expect(listedTitles()).toContain("Iron Tide");
  });

  it("include imported ratings and shelves; a rating given here wins", async () => {
    const a = f.book("Tin Heart", "teen");
    const wanted = f.book("Iron Tide", "teen");
    const row = { userId: f.ids.adult, status: "read" as const, source: "goodreads" as const };
    f.db
      .insert(readingHistory)
      .values([
        { ...row, bookId: a, title: "Tin Heart", stars: 1, sourceKey: "1" },
        { ...row, bookId: null, title: "Far Away Tales", author: "Bo Lin", stars: 5, sourceKey: "2" },
      ])
      .run();
    rate("adult", a, 5);
    const c = f.db.insert(collections).values({ householdId: f.db.select().from(households).get()!.id, name: "Want to read", ownerId: f.ids.adult }).returning().get();
    f.db.insert(collectionBooks).values({ collectionId: c.id, bookId: wanted }).run();
    await configure(OLLAMA_SETTINGS);
    await chat("adult", "What should I read next?");
    const system = ai.lastSystem();
    expect(system).toContain('"Tin Heart" (5 stars)');
    expect(system).toContain('"Far Away Tales" by Bo Lin (5 stars, not in the library)');
    expect(system).not.toContain("Didn't enjoy:");
    expect(system).toContain('On their "Want to read" shelf: "Iron Tide"');
  });

  it("links a book Barnaby names from the ratings, even when it isn't in the list", async () => {
    const loved = f.book("Tin Heart", "teen");
    rate("adult", loved, 5);
    filler(30, "teen");
    await configure(OLLAMA_SETTINGS);
    ai.setChat(() => "Since you loved Tin Heart, try more robots.");
    const r = await chat("adult", "What should I read next?");
    expect(listedTitles()).not.toContain("Tin Heart");
    expect(r.reply.sources).toEqual([expect.objectContaining({ kind: "book", bookId: loved })]);
  });

  it("say nothing about taste for someone with no ratings or shelves", async () => {
    f.book("Tin Heart", "teen");
    await configure(OLLAMA_SETTINGS);
    await chat("adult", "What should I read next?");
    expect(ai.lastSystem()).not.toContain("own ratings and shelves");
  });
});

describe("a chat about one book", () => {
  it("offers books like it without spoiling the series, and a recap leaves taste out", async () => {
    const one = f.book("Pixel Quest", "teen");
    const two = f.book("Pixel Quest 2", "teen", { description: "After the wizard dies, Zed is king" });
    setBookSeries(f.db, one, "Pixel");
    setBookSeries(f.db, two, "Pixel");
    rate("adult", one, 5);
    filler(20, "teen");
    await configure();
    const embeds = ai.embedCalls().length;
    await chat("adult", "Anything similar to this?", { bookId: one });
    expect(listedTitles()).toContain("Pixel Quest 2");
    expect(ai.lastSystem()).not.toContain("wizard dies");
    expect(ai.embedCalls()).toHaveLength(embeds);

    const res = await f.app.inject({ method: "POST", url: `/api/ai/books/${one}/story-so-far`, headers: f.as("adult"), payload: {} });
    expect(res.statusCode).toBe(200);
    expect(ai.lastSystem()).not.toContain("own ratings and shelves");
  });
});

describe("content lock (rule 1)", () => {
  it("keeps locked books out of a kid's ratings, shelves, neighbours and meaning matches", async () => {
    const story = "A brave robot sails a frozen sea";
    const ok = f.book("Iron Tide", "kids", { description: story });
    const locked = [
      f.book("Locked Adult", "adult", { description: story }),
      f.book("Locked Unrated", null, { description: story }),
      f.book("Locked Teen", "teen", { description: story }),
      f.book("Locked Inbox", "kids", { description: story }),
    ];
    f.db.update(books).set({ approved: false }).where(eq(books.title, "Locked Inbox")).run();
    // On their shelves and rated before the books were re-rated, and all in one series.
    for (const id of [ok, ...locked]) {
      setBookSeries(f.db, id, "Tides");
      rate("kid", id, 5);
      f.db.insert(kidShelf).values({ kidId: f.ids.kid, bookId: id }).run();
    }
    shelve("kid", "Want to read", locked, "want-to-read");
    shelve("kid", "Robots call 555-123-4567", [ok, ...locked]);
    f.db
      .insert(readingHistory)
      .values([
        { userId: f.ids.kid, bookId: locked[0]!, title: "Locked History", status: "read", stars: 5, source: "goodreads", sourceKey: "1" },
        { userId: f.ids.kid, bookId: null, title: "Locked Elsewhere", status: "read", stars: 5, source: "goodreads", sourceKey: "2" },
      ])
      .run();
    await configure();
    await enableKid();
    for (const message of ["a robot on a frozen sea", "What should I read next?"]) {
      ai.setChat(() => "Try Locked Adult or Iron Tide!");
      const r = await chat("kid", message);
      const system = ai.lastSystem();
      expect(system).toContain('Loved: "Iron Tide" (5 stars)');
      expect(system).toContain('On their "Picked by a grown-up" shelf: "Iron Tide"');
      expect(system).not.toContain("Locked");
      expect(system).not.toContain("555-123-4567");
      expect(r.reply.sources.map((s: { title: string }) => s.title)).toEqual(["Iron Tide"]);
    }
  });
});
