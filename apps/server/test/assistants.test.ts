/** AI assistants over MCP: sign-in, token lifetimes, the read-only tools, and the content lock behind them. */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assistantConnections, assistantTokens } from "../src/assistants/schema.js";
import { ACCESS_TTL_MS, CODE_TTL_MS, REFRESH_TTL_MS, REUSE_GRACE_MS } from "../src/assistants/store.js";
import { bookmarks, books, readingProgress, users } from "../src/db/schema.js";
import { personalShelfBooks, personalShelves } from "../src/personal/schema.js";
import { family, type Family } from "./helpers.js";

const ORIGIN = "https://books.example.com";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "v".repeat(50);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

let f: Family;
let now: number;

beforeEach(async () => {
  now = Date.now();
  f = await family({ assistants: { now: () => now } });
  await turn(true);
});
afterEach(() => f.close());

const turn = (enabled: boolean) =>
  f.app.inject({ method: "PUT", url: "/api/admin/assistants", headers: f.as("admin"), payload: { enabled, publicUrl: ORIGIN } });

async function register(redirect_uris = [CALLBACK], client_name = "Claude") {
  const res = await f.app.inject({ method: "POST", url: "/oauth/register", payload: { redirect_uris, client_name } });
  return res.json().client_id as string;
}

const authorizeParams = (client_id: string, extra: Record<string, string> = {}) => ({
  response_type: "code",
  client_id,
  redirect_uri: CALLBACK,
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  state: "xyz",
  resource: `${ORIGIN}/mcp`,
  ...extra,
});

const approve = (who: "admin" | "parent" | "adult" | "kid", request: Record<string, string>, yes = true) =>
  f.app.inject({ method: "POST", url: "/api/assistants/authorize", headers: f.as(who), payload: { approve: yes, request } });

const form = (url: string, body: Record<string, string>) =>
  f.app.inject({ method: "POST", url, headers: { "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams(body).toString() });

const redeem = (client_id: string, code: string, extra: Record<string, string> = {}) =>
  form("/oauth/token", { grant_type: "authorization_code", client_id, code, redirect_uri: CALLBACK, code_verifier: VERIFIER, ...extra });

const refresh = (client_id: string, refresh_token: string) => form("/oauth/token", { grant_type: "refresh_token", client_id, refresh_token });

async function connect(who: "admin" | "parent" | "adult" = "adult") {
  const clientId = await register();
  const res = await approve(who, authorizeParams(clientId));
  const code = new URL(res.json().redirect).searchParams.get("code")!;
  const tokens = (await redeem(clientId, code)).json() as { access_token: string; refresh_token: string };
  return { clientId, code, access: tokens.access_token, refresh: tokens.refresh_token };
}

function rpc(token: string | null, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return f.app.inject({
    method: "POST",
    url: "/mcp",
    headers: { accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    payload: { jsonrpc: "2.0", id: 1, method, params },
  });
}

/** 2025-era servers may answer as one server-sent event. */
function result(res: { body: string; headers: Record<string, unknown> }) {
  const text = String(res.headers["content-type"]).startsWith("text/event-stream") ? /^data: (.+)$/m.exec(res.body)![1]! : res.body;
  return JSON.parse(text).result;
}

async function call(token: string, name: string, args: Record<string, unknown> = {}) {
  const r = result(await rpc(token, "tools/call", { name, arguments: args }));
  return { isError: !!r.isError, data: JSON.parse(r.content[0].text) };
}

describe("turning it on", () => {
  it("is off until an admin turns it on, and only an admin can", async () => {
    const g = await family();
    for (const url of ["/mcp", "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server"]) {
      expect((await g.app.inject({ url })).statusCode, url).toBe(404);
    }
    for (const url of ["/oauth/register", "/oauth/token", "/oauth/revoke", "/mcp"]) {
      expect((await g.app.inject({ method: "POST", url, payload: {} })).statusCode, url).toBe(404);
    }
    for (const who of ["parent", "adult", "kid"] as const) {
      const res = await g.app.inject({ method: "PUT", url: "/api/admin/assistants", headers: g.as(who), payload: { enabled: true, publicUrl: "" } });
      expect(res.statusCode).toBe(403);
    }
    await g.close();
  });

  it("stops every connection while off", async () => {
    const c = await connect();
    await turn(false);
    expect((await rpc(c.access, "tools/list")).statusCode).toBe(404);
    expect((await refresh(c.clientId, c.refresh)).statusCode).toBe(404);
  });

  it("refuses an address with a path", async () => {
    const res = await f.app.inject({ method: "PUT", url: "/api/admin/assistants", headers: f.as("admin"), payload: { enabled: true, publicUrl: `${ORIGIN}/mcp` } });
    expect(res.statusCode).toBe(400);
  });
});

describe("sign-in", () => {
  it("points an assistant from the 401 to where it signs in", async () => {
    const res = await rpc(null, "tools/list");
    expect(res.statusCode).toBe(401);
    expect(res.headers["www-authenticate"]).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
    const resource = (await f.app.inject({ url: "/.well-known/oauth-protected-resource/mcp" })).json();
    expect(resource).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] });
    const server = (await f.app.inject({ url: "/.well-known/oauth-authorization-server" })).json();
    expect(server).toMatchObject({ issuer: ORIGIN, authorization_endpoint: `${ORIGIN}/connect`, code_challenge_methods_supported: ["S256"] });
  });

  it("only registers https and localhost redirect addresses", async () => {
    for (const uri of ["javascript:alert(1)", "data:text/html,x", "http://evil.example/cb", "https://a@evil.example/", "https://x.example/#f", "nonsense"]) {
      const res = await f.app.inject({ method: "POST", url: "/oauth/register", payload: { redirect_uris: [uri] } });
      expect(res.json().error, uri).toBe("invalid_redirect_uri");
    }
  });

  it("shows who is asking, and sends the person back with a code", async () => {
    const clientId = await register();
    const shown = await f.app.inject({ url: "/api/assistants/authorize", query: authorizeParams(clientId), headers: f.as("adult") });
    expect(shown.json()).toEqual({ client: { name: "Claude", host: "claude.ai", onThisComputer: false }, person: { displayName: "Aunt" } });
    const back = new URL((await approve("adult", authorizeParams(clientId))).json().redirect);
    expect(back.origin + back.pathname).toBe(CALLBACK);
    expect(back.searchParams.get("state")).toBe("xyz");
    expect(back.searchParams.get("iss")).toBe(ORIGIN);
    const refused = new URL((await approve("adult", authorizeParams(clientId), false)).json().redirect);
    expect(refused.searchParams.get("error")).toBe("access_denied");
    expect(refused.searchParams.get("code")).toBeNull();
  });

  it("refuses kids, strangers, altered clients, other redirect addresses, other servers and plain PKCE", async () => {
    const clientId = await register();
    expect((await approve("kid", authorizeParams(clientId))).statusCode).toBe(403);
    expect((await f.app.inject({ method: "POST", url: "/api/assistants/authorize", payload: { approve: true, request: authorizeParams(clientId) } })).statusCode).toBe(401);
    for (const extra of [
      { client_id: `${clientId}x` },
      { redirect_uri: "https://evil.example/cb" },
      { resource: "https://other.example/mcp" },
      { code_challenge_method: "plain" },
    ]) {
      expect((await approve("adult", authorizeParams(clientId, extra as Record<string, string>))).statusCode, JSON.stringify(extra)).toBe(400);
    }
  });

  it("lets a desktop app on this computer use any port", async () => {
    const clientId = await register(["http://localhost/callback"], "Claude Code");
    const ok = await approve("adult", authorizeParams(clientId, { redirect_uri: "http://localhost:3118/callback" }));
    expect(ok.json().redirect).toMatch(/^http:\/\/localhost:3118\/callback\?code=/);
    expect((await approve("adult", authorizeParams(clientId, { redirect_uri: "http://localhost:3118/other" }))).statusCode).toBe(400);
  });

  it("needs the right verifier, client and redirect address for a code, before it expires", async () => {
    const clientId = await register();
    const other = await register([CALLBACK], "Other");
    const code = async () => new URL((await approve("adult", authorizeParams(clientId))).json().redirect).searchParams.get("code")!;
    expect((await redeem(clientId, await code(), { code_verifier: "w".repeat(50) })).json().error).toBe("invalid_grant");
    expect((await redeem(other, await code())).json().error).toBe("invalid_grant");
    expect((await redeem(clientId, await code(), { redirect_uri: "https://claude.ai/other" })).json().error).toBe("invalid_grant");
    const late = await code();
    now += CODE_TTL_MS + 1;
    expect((await redeem(clientId, late)).json().error).toBe("invalid_grant");
    expect((await redeem(clientId, await code())).statusCode).toBe(200);
  });

  it("signs a connection out when its code is used twice", async () => {
    const c = await connect();
    expect((await rpc(c.access, "tools/list")).statusCode).toBe(200);
    expect((await redeem(c.clientId, c.code)).json().error).toBe("invalid_grant");
    expect((await rpc(c.access, "tools/list")).statusCode).toBe(401);
  });

  it("never stores a token as it is", async () => {
    const c = await connect();
    const stored = JSON.stringify([f.db.select().from(assistantTokens).all(), f.db.select().from(assistantConnections).all()]);
    for (const secret of [c.access, c.refresh, c.code]) expect(stored).not.toContain(secret);
  });
});

describe("tokens", () => {
  it("expire after an hour and are renewed with the refresh token, which changes each time", async () => {
    const c = await connect();
    now += ACCESS_TTL_MS + 1;
    const expired = await rpc(c.access, "tools/list");
    expect(expired.statusCode).toBe(401);
    expect(expired.headers["www-authenticate"]).toContain('error="invalid_token"');
    const next = (await refresh(c.clientId, c.refresh)).json();
    expect(next.refresh_token).not.toBe(c.refresh);
    expect((await rpc(next.access_token, "tools/list")).statusCode).toBe(200);
    // A retry straight after a lost answer still works...
    now += REUSE_GRACE_MS - 1;
    expect((await refresh(c.clientId, c.refresh)).statusCode).toBe(200);
    // ...but the old token turning up later signs the connection out.
    now += 2;
    expect((await refresh(c.clientId, c.refresh)).json().error).toBe("invalid_grant");
    expect((await rpc(next.access_token, "tools/list")).statusCode).toBe(401);
    expect((await refresh(c.clientId, next.refresh_token)).json().error).toBe("invalid_grant");
  });

  it("refuses a refresh token from another client, or an access token in its place", async () => {
    const c = await connect();
    expect((await refresh(await register([CALLBACK], "Other"), c.refresh)).json().error).toBe("invalid_grant");
    expect((await refresh(c.clientId, c.access)).json().error).toBe("invalid_grant");
    expect((await rpc(c.refresh, "tools/list")).statusCode).toBe(401);
  });

  it("forgets connections nobody has used for 90 days, and only those", async () => {
    const old = await connect("parent");
    now += REFRESH_TTL_MS + 1;
    expect((await refresh(old.clientId, old.refresh)).json().error).toBe("invalid_grant");
    const fresh = await connect("adult");
    await connect("admin");
    expect(f.db.select().from(assistantConnections).all()).toHaveLength(2);
    expect((await rpc(fresh.access, "tools/list")).statusCode).toBe(200);
  });

  it("stop working when the person is turned off or becomes a kid", async () => {
    const c = await connect();
    for (const change of [{ disabled: true }, { disabled: false, role: "kid" as const }]) {
      f.db.update(users).set(change).where(eq(users.id, f.ids.adult)).run();
      expect((await rpc(c.access, "tools/list")).statusCode).toBe(401);
      expect((await refresh(c.clientId, c.refresh)).json().error).toBe("invalid_grant");
    }
  });

  it("open nothing but /mcp, and /mcp takes nothing else", async () => {
    const c = await connect("admin");
    for (const url of ["/api/books", "/api/users/me", "/api/admin/assistants"]) {
      expect((await f.app.inject({ url, headers: { authorization: `Bearer ${c.access}` } })).statusCode, url).toBe(401);
    }
    // A forward-auth header alone must not open /mcp: the proxy lets that path through unchecked.
    expect((await rpc(null, "tools/list", {}, f.as("admin"))).statusCode).toBe(401);
  });
});

describe("your connections", () => {
  it("lists only your own, and disconnecting signs the assistant out", async () => {
    const mine = await connect("adult");
    await connect("parent");
    await rpc(mine.access, "tools/list");
    const list = (await f.app.inject({ url: "/api/assistants", headers: f.as("adult") })).json();
    expect(list.items).toHaveLength(1);
    expect(list).toMatchObject({ enabled: true, url: `${ORIGIN}/mcp`, items: [{ name: "Claude", host: "claude.ai", lastUsedAt: now }] });
    const url = `/api/assistants/${list.items[0].id}`;
    expect((await f.app.inject({ method: "DELETE", url, headers: f.as("parent") })).statusCode).toBe(404);
    expect((await f.app.inject({ method: "DELETE", url, headers: f.as("adult") })).statusCode).toBe(204);
    expect((await rpc(mine.access, "tools/list")).statusCode).toBe(401);
    expect((await refresh(mine.clientId, mine.refresh)).json().error).toBe("invalid_grant");
  });

  it("lets the assistant sign itself out", async () => {
    const c = await connect();
    expect((await form("/oauth/revoke", { token: c.refresh })).statusCode).toBe(200);
    expect((await rpc(c.access, "tools/list")).statusCode).toBe(401);
  });
});

describe("protocol", () => {
  it("answers both the 2025 handshake and the 2026-07-28 stateless form", async () => {
    const { access } = await connect();
    const init = result(
      await rpc(access, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "1" } }),
    );
    expect(init).toMatchObject({ protocolVersion: "2025-11-25", serverInfo: { name: "bookbandit" } });
    const V = "2026-07-28";
    const discover = await rpc(
      access,
      "server/discover",
      { _meta: { "io.modelcontextprotocol/protocolVersion": V, "io.modelcontextprotocol/clientCapabilities": {} } },
      { "mcp-protocol-version": V, "mcp-method": "server/discover" },
    );
    expect(discover.statusCode, discover.body).toBe(200);
    expect(result(discover).supportedVersions).toContain(V);
    expect((await f.app.inject({ url: "/mcp", headers: { authorization: `Bearer ${access}` } })).statusCode).toBe(405);
  });

  it("answers a request for change notifications instead of holding it open", async () => {
    const { access } = await connect();
    const V = "2026-07-28";
    const res = await rpc(
      access,
      "subscriptions/listen",
      { notifications: { toolsListChanged: true }, _meta: { "io.modelcontextprotocol/protocolVersion": V, "io.modelcontextprotocol/clientCapabilities": {} } },
      { "mcp-protocol-version": V, "mcp-method": "subscriptions/listen" },
    );
    expect(res.body).toContain("Subscription limit reached");
  });

  it("offers only read-only tools", async () => {
    const { access } = await connect();
    const { tools } = result(await rpc(access, "tools/list"));
    expect(tools.map((t: { name: string }) => t.name)).toEqual(["search_library", "get_book", "get_reading_progress", "get_highlights", "list_shelves", "get_shelf"]);
    for (const t of tools) expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });
});

describe("tools", () => {
  /** One book the person may see and three they may not, all with progress, a highlight and a shelf place. */
  function shelfOfSecrets(userId: string) {
    const ids = {
      open: f.book("Dinosaur Picnic", "kids", { description: "Sandwiches." }),
      explicit: f.book("Secret Explicit", "explicit"),
      inbox: f.book("Secret Inbox", "kids", { approved: false }),
      finishedExplicit: f.book("Secret Finished", "explicit"),
    };
    const shelf = f.db.insert(personalShelves).values({ userId, name: "Want to read", kind: "want-to-read" }).returning().get().id;
    for (const [i, bookId] of Object.values(ids).entries()) {
      const finished = bookId === ids.finishedExplicit;
      f.db
        .insert(readingProgress)
        .values({ userId, bookId, locator: { kind: "page", page: 4, totalPages: 10 }, percent: finished ? 1 : 0.4, finished, finishedAt: finished ? now : null, clientUpdatedAt: now + i, serverUpdatedAt: now })
        .run();
      f.db.insert(bookmarks).values({ userId, bookId, kind: "highlight", locator: {}, text: `Passage ${bookId}`, note: "A note", updatedAt: now }).run();
      f.db.insert(personalShelfBooks).values({ shelfId: shelf, bookId }).run();
    }
    return { ids, shelf };
  }

  it("content lock: locked and unapproved books never show up in any tool", async () => {
    const { ids, shelf } = shelfOfSecrets(f.ids.adult);
    const { access } = await connect("adult");
    const answers = [
      await call(access, "search_library"),
      await call(access, "get_reading_progress"),
      await call(access, "get_highlights"),
      await call(access, "get_shelf", { shelfId: shelf }),
    ];
    for (const { data } of answers) {
      expect(data.total).toBe(1);
      expect(JSON.stringify(data)).toContain("Dinosaur Picnic");
      expect(JSON.stringify(data)).not.toContain("Secret");
    }
    expect((await call(access, "get_reading_progress", { status: "finished" })).data).toEqual({ total: 0, books: [] });
    expect((await call(access, "list_shelves")).data.shelves).toEqual([{ id: shelf, name: "Want to read", books: 1 }]);
    const missing = await call(access, "get_book", { bookId: "nope" });
    expect(missing.isError).toBe(true);
    for (const id of [ids.explicit, ids.inbox, ids.finishedExplicit]) {
      // The same answer as a book that doesn't exist.
      expect(await call(access, "get_book", { bookId: id })).toEqual(missing);
      expect(await call(access, "get_highlights", { bookId: id })).toEqual(missing);
    }
  });

  it("content lock: a rating changed later applies on the next call", async () => {
    const { ids } = shelfOfSecrets(f.ids.adult);
    const { access } = await connect("adult");
    expect((await call(access, "get_book", { bookId: ids.open })).isError).toBe(false);
    f.db.update(books).set({ rating: "explicit" }).where(eq(books.id, ids.open)).run();
    expect((await call(access, "get_book", { bookId: ids.open })).isError).toBe(true);
    expect((await call(access, "search_library")).data.total).toBe(0);
  });

  it("shows only the connected person's own reading, highlights and shelves", async () => {
    const { ids, shelf } = shelfOfSecrets(f.ids.parent);
    const { access } = await connect("adult");
    expect((await call(access, "get_reading_progress")).data.total).toBe(0);
    expect((await call(access, "get_highlights")).data.total).toBe(0);
    expect((await call(access, "list_shelves")).data.shelves).toEqual([]);
    expect((await call(access, "get_shelf", { shelfId: shelf })).isError).toBe(true);
    expect((await call(access, "get_book", { bookId: ids.open })).data).toMatchObject({ percentRead: null, myReading: null, myShelves: [] });
  });

  it("finds books by words in any order and gives their details", async () => {
    const { ids } = shelfOfSecrets(f.ids.adult);
    f.book("Something Else", "kids");
    const { access } = await connect("adult");
    const found = (await call(access, "search_library", { query: "picnic dinosaur" })).data;
    expect(found.books).toMatchObject([{ id: ids.open, percentRead: 40, ageGroup: expect.any(String), url: `${ORIGIN}/book/${ids.open}` }]);
    const book = (await call(access, "get_book", { bookId: ids.open })).data;
    expect(book).toMatchObject({ title: "Dinosaur Picnic", description: "Sandwiches.", myReading: { percentRead: 40, finishedAt: null }, myShelves: ["Want to read"] });
    expect(JSON.stringify(book)).not.toContain("coverPath");
  });

  it("searches highlights literally and leaves out deleted ones and plain bookmarks", async () => {
    const bookId = f.book("Notes", "kids");
    const add = (v: Partial<typeof bookmarks.$inferInsert>) =>
      f.db.insert(bookmarks).values({ userId: f.ids.adult, bookId, kind: "highlight", locator: {}, updatedAt: now, ...v }).run();
    add({ text: "100% true" });
    add({ text: "100 things" });
    add({ kind: "bookmark", note: "Come back here" });
    add({ kind: "bookmark" });
    add({ kind: "sticker", text: "star" });
    add({ text: "gone", deletedAt: now });
    const { access } = await connect("adult");
    expect((await call(access, "get_highlights")).data.total).toBe(3);
    expect((await call(access, "get_highlights", { query: "100%" })).data.highlights).toMatchObject([{ passage: "100% true", bookTitle: "Notes" }]);
    expect((await call(access, "get_highlights", { query: "come BACK" })).data.total).toBe(1);
  });

  it("changes nothing in the library", async () => {
    shelfOfSecrets(f.ids.adult);
    const { access } = await connect("parent");
    const snapshot = () => JSON.stringify([books, readingProgress, bookmarks, personalShelves, personalShelfBooks].map((t) => f.db.select().from(t).all()));
    const before = snapshot();
    for (const name of ["search_library", "get_reading_progress", "get_highlights", "list_shelves"]) await call(access, name);
    expect(snapshot()).toBe(before);
  });
});
