/**
 * Captures docs/screenshots/<date>-android-signin-*.png: signing in with a username and password
 * on the tablet app's first screen, without pairing. Same setup as scripts/screenshots.cjs:
 *
 *   pnpm --filter @bookbandit/web build && pnpm --filter @bookbandit/android build
 *   pnpm --filter @bookbandit/android preview &               # www/ on :4174
 *   node apps/android/scripts/screenshots-signin.cjs
 *
 * The mock plugin (src/mockPlugin.ts) accepts the password "bookbandit".
 */
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");

const APP = process.env.APP_URL || "http://localhost:4174";
const OUT = path.resolve(__dirname, "../../../docs/screenshots");
const DATE = process.env.SHOT_DATE || new Date().toISOString().slice(0, 10);
fs.mkdirSync(OUT, { recursive: true });

async function shot(page, name) {
  const file = path.join(OUT, `${DATE}-android-${name}.png`);
  await page.waitForTimeout(300);
  await page.screenshot({ path: file });
  console.log(file);
}

(async () => {
  const browser = await chromium.launch();
  for (const [label, viewport] of [
    ["", { width: 800, height: 1280 }],
    ["-phone", { width: 412, height: 915 }],
  ]) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(`${APP}/native/setup.html`);
    await page.waitForSelector("#step-choose:not([hidden])");
    await shot(page, `signin-choose${label}`);

    await page.click("#choose-signin");
    await page.fill("#si-server", "192.168.1.20:8080");
    await page.locator("#si-server").blur();
    await page.fill("#si-username", "dad");
    await page.fill("#si-password", "bookbandit");
    await shot(page, `signin-form${label}`);

    if (!label) {
      await page.fill("#si-password", "nope");
      await page.click("#si-go");
      await page.waitForSelector("#si-error:not(:empty)");
      await shot(page, "signin-wrong-password");

      await page.goto(`${APP}/native/settings.html?signedIn`);
      await page.waitForSelector("#content:not([hidden])");
      await page.locator("#unpair").scrollIntoViewIfNeeded();
      await shot(page, "signin-settings");
    }
    await ctx.close();
  }
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
