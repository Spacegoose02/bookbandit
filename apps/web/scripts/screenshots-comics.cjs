/**
 * Screenshots for the comic and manga reader (docs/screenshots/).
 *   VITE_DEMO=1 pnpm --filter @bookbandit/web exec vite --port 5173 &
 *   BASE_URL=http://localhost:5173 node apps/web/scripts/screenshots-comics.cjs
 * Demo books: b18 "Starlight Couriers" (comic, kids) and b19 "Paper Moon Ronin" (manga, teen).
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
const PHONE = { width: 390, height: 844 };

async function session(browser, who, viewport, extra = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error("pageerror", e.message));
  await page.goto(`${BASE}/?demo=${who}`);
  await page.evaluate((extra) => {
    localStorage.clear();
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
  }, extra);
  return { ctx, page };
}

async function shot(page, name) {
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, `${DATE}-${name}.png`) });
  console.log("saved", name);
}

async function open(page, id) {
  await page.goto(`${BASE}/read/${id}`);
  await page.waitForSelector(".bb-comic-spread img, .bb-comic-strip img");
}

(async () => {
  const browser = await chromium.launch();

  // Manga on a laptop: two-page spread, first page on the right; then a wide scan on its own.
  {
    const { ctx, page } = await session(browser, "adult", DESKTOP);
    await open(page, "b19");
    await page.keyboard.press("ArrowLeft");
    await shot(page, "comics-manga-spread-desktop");
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
    await shot(page, "comics-manga-wide-page-desktop");
    await page.click('[aria-label="Page layout"]');
    await shot(page, "comics-layout-panel-desktop");
    await ctx.close();
  }

  // Tablet portrait: auto layout shows one page at a time; the panel there too.
  {
    const { ctx, page } = await session(browser, "adult", TABLET);
    await open(page, "b19");
    await page.keyboard.press("ArrowLeft");
    await shot(page, "comics-manga-single-tablet");
    await page.click('[aria-label="Page layout"]');
    await shot(page, "comics-layout-panel-tablet");
    await ctx.close();
  }

  // Left-to-right comic, two pages on a tablet held sideways, zoomed in.
  {
    const { ctx, page } = await session(browser, "adult", { width: 1280, height: 800 });
    await open(page, "b18");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    await shot(page, "comics-comic-zoomed-desktop");
    await ctx.close();
  }

  // Long strip (webtoon) on a phone.
  {
    const { ctx, page } = await session(browser, "adult", PHONE, { "bb-comic-prefs:u-adult": { layout: "webtoon", fit: "screen", coverAlone: true } });
    await open(page, "b18");
    await page.waitForTimeout(500);
    await page.evaluate(() => document.querySelector(".bb-comic-stage").scrollBy(0, 900));
    await shot(page, "comics-webtoon-phone");
    await ctx.close();
  }

  // Kid reading a comic on a tablet: big buttons, bar fills as they go.
  {
    const { ctx, page } = await session(browser, "kid", TABLET);
    await open(page, "b18");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await shot(page, "comics-kid-tablet");
    await ctx.close();
  }

  await browser.close();
})();
