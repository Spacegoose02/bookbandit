/**
 * Screenshots for Barnaby's "story so far" (docs/screenshots/).
 *   pnpm --filter @bookbandit/web build
 *   pnpm --filter @bookbandit/web exec vite preview --port 4173 &
 *   node apps/web/scripts/screenshots-recap.cjs
 */
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://localhost:4173";
const OUT = process.env.OUT || path.resolve(__dirname, "../../../docs/screenshots");
fs.mkdirSync(OUT, { recursive: true });
const DATE = process.env.SHOT_DATE || new Date().toISOString().slice(0, 10);

async function run(browser, who, theme, viewport, name) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error("pageerror", e.message));
  await page.goto(`${BASE}/?demo=${who}`);
  await page.evaluate(([who, theme]) => {
    localStorage.clear();
    localStorage.setItem(`bb-demo-theme-${who === "kid" ? "u-kid" : "u-adult"}`, theme);
  }, [who, theme]);
  await page.goto(`${BASE}/read/b1`);
  await page.waitForTimeout(1500);
  await page.locator(".bb-launcher").dispatchEvent("click");
  await page.waitForSelector(".bb-chip.is-recap");
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, `${DATE}-recap-${name}-start.png`) });
  await page.click(".bb-chip.is-recap");
  await page.waitForSelector(".bb-chat-bubble >> text=So far:");
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, `${DATE}-recap-${name}.png`) });
  console.log("saved", name);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  await run(browser, "adult", "dark", { width: 1280, height: 800 }, "reader-desktop");
  await run(browser, "adult", "sepia", { width: 800, height: 1280 }, "reader-tablet");
  await run(browser, "kid", "sunny", { width: 1280, height: 800 }, "kid-desktop");
  await browser.close();
})();
