import { describe, expect, it } from "vitest";
import { buildSyncMap } from "@bookbandit/shared";
import { atParam, pickOffer } from "./Handoff";
import type { Handoff } from "./api";

const ebook = [
  { title: "Chapter 1", percent: 0 },
  { title: "Chapter 2", percent: 0.5 },
];
const audio = [
  { title: "Chapter 1", start: 0, end: 600 },
  { title: "Chapter 2", start: 600, end: 1000 },
];

function handoff(extra: Partial<Handoff>): Handoff {
  return { bookId: "b", duration: 1000, hasEbook: true, ebookChapters: ebook, audioChapters: audio, reading: null, listening: null, ...buildSyncMap(ebook, audio, 1000), ...extra };
}

describe("pickOffer", () => {
  it("offers the listening spot when it's newer and elsewhere", () => {
    const h = handoff({ listening: { seconds: 800, finished: false, deviceName: "Phone", clientUpdatedAt: 20 } });
    const offer = pickOffer(h, "read", { percent: 0.1, updatedAt: 10 });
    expect(offer).toMatchObject({ seconds: 800, device: "Phone", chapter: "Chapter 2" });
    expect(offer!.percent).toBeCloseTo(0.75);
  });
  it("offers nothing when the other position is older, finished or the same spot", () => {
    const listening = { seconds: 800, finished: false, deviceName: null, clientUpdatedAt: 5 };
    expect(pickOffer(handoff({ listening }), "read", { percent: 0.1, updatedAt: 10 })).toBeNull();
    expect(pickOffer(handoff({ listening: { ...listening, clientUpdatedAt: 20, finished: true } }), "read", { percent: 0.1, updatedAt: 10 })).toBeNull();
    expect(pickOffer(handoff({ listening: { ...listening, clientUpdatedAt: 20 } }), "read", { percent: 0.75, updatedAt: 10 })).toBeNull();
  });
  it("offers the reading spot in the player", () => {
    const h = handoff({ reading: { percent: 0.5, cfi: null, finished: false, deviceName: "Kindle Fire", clientUpdatedAt: 20 } });
    expect(pickOffer(h, "listen", { percent: 0, updatedAt: 10 })).toMatchObject({ seconds: 600, chapter: "Chapter 2" });
  });
});

describe("atParam", () => {
  it("reads and clamps ?at=", () => {
    expect(atParam("?at=0.42", 1)).toBe(0.42);
    expect(atParam("?at=7", 1)).toBe(1);
    expect(atParam("?at=-1")).toBeNull();
    expect(atParam("?at=abc")).toBeNull();
    expect(atParam("")).toBeNull();
  });
});
