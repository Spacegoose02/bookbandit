/**
 * BookBandit's service worker (built to /sw.js by the plugin in vite.config.ts). The rules live in
 * swCore.ts; this file only connects them to the service worker events.
 */
import { classify, OfflineWorker, SHELL_PREFIX } from "./swCore";

declare const __BB_PRECACHE__: string[];
declare const __BB_VERSION__: string;

interface ExtendableEvent extends Event {
  waitUntil(p: Promise<unknown>): void;
}
interface FetchEvent extends ExtendableEvent {
  request: Request;
  respondWith(r: Promise<Response> | Response): void;
}
interface ServiceWorkerScope {
  addEventListener(type: "install" | "activate", cb: (e: ExtendableEvent) => void): void;
  addEventListener(type: "fetch", cb: (e: FetchEvent) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  location: Location;
}

const sw = self as unknown as ServiceWorkerScope;
const shellCache = SHELL_PREFIX + __BB_VERSION__;
const worker = new OfflineWorker({
  fetch: (req) => fetch(req),
  caches,
  origin: sw.location.origin,
  shellCache,
});

sw.addEventListener("install", (e) => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(shellCache);
      // One by one, so a single missing file doesn't stop the rest from being saved.
      await Promise.all(__BB_PRECACHE__.map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => undefined)));
      await sw.skipWaiting();
    })(),
  );
});

sw.addEventListener("activate", (e) => {
  e.waitUntil(worker.cleanupShells().then(() => sw.clients.claim()));
});

sw.addEventListener("fetch", (e) => {
  const req = e.request;
  if (classify(req.method, new URL(req.url), sw.location.origin, req.mode) === "bypass") return;
  e.respondWith(worker.handle(req, req.mode).then((res) => res ?? fetch(req)));
});
