import { describe, expect, it } from "vitest";
import type { Bookmark } from "../api/types";
import { clipHighlightText, footerLabel, formatMinutes, highlightCss, isHighlight, nextFooterMode, tapZone } from "./annotations";

const mark = (over: Partial<Bookmark>): Bookmark => ({
  id: "1",
  bookId: "b",
  kind: "highlight",
  locator: { kind: "epub", cfi: "epubcfi(/6/4!/4/2,/1:0,/1:9)", percent: 0.1 },
  text: "Some text",
  note: null,
  color: "green",
  createdAt: 0,
  deletedAt: null,
  ...over,
});

describe("highlights", () => {
  it("maps stored colors to CSS and falls back to yellow", () => {
    expect(highlightCss("green")).toBe("#69db7c");
    expect(highlightCss("#123456")).toBe("#123456");
    expect(highlightCss(null)).toBe("#ffd43b");
    expect(highlightCss("url(x)")).toBe("#ffd43b");
  });
  it("only treats EPUB highlights with a CFI as drawable", () => {
    expect(isHighlight(mark({}))).toBe(true);
    expect(isHighlight(mark({ kind: "bookmark" }))).toBe(false);
    expect(isHighlight(mark({ locator: { kind: "page", page: 1, totalPages: 9 } }))).toBe(false);
    expect(isHighlight(mark({ locator: { kind: "epub", cfi: "", percent: 0 } }))).toBe(false);
  });
  it("tidies whitespace and caps length at the API limit", () => {
    expect(clipHighlightText("  a\n\n b  ")).toBe("a b");
    const long = clipHighlightText("x".repeat(6000));
    expect(long).toHaveLength(5000);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("time left", () => {
  it("formats minutes for people", () => {
    expect(formatMinutes(0.4)).toBe("less than a minute");
    expect(formatMinutes(12.4)).toBe("12 min");
    expect(formatMinutes(60)).toBe("1 h");
    expect(formatMinutes(185)).toBe("3 h 5 min");
    expect(formatMinutes(NaN)).toBe("less than a minute");
  });
  it("shows chapter time, book time or location", () => {
    const loc = { fraction: 0.42, location: { current: 11, total: 340 }, time: { section: 7.2, total: 250 } };
    expect(footerLabel("chapter", loc)).toBe("42% · 7 min left in chapter");
    expect(footerLabel("book", loc)).toBe("42% · 4 h 10 min left in book");
    expect(footerLabel("location", loc)).toBe("42% · loc 12 of 340");
    expect(footerLabel("chapter", { fraction: 0.5 })).toBe("50%");
    expect(footerLabel("chapter", null)).toBe("0%");
  });
  it("cycles through the modes", () => {
    expect(nextFooterMode("chapter")).toBe("book");
    expect(nextFooterMode("book")).toBe("location");
    expect(nextFooterMode("location")).toBe("chapter");
  });
});

describe("tap zones", () => {
  it("uses the middle 40% for the toolbars", () => {
    expect(tapZone(100, 0, 1000)).toBe("prev");
    expect(tapZone(500, 0, 1000)).toBe("middle");
    expect(tapZone(900, 0, 1000)).toBe("next");
    expect(tapZone(450, 100, 1000)).toBe("middle");
    expect(tapZone(350, 100, 1000)).toBe("prev");
    expect(tapZone(5, 0, 0)).toBe("middle");
  });
});
