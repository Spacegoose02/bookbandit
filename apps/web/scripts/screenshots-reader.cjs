/**
 * Reader essentials screenshots: highlights and notes, search, footnote pop-up, layout settings,
 * time left in chapter, and tap-to-hide toolbars.
 *   pnpm --filter @bookbandit/web build
 *   pnpm --filter @bookbandit/web preview --port 4173 &
 *   node apps/web/scripts/screenshots-reader.cjs
 */
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://localhost:4173";
const OUT = path.resolve(__dirname, "../../../docs/screenshots");
fs.mkdirSync(OUT, { recursive: true });
const DATE = process.env.SHOT_DATE || new Date().toISOString().slice(0, 10);
const VIEWPORTS = { desktop: { width: 1280, height: 800 }, tablet: { width: 800, height: 1280 } };

async function open(browser, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  await page.goto(`${BASE}/?demo=adult`);
  await page.evaluate(() => {
    localStorage.setItem("bb-demo-theme-u-adult", "dark");
    localStorage.setItem("bb-reader-tap-hint", "1");
  });
  await page.goto(`${BASE}/read/b9`);
  await page.waitForSelector(".bb-foot-label");
  await page.waitForTimeout(1500);
  return { ctx, page };
}

/** Page coordinates of the first match of `text` inside the book's iframe. */
async function textBox(page, text) {
  const frame = page.frames().find((f) => f.url().startsWith("blob:"));
  const box = await frame.evaluate((needle) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const i = n.textContent.indexOf(needle);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + needle.length);
      const b = r.getBoundingClientRect();
      if (b.width === 0) continue;
      return { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
    }
    return null;
  }, text);
  const fe = await (await frame.frameElement()).boundingBox();
  return { left: fe.x + box.left, top: fe.y + box.top, right: fe.x + box.right, bottom: fe.y + box.bottom };
}

async function select(page, text) {
  const b = await textBox(page, text);
  const y = (b.top + b.bottom) / 2;
  await page.mouse.move(b.left + 1, y);
  await page.mouse.down();
  await page.mouse.move(b.right - 1, y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(400);
}

const shot = async (page, name) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, `${DATE}-reader-${name}.png`) });
  console.log("saved", name);
};

(async () => {
  const browser = await chromium.launch();
  for (const [size, viewport] of Object.entries(VIEWPORTS)) {
    const { ctx, page } = await open(browser, viewport);

    // Select a sentence: the highlight menu.
    await select(page, "Every night, when the last lamp clicked off");
    await shot(page, `highlight-menu-${size}`);
    await page.click('button[aria-label="Highlight yellow"]');
    await page.waitForTimeout(300);

    // A second highlight with a note.
    await select(page, "But the next page was not there.");
    await page.click(".bb-hl-menu >> text=Note");
    await page.fill(".bb-hl-menu textarea", "The mystery starts here. Who tore it out?");
    await shot(page, `note-editor-${size}`);
    await page.click(".bb-hl-menu >> text=Save note");
    await page.waitForTimeout(300);
    await select(page, "Someone had torn it out");
    await page.click('button[aria-label="Highlight blue"]');
    await shot(page, `highlights-${size}`);

    // Notes panel.
    await page.click('button[aria-label="Highlights, notes and bookmarks"]');
    await shot(page, `notes-panel-${size}`);
    await page.click('.bb-panel-close');

    // Footnote pop-up.
    const frame = page.frames().find((f) => f.url().startsWith("blob:"));
    const sup = await frame.evaluate(() => {
      const r = document.querySelector("a[role~='doc-noteref']").getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    const fe = await (await frame.frameElement()).boundingBox();
    await page.mouse.click(fe.x + sup.x, fe.y + sup.y);
    await page.waitForSelector(".bb-footnote");
    await shot(page, `footnote-${size}`);
    await page.click(".bb-footnote >> text=Close");

    // Search.
    await page.click('button[aria-label="Search this book"]');
    await page.fill(".bb-search input", "lighthouse");
    await page.press(".bb-search input", "Enter");
    await page.waitForSelector(".bb-search-hit");
    await page.waitForTimeout(600);
    await shot(page, `search-${size}`);
    await page.click('.bb-panel-close');

    // Layout settings.
    await page.click('button[aria-label="Text and colors"]');
    await page.click(".bb-panel >> text=Justify text");
    await page.click(".bb-panel >> text=Hyphenate long words");
    await page.click('.bb-segmented >> text=Narrow');
    await page.evaluate(() => document.querySelector(".bb-panel").scrollTo(0, 400));
    await shot(page, `layout-settings-${size}`);
    await page.click('.bb-panel-close');

    // Tap the middle of the page: toolbars hide.
    const vp = page.viewportSize();
    await page.mouse.click(vp.width / 2, vp.height / 2);
    await page.waitForTimeout(500);
    await shot(page, `immersive-${size}`);
    await ctx.close();
  }
  await browser.close();
})();
