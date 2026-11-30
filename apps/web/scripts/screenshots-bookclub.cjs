/**
 * Screenshots for the family book club (docs/screenshots/).
 *   pnpm --filter @bookbandit/web build
 *   pnpm --filter @bookbandit/web exec vite preview --port 4173 &
 *   node apps/web/scripts/screenshots-bookclub.cjs
 */
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://localhost:4173";
const OUT = process.env.OUT || path.resolve(__dirname, "../../../docs/screenshots");
fs.mkdirSync(OUT, { recursive: true });
const DATE = process.env.SHOT_DATE || new Date().toISOString().slice(0, 10);
const DESKTOP = { width: 1280, height: 800 };
const TABLET = { width: 800, height: 1280 };

async function session(browser, who, theme, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error("pageerror", e.message));
  await page.goto(`${BASE}/?demo=${who}`);
  await page.evaluate(([who, theme]) => {
    localStorage.clear();
    localStorage.setItem(`bb-demo-theme-${who === "kid" ? "u-kid" : "u-adult"}`, theme);
  }, [who, theme]);
  return { ctx, page };
}

async function shot(page, name, full = false) {
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, `${DATE}-bookclub-${name}.png`), fullPage: full });
  console.log("saved", name);
}

(async () => {
  const browser = await chromium.launch();
  for (const [vp, suffix] of [[DESKTOP, "desktop"], [TABLET, "tablet"]]) {
    const { ctx, page } = await session(browser, "adult", "light", vp);
    await page.goto(`${BASE}/club/club-1`);
    await page.waitForSelector(".bb-club-notes li");
    await shot(page, `club-page-${suffix}`, true);
    await page.goto(`${BASE}/book/b1`);
    await page.waitForSelector(".bb-club-card");
    await page.locator(".bb-club-card").scrollIntoViewIfNeeded();
    await shot(page, `book-card-${suffix}`);
    await ctx.close();
  }
  {
    const { ctx, page } = await session(browser, "adult", "dark", DESKTOP);
    await page.goto(`${BASE}/book/b3`);
    await page.waitForSelector(".bb-club-card");
    await page.click("text=Start a book club");
    await page.waitForSelector(".bb-club-person");
    await page.locator(".bb-club-person").first().click();
    await page.locator(".bb-club-start").scrollIntoViewIfNeeded();
    await shot(page, "start-desktop");
    await page.goto(`${BASE}/read/b1`);
    await page.waitForSelector('[aria-label="Book club notes"]');
    await page.waitForTimeout(1200);
    await page.click('[aria-label="Book club notes"]');
    await page.fill(".bb-club-add textarea", "The moth definitely knows something.");
    await shot(page, "reader-panel-desktop");
    await ctx.close();
  }
  {
    const { ctx, page } = await session(browser, "kid", "sunny", TABLET);
    await page.goto(`${BASE}/club/club-1`);
    await page.waitForSelector(".bb-club-notes li");
    await shot(page, "kid-club-page-tablet", true);
    await ctx.close();
  }
  await browser.close();
})();
