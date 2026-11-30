/** Listen/read switching: the ebook's chapter map, matched to the audiobook's chapters. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import yazl from "yazl";
import { percentToSeconds, secondsToPercent } from "@bookbandit/shared";
import { bookFiles } from "../src/db/schema.js";
import { audiobooks } from "../src/audio/schema.js";
import { ebookChapters, navEntries, ncxEntries } from "../src/audio/ebook-chapters.js";
import { tempDir } from "./library/fixtures.js";
import { family, type Family } from "./helpers.js";

/** An EPUB with a cover page (non-linear), a nav document and one file per chapter. */
async function makeChapterEpub(path: string, chapters: { title: string; body: string }[], opts: { ncxOnly?: boolean } = {}) {
  const manifest = [
    `<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>`,
    opts.ncxOnly
      ? `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`
      : `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    ...chapters.map((_, i) => `<item id="c${i}" href="text/c${i}.xhtml" media-type="application/xhtml+xml"/>`),
  ].join("");
  const spine = [`<itemref idref="cover" linear="no"/>`, ...chapters.map((_, i) => `<itemref idref="c${i}"/>`)].join("");
  const opf = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>T</dc:title></metadata><manifest>${manifest}</manifest><spine${opts.ncxOnly ? ' toc="ncx"' : ""}>${spine}</spine></package>`;
  const nav = `<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${chapters
    .map((c, i) => `<li><a href="text/c${i}.xhtml"><span>${c.title}</span></a></li>`)
    .join("")}</ol></nav></body></html>`;
  const ncx = `<ncx><navMap>${chapters
    .map((c, i) => `<navPoint id="n${i}"><navLabel><text>${c.title}</text></navLabel><content src="text/c${i}.xhtml"/></navPoint>`)
    .join("")}</navMap></ncx>`;
  const entries: [string, string][] = [
    ["mimetype", "application/epub+zip"],
    ["META-INF/container.xml", `<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`],
    ["OEBPS/content.opf", opf],
    ["OEBPS/cover.xhtml", `<html><body>${"cover ".repeat(500)}</body></html>`],
    opts.ncxOnly ? ["OEBPS/toc.ncx", ncx] : ["OEBPS/nav.xhtml", nav],
    ...chapters.map((c, i): [string, string] => [`OEBPS/text/c${i}.xhtml`, `<html><body><h1>${c.title}</h1><p>${c.body}</p></body></html>`]),
  ];
  await mkdir(dirname(path), { recursive: true });
  await new Promise<void>((resolve, reject) => {
    const zip = new yazl.ZipFile();
    for (const [name, data] of entries) zip.addBuffer(Buffer.from(data), name);
    zip.end();
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (c: Buffer) => chunks.push(c));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => writeFile(path, Buffer.concat(chunks)).then(resolve, reject));
  });
}

const CHAPTERS = [
  { title: "Chapter 1: The Meadow", body: "a".repeat(1000) },
  { title: "Chapter 2: The Storm", body: "b".repeat(2000) },
  { title: "Chapter 3: Morning", body: "c".repeat(1000) },
];

describe("ebook chapter map", () => {
  it("reads nav and NCX tables of contents", () => {
    expect(navEntries(`<nav epub:type="landmarks"><a href="x.xhtml">L</a></nav><nav epub:type="toc"><a href="a.xhtml#p1">One &amp; <b>Two</b></a></nav>`)).toEqual([
      { href: "a.xhtml#p1", title: "One & Two" },
    ]);
    expect(ncxEntries(`<navPoint><navLabel><text>Prologue</text></navLabel><content src="p.xhtml"/></navPoint>`)).toEqual([{ title: "Prologue", href: "p.xhtml" }]);
  });

  it("places each chapter by section size, skipping non-linear pages", async () => {
    const dir = await tempDir();
    await makeChapterEpub(join(dir, "a.epub"), CHAPTERS);
    await makeChapterEpub(join(dir, "b.epub"), CHAPTERS, { ncxOnly: true });
    for (const name of ["a.epub", "b.epub"]) {
      const marks = await ebookChapters(dir, name);
      expect(marks.map((m) => m.title)).toEqual(CHAPTERS.map((c) => c.title));
      expect(marks[0]!.percent).toBe(0);
      // Chapter 2 starts a bit over a quarter in (chapter 1 is ~1/4 of the linear text).
      expect(marks[1]!.percent).toBeGreaterThan(0.24);
      expect(marks[1]!.percent).toBeLessThan(0.3);
      expect(marks[2]!.percent).toBeGreaterThan(0.72);
    }
  });
});

describe("GET /api/books/:id/handoff", () => {
  let f: Family;
  let dir: string;
  let book: string;

  beforeEach(async () => {
    dir = await tempDir();
    f = await family({}, { BOOKS_DIR: dir, AUDIOBOOKS_DIR: join(dir, "audio") });
    book = f.book("The Meadow", "kids");
    await makeChapterEpub(join(dir, "meadow.epub"), CHAPTERS);
    f.db.insert(bookFiles).values({ bookId: book, relPath: "meadow.epub", format: "epub", sizeBytes: 1 }).run();
    f.db
      .insert(audiobooks)
      .values({
        bookId: book,
        relPath: "Meadow",
        signature: "x",
        tracks: [],
        chapters: [
          { start: 0, end: 15, title: "Opening Credits" },
          { start: 15, end: 600, title: "Chapter One" },
          { start: 600, end: 1800, title: "Chapter Two" },
          { start: 1800, end: 2400, title: "Chapter Three" },
        ],
        duration: 2400,
        updatedAt: Date.now(),
      })
      .run();
  });
  afterEach(() => f.close());

  const get = (id: string, who: Parameters<Family["as"]>[0] = "kid") => f.app.inject({ method: "GET", url: `/api/books/${id}/handoff`, headers: f.as(who) });

  it("matches chapters and returns both positions", async () => {
    await f.app.inject({
      method: "PUT",
      url: `/api/progress/${book}`,
      headers: f.as("kid"),
      payload: { locator: { kind: "epub", cfi: "epubcfi(/6/4!/4/2)", percent: 0.4 }, updatedAt: new Date(1_000).toISOString(), deviceName: "Tablet" },
    });
    await f.app.inject({
      method: "PUT",
      url: `/api/books/${book}/audio/progress`,
      headers: f.as("kid"),
      payload: { currentTime: 1900, duration: 2400, clientUpdatedAt: 2_000, deviceName: "Phone" },
    });
    const res = await get(book);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.method).toBe("chapters");
    expect(body.matched).toBe(3);
    expect(body.hasEbook).toBe(true);
    expect(body.ebookChapters).toHaveLength(3);
    expect(body.reading).toMatchObject({ percent: 0.4, cfi: "epubcfi(/6/4!/4/2)", deviceName: "Tablet" });
    expect(body.listening).toMatchObject({ seconds: 1900, deviceName: "Phone", clientUpdatedAt: 2_000 });
    // Chapter starts line up exactly.
    expect(percentToSeconds(body, body.ebookChapters[1].percent)).toBeCloseTo(600);
    expect(secondsToPercent(body, 1800)).toBeCloseTo(body.ebookChapters[2].percent);
  });

  it("is a 404 for a locked book or one without audio", async () => {
    const adultBook = f.book("Grown-up", "adult");
    f.db.insert(audiobooks).values({ bookId: adultBook, relPath: "Adult", signature: "x", tracks: [], chapters: [], duration: 100, updatedAt: Date.now() }).run();
    expect((await get(adultBook)).statusCode).toBe(404);
    expect((await get(adultBook, "adult")).statusCode).toBe(200);
    const noAudio = f.book("Quiet", "kids");
    expect((await get(noAudio)).statusCode).toBe(404);
  });

  it("falls back to the whole book without an ebook", async () => {
    const audioOnly = f.book("Audio only", "kids");
    f.db
      .insert(audiobooks)
      .values({ bookId: audioOnly, relPath: "Only", signature: "x", tracks: [], chapters: [{ start: 0, end: 100, title: "Track 1" }], duration: 100, updatedAt: Date.now() })
      .run();
    const body = (await get(audioOnly)).json();
    expect(body.method).toBe("proportional");
    expect(body.reading).toBeNull();
    expect(percentToSeconds(body, 0.5)).toBe(50);
  });
});
