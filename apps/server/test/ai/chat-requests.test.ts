import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { bookRequests } from "../../src/db/schema.js";
import { extractBookTags } from "../../src/ai/chat-requests.js";
import { family, type Family } from "../helpers.js";
import { fakeAi, OLLAMA_SETTINGS } from "./fake.js";

/** Book lookups for the requests' rating guess: one grown-up book, nothing else is known. */
const lookupFetch = async (input: string) => {
  const url = new URL(input);
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  if (url.host === "www.googleapis.com" && /fifty shades/i.test(url.searchParams.get("q") ?? ""))
    return json({ items: [{ id: "g1", volumeInfo: { title: "Fifty Shades of Grey", authors: ["E. L. James"], categories: ["Erotica"], maturityRating: "MATURE" } }] });
  if (url.host === "openlibrary.org") return json({ docs: [] });
  return json({ totalItems: 0 });
};

let f: Family;
let ai: ReturnType<typeof fakeAi>;

beforeEach(async () => {
  ai = fakeAi();
  f = await family({ ai: { fetchImpl: ai.fetchImpl }, requests: { fetchImpl: lookupFetch }, integrations: { fetchImpl: lookupFetch } });
});
afterEach(async () => {
  await f.close();
});

type Who = Parameters<Family["as"]>[0];
const configure = (chatRequests?: Record<string, unknown>) =>
  f.app.inject({ method: "PUT", url: "/api/admin/ai/settings", headers: f.as("admin"), payload: { ...OLLAMA_SETTINGS, ...(chatRequests ? { chatRequests } : {}) } });
const chat = (who: Who, payload: Record<string, unknown>) => f.app.inject({ method: "POST", url: "/api/ai/chat", headers: f.as(who), payload });
const enableKid = () =>
  f.app.inject({ method: "PUT", url: `/api/ai/kids/${f.ids.kid}/settings`, headers: f.as("parent"), payload: { enabled: true, webSearch: false, dailyLimit: 30 } });
const requestsOf = (userId: string) => f.db.select().from(bookRequests).where(eq(bookRequests.requestedBy, userId)).all();

const SUGGEST = [
  'Some great ones aren\'t in our library yet: "Charlotte\'s Web" and "Matilda".',
  "[[missing: Charlotte's Web | E. B. White]]",
  "[[missing: Matilda | Roald Dahl]]",
].join("\n");
const REQUEST = ["Done! I've asked a grown-up for both. 🦝", "[[request: Charlotte's Web | E. B. White]]", "[[request: Matilda | Roald Dahl]]"].join("\n");

describe("tags in Barnaby's replies", () => {
  it("takes them out of the text and dedupes books", () => {
    const r = extractBookTags('Try "Matilda"!\n[[missing: "Matilda" | Roald Dahl]]\n[[request: Matilda]]\n[[missing: half writ');
    expect(r.text).toBe('Try "Matilda"!');
    expect(r.books).toEqual([{ title: "Matilda", author: "Roald Dahl", request: true }]);
  });
});

describe("Barnaby and books that aren't in the library", () => {
  it("is on by default: the prompt explains the tags and the request tag", async () => {
    await configure();
    await chat("adult", { message: "hi" });
    expect(ai.lastSystem()).toContain("[[missing: Title | Author]]");
    expect(ai.lastSystem()).toContain("[[request: Title | Author]]");
  });

  it("shows missing books with no request until someone asks, then files the kid's request for a parent", async () => {
    await configure();
    await enableKid();
    ai.setChat(() => SUGGEST);
    const first = (await chat("kid", { message: "books for me?" })).json();
    expect(first.reply.content).not.toContain("[[");
    const missing = first.reply.sources.filter((s: { kind: string }) => s.kind === "missing");
    expect(missing).toEqual([
      { kind: "missing", title: "Charlotte's Web", author: "E. B. White", request: null },
      { kind: "missing", title: "Matilda", author: "Roald Dahl", request: null },
    ]);
    expect(requestsOf(f.ids.kid)).toHaveLength(0);

    ai.setChat(() => REQUEST);
    const second = (await chat("kid", { message: "Can you request these?", conversationId: first.conversationId })).json();
    expect(second.reply.content).toBe("Done! I've asked a grown-up for both. 🦝");
    const rows = requestsOf(f.ids.kid);
    expect(rows.map((r) => r.status)).toEqual(["pending", "pending"]);
    expect(second.reply.sources.map((s: { request: { status: string } }) => s.request?.status)).toEqual(["pending", "pending"]);

    // The parent sees them waiting for approval, and the chat history keeps the status.
    const approvals = (await f.app.inject({ url: "/api/requests?scope=approvals", headers: f.as("parent") })).json();
    expect(approvals.items.map((r: { title: string }) => r.title).sort()).toEqual(["Charlotte's Web", "Matilda"]);
    const conv = (await f.app.inject({ url: `/api/ai/conversations/${first.conversationId}`, headers: f.as("kid") })).json();
    const last = conv.messages.at(-1);
    expect(last.sources.map((s: { request: { status: string } }) => s.request?.status)).toEqual(["pending", "pending"]);
    // A request made with the button later shows on the first reply too.
    await f.app.inject({ method: "DELETE", url: `/api/requests/${rows[0]!.id}`, headers: f.as("kid") });
    const again = (await f.app.inject({ url: `/api/ai/conversations/${first.conversationId}`, headers: f.as("kid") })).json();
    expect(again.messages[1].sources.map((s: { request: { status: string } | null }) => s.request?.status ?? null)).toEqual([null, "pending"]);
  });

  it("declines a kid's request above their limit at once", async () => {
    await configure();
    await enableKid();
    ai.setChat(() => "Okay!\n[[request: Fifty Shades of Grey | E. L. James]]");
    const r = (await chat("kid", { message: "get fifty shades" })).json();
    expect(r.reply.sources[0].request.status).toBe("declined");
    expect(requestsOf(f.ids.kid)[0]!.status).toBe("declined");
  });

  it("approves an admin's own request at once", async () => {
    await configure();
    ai.setChat(() => "Requested!\n[[request: The Wild Robot | Peter Brown]]");
    const r = (await chat("admin", { message: "request the wild robot" })).json();
    expect(r.reply.sources[0]).toMatchObject({ kind: "missing", title: "The Wild Robot", request: { status: "approved" } });
  });

  it("turns a tag for a book the reader can already open into a library link, and never files it", async () => {
    await configure();
    const id = f.book("Matilda", "kids");
    ai.setChat(() => "Here you go\n[[request: Matilda | Roald Dahl]]");
    const r = (await chat("adult", { message: "get matilda" })).json();
    expect(r.reply.sources).toEqual([{ kind: "book", title: "Matilda", bookId: id }]);
    expect(requestsOf(f.ids.adult)).toHaveLength(0);
  });

  it("doesn't link a library book the kid can't open, and the request it files stays declined or pending", async () => {
    await configure();
    await enableKid();
    f.book("Fifty Shades of Grey", "explicit");
    ai.setChat(() => "Okay\n[[request: Fifty Shades of Grey | E. L. James]]");
    const r = (await chat("kid", { message: "get it" })).json();
    expect(r.reply.sources.every((s: { kind: string }) => s.kind === "missing")).toBe(true);
    expect(r.reply.sources[0].bookId).toBeUndefined();
    expect(r.reply.sources[0].request.status).toBe("declined");
  });

  it("button mode: shows the books but never files requests itself", async () => {
    await configure({ mode: "button" });
    ai.setChat(() => REQUEST);
    const r = (await chat("adult", { message: "request them" })).json();
    expect(ai.lastSystem()).not.toContain("[[request:");
    expect(r.reply.sources.map((s: { kind: string; request: unknown }) => [s.kind, s.request])).toEqual([
      ["missing", null],
      ["missing", null],
    ]);
    expect(requestsOf(f.ids.adult)).toHaveLength(0);
  });

  it("off, or off for kids: no tags in the prompt, no missing books, no requests", async () => {
    await configure({ mode: "barnaby", kids: false });
    await enableKid();
    ai.setChat(() => REQUEST);
    const kid = (await chat("kid", { message: "request them" })).json();
    expect(ai.lastSystem()).toContain("Never mention other books");
    expect(ai.lastSystem()).not.toContain("[[missing");
    expect(kid.reply.content).not.toContain("[[");
    expect(kid.reply.sources).toEqual([]);
    expect(requestsOf(f.ids.kid)).toHaveLength(0);

    await configure({ mode: "off" });
    await chat("adult", { message: "request them" });
    expect(ai.lastSystem()).not.toContain("[[missing");
    expect(requestsOf(f.ids.adult)).toHaveLength(0);
  });

  it("files at most three requests per reply", async () => {
    await configure();
    ai.setChat(() => ["Okay", ...["A", "B", "C", "D", "E"].map((t) => `[[request: Book ${t}]]`)].join("\n"));
    await chat("adult", { message: "get five books" });
    expect(requestsOf(f.ids.adult)).toHaveLength(3);
  });
});
