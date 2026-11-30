/**
 * The web app on a phone with no signal: books saved in the browser open offline, the bottom tab
 * bar is there, and the offline copies follow the content lock (a kid on the same browser gets
 * nothing a grown-up saved).
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { BOOKS } from "../support/library.js";
import { world } from "../support/state.js";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "allow" });

/** Signs in through the page (so the request passes the service worker) and waits for it to take over. */
async function signIn(page: Page, body: Record<string, string>, path: string) {
  await page.goto("/who");
  await page.evaluate(() => navigator.serviceWorker.ready);
  const status = await page.evaluate(
    async ([path, body]) => (await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).status,
    [path, body] as const,
  );
  expect(status).toBeLessThan(300);
  await page.goto("/");
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

async function save(page: Page, bookId: string) {
  await page.goto(`/book/${bookId}`);
  await page.getByRole("button", { name: /Save for offline/ }).click();
  await expect(page.getByRole("button", { name: /On this device/ })).toBeVisible({ timeout: 15_000 });
}

async function withTablet(context: BrowserContext) {
  const w = world();
  const url = new URL(w.baseURL);
  await context.addCookies([{ name: "bb_device", value: w.tablet.deviceToken, domain: url.hostname, path: "/", httpOnly: true, sameSite: "Lax" }]);
}

test("Dad saves a book on his phone and reads it with no signal", async ({ page, context }) => {
  const w = world();
  await signIn(page, { username: w.dad.username, password: w.dad.password }, "/api/auth/login");

  // Phones get the bottom tab bar instead of the top menu.
  const tabs = page.getByRole("navigation", { name: "Main" }).filter({ has: page.getByRole("link", { name: "Saved" }) });
  await expect(tabs).toBeVisible();
  for (const name of ["Home", "Discover", "Library", "Saved"]) await expect(tabs.getByRole("link", { name })).toBeVisible();
  await expect(tabs.getByRole("button", { name: "More" })).toBeVisible();

  await save(page, w.books.adult.id);
  await page.goto(`/book/${w.books.kids.id}`); // seen, not saved: details are still remembered

  await context.setOffline(true);
  await page.goto("/saved");
  await expect(page.getByText(/You're offline/)).toBeVisible();
  await expect(page.locator(".bb-saved-info").getByText(BOOKS.adult.title)).toBeVisible();

  await page.getByRole("link", { name: "Read", exact: true }).first().click();
  await expect(page.getByText(/left in chapter|loc \d+ of \d+/)).toBeVisible({ timeout: 15_000 });

  // A page that was only looked at also opens; its file was never saved, so it can't be read.
  await page.goto(`/book/${w.books.kids.id}`);
  await expect(page.getByRole("heading", { name: BOOKS.kids.title })).toBeVisible();
  await context.setOffline(false);
});

test("A kid on the same browser never gets the grown-up's offline copies", async ({ page, context }) => {
  const w = world();
  await withTablet(context);
  await signIn(page, { username: w.dad.username, password: w.dad.password }, "/api/auth/login");
  await save(page, w.books.adult.id);

  await page.evaluate(() => fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
  await signIn(page, { userId: w.emma.id, pin: w.emma.pin }, "/api/auth/kid-sign-in");
  await expect(page.getByText(BOOKS.kids.title).first()).toBeVisible();

  await context.setOffline(true);
  const probe = await page.evaluate(
    async ([bookId, fileId]) => {
      const detail = await fetch(`/api/books/${bookId}`).then((r) => r.status, () => "failed");
      const file = await fetch(`/api/books/${bookId}/files/${fileId}`).then((r) => r.status, () => "failed");
      return { detail, file };
    },
    [w.books.adult.id, w.books.adult.fileId] as const,
  );
  expect(probe.detail).not.toBe(200);
  expect(probe.file).not.toBe(200);

  await page.goto("/saved");
  await expect(page.getByText("No saved books yet")).toBeVisible();
  await expect(page.getByText(BOOKS.adult.title)).toHaveCount(0);
  await page.goto(`/read/${w.books.adult.id}`);
  await expect(page.getByText(BOOKS.adult.title)).toHaveCount(0);
  await context.setOffline(false);
});
