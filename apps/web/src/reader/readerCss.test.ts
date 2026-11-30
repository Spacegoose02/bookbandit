import { describe, expect, it } from "vitest";
import { clampPrefs, DEFAULT_PREFS, KID_PREFS, readerCss } from "./readerCss";
import { THEMES } from "../themes/themes";

describe("reader layout prefs", () => {
  it("fills new layout settings for prefs saved before they existed", () => {
    const old = { fontSize: 120, lineHeight: 1.6, fontFamily: "serif", flow: "paginated" } as const;
    const p = clampPrefs(old);
    expect(p).toMatchObject({ fontSize: 120, margin: 6, lineWidth: "medium", justify: false, hyphenate: false, paragraphSpacing: 0, twoColumns: true });
    expect(clampPrefs({}, KID_PREFS).twoColumns).toBe(false);
  });
  it("clamps margins and paragraph spacing and rejects junk", () => {
    expect(clampPrefs({ margin: 40 }).margin).toBe(15);
    expect(clampPrefs({ margin: -3 }).margin).toBe(0);
    expect(clampPrefs({ paragraphSpacing: 9 }).paragraphSpacing).toBe(1.5);
    expect(clampPrefs({ lineWidth: "huge" as never }).lineWidth).toBe("medium");
    expect(clampPrefs({ justify: "yes" as never }).justify).toBe(false);
  });
  it("adds justification, hyphenation and paragraph spacing to the book's CSS only when on", () => {
    const theme = Object.values(THEMES)[0]!;
    const plain = readerCss(theme, DEFAULT_PREFS);
    expect(plain).not.toContain("text-align: justify");
    expect(plain).not.toContain("hyphens: auto");
    const css = readerCss(theme, { ...DEFAULT_PREFS, justify: true, hyphenate: true, paragraphSpacing: 0.8 });
    expect(css).toContain("text-align: justify");
    expect(css).toContain("hyphens: auto");
    expect(css).toContain("margin-bottom: 0.8em");
    expect(css).toContain('aside[epub|type~="footnote"]');
  });
});
