/**
 * Where comic pages come from. Normally the server's page API, which reads every comic format
 * (CBZ, CBR, CB7, CBT) the same way. When that can't be reached but the file itself can (a CBZ
 * saved for offline reading in the tablet app), the CBZ is unzipped in the browser instead.
 */
import type { Api } from "../../api/client";
import type { BookFileRef } from "../../api/types";

export interface ComicSource {
  count: number;
  rightToLeft: boolean;
  /** Image URL for a 0-based page. */
  url(page: number): Promise<string>;
  dispose(): void;
}

const IMAGE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", avif: "image/avif", bmp: "image/bmp" };

/** Same page order as the server: images only, no junk, natural number order. */
export function pageOrder(names: string[]): string[] {
  return names
    .filter((n) => IMAGE.test(n) && !n.startsWith("__MACOSX/") && !/(^|\/)\./.test(n))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
}

export function mangaFromComicInfo(xml: string): boolean {
  return /<Manga>\s*YesAndRightToLeft\s*<\/Manga>/i.test(xml);
}

type PagesApi = Pick<Api, "comicPages" | "comicPageUrl" | "fileUrl">;

export async function openComicSource(api: PagesApi, bookId: string, file: BookFileRef): Promise<ComicSource> {
  try {
    const info = await api.comicPages(bookId, file.id);
    return {
      count: info.count,
      rightToLeft: info.rightToLeft,
      url: (n) => Promise.resolve(api.comicPageUrl(bookId, file.id, n)),
      dispose: () => undefined,
    };
  } catch (err) {
    const status = (err as { status?: number }).status;
    // A real answer from the server (locked, damaged) stands; only "couldn't reach it" falls back.
    if (file.format !== "cbz" || (typeof status === "number" && status > 0)) throw err;
    return openZipSource(api.fileUrl(bookId, file.id), err);
  }
}

async function openZipSource(url: string, original: unknown): Promise<ComicSource> {
  let blob: Blob;
  try {
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) throw original;
    blob = await res.blob();
  } catch {
    throw original;
  }
  const { configure, ZipReader, BlobReader, BlobWriter } = await import("foliate-js/vendor/zip.js");
  configure({ useWebWorkers: false });
  const reader = new ZipReader(new BlobReader(blob));
  const entries = (await reader.getEntries()).filter((e) => !e.directory);
  const byName = new Map(entries.map((e) => [e.filename, e]));
  const pages = pageOrder([...byName.keys()]);
  const info = entries.find((e) => e.filename.split("/").pop()!.toLowerCase() === "comicinfo.xml");
  let rightToLeft = false;
  if (info) {
    try {
      rightToLeft = mangaFromComicInfo(await (await info.getData<Blob>(new BlobWriter("text/xml"))).text());
    } catch {
      // ignore
    }
  }
  const urls = new Map<number, Promise<string>>();
  return {
    count: pages.length,
    rightToLeft,
    url(n) {
      let p = urls.get(n);
      if (!p) {
        const name = pages[n];
        if (!name) return Promise.reject(new Error("No such page"));
        const type = MIME[name.split(".").pop()!.toLowerCase()];
        p = byName.get(name)!.getData<Blob>(new BlobWriter(type)).then((b) => URL.createObjectURL(b));
        urls.set(n, p);
      }
      return p;
    },
    dispose() {
      for (const p of urls.values()) void p.then((u) => URL.revokeObjectURL(u), () => undefined);
      urls.clear();
      void reader.close();
    },
  };
}
