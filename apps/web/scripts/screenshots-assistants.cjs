/**
 * Captures docs/screenshots/*-assistants-*.png from the demo build: an assistant asking to connect,
 * Settings → AI assistants, and the admin card.
 *   VITE_DEMO=1 pnpm --filter @bookbandit/web build
 *   pnpm --filter @bookbandit/web preview --port 4173 &
 *   node apps/web/scripts/screenshots-assistants.cjs
 */
const path = require("node:path");
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://localhost:4173";
const OUT = path.resolve(__dirname, "../../../docs/screenshots");
const DATE = process.env.SHOT_DATE || new Date().toISOString().slice(0, 10);
const SIZES = { desktop: { width: 1280, height: 800 }, tablet: { width: 800, height: 1280 } };

(async () => {
  const browser = await chromium.launch();
  await Promise.all(
    Object.entries(SIZES).map(async ([size, viewport]) => {
      const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: "block" });
      const page = await ctx.newPage();
      const save = async (name, target) => {
        await target.scrollIntoViewIfNeeded();
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(OUT, `${DATE}-assistants-${name}-${size}.png`) });
      };
      await page.goto(`${BASE}/connect?client_id=demo`);
      await save("connect", page.getByRole("button", { name: "Allow", exact: true }));
      await page.goto(`${BASE}/settings`);
      await save("settings", page.getByRole("list", { name: "Connected assistants" }));
      await page.goto(`${BASE}/admin/settings`);
      await save("admin", page.getByText("Address to give an assistant"));
      await ctx.close();
    }),
  );
  await browser.close();
})();
