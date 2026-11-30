/** Family book club: clubs, shared margin notes, replies, spoiler hiding, and the content lock. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { books } from "../src/db/schema.js";
import { family, type Family } from "./helpers.js";

let f: Family;
type Who = Parameters<Family["as"]>[0];

beforeEach(async () => {
  f = await family();
});
afterEach(() => f.close());

const req = (who: Who, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  f.app.inject({ method, url, headers: f.as(who), ...(payload !== undefined ? { payload: payload as object } : {}) });
const epub = (percent: number) => ({ kind: "epub", cfi: `epubcfi(/6/${Math.round(percent * 100)}!/4)`, percent });
const progress = (who: Who, bookId: string, percent: number) =>
  req(who, "PUT", `/api/progress/${bookId}`, { locator: epub(percent), updatedAt: new Date().toISOString(), deviceName: "Test" });

async function startClub(bookId: string, who: Who = "parent", memberIds: string[] = []) {
  const res = await req(who, "POST", "/api/clubs", { bookId, memberIds });
  expect(res.statusCode).toBe(201);
  return res.json() as { id: string; members: { id: string }[] };
}

describe("starting a club", () => {
  it("lets a parent start one with their kid and another grown-up", async () => {
    const book = f.book("Pip and Hazel", "kids");
    const club = await startClub(book, "parent", [f.ids.kid, f.ids.adult]);
    expect(club.members.map((m) => m.id).sort()).toEqual([f.ids.parent, f.ids.kid, f.ids.adult].sort());
    for (const who of ["parent", "kid", "adult"] as const) {
      const list = (await req(who, "GET", `/api/clubs?bookId=${book}`)).json();
      expect(list.items.map((c: { id: string }) => c.id)).toEqual([club.id]);
    }
    // Not a member: nothing, and 404 on the club itself.
    expect((await req("admin", "GET", "/api/clubs")).json().items).toEqual([]);
    expect((await req("admin", "GET", `/api/clubs/${club.id}`)).statusCode).toBe(404);
  });

  it("never lets a club reach past the content lock", async () => {
    const adultBook = f.book("Grown-up thriller", "adult");
    // The kid can't be added to a book above their level…
    expect((await req("parent", "POST", "/api/clubs", { bookId: adultBook, memberIds: [f.ids.kid] })).statusCode).toBe(422);
    // …and a kid can't start one, or open one about a locked book.
    const kidBook = f.book("Picture book", "kids");
    expect((await req("kid", "POST", "/api/clubs", { bookId: kidBook, memberIds: [] })).statusCode).toBe(403);
    const club = await startClub(kidBook, "parent", [f.ids.kid]);
    f.db.update(books).set({ rating: "adult" }).where(eq(books.id, kidBook)).run();
    expect((await req("kid", "GET", `/api/clubs/${club.id}`)).statusCode).toBe(404);
    expect((await req("kid", "GET", `/api/clubs/${club.id}/notes`)).statusCode).toBe(404);
    expect((await req("kid", "GET", "/api/clubs")).json().items).toEqual([]);
    expect((await req("parent", "GET", `/api/clubs/${club.id}`)).statusCode).toBe(200);
  });

  it("lists who can join", async () => {
    const kidBook = f.book("Pip", "kids");
    const adultBook = f.book("Thriller", "adult");
    const names = async (who: Who, book: string) =>
      (await req(who, "GET", `/api/clubs/people?bookId=${book}`)).json().items.map((p: { displayName: string }) => p.displayName);
    expect(await names("parent", kidBook)).toEqual(["Admin", "Aunt", "Emma"]);
    expect(await names("parent", adultBook)).toEqual(["Admin", "Aunt"]);
    // Aunt isn't Emma's parent, so Emma isn't offered.
    expect(await names("adult", kidBook)).toEqual(["Admin", "Dad"]);
    expect(await names("kid", kidBook)).toEqual([]);
    expect((await req("kid", "GET", `/api/clubs/people?bookId=${adultBook}`)).statusCode).toBe(404);
  });

  it("only lets a kid's own parent or an admin add them", async () => {
    const book = f.book("Pip", "kids");
    expect((await req("adult", "POST", "/api/clubs", { bookId: book, memberIds: [f.ids.kid] })).statusCode).toBe(403);
    const club = await startClub(book, "adult");
    // The parent isn't the club's starter, so can't change it either.
    expect((await req("adult", "PATCH", `/api/clubs/${club.id}`, { addMemberIds: [f.ids.kid] })).statusCode).toBe(403);
    const byAdmin = await startClub(book, "admin", [f.ids.kid]);
    expect(byAdmin.members).toHaveLength(2);
  });

  it("lets members leave and the starter manage people", async () => {
    const book = f.book("Pip", "kids");
    const club = await startClub(book, "parent", [f.ids.kid]);
    expect((await req("kid", "PATCH", `/api/clubs/${club.id}`, { name: "Kid club" })).statusCode).toBe(403);
    const added = await req("parent", "PATCH", `/api/clubs/${club.id}`, { addMemberIds: [f.ids.adult], name: "Bedtime club" });
    expect(added.statusCode).toBe(200);
    expect(added.json()).toMatchObject({ name: "Bedtime club" });
    expect(added.json().members).toHaveLength(3);
    expect((await req("kid", "DELETE", `/api/clubs/${club.id}/members/me`)).statusCode).toBe(204);
    expect((await req("kid", "GET", `/api/clubs/${club.id}`)).statusCode).toBe(404);
    expect((await req("parent", "DELETE", `/api/clubs/${club.id}`)).statusCode).toBe(204);
    expect((await req("adult", "GET", `/api/clubs/${club.id}`)).statusCode).toBe(404);
  });
});

describe("shared margin notes", () => {
  it("shares highlights, hides ones ahead of your place, and takes replies", async () => {
    const book = f.book("Pip", "kids");
    const club = await startClub(book, "parent", [f.ids.kid]);
    await progress("kid", book, 0.2);
    await progress("parent", book, 0.8);

    // Dad shares an existing highlight from the reader…
    const hl = await req("parent", "POST", "/api/bookmarks", { bookId: book, kind: "highlight", locator: epub(0.6), text: "The storm broke at last.", note: "Scary bit!" });
    const shared = await req("parent", "POST", `/api/clubs/${club.id}/notes`, { bookmarkId: hl.json().id });
    expect(shared.statusCode).toBe(201);
    // Sharing again is a no-op.
    expect((await req("parent", "POST", `/api/clubs/${club.id}/notes`, { bookmarkId: hl.json().id })).statusCode).toBe(200);
    // …and Emma writes a note straight into the club.
    const kidNote = await req("kid", "POST", `/api/clubs/${club.id}/notes`, { locator: epub(0.1), note: "I love Hazel" });
    expect(kidNote.statusCode).toBe(201);
    expect(kidNote.json()).toMatchObject({ kind: "bookmark", note: "I love Hazel", mine: true });
    // It's her own bookmark too.
    expect((await req("kid", "GET", `/api/books/${book}/bookmarks`)).json().items).toHaveLength(1);

    // Emma is at 20%: Dad's note at 60% is ahead of her, so its words stay hidden.
    const kidView = (await req("kid", "GET", `/api/clubs/${club.id}/notes`)).json().items;
    expect(kidView.map((n: { percent: number }) => n.percent)).toEqual([0.1, 0.6]);
    expect(kidView[1]).toMatchObject({ ahead: true, quote: null, note: null, locator: null, author: { displayName: "Dad" } });
    expect(JSON.stringify(kidView)).not.toContain("storm");
    const revealed = (await req("kid", "GET", `/api/clubs/${club.id}/notes?reveal=1`)).json().items;
    expect(revealed[1]).toMatchObject({ ahead: true, quote: "The storm broke at last.", note: "Scary bit!" });
    // Dad is further along and sees everything.
    expect((await req("parent", "GET", `/api/clubs/${club.id}/notes`)).json().items.every((n: { ahead: boolean }) => !n.ahead)).toBe(true);

    // Replies.
    const r = await req("parent", "POST", `/api/clubs/${club.id}/notes/${kidNote.json().id}/replies`, { body: "Me too!" });
    expect(r.statusCode).toBe(201);
    const withReply = (await req("kid", "GET", `/api/clubs/${club.id}/notes`)).json().items[0];
    expect(withReply.replies).toMatchObject([{ body: "Me too!", author: { displayName: "Dad" }, mine: false }]);
    // A reply to a reply isn't allowed.
    expect((await req("kid", "POST", `/api/clubs/${club.id}/notes/${r.json().id}/replies`, { body: "x" })).statusCode).toBe(404);

    // Member progress shows on the club.
    const view = (await req("kid", "GET", `/api/clubs/${club.id}`)).json();
    expect(view.members.map((m: { displayName: string; percent: number }) => [m.displayName, m.percent])).toEqual([
      ["Dad", 0.8],
      ["Emma", 0.2],
    ]);
    expect(view.noteCount).toBe(2);
  });

  it("only shares your own notes on this book, and only authors remove theirs", async () => {
    const book = f.book("Pip", "kids");
    const other = f.book("Other", "kids");
    const club = await startClub(book, "parent", [f.ids.kid]);
    const dads = await req("parent", "POST", "/api/bookmarks", { bookId: book, kind: "highlight", locator: epub(0.3), text: "x" });
    expect((await req("kid", "POST", `/api/clubs/${club.id}/notes`, { bookmarkId: dads.json().id })).statusCode).toBe(404);
    const elsewhere = await req("parent", "POST", "/api/bookmarks", { bookId: other, kind: "highlight", locator: epub(0.3), text: "y" });
    expect((await req("parent", "POST", `/api/clubs/${club.id}/notes`, { bookmarkId: elsewhere.json().id })).statusCode).toBe(404);
    expect((await req("kid", "POST", `/api/clubs/${club.id}/notes`, { locator: epub(0.3) })).statusCode).toBe(400);

    const kidNote = (await req("kid", "POST", `/api/clubs/${club.id}/notes`, { locator: epub(0.3), text: "Hazel's blanket" })).json();
    expect(kidNote.kind).toBe("highlight");
    const adultsOwn = (await req("parent", "POST", `/api/clubs/${club.id}/notes`, { bookmarkId: dads.json().id })).json();
    expect((await req("kid", "DELETE", `/api/clubs/${club.id}/notes/${adultsOwn.id}`)).statusCode).toBe(403);
    // The club's starter can tidy up; the kid's bookmark itself stays theirs.
    expect((await req("parent", "DELETE", `/api/clubs/${club.id}/notes/${kidNote.id}`)).statusCode).toBe(204);
    expect((await req("kid", "GET", `/api/books/${book}/bookmarks`)).json().items).toHaveLength(1);
    // Deleting the bookmark takes it out of the club too.
    await req("parent", "DELETE", `/api/bookmarks/${dads.json().id}`);
    expect((await req("kid", "GET", `/api/clubs/${club.id}/notes`)).json().items).toEqual([]);
  });
});

describe("parents reading a kid's highlights", () => {
  it("is for the kid's parent or an admin, within both content locks", async () => {
    const book = f.book("Pip", "kids");
    await req("kid", "POST", "/api/bookmarks", { bookId: book, kind: "highlight", locator: epub(0.3), text: "Hazel was grateful", note: "kind" });
    await req("kid", "POST", "/api/bookmarks", { bookId: book, kind: "bookmark", locator: epub(0.4) });
    const res = await req("parent", "GET", `/api/family/kids/${f.ids.kid}/highlights`);
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toMatchObject([{ quote: "Hazel was grateful", note: "kind", book: { title: "Pip" } }]);
    expect((await req("admin", "GET", `/api/family/kids/${f.ids.kid}/highlights?bookId=${book}`)).json().items).toHaveLength(1);
    expect((await req("adult", "GET", `/api/family/kids/${f.ids.kid}/highlights`)).statusCode).toBe(404);
    expect((await req("kid", "GET", `/api/family/kids/${f.ids.kid}/highlights`)).statusCode).toBe(403);
    // Re-rated above the kid's level: it drops out.
    f.db.update(books).set({ rating: "adult" }).where(eq(books.id, book)).run();
    expect((await req("parent", "GET", `/api/family/kids/${f.ids.kid}/highlights`)).json().items).toEqual([]);
  });
});
