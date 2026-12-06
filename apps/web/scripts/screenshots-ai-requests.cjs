/**
 * Barnaby asking for books that aren't in the library, from the demo build.
 *   pnpm --filter @bookbandit/web build && pnpm --filter @bookbandit/web preview --port 4173 &
 *   node apps/web/scripts/screenshots-ai-requests.cjs
 */
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://localhost:4173";
const OUT = path.resolve(__dirname, "../../../docs/screenshots");
fs.mkdirSync(OUT, { recursive: true });
const DATE = process.env.SHOT_DATE || new Date().toISOString().slice(0, 10);
const VIEWPORTS = { desktop: { width: 1280, height: 800 }, tablet: { width: 800, height: 1280 } };

async function session(browser, who, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/?demo=${who}`);
  await page.waitForSelector(".bb-app");
  return { ctx, page };
}

async function shot(page, name) {
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, `${DATE}-ai-${name}.png`) });
  console.log("saved", name);
}

async function ask(page, text) {
  await page.fill(".bb-chat-input textarea", text);
  await page.click(".bb-chat-send");
  await page.waitForSelector(".bb-chat-row .bb-dots", { state: "detached" });
  await page.waitForSelector(".bb-chat-streaming", { state: "detached" });
}

(async () => {
  const browser = await chromium.launch();
  for (const [vp, viewport] of Object.entries(VIEWPORTS)) {
    {
      const { ctx, page } = await session(browser, "kid", viewport);
      await page.goto(`${BASE}/barnaby`);
      await page.waitForSelector(".bb-chat");
      await ask(page, "Any good classics for me?");
      await page.click(".bb-chat-missing .bb-chip.is-ask >> nth=0");
      await page.waitForSelector(".bb-chat-missing-status");
      await shot(page, `kid-ask-for-book-${vp}`);
      await ask(page, "Can you request these?");
      await shot(page, `kid-barnaby-requests-${vp}`);
      await ctx.close();
    }
    {
      const { ctx, page } = await session(browser, "adult", viewport);
      await page.goto(`${BASE}/barnaby`);
      await page.waitForSelector(".bb-chat");
      await ask(page, "Which books are good for a 9 year old?");
      await ask(page, "Can you request those?");
      await shot(page, `grown-up-requests-${vp}`);
      await page.goto(`${BASE}/barnaby/settings`);
      await page.waitForSelector("#barnaby-requests");
      await page.locator("#barnaby-requests").scrollIntoViewIfNeeded();
      await page.evaluate(() => document.querySelector("#barnaby-requests").scrollIntoView({ block: "center" }));
      await shot(page, `settings-requests-${vp}`);
      await ctx.close();
    }
  }
  await browser.close();
})();
