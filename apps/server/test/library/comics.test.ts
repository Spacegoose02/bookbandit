import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildApp } from "../../src/app.js";
import { openDb, type Db } from "../../src/db/client.js";
import { loadConfig } from "../../src/config.js";
import { bookFiles, books, households, userIdentities, users } from "../../src/db/schema.js";
import { extractMetadata } from "../../src/metadata/extract.js";
import { comicPageNames, parseComicInfo } from "../../src/metadata/comicinfo.js";
import { parseSltListing } from "../../src/metadata/sevenzip.js";
import { formatForPath } from "../../src/library/formats.js";
import { comicEntries, makeCbz, makeRar, makeTar, PNG, tempDir } from "./fixtures.js";

let app: FastifyInstance;
let db: Db;
let close: () => void;
let booksDir: string;
let configDir: string;
const ids: Record<string, { book: string; file: string }> = {};
const kidBirthYear = new Date().getUTCFullYear() - 8;

async function addComic(title: string, rating: "kids" | "adult" | null, relPath: string, content: Buffer | null, format: "cbz" | "cbr" | "cbt") {
  await mkdir(join(booksDir, relPath, ".."), { recursive: true });
  if (content) await writeFile(join(booksDir, relPath), content);
  const [b] = db.insert(books).values({ title, sortTitle: title.toLowerCase(), rating, approved: true }).returning().all();
  const [f] = db.insert(bookFiles).values({ bookId: b!.id, relPath, format, sizeBytes: content?.length ?? 0 }).returning().all();
  ids[title] = { book: b!.id, file: f!.id };
}

beforeEach(async () => {
  ({ db, close } = openDb(":memory:"));
  booksDir = await tempDir("bb-books-");
  configDir = await tempDir("bb-config-");
  const [home] = db.insert(households).values({ name: "Home" }).returning().all();
  const people = db
    .insert(users)
    .values([
      { householdId: home!.id, displayName: "Dad", role: "parent" },
      { householdId: home!.id, displayName: "Emma", role: "kid", birthYear: kidBirthYear, kidSignInMethod: "google" },
    ])
    .returning()
    .all();
  db.insert(userIdentities)
    .values(people.map((p) => ({ userId: p.id, provider: "tinyauth" as const, subject: `${p.displayName.toLowerCase()}@example.com` })))
    .run();

  await makeCbz(join(booksDir, "kids/Zip Comic.cbz"), { Title: "Zip Comic", Manga: "YesAndRightToLeft" }, 12);
  await addComic("Zip Comic", "kids", "kids/Zip Comic.cbz", null, "cbz");
  await addComic("Rar Manga", "kids", "kids/Rar Manga.cbr", makeRar(comicEntries({ Title: "Rar Manga", Manga: "YesAndRightToLeft" }, 11, "vol1/")), "cbr");
  await addComic("Tar Comic", "kids", "kids/Tar Comic.cbt", makeTar(comicEntries(undefined, 3)), "cbt");
  await addComic("Grown-up Rar", "adult", "Grown-up Rar.cbr", makeRar(comicEntries(undefined, 2)), "cbr");
  await addComic("Unrated Rar", null, "Unrated Rar.cbr", makeRar(comicEntries(undefined, 2)), "cbr");
  await addComic("Broken Rar", "kids", "kids/Broken Rar.cbr", Buffer.from("Rar!not really"), "cbr");

  const config = loadConfig({
    TRUSTED_PROXIES: "127.0.0.1", AUTH_HEADER_EMAIL: "remote-email",
    LOG_LEVEL: "error",
    BOOKS_DIR: booksDir,
    CONFIG_DIR: configDir,
    METADATA_ONLINE: "false",
  } as NodeJS.ProcessEnv);
  app = await buildApp(config, db);
});

afterEach(async () => {
  await app.close();
  close();
});

const get = (who: string, url: string) => app.inject({ method: "GET", url, headers: { "remote-email": `${who}@example.com` } });
const pagesUrl = (title: string) => `/api/books/${ids[title]!.book}/files/${ids[title]!.file}/pages`;

describe("comic page order and ComicInfo", () => {
  it("sorts pages the way people number them and skips junk", () => {
    expect(comicPageNames(["p10.jpg", "p2.jpg", "__MACOSX/p1.jpg", ".hidden.png", "p1.JPG", "ComicInfo.xml", "ch2/a.png", "ch10/a.png"])).toEqual([
      "ch2/a.png",
      "ch10/a.png",
      "p1.JPG",
      "p2.jpg",
      "p10.jpg",
    ]);
  });

  it("reads right to left from the Manga field", () => {
    expect(parseComicInfo("<ComicInfo><Manga>YesAndRightToLeft</Manga></ComicInfo>").rightToLeft).toBe(true);
    expect(parseComicInfo("<ComicInfo><Manga>Yes</Manga></ComicInfo>").rightToLeft).toBe(false);
  });

  it("parses 7-Zip's technical listing and leaves folders out", () => {
    const text = "Path = a\nFolder = +\nSize = 0\n\nPath = a\\001.jpg\nFolder = -\nSize = 42\nAttributes = A\n\nPath = b\nAttributes = D\n";
    expect(parseSltListing(text)).toEqual([{ name: "a/001.jpg", size: 42 }]);
  });

  it("knows the new extensions", () => {
    expect(formatForPath("x/Akira v01.cb7")).toBe("cb7");
    expect(formatForPath("x/Bone.CBT")).toBe("cbt");
  });
});

describe("CBR/CBT metadata", () => {
  it("reads ComicInfo and the first page as cover from a CBR", async () => {
    const path = join(booksDir, "kids/Rar Manga.cbr");
    const { metadata, error } = await extractMetadata({ absPath: path, relPath: "kids/Rar Manga.cbr", format: "cbr", sizeBytes: 1 });
    expect(error).toBeUndefined();
    expect(metadata.title).toBe("Rar Manga");
    expect(metadata.pageCount).toBe(11);
    expect(metadata.cover?.mime).toBe("image/png");
    expect(metadata.cover?.data.equals(Buffer.concat([PNG, Buffer.from([1])]))).toBe(true);
  });

  it("falls back to the file name for a damaged archive", async () => {
    const { metadata, error } = await extractMetadata({
      absPath: join(booksDir, "kids/Broken Rar.cbr"),
      relPath: "kids/Broken Rar.cbr",
      format: "cbr",
      sizeBytes: 1,
    });
    expect(error).toBeTruthy();
    expect(metadata.title).toBe("Broken Rar");
  });
});

describe("comic pages API", () => {
  it("lists and serves CBZ pages in order, with the manga flag", async () => {
    const list = await get("emma", pagesUrl("Zip Comic"));
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({ count: 12, rightToLeft: true });
    expect(list.json().names.slice(0, 2)).toEqual(["page001.png", "page002.png"]);
    const page = await get("emma", `${pagesUrl("Zip Comic")}/0`);
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toBe("image/png");
    expect(page.headers["cache-control"]).toContain("private");
  });

  it("unpacks a CBR once and serves its pages in natural order", async () => {
    const list = await get("emma", pagesUrl("Rar Manga"));
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({ count: 11, rightToLeft: true });
    expect(list.json().names.slice(0, 3)).toEqual(["page1.png", "page2.png", "page3.png"]);
    const p1 = await get("emma", `${pagesUrl("Rar Manga")}/1`);
    expect(p1.statusCode).toBe(200);
    expect(p1.rawPayload.equals(Buffer.concat([PNG, Buffer.from([2])]))).toBe(true);
    const p10 = await get("emma", `${pagesUrl("Rar Manga")}/10`);
    expect(p10.rawPayload.equals(Buffer.concat([PNG, Buffer.from([11])]))).toBe(true);
    // Unpacked into the config cache, not next to the book.
    expect((await readdir(join(configDir, "cache", "comics"))).filter((n) => !n.startsWith("."))).toHaveLength(1);
    expect((await readdir(join(booksDir, "kids"))).sort()).toEqual(["Broken Rar.cbr", "Rar Manga.cbr", "Tar Comic.cbt", "Zip Comic.cbz"]);
  });

  it("serves CBT pages", async () => {
    const list = await get("emma", pagesUrl("Tar Comic"));
    expect(list.json()).toMatchObject({ count: 3, rightToLeft: false });
    expect((await get("emma", `${pagesUrl("Tar Comic")}/2`)).statusCode).toBe(200);
  });

  it("returns 404 for a page past the end", async () => {
    expect((await get("emma", `${pagesUrl("Tar Comic")}/3`)).statusCode).toBe(404);
    expect((await get("emma", `${pagesUrl("Tar Comic")}/-1`)).statusCode).toBe(404);
  });

  it("explains a damaged archive instead of hanging", async () => {
    const res = await get("emma", pagesUrl("Broken Rar"));
    expect(res.statusCode).toBe(422);
  });

  it("hides adult and unrated comics from a kid with a 404, like a missing book", async () => {
    for (const title of ["Grown-up Rar", "Unrated Rar"]) {
      expect((await get("emma", pagesUrl(title))).statusCode).toBe(404);
      expect((await get("emma", `${pagesUrl(title)}/0`)).statusCode).toBe(404);
      expect((await get("dad", pagesUrl(title))).statusCode).toBe(200);
    }
    expect((await get("emma", `/api/books/nope/files/nope/pages`)).statusCode).toBe(404);
  });

  it("refuses readers who aren't signed in", async () => {
    const res = await app.inject({ method: "GET", url: pagesUrl("Zip Comic") });
    expect([401, 404]).toContain(res.statusCode);
  });
});

describe("unpacked comic cache", () => {
  it("drops the least recently read comics past the limit and keeps the current one", async () => {
    const { trimCache } = await import("../../src/library/comics.js");
    const { utimes } = await import("node:fs/promises");
    const root = await tempDir("bb-cache-");
    const mk = async (key: string, mb: number, ageMs: number) => {
      await mkdir(join(root, key));
      await writeFile(join(root, key, ".bookbandit-done"), String(mb * 1024 * 1024));
      const t = new Date(Date.now() - ageMs);
      await utimes(join(root, key, ".bookbandit-done"), t, t);
    };
    await mk("old-1-1", 3, 60_000);
    await mk("recent-1-1", 3, 1_000);
    await mk("current-1-1", 3, 0);
    await mk("current-0-0", 1, 0); // an older copy of the same file
    await trimCache(root, 7, "current-1-1", "current");
    expect((await readdir(root)).sort()).toEqual(["current-1-1", "recent-1-1"]);
  });
});
