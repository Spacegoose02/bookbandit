import { describe, expect, it } from "vitest";
import {
  apiCacheName,
  booksCacheName,
  classify,
  OfflineWorker,
  parseRange,
  type CacheLike,
  type CachesLike,
} from "./swCore";

const ORIGIN = "https://books.example";
const u = (p: string) => new URL(p, ORIGIN);

/** A small in-memory Cache Storage: enough of the API for the worker. */
class FakeCache implements CacheLike {
  store = new Map<string, Response>();
  private key(r: RequestInfo | URL) {
    return new URL(typeof r === "string" ? r : r instanceof URL ? r.href : r.url, ORIGIN).href;
  }
  async match(r: RequestInfo | URL) {
    return this.store.get(this.key(r))?.clone();
  }
  async put(r: RequestInfo | URL, res: Response) {
    this.store.set(this.key(r), res.clone());
  }
  async delete(r: RequestInfo | URL) {
    return this.store.delete(this.key(r));
  }
  async keys() {
    return [...this.store.keys()].map((k) => new Request(k));
  }
}
class FakeCaches implements CachesLike {
  all = new Map<string, FakeCache>();
  async open(name: string) {
    if (!this.all.has(name)) this.all.set(name, new FakeCache());
    return this.all.get(name)!;
  }
  async delete(name: string) {
    return this.all.delete(name);
  }
  async keys() {
    return [...this.all.keys()];
  }
  async match(r: RequestInfo | URL) {
    for (const c of this.all.values()) {
      const hit = await c.match(r);
      if (hit) return hit;
    }
    return undefined;
  }
}

/** A pretend server: who is signed in decides what /api/users/me and books return. */
function setup() {
  const caches = new FakeCaches();
  const server = { online: true, proxy: 0, user: "dad", locked: new Set<string>() };
  const fetchFn = async (req: Request): Promise<Response> => {
    if (!server.online) throw new TypeError("Failed to fetch");
    if (server.proxy) return new Response("proxy page", { status: server.proxy, headers: { "content-type": "text/plain" } });
    const path = new URL(req.url).pathname;
    if (path === "/api/users/me") return Response.json({ id: server.user, displayName: server.user });
    const book = /^\/api\/books\/([^/]+)/.exec(path)?.[1];
    if (book && server.locked.has(book)) return Response.json({ error: "Not Found" }, { status: 404 });
    if (path === "/") return new Response("<html>shell</html>", { headers: { "content-type": "text/html" } });
    return Response.json({ path, for: server.user });
  };
  const worker = new OfflineWorker({ fetch: fetchFn, caches, origin: ORIGIN, shellCache: "bb-shell-test" });
  const get = (p: string, init?: RequestInit, mode?: string) => worker.handle(new Request(u(p), init), mode);
  return { caches, server, worker, get };
}

describe("classify", () => {
  it("sorts requests into the right strategy", () => {
    expect(classify("GET", u("/"), ORIGIN, "navigate")).toBe("navigate");
    expect(classify("GET", u("/read/b1"), ORIGIN, "navigate")).toBe("navigate");
    expect(classify("GET", u("/opds/catalog"), ORIGIN, "navigate")).toBe("bypass");
    expect(classify("GET", u("/assets/index-abc.js"), ORIGIN)).toBe("static");
    expect(classify("GET", u("/brand/barnaby-face.webp"), ORIGIN)).toBe("static");
    expect(classify("GET", u("/api/users/me"), ORIGIN)).toBe("me");
    expect(classify("GET", u("/api/books/b1/files/f1"), ORIGIN)).toBe("book-file");
    expect(classify("GET", u("/api/books/b1"), ORIGIN)).toBe("api");
    expect(classify("GET", u("/api/books/b1/cover"), ORIGIN)).toBe("api");
    expect(classify("GET", u("/api/books?limit=20"), ORIGIN)).toBe("api");
    expect(classify("GET", u("/api/shelves"), ORIGIN)).toBe("api");
    expect(classify("GET", u("/api/progress/b1"), ORIGIN)).toBe("api");
    expect(classify("POST", u("/api/auth/sign-out"), ORIGIN)).toBe("auth-change");
    expect(classify("PUT", u("/api/progress/b1"), ORIGIN)).toBe("bypass");
    expect(classify("GET", u("https://elsewhere.example/x.js"), ORIGIN)).toBe("bypass");
  });

  it("leaves admin, AI, audio and other private reads alone", () => {
    for (const p of ["/api/admin/inbox", "/api/ai/status", "/api/books/b1/audio", "/api/books/b1/audio/tracks/0", "/api/narration/speech", "/api/auth/status", "/api/admin/backups"]) {
      expect(classify("GET", u(p), ORIGIN), p).toBe("bypass");
    }
  });
});

describe("parseRange", () => {
  it("reads open, closed and suffix ranges", () => {
    expect(parseRange("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange("bytes=900-", 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange("bytes=0-5000", 1000)).toEqual({ start: 0, end: 999 });
    expect(parseRange("bytes=2000-", 1000)).toBeNull();
    expect(parseRange(null, 1000)).toBeNull();
    expect(parseRange("bytes=0-1,5-9", 1000)).toBeNull();
  });
});

describe("OfflineWorker", () => {
  it("remembers reads per person and serves them offline", async () => {
    const { server, get, caches } = setup();
    await get("/api/users/me");
    const online = await get("/api/books/b1");
    expect(await online!.json()).toMatchObject({ for: "dad" });

    server.online = false;
    const offline = await get("/api/books/b1");
    expect(offline!.status).toBe(200);
    expect(offline!.headers.get("x-bb-offline")).toBe("1");
    expect(await offline!.json()).toMatchObject({ for: "dad" });
    expect(caches.all.has(apiCacheName("dad"))).toBe(true);

    const never = await get("/api/books/b2");
    expect(never!.status).toBe(503);
  });

  it.each([502, 503, 504, 404])("uses saved pages when only the reverse proxy answers (%i)", async (status) => {
    const { server, get, caches } = setup();
    await (await caches.open("bb-shell-test")).put("/", new Response("shell"));
    await get("/api/users/me");
    await get("/api/books/b1");
    const books = await caches.open(booksCacheName("dad"));
    await books.put("/api/books/b1/files/f1", new Response("EPUB"));

    server.proxy = status;
    expect(await (await get("/read/b1", {}, "navigate"))!.text()).toBe("shell");
    expect(await (await get("/api/users/me"))!.json()).toMatchObject({ id: "dad" });
    const book = await get("/api/books/b1");
    expect(book!.status).toBe(200);
    expect(book!.headers.get("x-bb-offline")).toBe("1");
    // A stopped container's plain 404 isn't "this book is locked": the saved copy stays.
    expect(await books.match("/api/books/b1/files/f1")).toBeDefined();
    // Nothing saved: the proxy's own answer comes through.
    expect((await get("/api/books/b2"))!.status).toBe(status);
  });

  it("never serves one person's cache to another (content lock)", async () => {
    const { server, get } = setup();
    await get("/api/users/me");
    await get("/api/books/adult-book");

    // Dad signs out; Emma signs in on the same browser.
    await get("/api/auth/sign-out", { method: "POST" });
    server.user = "emma";
    await get("/api/users/me");

    server.online = false;
    const res = await get("/api/books/adult-book");
    expect(res!.status).toBe(503);
    const me = await get("/api/users/me");
    expect(await me!.json()).toMatchObject({ id: "emma" });
  });

  it("serves nothing offline before the server has said who this is", async () => {
    const { server, get } = setup();
    await get("/api/users/me");
    await get("/api/books/b1");
    await get("/api/auth/login", { method: "POST", body: "{}" });
    server.online = false;
    expect((await get("/api/books/b1"))!.status).toBe(503);
    expect((await get("/api/users/me"))!.status).toBe(503);
  });

  it("drops a saved book everywhere once the server says it's locked", async () => {
    const { server, get, caches } = setup();
    await get("/api/users/me");
    await get("/api/books/b1");
    const books = await caches.open(booksCacheName("dad"));
    await books.put("/api/books/b1/files/f1", new Response("EPUB"));
    await books.put("/__bb/saved/b1", Response.json({ id: "b1" }));
    expect(await (await get("/api/books/b1/files/f1"))!.text()).toBe("EPUB");

    server.locked.add("b1");
    expect((await get("/api/books/b1"))!.status).toBe(404);
    expect(await books.match("/api/books/b1/files/f1")).toBeUndefined();
    expect(await books.match("/__bb/saved/b1")).toBeUndefined();
    // With no saved copy, the file request goes to the network like any other.
    expect(await get("/api/books/b1/files/f1")).toBeNull();
    server.online = false;
    expect((await get("/api/books/b1"))!.status).toBe(503);
  });

  it("serves byte ranges of a saved file", async () => {
    const { get, caches } = setup();
    await get("/api/users/me");
    const books = await caches.open(booksCacheName("dad"));
    await books.put("/api/books/b1/files/f1", new Response("0123456789", { headers: { "content-type": "application/pdf" } }));
    const res = await get("/api/books/b1/files/f1", { headers: { range: "bytes=2-5" } });
    expect(res!.status).toBe(206);
    expect(res!.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await res!.text()).toBe("2345");
  });

  it("opens the app shell offline", async () => {
    const { server, get, caches } = setup();
    await (await caches.open("bb-shell-test")).put("/", new Response("<html>shell</html>"));
    server.online = false;
    const page = await get("/read/b1", undefined, "navigate");
    expect(await page!.text()).toContain("shell");
  });

  it("keeps who is signed in across worker restarts", async () => {
    const { caches, server } = setup();
    const fetchFn = async () => {
      throw new TypeError("offline");
    };
    const first = new OfflineWorker({ fetch: async (r) => Response.json({ id: "dad", path: new URL(r.url).pathname }), caches, origin: ORIGIN, shellCache: "s" });
    await first.handle(new Request(u("/api/users/me")));
    await first.handle(new Request(u("/api/shelves")));
    server.online = false;
    const restarted = new OfflineWorker({ fetch: fetchFn, caches, origin: ORIGIN, shellCache: "s" });
    expect(await restarted.currentUser()).toBe("dad");
    expect((await restarted.handle(new Request(u("/api/shelves"))))!.status).toBe(200);
  });

  it("removes old app shells after an update", async () => {
    const { caches, worker } = setup();
    await caches.open("bb-shell-old");
    await caches.open("bb-shell-test");
    await caches.open(apiCacheName("dad"));
    await worker.cleanupShells();
    expect(await caches.keys()).toEqual(["bb-shell-test", apiCacheName("dad")]);
  });
});
