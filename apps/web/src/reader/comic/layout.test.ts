import { describe, expect, it } from "vitest";
import { buildSpreads, clampComicPrefs, clampZoom, keyAction, pageLabel, screenOrder, spreadIndexOf, swipeAction, tapAction, showsTwoPages } from "./layout";

describe("two-page spreads", () => {
  it("puts the cover alone and pairs the rest", () => {
    expect(buildSpreads(6, { twoPages: true, coverAlone: true })).toEqual([[0], [1, 2], [3, 4], [5]]);
  });

  it("can pair from the first page when the cover isn't alone", () => {
    expect(buildSpreads(4, { twoPages: true, coverAlone: false })).toEqual([[0, 1], [2, 3]]);
  });

  it("leaves wide (already double-page) scans on their own and re-pairs after them", () => {
    expect(buildSpreads(7, { twoPages: true, coverAlone: true, wide: new Set([3]) })).toEqual([[0], [1, 2], [3], [4, 5], [6]]);
    expect(buildSpreads(5, { twoPages: true, coverAlone: true, wide: new Set([2]) })).toEqual([[0], [1], [2], [3, 4]]);
  });

  it("shows one page at a time otherwise", () => {
    expect(buildSpreads(3, { twoPages: false, coverAlone: true })).toEqual([[0], [1], [2]]);
    expect(buildSpreads(0, { twoPages: true, coverAlone: true })).toEqual([]);
  });

  it("finds the spread for a page", () => {
    const s = buildSpreads(6, { twoPages: true, coverAlone: true });
    expect(spreadIndexOf(s, 0)).toBe(0);
    expect(spreadIndexOf(s, 2)).toBe(1);
    expect(spreadIndexOf(s, 5)).toBe(3);
    expect(spreadIndexOf(s, 99)).toBe(3);
  });

  it("chooses two pages only on a wide screen in auto", () => {
    expect(showsTwoPages("auto", 1280, 800)).toBe(true);
    expect(showsTwoPages("auto", 800, 1280)).toBe(false);
    expect(showsTwoPages("auto", 640, 360)).toBe(false);
    expect(showsTwoPages("double", 400, 800)).toBe(true);
    expect(showsTwoPages("webtoon", 1280, 800)).toBe(false);
  });
});

describe("right to left (manga)", () => {
  it("puts the first page of a spread on the right", () => {
    expect(screenOrder([3, 4], "rtl")).toEqual([4, 3]);
    expect(screenOrder([3, 4], "ltr")).toEqual([3, 4]);
  });

  it("flips taps, swipes and arrow keys", () => {
    expect(tapAction(0.1, "ltr")).toBe("prev");
    expect(tapAction(0.1, "rtl")).toBe("next");
    expect(tapAction(0.9, "rtl")).toBe("prev");
    expect(tapAction(0.5, "rtl")).toBe("menu");
    expect(swipeAction(-120, 10, "ltr")).toBe("next");
    expect(swipeAction(-120, 10, "rtl")).toBe("prev");
    expect(swipeAction(120, 10, "rtl")).toBe("next");
    expect(swipeAction(30, 0, "ltr")).toBeNull();
    expect(swipeAction(80, 200, "ltr")).toBeNull();
    expect(keyAction("ArrowLeft", "rtl")).toBe("next");
    expect(keyAction("ArrowLeft", "ltr")).toBe("prev");
    expect(keyAction(" ", "rtl")).toBe("next");
  });
});

describe("settings and labels", () => {
  it("keeps only known settings", () => {
    expect(clampComicPrefs({ layout: "webtoon", fit: "nope" as never })).toEqual({ layout: "webtoon", fit: "screen", coverAlone: true });
    expect(clampComicPrefs(null).layout).toBe("auto");
  });

  it("clamps zoom", () => {
    expect(clampZoom(0.2)).toBe(1);
    expect(clampZoom(9)).toBe(5);
    expect(clampZoom(NaN)).toBe(1);
  });

  it("labels single pages and spreads", () => {
    expect(pageLabel([2], 20)).toBe("Page 3 of 20");
    expect(pageLabel([3, 4], 20)).toBe("Pages 4–5 of 20");
  });
});
