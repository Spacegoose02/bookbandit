/**
 * Captures docs/screenshots/*-auth-*.png for grown-up sign-in: a grown-up picked on "Who's reading?"
 * (password and single sign-on together), the error when Tinyauth answers for someone else, and
 * Admin → People "Add a password" for a grown-up who only had an email.
 *   pnpm --filter @bookbandit/web build
 *   pnpm --filter @bookbandit/web preview --port 4173 &
 *   node apps/web/scripts/screenshots-signin-ways.cjs
 */
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://localhost:4173";
const OUT = path.resolve(__dirname, "../../../docs/screenshots");
fs.mkdirSync(OUT, { recursive: true });
const DATE = process.env.SHOT_DATE || new Date().toISOString().slice(0, 10);
const SIZES = { desktop: { width: 1280, height: 800 }, tablet: { width: 800, height: 1280 } };

const STATUS = {
  setupRequired: false,
  signedIn: false,
  via: null,
  user: null,
  device: { id: "d1", name: "Living room tablet", lockedTo: null },
  google: null,
  sso: { label: "Tinyauth", url: "/api/auth/sso/start", linkUrl: "/api/auth/sso/start?link=1", showOnSignIn: true },
  unlinkedEmail: null,
  limits: { pin: { min: 4, max: 6 }, pictures: { min: 3, max: 5 }, passwordMin: 8 },
};
const PROFILES = [
  { id: "11111111-1111-4111-8111-111111111111", displayName: "Mia", avatar: "🦖", role: "kid", signIn: "picture", password: false, sso: false },
  { id: "22222222-2222-4222-8222-222222222222", displayName: "Theo", avatar: "🚀", role: "kid", signIn: "google", password: false, sso: true },
  { id: "33333333-3333-4333-8333-333333333333", displayName: "Sam", avatar: "🦝", role: "admin", signIn: "password", password: true, sso: true },
  { id: "44444444-4444-4444-8444-444444444444", displayName: "Alex", avatar: "🌻", role: "parent", signIn: "google", password: false, sso: true },
];

async function signInPage(browser, viewport, query = "") {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname === "/api/auth/status") return json(STATUS);
    if (url.pathname === "/api/auth/profiles") return json({ profiles: PROFILES });
    return json({ error: "Sign in required", message: "Sign in required" }, 401);
  });
  await page.goto(`${BASE}/${query}`);
  return { ctx, page };
}

async function save(page, name) {
  await page.waitForTimeout(400);
  const file = path.join(OUT, `${DATE}-auth-${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  console.log("saved", path.basename(file));
}

(async () => {
  const browser = await chromium.launch();
  for (const [size, viewport] of Object.entries(SIZES)) {
    let { ctx, page } = await signInPage(browser, viewport);
    await page.getByRole("button", { name: "Sam" }).click();
    await page.getByText("Sign in with Tinyauth").waitFor();
    await save(page, `picker-grown-up-both-${size}`);
    await ctx.close();

    ({ ctx, page } = await signInPage(browser, viewport));
    await page.getByRole("button", { name: "Alex" }).click();
    await page.getByText("Sign in with Tinyauth").waitFor();
    await save(page, `picker-grown-up-sso-${size}`);
    await ctx.close();
  }

  {
    // Back from Tinyauth with someone else: the error shows on the username screen.
    const { ctx, page } = await signInPage(browser, SIZES.desktop, "?sso_error=someone_else");
    await page.getByRole("alert").waitFor();
    await save(page, "signin-someone-else-desktop");
    await ctx.close();
  }

  for (const [size, viewport] of Object.entries(SIZES)) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/?demo=1`);
    await page.goto(`${BASE}/admin/people`);
    const row = page.locator(".bb-person", { has: page.getByText("alex@example.com") });
    await row.getByRole("button", { name: "Add a password" }).click();
    await row.getByLabel("Username for Alex").fill("alex");
    await row.getByPlaceholder("New password (8+ characters)").fill("correct-horse");
    await row.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const file = path.join(OUT, `${DATE}-auth-people-add-password-${size}.png`);
    await page.screenshot({ path: file, fullPage: false });
    console.log("saved", path.basename(file));
    await ctx.close();
  }
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
