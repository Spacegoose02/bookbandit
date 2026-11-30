/**
 * Books saved for offline reading in the browser (Cache Storage). Each person has their own cache,
 * named the same way the service worker names it (swCore.ts), so a book saved by a grown-up is never
 * served to a kid on the same device. The service worker serves these files to the reader.
 */
import { api, ApiError } from "../api/client";
import type { BookDetail } from "../api/types";
import { pickReadableFile } from "../reader/formats";
import { insideNativeShell } from "./register";
import { booksCacheName, SAVED_PREFIX } from "./swCore";

export interface SavedBook {
  id: string;
  title: string;
  authors: string;
  format: string;
  bytes: number;
  savedAt: number;
  /** Where the file is kept in the cache (its URL path). */
  filePath: string;
  coverPath: string | null;
}

/** Browsers with a service worker; not the Android or Windows apps, which save books natively. */
export function webOfflineSupported(): boolean {
  return (
    import.meta.env.PROD &&
    typeof window !== "undefined" &&
    "caches" in window &&
    "serviceWorker" in navigator &&
    window.isSecureContext &&
    !insideNativeShell()
  );
}

const metaKey = (bookId: string) => SAVED_PREFIX + encodeURIComponent(bookId);
const pathOf = (url: string) => {
  const u = new URL(url, location.origin);
  return u.origin === location.origin ? u.pathname + u.search : null;
};

async function readWithProgress(res: Response, onProgress?: (fraction: number) => void): Promise<Blob> {
  const total = Number(res.headers.get("content-length")) || 0;
  if (!res.body || !onProgress || !total) return res.blob();
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.byteLength;
    onProgress(Math.min(1, got / total));
  }
  return new Blob(parts as BlobPart[], { type: res.headers.get("content-type") ?? "" });
}

/** Downloads the book's file, details and cover into this person's offline cache. */
export async function saveBook(userId: string, book: BookDetail, onProgress?: (fraction: number) => void): Promise<SavedBook> {
  const file = pickReadableFile(book.files);
  if (!file) throw new Error("This book has no file that BookBandit can read");
  const fileUrl = api.fileUrl(book.id, file.id);
  const filePath = pathOf(fileUrl);
  if (!filePath) throw new Error("This book's file isn't on this server");

  // Ask the browser not to clear saved books when space runs low (best effort; iPhones may still).
  void navigator.storage?.persist?.().catch(() => undefined);

  const res = await fetch(fileUrl, { credentials: "same-origin" });
  if (!res.ok) throw new ApiError(res.status, res.status === 404 ? "Barnaby can't find that book" : `Download failed (HTTP ${res.status})`);
  const blob = await readWithProgress(res, onProgress);
  const type = res.headers.get("content-type") ?? blob.type ?? "application/octet-stream";

  const cache = await caches.open(booksCacheName(userId));
  await cache.put(filePath, new Response(blob, { headers: { "content-type": type, "content-length": String(blob.size) } }));
  await cache.put(`/api/books/${encodeURIComponent(book.id)}`, Response.json(book));
  const coverUrl = api.coverUrl(book);
  const coverPath = coverUrl ? pathOf(coverUrl) : null;
  if (coverUrl && coverPath) {
    const cover = await fetch(coverUrl, { credentials: "same-origin" }).catch(() => null);
    if (cover?.ok) await cache.put(coverPath, cover);
  }
  const saved: SavedBook = {
    id: book.id,
    title: book.title,
    authors: book.authors?.map((a) => a.name).join(", ") ?? "",
    format: file.format,
    bytes: blob.size,
    savedAt: Date.now(),
    filePath,
    coverPath: book.coverPath,
  };
  await cache.put(metaKey(book.id), Response.json(saved));
  return saved;
}

export async function listSaved(userId: string): Promise<SavedBook[]> {
  if (!webOfflineSupported()) return [];
  const cache = await caches.open(booksCacheName(userId));
  const out: SavedBook[] = [];
  for (const req of await cache.keys()) {
    if (!new URL(req.url).pathname.startsWith(SAVED_PREFIX)) continue;
    const hit = await cache.match(req);
    if (hit) out.push((await hit.json()) as SavedBook);
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

export async function isSaved(userId: string, bookId: string): Promise<boolean> {
  if (!webOfflineSupported()) return false;
  return !!(await (await caches.open(booksCacheName(userId))).match(metaKey(bookId)));
}

export async function removeSaved(userId: string, bookId: string): Promise<void> {
  const cache = await caches.open(booksCacheName(userId));
  const meta = await cache.match(metaKey(bookId));
  const filePath = meta ? ((await meta.json()) as SavedBook).filePath : null;
  const prefix = `/api/books/${encodeURIComponent(bookId)}`;
  for (const req of await cache.keys()) {
    const p = new URL(req.url).pathname;
    if (p === prefix || p.startsWith(prefix + "/") || p === metaKey(bookId)) await cache.delete(req);
  }
  // A file kept outside /api/books/<id> (the demo's sample books) goes once no other saved book uses it.
  if (filePath && !filePath.startsWith(prefix + "/") && !(await listSaved(userId)).some((b) => b.filePath === filePath)) {
    await cache.delete(filePath);
  }
}

/**
 * Online only: ask the server about each saved book and drop the ones this person can no longer
 * see (a parent changed a rating, the book was removed). Locked and missing are both 404.
 */
export async function recheckSaved(userId: string, books: SavedBook[]): Promise<string[]> {
  const dropped: string[] = [];
  for (const b of books) {
    try {
      await api.book(b.id);
    } catch (e) {
      if ((e instanceof ApiError && e.notFound) || (e as { notFound?: boolean }).notFound) {
        await removeSaved(userId, b.id);
        dropped.push(b.id);
      }
    }
  }
  return dropped;
}

export function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
