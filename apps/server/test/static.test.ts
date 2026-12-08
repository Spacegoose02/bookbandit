import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../src/app.js";
import { openDb } from "../src/db/client.js";
import { loadConfig } from "../src/config.js";

let app: FastifyInstance;
let close: () => void;
let webDir: string;

beforeAll(async () => {
  webDir = mkdtempSync(join(tmpdir(), "bookbandit-web-"));
  mkdirSync(join(webDir, "assets"));
  writeFileSync(join(webDir, "index.html"), "<!doctype html><title>Bookbandit</title>");
  writeFileSync(join(webDir, "assets", "index-abc123.js"), "console.log('hi')");
  writeFileSync(join(webDir, "favicon.svg"), "<svg/>");
  writeFileSync(join(webDir, "assets", "big-abc123.js"), "plain");
  writeFileSync(join(webDir, "assets", "big-abc123.js.br"), "brotli bytes");
  writeFileSync(join(webDir, "assets", "big-abc123.js.gz"), "gzip bytes");
  const { db, close: c } = openDb(":memory:");
  close = c;
  app = await buildApp(loadConfig({ WEB_DIR: webDir, LOG_LEVEL: "error" } as NodeJS.ProcessEnv), db);
});

afterAll(async () => {
  await app.close();
  close();
  rmSync(webDir, { recursive: true, force: true });
});

describe("web app serving", () => {
  it("serves index.html at /", async () => {
    const res = await app.inject({ url: "/" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.body).toContain("Bookbandit");
  });

  it("serves hashed assets with a long cache", async () => {
    const res = await app.inject({ url: "/assets/index-abc123.js" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toContain("immutable");
  });

  it("sends the precompressed copy the browser accepts, keeping the long cache", async () => {
    const br = await app.inject({ url: "/assets/big-abc123.js", headers: { "accept-encoding": "gzip, deflate, br" } });
    expect(br.statusCode).toBe(200);
    expect(br.headers["content-encoding"]).toBe("br");
    expect(br.headers["content-type"]).toContain("javascript");
    expect(br.headers["cache-control"]).toContain("immutable");
    expect(br.headers["vary"]).toContain("accept-encoding");
    expect(br.body).toBe("brotli bytes");

    const gz = await app.inject({ url: "/assets/big-abc123.js", headers: { "accept-encoding": "gzip" } });
    expect(gz.headers["content-encoding"]).toBe("gzip");

    const plain = await app.inject({ url: "/assets/big-abc123.js" });
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.body).toBe("plain");
  });

  it("serves files without a compressed copy as they are, even when the browser asks for br", async () => {
    const js = await app.inject({ url: "/assets/index-abc123.js", headers: { "accept-encoding": "br, gzip" } });
    expect(js.statusCode).toBe(200);
    expect(js.headers["content-encoding"]).toBeUndefined();
    expect(js.body).toBe("console.log('hi')");
    const page = await app.inject({ url: "/", headers: { "accept-encoding": "br, gzip" } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Bookbandit");
  });

  it("falls back to index.html for client-side routes", async () => {
    const res = await app.inject({ url: "/books/123?tab=read", headers: { "accept-encoding": "br, gzip" } });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-cache");
    expect(res.body).toContain("Bookbandit");
  });

  it("keeps API routes working and unknown API routes as JSON 404", async () => {
    expect((await app.inject({ url: "/api/health" })).json()).toMatchObject({ ok: true });
    const res = await app.inject({ url: "/api/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.headers["content-type"]).toContain("application/json");
  });

  it("404s missing files instead of returning the page", async () => {
    expect((await app.inject({ url: "/missing.png" })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/books" })).statusCode).toBe(404);
  });
});

describe("without a web build", () => {
  it("still serves the API", async () => {
    const { db, close: c } = openDb(":memory:");
    const apiOnly = await buildApp(
      loadConfig({ WEB_DIR: join(webDir, "nope"), LOG_LEVEL: "error" } as NodeJS.ProcessEnv),
      db,
    );
    expect((await apiOnly.inject({ url: "/api/health" })).statusCode).toBe(200);
    expect((await apiOnly.inject({ url: "/" })).statusCode).toBe(404);
    await apiOnly.close();
    c();
  });
});
