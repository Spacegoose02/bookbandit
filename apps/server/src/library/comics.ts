/**
 * Comic pages for the web reader, one image at a time, for every comic format:
 *
 *   GET /api/books/:id/files/:fileId/pages      → { count, rightToLeft, names }
 *   GET /api/books/:id/files/:fileId/pages/:n   → the image (0-based n)
 *
 * CBZ pages are read straight out of the zip. CBR, CB7 and CBT are unpacked once with 7-Zip
 * (WASM) into CONFIG_DIR/cache/comics, since RAR and 7z archives are often "solid" and can't be
 * read one page at a time cheaply; the cache is trimmed to COMIC_CACHE_MB, oldest-read first.
 * The book file under /books is never changed. Both routes go through the content lock: a book
 * the reader can't see is a 404, exactly like a missing one.
 */
import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { bookFiles, books } from "../db/schema.js";
import { requireReader } from "../auth/plugin.js";
import { assertCanSee, ContentLockedError } from "../content/lock.js";
import { openZip } from "../metadata/zip.js";
import { comicInfoName, comicPageNames, imageMimeForName, parseComicInfo } from "../metadata/comicinfo.js";
import { extractArchive } from "../metadata/sevenzip.js";
import { insideRoot } from "./serve.js";
import type { BookFormat } from "./formats.js";

export const COMIC_FORMATS: ReadonlySet<BookFormat> = new Set<BookFormat>(["cbz", "cbr", "cb7", "cbt"]);

const FileParams = z.object({ id: z.string().min(1).max(64), fileId: z.string().min(1).max(64) });
const PageParams = FileParams.extend({ n: z.coerce.number().int().min(0).max(100_000) });

const DONE = ".bookbandit-done";
const MAX_PAGE_BYTES = 60 * 1024 * 1024;

interface Listing {
  pages: string[];
  rightToLeft: boolean;
  /** Unpacked folder (CBR/CB7/CBT); undefined for CBZ, which is read in place. */
  dir?: string;
}

export interface ComicRouteOptions {
  db: Db;
  booksDir: string;
  configDir: string;
  /** Cache size limit in MB for unpacked archives (0 keeps only the comic being read). */
  cacheMb: number;
}

export async function comicRoutes(app: FastifyInstance, opts: ComicRouteOptions) {
  const { db } = opts;
  const booksRoot = resolve(opts.booksDir);
  const cacheRoot = resolve(opts.configDir, "cache", "comics");
  /** In-flight and recent listings, keyed by file id + size + mtime so an edited file re-lists. */
  const listings = new Map<string, Promise<Listing>>();

  function comicFile(req: Parameters<typeof requireReader>[0], id: string, fileId: string) {
    const reader = requireReader(req);
    const book = db.select().from(books).where(eq(books.id, id)).get();
    if (!book) throw new ContentLockedError();
    assertCanSee(reader, book);
    const file = db
      .select()
      .from(bookFiles)
      .where(and(eq(bookFiles.id, fileId), eq(bookFiles.bookId, book.id)))
      .get();
    if (!file || !COMIC_FORMATS.has(file.format)) throw new ContentLockedError();
    const abs = insideRoot(booksRoot, file.relPath);
    if (!abs) throw new ContentLockedError();
    return { file, abs };
  }

  async function listing(fileId: string, format: BookFormat, abs: string): Promise<Listing> {
    const info = await stat(abs).catch(() => undefined);
    if (!info?.isFile()) throw new ContentLockedError();
    const key = `${fileId}-${info.size}-${Math.floor(info.mtimeMs)}`;
    let p = listings.get(key);
    if (!p) {
      p = format === "cbz" ? listZip(abs) : listUnpacked(abs, key, fileId);
      listings.set(key, p);
      p.catch(() => listings.delete(key));
      while (listings.size > 200) listings.delete(listings.keys().next().value!);
    }
    const out = await p;
    if (out.dir) {
      // A trim elsewhere may have removed it; unpack again.
      const ok = await stat(join(out.dir, DONE)).catch(() => undefined);
      if (!ok) {
        listings.delete(key);
        return listing(fileId, format, abs);
      }
      const now = new Date();
      await utimes(join(out.dir, DONE), now, now).catch(() => undefined);
    }
    return out;
  }

  async function listZip(abs: string): Promise<Listing> {
    const zip = await openZip(abs);
    try {
      const infoName = comicInfoName(zip.names);
      let rightToLeft = false;
      if (infoName) {
        try {
          rightToLeft = parseComicInfo((await zip.read(infoName, 2 * 1024 * 1024)).toString("utf8")).rightToLeft;
        } catch {
          // a broken ComicInfo.xml shouldn't stop reading
        }
      }
      return { pages: comicPageNames(zip.names), rightToLeft };
    } finally {
      zip.close();
    }
  }

  async function listUnpacked(abs: string, key: string, fileId: string): Promise<Listing> {
    const dir = join(cacheRoot, key);
    if (!(await stat(join(dir, DONE)).catch(() => undefined))) {
      await mkdir(cacheRoot, { recursive: true });
      const tmp = join(cacheRoot, `.tmp-${randomUUID()}`);
      await mkdir(tmp);
      try {
        await extractArchive(abs, tmp);
        const bytes = await folderSize(tmp);
        await writeFile(join(tmp, DONE), String(bytes));
        await rm(dir, { recursive: true, force: true });
        await rename(tmp, dir);
      } catch (err) {
        await rm(tmp, { recursive: true, force: true });
        throw err;
      }
      await trimCache(cacheRoot, opts.cacheMb, key, fileId).catch((err) => app.log.warn({ err }, "comic cache trim failed"));
    }
    const names = await filesUnder(dir);
    const infoName = comicInfoName(names);
    let rightToLeft = false;
    if (infoName) {
      try {
        rightToLeft = parseComicInfo(await readFile(join(dir, infoName), "utf8")).rightToLeft;
      } catch {
        // ignore
      }
    }
    return { pages: comicPageNames(names), rightToLeft, dir };
  }

  app.get("/api/books/:id/files/:fileId/pages", async (req, reply) => {
    const params = FileParams.safeParse(req.params);
    if (!params.success) throw new ContentLockedError();
    const { file, abs } = comicFile(req, params.data.id, params.data.fileId);
    const l = await listing(file.id, file.format, abs).catch(rethrowUnreadable);
    reply.header("cache-control", "private, no-cache");
    return { count: l.pages.length, rightToLeft: l.rightToLeft, names: l.pages.map((n) => n.split("/").pop()!) };
  });

  app.get("/api/books/:id/files/:fileId/pages/:n", async (req, reply) => {
    const params = PageParams.safeParse(req.params);
    if (!params.success) throw new ContentLockedError();
    const { file, abs } = comicFile(req, params.data.id, params.data.fileId);
    const l = await listing(file.id, file.format, abs).catch(rethrowUnreadable);
    const name = l.pages[params.data.n];
    if (!name) throw new ContentLockedError();
    // private: pages of a locked book must not land in a shared cache.
    reply.header("cache-control", "private, max-age=86400");
    reply.type(imageMimeForName(name));
    if (!l.dir) {
      const zip = await openZip(abs);
      try {
        return reply.send(await zip.read(name, MAX_PAGE_BYTES));
      } finally {
        zip.close();
      }
    }
    const pagePath = insideRoot(l.dir, name);
    const info = pagePath ? await stat(pagePath).catch(() => undefined) : undefined;
    if (!pagePath || !info?.isFile()) throw new ContentLockedError();
    reply.header("content-length", info.size);
    return reply.send(createReadStream(pagePath));
  });
}

function rethrowUnreadable(err: unknown): never {
  if (err instanceof ContentLockedError) throw err;
  throw Object.assign(new Error("This comic's archive couldn't be opened. It may be damaged or password-protected."), {
    statusCode: 422,
  });
}

/** Every file under `dir`, as "/"-separated paths relative to it. */
async function filesUnder(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  for (const e of entries) {
    if (!e.isFile()) continue;
    const parent = (e as { parentPath?: string; path?: string }).parentPath ?? (e as { path?: string }).path ?? dir;
    out.push(relative(dir, join(parent, e.name)).split(sep).join("/"));
  }
  return out;
}

async function folderSize(dir: string): Promise<number> {
  let total = 0;
  for (const name of await filesUnder(dir)) total += (await stat(join(dir, name)).catch(() => undefined))?.size ?? 0;
  return total;
}

/**
 * Keeps the unpacked-comics cache under `limitMb`: drops older copies of the same file, leftover
 * temp folders, then the least recently read comics. The one just unpacked always stays.
 */
export async function trimCache(cacheRoot: string, limitMb: number, keepKey: string, fileId?: string): Promise<void> {
  const entries = await readdir(cacheRoot, { withFileTypes: true }).catch(() => []);
  const kept: { key: string; bytes: number; used: number }[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name === keepKey) continue;
    const dir = join(cacheRoot, e.name);
    const done = await stat(join(dir, DONE)).catch(() => undefined);
    const stale = fileId && e.name.startsWith(`${fileId}-`);
    // A temp folder older than an hour was left by a crash.
    const abandoned = e.name.startsWith(".tmp-") && Date.now() - ((await stat(dir).catch(() => undefined))?.mtimeMs ?? 0) > 3600_000;
    if (stale || abandoned || (!done && !e.name.startsWith(".tmp-"))) {
      await rm(dir, { recursive: true, force: true });
      continue;
    }
    if (!done) continue;
    const bytes = Number(await readFile(join(dir, DONE), "utf8").catch(() => "0")) || 0;
    kept.push({ key: e.name, bytes, used: done.mtimeMs });
  }
  const keepBytes = Number(await readFile(join(cacheRoot, keepKey, DONE), "utf8").catch(() => "0")) || 0;
  let total = keepBytes + kept.reduce((s, k) => s + k.bytes, 0);
  const limit = limitMb * 1024 * 1024;
  kept.sort((a, b) => a.used - b.used);
  for (const k of kept) {
    if (total <= limit) break;
    await rm(join(cacheRoot, k.key), { recursive: true, force: true });
    total -= k.bytes;
  }
}
