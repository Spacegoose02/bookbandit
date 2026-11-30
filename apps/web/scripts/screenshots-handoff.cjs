/**
 * Screenshots for listen/read switching (docs/screenshots/).
 *   pnpm --filter @bookbandit/web build
 *   pnpm --filter @bookbandit/web exec vite preview --port 4173 &
 *   node apps/web/scripts/screenshots-handoff.cjs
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

async function session(browser, who, theme, viewport, extra = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.error("pageerror", e.message));
  await page.goto(`${BASE}/?demo=${who}`);
  await page.evaluate(
    ([who, theme, extra]) => {
      const id = who === "kid" ? "u-kid" : "u-adult";
      localStorage.clear();
      localStorage.setItem(`bb-demo-theme-${id}`, theme);
      for (const [k, v] of Object.entries(extra)) localStorage.setItem(k.replace("$ID", id), typeof v === "string" ? v : JSON.stringify(v));
    },
    [who, theme, extra],
  );
  return { ctx, page };
}

async function shot(page, name) {
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, `${DATE}-${name}.png`) });
  console.log("saved", name);
}

const now = Date.now();
const listened = {
  "bb-demo-audio-b1": { currentTime: 100, duration: 135, percent: 0.74, finished: false, deviceName: "Dad's phone", clientUpdatedAt: now, serverUpdatedAt: now },
};
const read = {
  "bb-demo-progress-$ID-b1": {
    bookId: "b1",
    locator: { kind: "epub", cfi: "", percent: 0.45 },
    percent: 0.45,
    finished: false,
    deviceName: "Kitchen tablet",
    clientUpdatedAt: now,
    serverUpdatedAt: now,
  },
  "bb-demo-audio-b1": { currentTime: 10, duration: 135, percent: 0.07, finished: false, deviceName: "Car", clientUpdatedAt: now - 86_400_000, serverUpdatedAt: now - 86_400_000 },
};

(async () => {
  const browser = await chromium.launch();
  for (const [vp, suffix] of [[DESKTOP, "desktop"], [TABLET, "tablet"]]) {
    {
      const { ctx, page } = await session(browser, "adult", "dark", vp, listened);
      await page.goto(`${BASE}/read/b1`);
      await page.waitForSelector(".bb-handoff-offer");
      await shot(page, `handoff-reader-offer-${suffix}`);
      await ctx.close();
    }
    {
      const { ctx, page } = await session(browser, "adult", "light", vp, read);
      await page.goto(`${BASE}/listen/b1`);
      await page.waitForSelector(".bb-handoff-offer");
      await shot(page, `handoff-player-offer-${suffix}`);
      await ctx.close();
    }
  }
  {
    const { ctx, page } = await session(browser, "kid", "sunny", DESKTOP, listened);
    await page.goto(`${BASE}/read/b1`);
    await page.waitForSelector(".bb-handoff-offer");
    await shot(page, "handoff-kid-reader-offer-desktop");
    await ctx.close();
  }
  await browser.close();
})();
