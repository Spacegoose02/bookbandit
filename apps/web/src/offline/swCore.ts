/**
 * The service worker's rules, kept free of service-worker globals so they can be unit tested.
 * `sw.ts` is the thin entry that wires these to the real `self`, `caches` and `fetch`.
 *
 * What it does:
 * - The app shell (index.html, hashed JS/CSS, fonts, brand images) is precached, so the web app
 *   opens with no network.
 * - Reading-related API reads (book details, covers, shelves, progress, bookmarks, series…) are
 *   network-first and remembered per person, so the last thing you saw is there offline.
 * - Books someone saves for offline live in that person's own cache and are served from it.
 *
 * Content lock (CLAUDE.md rule 1): caches are per person, keyed by the id the server returned from
 * GET /api/users/me. Nothing is cached or served offline until that id is known, signing in or out
 * forgets it, and a 404 for a book (locked or gone) deletes that book from the person's caches.
 * When online, every API read still goes to the server first, so the server stays the judge.
 */

export const SHELL_PREFIX = "bb-shell-";
export const META_CACHE = "bb-meta";
export const USER_KEY = "/__bb/user";
export const SAVED_PREFIX = "/__bb/saved/";
/** Remembered API answers per person; trimmed to this many, oldest first. Saved books are never trimmed. */
export const API_CACHE_LIMIT = 600;

export const apiCacheName = (userId: string) => `bb-api-${userId}`;
export const booksCacheName = (userId: string) => `bb-books-${userId}`;

export type Route = "bypass" | "navigate" | "static" | "me" | "auth-change" | "book-file" | "api";

const STATIC = /^\/(assets|brand|demo)\/|^\/(favicon\.ico|manifest\.webmanifest)$/;
const NOT_THE_APP = /^\/(api|opds|kosync|kobo|native|mcp|oauth|\.well-known)(\/|$)/;
const BOOK_FILE = /^\/api\/books\/([^/]+)\/files\/[^/]+$/;
const BOOK_DETAIL = /^\/api\/books\/([^/]+)$/;
/** API reads worth having offline: what the library, book pages and reader show. */
const OFFLINE_API = [
  /^\/api\/books$/,
  /^\/api\/books\/[^/]+(\/(cover|bookmarks|categories))?$/,
  /^\/api\/(shelves|progress|bookmarks|series|categories|authors)(\/[^/]+)?$/,
  /^\/api\/discover$/,
  /^\/api\/rewards\/me$/,
  /^\/api\/reading\/stats$/,
];

export function classify(method: string, url: URL, origin: string, mode?: string): Route {
  if (url.origin !== origin) return "bypass";
  const path = url.pathname;
  if (method !== "GET") return path.startsWith("/api/auth/") ? "auth-change" : "bypass";
  if (path === "/api/users/me") return "me";
  if (BOOK_FILE.test(path)) return "book-file";
  if (path.startsWith("/api/")) return OFFLINE_API.some((r) => r.test(path)) ? "api" : "bypass";
  if (mode === "navigate") return NOT_THE_APP.test(path) ? "bypass" : "navigate";
  if (STATIC.test(path)) return "static";
  return "bypass";
}

/** The book id in /api/books/:id/..., or null. */
export function bookIdOf(path: string): string | null {
  const m = /^\/api\/books\/([^/]+)/.exec(path);
  return m ? decodeURIComponent(m[1]!) : null;
}

/** Parses a single `bytes=a-b` range against a size. Null when there is no usable range. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  const m = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start: number;
  let end: number;
  if (m[1] === "") {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start > end || start >= size) return null;
  return { start, end };
}

export interface CacheLike {
  match(request: RequestInfo | URL, options?: CacheQueryOptions): Promise<Response | undefined>;
  put(request: RequestInfo | URL, response: Response): Promise<void>;
  delete(request: RequestInfo | URL, options?: CacheQueryOptions): Promise<boolean>;
  keys(): Promise<ReadonlyArray<Request>>;
}
export interface CachesLike {
  open(name: string): Promise<CacheLike>;
  delete(name: string): Promise<boolean>;
  keys(): Promise<string[]>;
  match(request: RequestInfo | URL, options?: CacheQueryOptions): Promise<Response | undefined>;
}
export interface WorkerDeps {
  fetch: (req: Request) => Promise<Response>;
  caches: CachesLike;
  origin: string;
  /** Name of this build's shell cache (bb-shell-<version>). */
  shellCache: string;
}

const LOOSE: CacheQueryOptions = { ignoreVary: true };

export function offlineResponse(): Response {
  return new Response(JSON.stringify({ error: "offline", message: "You're offline and this isn't saved on this device" }), {
    status: 503,
    headers: { "content-type": "application/json", "x-bb-offline": "1" },
  });
}

function markOffline(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set("x-bb-offline", "1");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/**
 * True when the answer came from a reverse proxy because BookBandit itself is down (restarting,
 * updating, stopped). The app's own 404s are JSON; Traefik answers a plain-text 404 for a stopped
 * container, which must not look like "this book is locked".
 */
export function serverDown(res: Response): boolean {
  if ((res.status >= 502 && res.status <= 504) || (res.status >= 520 && res.status <= 530)) return true;
  return res.status === 404 && !/json/i.test(res.headers.get("content-type") ?? "");
}

export class OfflineWorker {
  /** undefined until read from the meta cache; null = nobody known, so nothing is cached or served. */
  private user: string | null | undefined;
  private puts = 0;

  constructor(private d: WorkerDeps) {}

  async currentUser(): Promise<string | null> {
    if (this.user === undefined) {
      try {
        const hit = await (await this.d.caches.open(META_CACHE)).match(USER_KEY);
        this.user = hit ? ((await hit.json()) as { id?: string }).id ?? null : null;
      } catch {
        this.user = null;
      }
    }
    return this.user;
  }

  async setUser(id: string | null): Promise<void> {
    this.user = id;
    const meta = await this.d.caches.open(META_CACHE);
    if (id) await meta.put(USER_KEY, new Response(JSON.stringify({ id }), { headers: { "content-type": "application/json" } }));
    else await meta.delete(USER_KEY);
  }

  /** The response for a request, or null to let the browser handle it normally. */
  async handle(req: Request, mode?: string): Promise<Response | null> {
    const url = new URL(req.url);
    switch (classify(req.method, url, this.d.origin, mode)) {
      case "navigate":
        return this.navigate(req);
      case "static":
        return this.static(req);
      case "me":
        return this.me(req);
      case "auth-change":
        // Someone is signing in, out or switching: forget who this is until the server says again.
        await this.setUser(null);
        return null;
      case "book-file":
        return this.bookFile(req, url);
      case "api":
        return this.api(req, url);
      default:
        return null;
    }
  }

  private async navigate(req: Request): Promise<Response> {
    const shell = async () => (await this.d.caches.open(this.d.shellCache)).match("/");
    let res: Response;
    try {
      res = await this.d.fetch(req);
    } catch (e) {
      const hit = await shell();
      if (hit) return hit;
      throw e;
    }
    return (serverDown(res) && (await shell())) || res;
  }

  private async static(req: Request): Promise<Response> {
    const hit = await this.d.caches.match(req, LOOSE);
    if (hit) return hit;
    const res = await this.d.fetch(req);
    if (res.ok && res.type !== "opaque") {
      const shell = await this.d.caches.open(this.d.shellCache);
      await shell.put(req, res.clone()).catch(() => undefined);
    }
    return res;
  }

  private async me(req: Request): Promise<Response> {
    const remembered = async () => {
      const user = await this.currentUser();
      const hit = user ? await (await this.d.caches.open(apiCacheName(user))).match(req, LOOSE) : undefined;
      return hit && markOffline(hit);
    };
    let res: Response;
    try {
      res = await this.d.fetch(req);
    } catch {
      return (await remembered()) ?? offlineResponse();
    }
    if (serverDown(res)) return (await remembered()) ?? res;
    if (res.ok) {
      try {
        const body = (await res.clone().json()) as { id?: unknown };
        if (typeof body.id === "string" && body.id) {
          await this.setUser(body.id);
          await (await this.d.caches.open(apiCacheName(body.id))).put(req, res.clone());
        }
      } catch {
        /* not JSON: leave the cache alone */
      }
    } else if (res.status === 401 || res.status === 403) {
      await this.setUser(null);
    }
    return res;
  }

  private async bookFile(req: Request, url: URL): Promise<Response | null> {
    const user = await this.currentUser();
    if (!user) return null;
    const hit = await (await this.d.caches.open(booksCacheName(user))).match(url.pathname, LOOSE);
    if (!hit) return null;
    return rangeResponse(req, hit);
  }

  private async api(req: Request, url: URL): Promise<Response> {
    const user = await this.currentUser();
    const remembered = async () => {
      if (!user) return undefined;
      const hit =
        (await (await this.d.caches.open(apiCacheName(user))).match(req, LOOSE)) ??
        (await (await this.d.caches.open(booksCacheName(user))).match(url.pathname + url.search, LOOSE));
      return hit && markOffline(hit);
    };
    let res: Response;
    try {
      res = await this.d.fetch(req);
    } catch {
      return (await remembered()) ?? offlineResponse();
    }
    if (serverDown(res)) return (await remembered()) ?? res;
    if (!user) return res;
    if (res.ok) {
      const cache = await this.d.caches.open(apiCacheName(user));
      await cache.put(req, res.clone()).catch(() => undefined);
      if (++this.puts % 25 === 0) await trim(cache, API_CACHE_LIMIT);
    } else if (res.status === 404) {
      const id = BOOK_DETAIL.exec(url.pathname)?.[1];
      if (id) await this.forgetBook(user, decodeURIComponent(id));
    }
    return res;
  }

  /** The server says this person can't see the book (or it's gone): drop every copy of it. */
  async forgetBook(user: string, bookId: string): Promise<void> {
    const prefix = `/api/books/${encodeURIComponent(bookId)}`;
    for (const name of [apiCacheName(user), booksCacheName(user)]) {
      const cache = await this.d.caches.open(name);
      for (const k of await cache.keys()) {
        const p = new URL(k.url, this.d.origin).pathname;
        if (p === prefix || p.startsWith(prefix + "/") || p === SAVED_PREFIX + encodeURIComponent(bookId)) await cache.delete(k);
      }
    }
  }

  /** After a new version installs: drop older shells. */
  async cleanupShells(): Promise<void> {
    for (const name of await this.d.caches.keys()) {
      if (name.startsWith(SHELL_PREFIX) && name !== this.d.shellCache) await this.d.caches.delete(name);
    }
  }
}

async function trim(cache: CacheLike, limit: number): Promise<void> {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - limit))) await cache.delete(k);
}

/** Serves a cached file whole, or the requested byte range of it (PDF.js asks for ranges). */
export async function rangeResponse(req: Request, hit: Response): Promise<Response> {
  const range = req.headers.get("range");
  if (!range) return hit;
  const blob = await hit.blob();
  const r = parseRange(range, blob.size);
  const type = hit.headers.get("content-type") ?? "application/octet-stream";
  if (!r) {
    return new Response(null, { status: 416, headers: { "content-range": `bytes */${blob.size}` } });
  }
  return new Response(blob.slice(r.start, r.end + 1), {
    status: 206,
    headers: {
      "content-type": type,
      "content-length": String(r.end - r.start + 1),
      "content-range": `bytes ${r.start}-${r.end}/${blob.size}`,
      "accept-ranges": "bytes",
    },
  });
}
