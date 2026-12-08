import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const src = join(__dirname, "..");

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return cssFiles(p);
    return name.endsWith(".css") ? [relative(src, p).split("\\").join("/")] : [];
  });
}

describe("pageStyles", () => {
  it("imports every feature stylesheet, so lazily loaded pages never change the CSS order", () => {
    const listed = readFileSync(join(__dirname, "pageStyles.ts"), "utf8");
    const missing = cssFiles(src).filter((f) => !["styles.css", "app/phone.css"].includes(f) && !listed.includes(`"../${f}"`));
    expect(missing).toEqual([]);
  });
});
