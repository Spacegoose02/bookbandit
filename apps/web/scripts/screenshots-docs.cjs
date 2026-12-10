/**
 * Captures the screenshot tour used by README.md and docs/guide/ from the demo build.
 *   pnpm --filter @bookbandit/web build
 *   pnpm --filter @bookbandit/web exec vite preview --port 4173 &
 *   node apps/web/scripts/screenshots-docs.cjs
 * Writes docs/screenshots/<date>-tour-*.png. Needs Playwright with Chromium.
 */
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://localhost:4173";
const OUT = path.resolve(__dirname, "../../../docs/screenshots");
fs.mkdirSync(OUT, { recursive: true });
const DATE = process.env.SHOT_DATE || new Date().toISOString().slice(0, 10);
const DESKTOP = { width: 1280, height: 800 };
const TABLET = { width: 800, height: 1280 };
const PHONE = { width: 390, height: 844 };

async function open(browser, who, theme, viewport, { storyteller = false } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: viewport === PHONE ? 2 : 1 });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/?demo=${who}`);
  await page.evaluate(
    ([who, theme, storyteller]) => {
      const id = who === "kid" ? "u-kid" : "u-adult";
      localStorage.setItem(`bb-demo-theme-${id}`, theme);
      if (who === "kid" && !storyteller) {
        localStorage.setItem("bb-demo-storyteller-settings", JSON.stringify({ enabled: false }));
        localStorage.setItem("bb-storyteller-on-u-kid", "0");
      }
      const progress = (bookId, percent) =>
        localStorage.setItem(
          `bb-demo-progress-${id}-${bookId}`,
          JSON.stringify({ bookId, locator: { kind: "epub", cfi: "", percent }, percent, finished: false, deviceName: "Tablet", clientUpdatedAt: Date.parse("2026-12-09T19:00:00Z"), serverUpdatedAt: Date.parse("2026-12-09T19:00:01Z") }),
        );
      if (who === "kid") (progress("b1", 0.6), progress("b3", 0.2));
      else (progress("b9", 0.35), progress("b4", 0.8));
    },
    [who, theme, storyteller],
  );
  return { ctx, page };
}

async function go(page, url, wait = ".bb-app") {
  await page.goto(`${BASE}${url}`);
  await page.waitForSelector(wait);
  await page.waitForTimeout(900);
}

async function shot(page, name) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, `${DATE}-tour-${name}.png`) });
  console.log("saved", name);
}

(async () => {
  const browser = await chromium.launch();

  {
    const { ctx, page } = await open(browser, "adult", "dark", DESKTOP);
    await go(page, "/");
    await shot(page, "home-desktop");
    await go(page, "/discover");
    await shot(page, "discover-desktop");
    await go(page, "/book/b9");
    await shot(page, "book-page-desktop");
    await go(page, "/read/b9", ".bb-foliate");
    await page.waitForTimeout(1500);
    await shot(page, "reader-desktop");
    await go(page, "/my");
    await shot(page, "my-books-desktop");
    await go(page, "/family");
    await shot(page, "family-desktop");
    await go(page, "/requests");
    await shot(page, "requests-desktop");
    await go(page, "/admin");
    await shot(page, "admin-desktop");
    await go(page, "/settings/ereaders");
    await shot(page, "ereaders-desktop");
    await ctx.close();
  }

  {
    const { ctx, page } = await open(browser, "adult", "light", PHONE);
    await go(page, "/");
    await shot(page, "home-phone");
    await ctx.close();
  }

  {
    const { ctx, page } = await open(browser, "kid", "dinosaur", TABLET);
    await go(page, "/");
    await shot(page, "kid-home-tablet");
    await ctx.close();
  }

  {
    const { ctx, page } = await open(browser, "kid", "dinosaur", DESKTOP, { storyteller: true });
    await go(page, "/storyteller", ".bb-story-grid");
    await shot(page, "storyteller-desktop");
    await ctx.close();
  }

  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
