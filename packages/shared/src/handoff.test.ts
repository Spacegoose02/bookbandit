import { describe, expect, it } from "vitest";
import { buildSyncMap, chapterKey, percentToSeconds, secondsToPercent } from "./handoff.js";

describe("chapterKey", () => {
  it("reads chapter numbers in words, digits and roman numerals", () => {
    expect(chapterKey("Chapter One").number).toBe("chapter:1");
    expect(chapterKey("CHAPTER 12: The Storm")).toEqual({ number: "chapter:12", words: "the storm" });
    expect(chapterKey("Chapter Twenty-One").number).toBe("chapter:21");
    expect(chapterKey("Chapter XIV").number).toBe("chapter:14");
    expect(chapterKey("Part 2").number).toBe("part:2");
    expect(chapterKey("Prologue").number).toBe("prologue");
  });
  it("drops leading track numbers and treats a bare number as a chapter", () => {
    expect(chapterKey("03 - Chapter Three").number).toBe("chapter:3");
    expect(chapterKey("07. The Boy Who Lived")).toEqual({ number: null, words: "the boy who lived" });
    expect(chapterKey("7").number).toBe("chapter:7");
    expect(chapterKey("Track 4").number).toBeNull();
  });
});

describe("buildSyncMap", () => {
  const ebook = [
    { title: "Cover", percent: 0 },
    { title: "Contents", percent: 0.01 },
    { title: "Chapter 1: The Meadow", percent: 0.03 },
    { title: "Chapter 2: The Storm", percent: 0.3 },
    { title: "Chapter 3: Morning", percent: 0.6 },
    { title: "Acknowledgements", percent: 0.97 },
  ];
  const audio = [
    { title: "Opening Credits", start: 0 },
    { title: "Chapter One", start: 20 },
    { title: "Chapter Two", start: 1000 },
    { title: "Chapter Three", start: 2000 },
    { title: "End Credits", start: 2950 },
  ];

  it("matches chapters by number and interpolates between them", () => {
    const map = buildSyncMap(ebook, audio, 3000);
    expect(map.method).toBe("chapters");
    expect(map.matched).toBe(3);
    expect(percentToSeconds(map, 0.3)).toBeCloseTo(1000);
    expect(percentToSeconds(map, 0.45)).toBeCloseTo(1500);
    expect(secondsToPercent(map, 2000)).toBeCloseTo(0.6);
    expect(secondsToPercent(map, 1500)).toBeCloseTo(0.45);
    // Round trip stays put.
    expect(secondsToPercent(map, percentToSeconds(map, 0.72))).toBeCloseTo(0.72);
  });

  it("matches by title words when the numbers differ in style", () => {
    const map = buildSyncMap(
      [
        { title: "The Meadow", percent: 0.05 },
        { title: "The Storm", percent: 0.4 },
      ],
      [
        { title: "01 - The Meadow", start: 10 },
        { title: "02 - The Storm", start: 500 },
      ],
      1000,
    );
    expect(map.method).toBe("chapters");
    expect(percentToSeconds(map, 0.4)).toBeCloseTo(500);
  });

  it("falls back to the whole book when chapters don't match", () => {
    const map = buildSyncMap([{ title: "Start", percent: 0 }], [{ title: "Track 1", start: 0 }], 600);
    expect(map.method).toBe("proportional");
    expect(percentToSeconds(map, 0.5)).toBe(300);
    expect(secondsToPercent(map, 150)).toBe(0.25);
  });

  it("clamps outside the book", () => {
    const map = buildSyncMap([], [], 600);
    expect(percentToSeconds(map, 2)).toBe(600);
    expect(secondsToPercent(map, -5)).toBe(0);
    expect(secondsToPercent(map, 9999)).toBe(1);
  });

  it("ignores matches that would run backwards", () => {
    const map = buildSyncMap(
      [
        { title: "Chapter 1", percent: 0.1 },
        { title: "Chapter 2", percent: 0.5 },
        { title: "Chapter 3", percent: 0.8 },
      ],
      [
        { title: "Chapter 1", start: 100 },
        { title: "Chapter 2", start: 50 },
        { title: "Chapter 3", start: 800 },
      ],
      1000,
    );
    expect(map.anchors.map((a) => a.seconds)).toEqual([0, 100, 800, 1000]);
  });
});
