/**
 * Captures docs/screenshots/*-personal-*.png from the demo build.
 *   pnpm --filter @bookbandit/web build
 *   pnpm --filter @bookbandit/web preview --port 4173 &
 *   node apps/web/scripts/screenshots-personal.cjs
 */
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://localhost:4173";
const OUT = process.env.OUT_DIR || path.resolve(__dirname, "../../../docs/screenshots");
fs.mkdirSync(OUT, { recursive: true });
const DATE = process.env.SHOT_DATE || new Date().toISOString().slice(0, 10);
const DESKTOP = { width: 1280, height: 800 };
const TABLET = { width: 800, height: 1280 };

async function open(browser, viewport, who = "adult") {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/?demo=${who}`);
  await page.evaluate(() => localStorage.setItem("bb-demo-theme-u-adult", "dark"));
  return { ctx, page };
}

async function go(page, url, selector) {
  await page.goto(`${BASE}${url}`);
  await page.waitForSelector(selector);
  await page.addStyleTag({ content: ".bb-launcher { display: none !important; }" });
  await page.waitForTimeout(400);
}

async function shot(page, name, fullPage = true) {
  if (fullPage) await page.addStyleTag({ content: ".bb-topbar { position: static !important; }" });
  await page.waitForTimeout(200);
  const file = path.join(OUT, `${DATE}-personal-${name}.png`);
  await page.screenshot({ path: file, fullPage });
  console.log("saved", path.basename(file));
}

(async () => {
  const browser = await chromium.launch();
  for (const [vp, suffix] of [
    [DESKTOP, ""],
    [TABLET, "-tablet"],
  ]) {
    const { ctx, page } = await open(browser, vp);
    await go(page, "/my", ".bb-my-shelf-item");
    await shot(page, `shelves${suffix}`);

    await go(page, "/my/stats", ".bb-my-tiles");
    await shot(page, `stats${suffix}`);

    await go(page, "/book/b9", ".bb-my-review");
    await shot(page, `book-page${suffix}`);

    if (!suffix) {
      await page.locator(".bb-my-menu-wrap > .bb-btn").click();
      await page.waitForSelector(".bb-my-menu");
      await shot(page, "book-shelf-menu", false);

      await go(page, "/book/b9", ".bb-my-review");
      await page.getByRole("button", { name: "Edit review" }).click();
      await page.getByRole("button", { name: "Spoiler: tap to show" }).click();
      await shot(page, "book-review-edit");

      await go(page, "/my/ratings", ".bb-my-rating");
      await shot(page, "ratings");

      await go(page, "/notifications", ".bb-my-note");
      await shot(page, "notifications");
    } else {
      await go(page, "/notifications", ".bb-my-note");
      await shot(page, `notifications${suffix}`);
    }
    await ctx.close();
  }
  browser.close();
})();
